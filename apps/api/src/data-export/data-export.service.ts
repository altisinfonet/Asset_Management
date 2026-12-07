import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { type ListSpec, type Page, listPage, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  JOB_QUEUE,
  STORAGE_ADAPTER,
  type AuditWriter,
  type JobQueue,
  type StorageAdapter,
} from '../ports/index.js';
import { TenancyService, isUniqueViolation, type Tx } from '../tenancy/index.js';
import { DATA_EXPORT_JOB } from './data-export-runner.js';
import type { DataExportListQuery } from './schemas.js';

type Row = NonNullable<Awaited<ReturnType<Tx['data_export']['findUnique']>>>;

const SPEC: ListSpec = {
  sortable: { created_at: { kind: 'date' } },
  defaultSort: '-created_at',
};

/** Schema `DataExport`. */
function dto(r: Row, names: ReadonlyMap<string, string>): Record<string, unknown> {
  const expired = r.status === 'succeeded' && r.expires_at !== null && r.expires_at <= new Date();
  return {
    id: r.id,
    status: expired ? 'expired' : r.status,
    phase: r.status === 'running' || r.status === 'queued' ? r.phase : null,
    progress: r.status === 'succeeded' || expired ? 100 : r.progress,
    counts: r.counts,
    file_count: r.file_count,
    size_bytes: r.size_bytes === null ? null : Number(r.size_bytes),
    filename: r.filename,
    error: r.error,
    requested_by: r.requested_by,
    requested_by_name: names.get(r.requested_by) ?? null,
    created_at: r.created_at.toISOString(),
    started_at: r.started_at ? r.started_at.toISOString() : null,
    completed_at: r.completed_at ? r.completed_at.toISOString() : null,
    expires_at: r.expires_at ? r.expires_at.toISOString() : null,
  };
}

/**
 * The full data export of an organisation (M4-SHA-02, ED-63). Only `organisation:manage` (organisation-wide
 * administrators) reaches it; the exports are the organisation's, so every administrator sees the history and may
 * download any archive that is still kept. `create` stores the request and queues `data_export.run` (ids only) in
 * one transaction; one export at a time per organisation. `download` issues a short-lived signed link, audited
 * (`export.downloaded`) like the request (`export.requested`), both as sensitive reads.
 */
@Injectable()
export class DataExportService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  private async names(trx: Tx, rows: readonly Row[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((r) => r.requested_by))];
    if (ids.length === 0) return new Map();
    const users = await trx.user_account.findMany({
      where: { id: { in: ids } },
      select: { id: true, display_name: true },
    });
    return new Map(users.map((u) => [u.id, u.display_name]));
  }

  async create(auth: AuthContext): Promise<Record<string, unknown>> {
    refuseApiKey(auth);
    try {
      return await this.tx(auth, async (trx) => {
        const active = await trx.data_export.findFirst({
          where: { status: { in: ['queued', 'running'] } },
          select: { id: true },
        });
        if (active) throw alreadyRunning();
        const id = uuidv7();
        const row = await trx.data_export.create({
          data: {
            id,
            tenant_id: auth.tenantId,
            requested_by: auth.userId,
            created_by: auth.userId,
          },
        });
        await this.jobs.enqueue(
          DATA_EXPORT_JOB,
          { tenantId: auth.tenantId, exportId: id },
          { tx: trx },
        );
        await this.audit.write(trx, {
          action: 'export.requested',
          entityType: 'data_export',
          entityId: id,
          meta: { sensitive_read: true, scope: 'organisation', kind: 'full' },
        });
        return dto(row, await this.names(trx, [row]));
      });
    } catch (err) {
      // two administrators asking at the same moment: the partial unique index lets one through
      if (isUniqueViolation(err)) throw alreadyRunning();
      throw err;
    }
  }

  async list(
    auth: AuthContext,
    query: DataExportListQuery,
  ): Promise<Page<Record<string, unknown>>> {
    refuseApiKey(auth);
    return this.tx(auth, async (trx) => {
      const filter = query.status?.length ? { status: { in: query.status } } : {};
      const page = await listPage({
        query: {
          limit: query.limit,
          include_total: false,
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
        spec: SPEC,
        filters: { status: query.status },
        fetch: ({ take, orderBy, where }) =>
          trx.data_export.findMany({
            where: where ? { AND: [filter, where] } : filter,
            orderBy,
            take,
          }) as unknown as Promise<Array<Row & Record<string, unknown>>>,
      });
      const names = await this.names(trx, page.data);
      return { data: page.data.map((r) => dto(r, names)), page: page.page };
    });
  }

  async get(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    refuseApiKey(auth);
    return this.tx(auth, async (trx) => {
      const row = await trx.data_export.findUnique({ where: { id } });
      if (!row) throw problem.notFound('Data export not found.');
      return dto(row, await this.names(trx, [row]));
    });
  }

  async download(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    refuseApiKey(auth);
    return this.tx(auth, async (trx) => {
      const row = await trx.data_export.findUnique({ where: { id } });
      if (!row) throw problem.notFound('Data export not found.');
      const live =
        row.status === 'succeeded' &&
        row.storage_key !== null &&
        row.expires_at !== null &&
        row.expires_at > new Date();
      if (!live) {
        throw problem.conflict(
          row.status === 'succeeded' || row.status === 'expired'
            ? 'This export has been deleted. Start a new one.'
            : 'This export has no archive to download.',
        );
      }
      const presigned = await this.storage.presignDownload({
        key: row.storage_key!,
        filename: row.filename ?? 'data-export.zip',
        contentType: 'application/zip',
        disposition: 'attachment',
        ttlSeconds: this.config.FILES_DOWNLOAD_URL_TTL_SECONDS,
      });
      // A sensitive read: whoever got a link to everything is on record.
      await this.audit.write(trx, {
        action: 'export.downloaded',
        entityType: 'data_export',
        entityId: id,
        meta: {
          sensitive_read: true,
          scope: 'organisation',
          kind: 'full',
          bytes: row.size_bytes === null ? null : Number(row.size_bytes),
          link_expires_at: presigned.expiresAt.toISOString(),
        },
      });
      return {
        url: presigned.url,
        expires_at: presigned.expiresAt.toISOString(),
        filename: row.filename,
        size_bytes: row.size_bytes === null ? null : Number(row.size_bytes),
      };
    });
  }
}

/**
 * An archive of everything is asked for, listed and fetched by a person, who also gets the notification
 * (ED-63): never with an API key, whatever its scopes (all four operations since the review, SR-02 / ED-65).
 */
function refuseApiKey(auth: AuthContext): void {
  if (auth.method === 'api_key') {
    throw problem.forbidden(
      'A data export is requested by a signed-in administrator, not with an API key.',
    );
  }
}

const alreadyRunning = () =>
  problem.conflict('An export of this organisation is already being made. Wait for it to finish.');
