import { createHash } from 'node:crypto';
import type { AuthContext } from '../../auth/index.js';
import type { AppConfig } from '../../config/env.js';
import { checkDeclaredType, type AttachmentsService } from '../../files/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import { IMPORT_STEP_JOB, jobAuth, normKey } from '../../importer/index.js';
import type { TenantJobContext } from '../../jobs/index.js';
import { ApiProblem } from '../../platform/index.js';
import type { AuditWriter, JobQueue, SecretBox, StorageAdapter } from '../../ports/index.js';
import type {
  CategoriesService,
  CustomFieldsService,
  ManufacturersService,
  ModelsService,
  StatusLabelsService,
  VendorsService,
} from '../../registry/index.js';
import type { DepartmentsService } from '../../departments/index.js';
import type { AccessoriesService, ConsumablesService } from '../../stock/index.js';
import { asBytes, type Tx } from '../../tenancy/index.js';
import type { ConnectionsService } from '../connections.service.js';
import { SnipeItError, TRANSIENT_KINDS, type SnipeItClient } from './client.js';
import {
  type ChildSpec,
  type Mode,
  type Source,
  buildAssets,
  buildLicenses,
  buildLocations,
  buildPeople,
  buildSeats,
  categoryFieldsToAdd,
  seatCounts,
} from './convert.js';
import {
  ENDPOINT,
  type FetchType,
  LABEL,
  type Obj,
  type ReportType,
  type SnipeObject,
  day,
  estimate,
  fetchPlan,
  instant,
  isObj,
  minorUnits,
  num,
  ref,
  text,
} from './objects.js';

export const SNIPEIT_STEP_JOB = 'snipeit.step';
export const SNIPEIT_SWEEP_JOB = 'snipeit.sweep';

/** Work of one step: at most this many source requests, or this long (one transaction each). */
const STEP_REQUESTS = 40;
const STEP_MS = 20_000;
/** Direct-stage records per step. */
const DIRECT_BATCH = 200;
/** A transient failure (timeout, 5xx, network) is retried this many times, with growing waits, before the run fails. */
const MAX_RETRIES = 6;
/** Keys of a staged object that carry nothing the importer reads (trimmed from the staging). */
const DROP_KEYS = ['available_actions', 'qr', 'alt_barcode', 'image', 'user_can_checkout', 'age'];

type RunRow = NonNullable<Awaited<ReturnType<Tx['snipeit_run']['findUnique']>>>;

export interface Counts {
  source: number | null;
  staged: number;
  plan: { create: number; update: number; skip: number; error: number };
  result: { created: number; updated: number; skipped: number; error: number };
  reasons: Array<{
    phase: 'fetch' | 'dry_run' | 'commit';
    code: string;
    message: string;
    n: number;
  }>;
}
export type CountsMap = Partial<Record<ReportType, Counts>>;

export const emptyCounts = (): Counts => ({
  source: null,
  staged: 0,
  plan: { create: 0, update: 0, skip: 0, error: 0 },
  result: { created: 0, updated: 0, skipped: 0, error: 0 },
  reasons: [],
});

interface Checkpoint {
  seq?: number;
  fetch?: Record<
    string,
    { offset: number; total: number | null; done: boolean; index?: number; pass?: number }
  >;
  retries?: number;
  /** What the run has staged so far (`app.snipeit_record`): new records and the bytes written (security review 2026-12-16). */
  staging?: { records: number; bytes: number };
  dry?: { order: string[]; idx: number; direct?: boolean };
  commit?: {
    stages: string[];
    idx: number;
    offset: number;
    sub?: 'build' | 'dry' | 'commit';
    child?: string;
  };
}

/** The record types that go through child imports, and the report line of each. */
const CHILD_STAGE: Record<string, ChildSpec['entity']> = {
  locations: 'location',
  users: 'person',
  assets: 'asset',
  licenses: 'license',
  license_seats: 'license_seat',
};
export const DIRECT_STAGES = [
  'custom_fields',
  'status_labels',
  'suppliers',
  'companies',
  'categories',
  'manufacturers',
  'models',
  'departments',
  'accessories',
  'consumables',
  'maintenances',
] as const;
type DirectStage = (typeof DIRECT_STAGES)[number];

/** The commit order of the stages of a run. */
export function commitStages(
  run: Pick<RunRow, 'objects' | 'include_history' | 'include_files'>,
): string[] {
  const order = [
    'custom_fields',
    'status_labels',
    'suppliers',
    'companies',
    'categories',
    'manufacturers',
    'models',
    'departments',
    'locations',
    'users',
    'assets',
    'accessories',
    'consumables',
    'licenses',
    'license_seats',
    'maintenances',
  ];
  const want = new Set<string>(run.objects);
  if (want.has('licenses')) want.add('license_seats');
  const out = order.filter((s) => want.has(s));
  if (run.include_files && want.has('assets')) out.push('files');
  if (run.include_history && want.has('assets')) out.push('history');
  return out;
}

export interface RunnerDeps {
  connections: ConnectionsService;
  jobs: JobQueue;
  audit: AuditWriter;
  secretBox: SecretBox;
  storage: StorageAdapter;
  attachments: AttachmentsService;
  categories: CategoriesService;
  manufacturers: ManufacturersService;
  vendors: VendorsService;
  models: ModelsService;
  statusLabels: StatusLabelsService;
  customFields: CustomFieldsService;
  departments: DepartmentsService;
  accessories: AccessoriesService;
  consumables: ConsumablesService;
  config: AppConfig;
  /**
   * The organisation's plan limits that bound a run's staging (ED-81): rows of one import, and its file storage
   * (`null` = no limit). Absent (tests): only the server's ceilings apply.
   */
  planQuotas?: (
    tx: Tx,
    tenantId: string,
  ) => Promise<{ importRows: number; storageBytes: number | null; plan: string }>;
}

/** What one run may stage (security review 2026-12-16): {@link SnipeItRunner.stagingLimits}. */
interface StagingLimits {
  /** Records of one kind (the plan's rows of one import). */
  perType: number;
  /** Activity entries (history): ten times the rows of one import. */
  history: number;
  /** Records of the whole run (SNIPEIT_MAX_STAGED_RECORDS). */
  runRecords: number;
  /** Bytes staged by all the organisation's unfinished runs together. */
  orgBytes: number;
  plan: string | null;
}

/** A run went past what it may stage: it fails with this sentence. */
class StagingLimitError extends Error {}

const MIB = 1024 * 1024;

const recordContext = (tenantId: string, runId: string, id: string) =>
  `snipeit-record:${tenantId}:${runId}:${id}`;

/** A Snipe-IT custom field's key among our custom fields: its db column without the `_snipeit_` and the number. */
export function customKeyFrom(dbColumn: string, name: string | undefined): string {
  let k = dbColumn.replace(/^_snipeit_/, '').replace(/_\d+$/, '');
  if (!k) k = name ?? 'field';
  k = k
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(k)) k = `f_${k}`;
  return k.slice(0, 63) || 'field';
}

/** Our custom field type for a Snipe-IT field (`element`, `format`). */
export function customTypeOf(o: Obj): { data_type: string; options: string[] } {
  const element = (text(o, 'element', 'type') ?? 'text').toLowerCase();
  const format = (text(o, 'format') ?? 'ANY').toUpperCase();
  const raw = o.field_values_array;
  const values = Array.isArray(raw)
    ? raw.map((v) => String(v).trim()).filter(Boolean)
    : (text(o, 'field_values') ?? '')
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean);
  const options = [...new Set(values.map((v) => v.slice(0, 100)))].slice(0, 500);
  if ((element === 'listbox' || element === 'radio') && options.length > 0)
    return { data_type: 'select', options };
  if (element === 'textarea') return { data_type: 'long_text', options: [] };
  if (format === 'DATE') return { data_type: 'date', options: [] };
  if (format === 'NUMERIC') return { data_type: 'number', options: [] };
  if (format === 'EMAIL') return { data_type: 'email', options: [] };
  if (format === 'URL') return { data_type: 'url', options: [] };
  if (format === 'BOOLEAN') return { data_type: 'boolean', options: [] };
  return { data_type: 'text', options: [] };
}

const CATEGORY_KINDS = new Set(['asset', 'accessory', 'consumable', 'component', 'license']);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * The worker side of a Snipe-IT run (M5-SNIPE-01..03, ED-71): `snipeit.step` does one step of the phase the run is
 * in and queues the next one in the SAME transaction (with the run's step number, so a duplicate job does nothing),
 * `snipeit.sweep` wakes runs whose job was lost and purges abandoned runs' one-off connections. Every step commits
 * its staged objects, counters and checkpoint together, so a crash or restart repeats at most one step.
 */
export class SnipeItRunner {
  constructor(private readonly d: RunnerDeps) {}

  private async load(tx: Tx, id: string): Promise<RunRow | null> {
    const rows = await tx.$queryRaw<
      RunRow[]
    >`select * from app.snipeit_run where id = ${id}::uuid for update`;
    return rows[0] ?? null;
  }

  private cp(run: RunRow): Checkpoint {
    return (run.checkpoint ?? {}) as Checkpoint;
  }

  private counts(run: RunRow): CountsMap {
    return (run.counts ?? {}) as CountsMap;
  }

  /** Queues the next step of the run (in the caller's transaction). */
  async next(
    tx: Tx,
    tenantId: string,
    run: { id: string },
    seq: number,
    afterSeconds = 0,
  ): Promise<void> {
    await this.d.jobs.enqueue(
      SNIPEIT_STEP_JOB,
      { tenantId, runId: run.id, seq },
      { tx, ...(afterSeconds > 0 ? { startAfterSeconds: Math.ceil(afterSeconds) } : {}) },
    );
  }

  private async save(tx: Tx, run: RunRow, data: Record<string, unknown>): Promise<void> {
    await tx.snipeit_run.update({ where: { id: run.id }, data: data as never });
  }

  private auth(run: RunRow): AuthContext {
    return jobAuth(run.tenant_id, run.requested_by);
  }

  // ------------------------------------------------------------------------------------------ step

  async step(
    payload: { tenantId: string; runId?: unknown; seq?: unknown },
    ctx: TenantJobContext,
  ): Promise<void> {
    const tx = ctx.tx;
    const run = await this.load(tx, String(payload.runId ?? ''));
    if (!run) return;
    const cp = this.cp(run);
    const seq = cp.seq ?? 0;
    if (typeof payload.seq === 'number' && payload.seq !== seq) {
      ctx.logger.info(
        { run_id: run.id, seq: payload.seq, current: seq },
        'snipeit step skipped: stale',
      );
      return;
    }
    if (!['fetching', 'dry_running', 'committing'].includes(run.state)) return;
    cp.seq = seq + 1;
    if (run.cancel_requested) return this.cancel(tx, run, cp, ctx);
    const requester = await tx.user_account.findUnique({
      where: { id: run.requested_by },
      select: { status: true },
    });
    if (requester?.status !== 'active')
      return this.fail(tx, run, cp, 'The user who started the import is no longer active.', ctx);
    if (run.state === 'fetching') return this.fetchStep(tx, run, cp, ctx);
    if (run.state === 'dry_running') return this.dryRunStep(tx, run, cp, ctx);
    return this.commitStep(tx, run, cp, ctx);
  }

  // ------------------------------------------------------------------------------------- endings

  async fail(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    message: string,
    ctx: TenantJobContext,
  ): Promise<void> {
    await this.save(tx, run, {
      state: 'failed',
      failed_phase: run.state as never,
      error: message.slice(0, 1000),
      finished_at: new Date(),
      checkpoint: cp,
    });
    await this.d.audit.write(tx, {
      action: 'snipeit_run.failed',
      entityType: 'snipeit_run',
      entityId: run.id,
      meta: { snipeit_run_id: run.id, phase: run.state, error: message.slice(0, 300) },
    });
    ctx.logger.warn({ run_id: run.id, err: message }, 'snipeit run failed');
  }

  private async cancel(tx: Tx, run: RunRow, cp: Checkpoint, ctx: TenantJobContext): Promise<void> {
    // a child import that is running is asked to stop first; the run ends once it has
    const running = await this.runningChild(tx, run);
    if (running) {
      await tx.import_job.updateMany({ where: { id: running }, data: { cancel_requested: true } });
      await this.save(tx, run, { checkpoint: cp });
      return this.next(tx, run.tenant_id, run, cp.seq!, 2);
    }
    await this.end(tx, run, cp, 'cancelled', ctx);
  }

  private async runningChild(tx: Tx, run: RunRow): Promise<string | null> {
    const ids = Object.values((run.child_jobs ?? {}) as Record<string, string>);
    if (ids.length === 0) return null;
    const hit = await tx.import_job.findFirst({
      where: { id: { in: ids }, state: { in: ['dry_running', 'committing', 'analyzing'] } },
      select: { id: true },
    });
    return hit?.id ?? null;
  }

  /** Completed or cancelled: the staging and a one-off connection are deleted (ED-71). */
  async end(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    state: 'completed' | 'cancelled',
    ctx: { logger: TenantJobContext['logger'] },
  ): Promise<void> {
    await this.save(tx, run, {
      state,
      finished_at: new Date(),
      cancel_requested: false,
      stage: null,
      next_request_at: null,
      checkpoint: cp,
      ...(state === 'completed' ? { committed_at: new Date() } : {}),
    });
    // the import jobs the preview left waiting are closed
    const children = Object.values((run.child_jobs ?? {}) as Record<string, string>);
    await this.closeChildren(tx, run, children);
    await this.forget(tx, run);
    await this.d.audit.write(tx, {
      action: `snipeit_run.${state}`,
      entityType: 'snipeit_run',
      entityId: run.id,
      meta: { snipeit_run_id: run.id, requests: run.requests_made },
    });
    ctx.logger.info({ run_id: run.id, state }, 'snipeit run ended');
  }

  /** The staged objects of the run, the licence keys in its child imports, and its one-off connection. */
  async forget(tx: Tx, run: Pick<RunRow, 'id' | 'connection_id' | 'child_jobs'>): Promise<void> {
    await tx.$executeRaw`delete from app.snipeit_record where run_id = ${run.id}::uuid`;
    // nothing staged any more: the run no longer counts against the organisation's staging limit
    await tx.$executeRaw`
      update app.snipeit_run set checkpoint = checkpoint - 'staging' where id = ${run.id}::uuid`;
    await this.blankKeys(tx, run);
    if (run.connection_id) {
      const conn = await tx.integration_connection.findUnique({ where: { id: run.connection_id } });
      if (conn && !conn.saved) {
        // other runs may not use a one-off connection; it ends with its run
        await this.d.connections.remove(tx, conn, 'purged');
      }
    }
  }

  /** The licence key cells of the run's licence child imports (the key stays only in the licence, encrypted). */
  private async blankKeys(tx: Tx, run: Pick<RunRow, 'child_jobs'>): Promise<void> {
    const all = (run.child_jobs ?? {}) as Record<string, string>;
    const ids = [
      ...new Set(
        [...Object.entries(all)]
          .filter(([k]) => k.startsWith('license') && !k.startsWith('license_seat'))
          .map(([, v]) => v),
      ),
    ];
    if (ids.length === 0) return;
    await tx.$executeRaw`
      update app.import_row set raw = jsonb_set(raw, '{2}', '""'::jsonb)
       where job_id = any(${ids}::uuid[]) and raw->>2 <> ''`;
  }

  private async closeChildren(tx: Tx, run: RunRow, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.import_job.updateMany({
      where: { id: { in: ids }, state: { in: ['analyzed', 'mapped', 'dry_run_done'] } },
      data: { state: 'cancelled', finished_at: new Date() },
    });
    void run;
  }

  // ---------------------------------------------------------------------------------------- client

  private async client(tx: Tx, run: RunRow): Promise<SnipeItClient | null> {
    if (!run.connection_id) return null;
    const conn = await tx.integration_connection.findUnique({ where: { id: run.connection_id } });
    if (!conn) return null;
    return this.d.connections.client({
      baseUrl: conn.base_url,
      token: await this.d.connections.credentialOf(run.tenant_id, conn),
      ratePerMinute: conn.rate_per_minute,
      pageSize: conn.page_size,
      notBefore: run.next_request_at,
    });
  }

  /**
   * A source error during a step: waits (429 with its Retry-After, or a growing pause for a transient error) or
   * fails the run with a plain sentence. Returns true when the step should end now.
   */
  private async onSourceError(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    err: SnipeItError,
    extra: Record<string, unknown>,
    ctx: TenantJobContext,
  ): Promise<void> {
    if (err.kind === 'throttled') {
      const wait = err.retryAfterSeconds ?? Math.min(600, 30 * 2 ** Math.min(4, cp.retries ?? 0));
      cp.retries = (cp.retries ?? 0) + 1;
      await this.save(tx, run, {
        ...extra,
        checkpoint: cp,
        throttled: { increment: 1 },
        next_request_at: new Date(Date.now() + wait * 1000),
      });
      ctx.logger.info({ run_id: run.id, wait }, 'snipeit throttled: waiting');
      return this.next(tx, run.tenant_id, run, cp.seq!, wait);
    }
    if (TRANSIENT_KINDS.has(err.kind) && (cp.retries ?? 0) < MAX_RETRIES) {
      cp.retries = (cp.retries ?? 0) + 1;
      const wait = Math.min(300, 5 * 2 ** cp.retries);
      await this.save(tx, run, {
        ...extra,
        checkpoint: cp,
        next_request_at: new Date(Date.now() + wait * 1000),
        error: `Retrying after: ${err.message}`.slice(0, 1000),
      });
      return this.next(tx, run.tenant_id, run, cp.seq!, wait);
    }
    await this.save(tx, run, extra);
    return this.fail(tx, run, cp, err.message, ctx);
  }

  // ------------------------------------------------------------------------------------------ fetch

  /**
   * Stages objects (upsert by external id). Returns how many were new, and adds them and the bytes written to the
   * run's staging counter (`cp.staging`), which the limits are checked against.
   */
  private async storeRecords(
    tx: Tx,
    run: RunRow,
    type: string,
    rows: Array<{ id: string; data: Obj; key?: string }>,
    cp?: Checkpoint,
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const values = await Promise.all(
      rows.map(async (r) => {
        const data = { ...r.data };
        for (const k of DROP_KEYS) delete data[k];
        const secret = r.key
          ? Buffer.from(
              asBytes(
                await this.d.secretBox.encrypt(
                  Buffer.from(r.key, 'utf8'),
                  recordContext(run.tenant_id, run.id, r.id),
                ),
              ),
            ).toString('base64')
          : null;
        return { external_id: r.id.slice(0, 100), data, key: secret };
      }),
    );
    const json = JSON.stringify(values);
    const stored = await tx.$queryRaw<Array<{ inserted: boolean }>>`
      insert into app.snipeit_record (tenant_id, run_id, object_type, external_id, data, key_secret)
      select ${run.tenant_id}::uuid, ${run.id}::uuid, ${type}, v.external_id, v.data,
             case when v.key is null then null else decode(v.key, 'base64') end
        from jsonb_to_recordset(${json}::jsonb) as v(external_id text, data jsonb, key text)
      on conflict (tenant_id, run_id, object_type, external_id)
      do update set data = excluded.data, key_secret = excluded.key_secret, fetched_at = now()
      returning (xmax = 0) as inserted`;
    const inserted = stored.filter((r) => r.inserted).length;
    if (cp) {
      const st = (cp.staging ??= { records: 0, bytes: 0 });
      st.records += inserted;
      st.bytes += Buffer.byteLength(json, 'utf8');
    }
    return inserted;
  }

  /**
   * What this run may stage (security review 2026-12-16): the plan's rows of one import per kind of object (history:
   * ten times that), the server's ceiling of records per run, and for the bytes the plan's file storage or the
   * server's ceiling, whichever is lower, shared by the organisation's runs that still hold a staging.
   */
  private async stagingLimits(tx: Tx, run: RunRow): Promise<StagingLimits> {
    const quotas = this.d.planQuotas ? await this.d.planQuotas(tx, run.tenant_id) : null;
    const perType = Math.min(quotas?.importRows ?? Infinity, this.d.config.IMPORT_MAX_ROWS);
    return {
      perType,
      history: perType * 10,
      runRecords: this.d.config.SNIPEIT_MAX_STAGED_RECORDS,
      orgBytes: Math.min(quotas?.storageBytes ?? Infinity, this.d.config.SNIPEIT_MAX_STAGED_BYTES),
      plan: quotas?.plan ?? null,
    };
  }

  /** Bytes staged by the organisation's OTHER runs that still hold their staging (RLS: this organisation only). */
  private async otherStagedBytes(tx: Tx, run: RunRow): Promise<number> {
    const [row] = await tx.$queryRaw<Array<{ n: bigint | number | null }>>`
      select coalesce(sum((checkpoint->'staging'->>'bytes')::bigint), 0) as n
        from app.snipeit_run
       where id <> ${run.id}::uuid and state not in ('completed', 'cancelled')`;
    return Number(row?.n ?? 0);
  }

  /** Throws {@link StagingLimitError} when the run has staged more than it may. */
  private checkStaging(
    type: string,
    c: Counts,
    cp: Checkpoint,
    limits: StagingLimits,
    otherBytes: number,
  ): void {
    const label = LABEL[type as ReportType] ?? type;
    const plan = limits.plan ? ` on the ${limits.plan} plan` : '';
    const perType = type === 'history' ? limits.history : limits.perType;
    if (c.staged > perType)
      throw new StagingLimitError(
        `Snipe-IT has more ${label.toLowerCase()} than one import takes${plan} (${perType.toLocaleString('en')}). Import a part of them at a time, or upgrade.`,
      );
    const st = cp.staging ?? { records: 0, bytes: 0 };
    if (st.records > limits.runRecords)
      throw new StagingLimitError(
        `This import read more than ${limits.runRecords.toLocaleString('en')} objects from Snipe-IT, the most one import takes. Import a part of the data at a time.`,
      );
    if (st.bytes + otherBytes > limits.orgBytes)
      throw new StagingLimitError(
        `The data read from Snipe-IT is larger than your organisation may hold while it is imported (${Math.round(limits.orgBytes / MIB).toLocaleString('en')} MiB${plan}). Finish or cancel other Snipe-IT imports, or import a part of the data at a time.`,
      );
  }

  /** A full page that brought nothing new: the source does not advance (it ignores the offset); reading this kind stops. */
  private notAdvancing(
    type: string,
    c: Counts,
    page: { rows: unknown[] },
    inserted: number,
    pageSize: number,
  ): boolean {
    if (page.rows.length < pageSize || inserted > 0) return false;
    bump(
      c,
      'fetch',
      'source-not-advancing',
      `Snipe-IT sent the same ${(LABEL[type as ReportType] ?? type).toLowerCase()} again for the next page; reading them stopped there.`,
    );
    return true;
  }

  private async stagedIds(tx: Tx, run: RunRow, type: string): Promise<string[]> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      select external_id as id from app.snipeit_record where run_id = ${run.id}::uuid and object_type = ${type}`;
    return rows.map((r) => r.id).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  }

  private async fetchStep(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    ctx: TenantJobContext,
  ): Promise<void> {
    const client = await this.client(tx, run);
    if (!client)
      return this.fail(
        tx,
        run,
        cp,
        'The connection of this import is gone (deleted). Start a new import with the address and token.',
        ctx,
      );
    const plan = fetchPlan(run.objects as SnipeObject[], run.include_history);
    cp.fetch ??= {};
    const counts = this.counts(run);
    const limits = await this.stagingLimits(tx, run);
    const otherBytes = await this.otherStagedBytes(tx, run);
    const started = Date.now();
    let sent = 0;
    let stage: string | null = run.stage;
    const progress = () => ({
      checkpoint: cp,
      counts,
      stage,
      requests_made: { increment: client.requests },
      next_request_at: null,
    });
    while (sent < STEP_REQUESTS && Date.now() - started < STEP_MS) {
      const type = plan.find((t) => !cp.fetch![t]?.done);
      if (!type) return this.finishFetch(tx, run, cp, counts, client, ctx);
      stage = type;
      const wait = client.waitMs();
      if (wait > 5000) {
        await this.save(tx, run, progress());
        return this.next(tx, run.tenant_id, run, cp.seq!, wait / 1000);
      }
      const state = (cp.fetch[type] ??= { offset: 0, total: null, done: false });
      const c = (counts[type as ReportType] ??= emptyCounts());
      try {
        await this.fetchOne(tx, run, client, type, state, c, cp);
        cp.retries = 0;
        sent++;
        this.checkStaging(type, c, cp, limits, otherBytes);
      } catch (err) {
        if (err instanceof StagingLimitError) {
          // the run fails clearly; what it staged stays until it is cancelled or purged (counted against the
          // organisation meanwhile). The web shows the reason's translated sentence.
          bump(c, 'fetch', 'staging-limit', err.message);
          await this.save(tx, run, progress());
          return this.fail(tx, run, cp, err.message, ctx);
        }
        if (!(err instanceof SnipeItError)) throw err;
        if ((err.kind === 'forbidden' || err.kind === 'not-found') && type !== 'assets') {
          // the token may not read this type, or this Snipe-IT has no such endpoint: the type is skipped, with why
          state.done = true;
          c.reasons.push({
            phase: 'fetch',
            code: err.kind === 'forbidden' ? 'not-allowed' : 'not-available',
            message: `${LABEL[type as ReportType]} could not be read: ${err.message}`,
            n: 1,
          });
          continue;
        }
        return this.onSourceError(tx, run, cp, err, progress(), ctx);
      }
    }
    await this.save(tx, run, { ...progress(), error: null });
    return this.next(tx, run.tenant_id, run, cp.seq!, client.waitMs() / 1000);
  }

  /** One request of the fetch: one page of a list (or of a licence's seats, or of the activity report). */
  private async fetchOne(
    tx: Tx,
    run: RunRow,
    client: SnipeItClient,
    type: FetchType,
    state: NonNullable<Checkpoint['fetch']>[string],
    c: Counts,
    cp: Checkpoint,
  ): Promise<void> {
    if (type === 'license_seats') {
      const licences = await this.stagedIds(tx, run, 'licenses');
      const index = state.index ?? 0;
      if (index >= licences.length) {
        state.done = true;
        return;
      }
      const licenseId = licences[index]!;
      const page = await client.page(
        `/licenses/${encodeURIComponent(licenseId)}/seats`,
        state.offset,
        'licence seats',
      );
      const inserted = await this.storeRecords(
        tx,
        run,
        'license_seats',
        page.rows.map((r, i) => ({
          id: `${licenseId}:${text(r, 'id') ?? state.offset + i}`,
          data: { ...r, license_id: licenseId },
        })),
        cp,
      );
      c.staged += inserted;
      if (
        page.rows.length < client.pageSize ||
        state.offset + page.rows.length >= page.total ||
        this.notAdvancing(type, c, page, inserted, client.pageSize)
      ) {
        c.source = (c.source ?? 0) + page.total;
        state.index = index + 1;
        state.offset = 0;
      } else state.offset += page.rows.length;
      return;
    }
    if (type === 'history') {
      const passes = ['checkout', 'checkin from'];
      const pass = state.pass ?? 0;
      if (pass >= passes.length) {
        state.done = true;
        return;
      }
      const page = await client.page('/reports/activity', state.offset, 'the activity report', {
        item_type: 'asset',
        action_type: passes[pass]!,
        order: 'asc',
      });
      const rows = page.rows.filter((r) => text(r, 'id'));
      const inserted = await this.storeRecords(
        tx,
        run,
        'history',
        rows.map((r) => ({ id: text(r, 'id')!, data: r })),
        cp,
      );
      c.staged += inserted;
      if (
        page.rows.length < client.pageSize ||
        state.offset + page.rows.length >= page.total ||
        this.notAdvancing(type, c, page, inserted, client.pageSize)
      ) {
        c.source = (c.source ?? 0) + page.total;
        state.pass = pass + 1;
        state.offset = 0;
      } else state.offset += page.rows.length;
      return;
    }
    const page = await client.page(ENDPOINT[type], state.offset, LABEL[type]);
    state.total = page.total;
    let inserted = 0;
    if (type === 'custom_fields') {
      // fieldsets with their fields: one staged record per field (by db column), with the fieldsets it is in
      const fields: Array<{ id: string; data: Obj }> = [];
      for (const fs of page.rows) {
        const list =
          isObj(fs.fields) && Array.isArray(fs.fields.rows) ? (fs.fields.rows as unknown[]) : [];
        for (const f of list) {
          if (!isObj(f)) continue;
          const col =
            text(f, 'db_column_name', 'db_column') ??
            (text(f, 'id') ? `field_${text(f, 'id')}` : undefined);
          if (!col) continue;
          fields.push({ id: col, data: { ...f, fieldset: text(fs, 'name') ?? null } });
        }
      }
      await this.storeRecords(tx, run, 'custom_fields', fields, cp);
      c.staged = (await this.stagedIds(tx, run, 'custom_fields')).length;
      c.source = c.staged;
    } else {
      const rows = page.rows.filter((r) => text(r, 'id'));
      inserted = await this.storeRecords(
        tx,
        run,
        type,
        rows.map((r) => {
          if (type !== 'licenses') return { id: text(r, 'id')!, data: r };
          // the product key never sits in the staged JSON: it is encrypted on its own (ED-66, ED-71)
          const key = text(r, 'product_key', 'serial');
          const data = { ...r };
          delete data.product_key;
          delete data.serial;
          return { id: text(r, 'id')!, data, ...(key ? { key } : {}) };
        }),
        cp,
      );
      c.staged += inserted;
      c.source = page.total;
    }
    if (
      page.rows.length < client.pageSize ||
      state.offset + page.rows.length >= page.total ||
      (type !== 'custom_fields' && this.notAdvancing(type, c, page, inserted, client.pageSize))
    )
      state.done = true;
    else state.offset += page.rows.length;
  }

  private async finishFetch(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    counts: CountsMap,
    client: SnipeItClient,
    ctx: TenantJobContext,
  ): Promise<void> {
    const totals: Record<string, number> = {};
    for (const [t, c] of Object.entries(counts)) totals[t] = c?.source ?? c?.staged ?? 0;
    const conn = run.connection_id
      ? await tx.integration_connection.findUnique({ where: { id: run.connection_id } })
      : null;
    await this.save(tx, run, {
      state: 'fetched',
      stage: null,
      fetched_at: new Date(),
      checkpoint: cp,
      counts,
      error: null,
      next_request_at: null,
      requests_made: { increment: client.requests },
      estimate: estimate(
        totals,
        conn?.rate_per_minute ?? 120,
        conn?.page_size ?? 500,
        true,
      ) as never,
    });
    await this.d.audit.write(tx, {
      action: 'snipeit_run.fetched',
      entityType: 'snipeit_run',
      entityId: run.id,
      meta: { snipeit_run_id: run.id, totals },
    });
    ctx.logger.info({ run_id: run.id, totals }, 'snipeit source read');
  }

  // ---------------------------------------------------------------------------------------- source

  /** The staged objects and the crosswalk, as the row builders read them. */
  async source(
    tx: Tx,
    run: RunRow,
    mode: Mode,
  ): Promise<Source & { keyOf(id: string): Promise<string | undefined> }> {
    const rows = await tx.$queryRaw<
      Array<{ object_type: string; external_id: string; data: Obj; has_key: boolean }>
    >`
      select object_type, external_id, data, key_secret is not null as has_key
        from app.snipeit_record where run_id = ${run.id}::uuid`;
    const records = new Map<string, Map<string, Obj>>();
    for (const r of rows) {
      let m = records.get(r.object_type);
      if (!m) records.set(r.object_type, (m = new Map()));
      m.set(r.external_id, r.data);
    }
    const xw = await this.crosswalkMap(tx, run);
    const statuses = await tx.status_label.findMany({
      where: { archived_at: null },
      select: { id: true, name: true, state_type: true, is_default: true },
    });
    const defs = await tx.custom_field_def.findMany({
      where: { archived_at: null },
      select: { id: true, key: true, data_type: true, options: true, category_id: true },
    });
    // where each key applies: organisation-wide, or the categories that have it (one key per asset)
    const scopes = new Map<string, { global: boolean; categories: Set<string> }>();
    for (const d of defs) {
      let sc = scopes.get(d.key);
      if (!sc) scopes.set(d.key, (sc = { global: false, categories: new Set() }));
      if (d.category_id === null) sc.global = true;
      else sc.categories.add(d.category_id);
    }
    const categories = await tx.category.findMany({
      where: { archived_at: null, kind: 'asset' },
      select: { id: true, name: true },
    });
    const categoryByName = new Map(categories.map((c) => [c.name.trim().toLowerCase(), c.id]));
    const customDefs = new Map(
      defs.map((d) => [
        d.key,
        {
          key: d.key,
          data_type: d.data_type,
          options: Array.isArray(d.options)
            ? (d.options as Array<{ value?: unknown }>).map((o) => String(o?.value ?? ''))
            : [],
        },
      ]),
    );
    const defById = new Map(defs.map((d) => [d.id, d.key]));
    const customRecords = records.get('custom_fields') ?? new Map<string, Obj>();
    return {
      records,
      mode,
      statuses,
      customDefs,
      crosswalk: (type, id) => xw.get(`${type}:${id}`),
      customKeyOf: (col) => {
        const mine = xw.get(`custom_fields:${col}`);
        if (mine) return defById.get(mine);
        const f = customRecords.get(col);
        const key = customKeyFrom(col, text(f, 'name'));
        return customDefs.has(key) ? key : undefined;
      },
      customScope: (key) => scopes.get(key),
      categoryOf: (id, name) =>
        (id ? xw.get(`categories:${id}`) : undefined) ??
        (name ? categoryByName.get(name.trim().toLowerCase()) : undefined),
      keyOf: async (id) => {
        const k = await tx.$queryRaw<Array<{ key_secret: Uint8Array | null }>>`
          select key_secret from app.snipeit_record
           where run_id = ${run.id}::uuid and object_type = 'licenses' and external_id = ${id}`;
        const ct = k[0]?.key_secret;
        if (!ct) return undefined;
        const plain = await this.d.secretBox.decrypt(
          new Uint8Array(ct),
          recordContext(run.tenant_id, run.id, id),
        );
        return Buffer.from(plain).toString('utf8');
      },
    };
  }

  private async crosswalkMap(tx: Tx, run: RunRow): Promise<Map<string, string>> {
    const rows = await tx.$queryRaw<
      Array<{ object_type: string; external_id: string; entity_id: string }>
    >`
      select object_type, external_id, entity_id from app.external_ref
       where source = 'snipeit' and source_key = ${run.source_key}`;
    return new Map(rows.map((r) => [`${r.object_type}:${r.external_id}`, r.entity_id]));
  }

  async remember(
    tx: Tx,
    run: RunRow,
    entries: Array<{ type: string; ext: string; entity: string; id: string }>,
  ): Promise<void> {
    if (entries.length === 0) return;
    const json = JSON.stringify(
      entries.map((e) => ({
        id: uuidv7(),
        t: e.type,
        x: e.ext.slice(0, 100),
        et: e.entity,
        eid: e.id,
      })),
    );
    await tx.$executeRaw`
      insert into app.external_ref (id, tenant_id, source, source_key, object_type, external_id, entity_type, entity_id, run_id, created_by)
      select v.id, ${run.tenant_id}::uuid, 'snipeit', ${run.source_key}, v.t, v.x, v.et, v.eid, ${run.id}::uuid, ${run.requested_by}::uuid
        from jsonb_to_recordset(${json}::jsonb) as v(id uuid, t text, x text, et text, eid uuid)
      on conflict (tenant_id, source, source_key, object_type, external_id)
      do update set entity_id = excluded.entity_id, entity_type = excluded.entity_type, run_id = excluded.run_id`;
  }

  // -------------------------------------------------------------------------------- child imports

  /** Creates a child import (source `snipeit`) holding the rows of a spec, ready for its dry run. */
  private async createChild(tx: Tx, run: RunRow, spec: ChildSpec): Promise<string> {
    const id = uuidv7();
    const host = new URL(run.base_url).host;
    await tx.import_job.create({
      data: {
        id,
        tenant_id: run.tenant_id,
        requested_by: run.requested_by,
        created_by: run.requested_by,
        source: 'snipeit',
        entity_type: spec.entity,
        state: 'analyzed',
        filename: `Snipe-IT ${LABEL[reportOf(spec.entity)]} (${host})`.slice(0, 255),
        parse: { format: 'snipeit' } as never,
        headers: spec.headers,
        mapping: spec.mapping as never,
        options: spec.options as never,
        value_map: spec.valueMap as never,
        rows_total: spec.rows.length,
        summary: { snipeit_run_id: run.id } as never,
      },
    });
    for (let i = 0; i < spec.rows.length; i += 2000) {
      const chunk = spec.rows.slice(i, i + 2000);
      await tx.import_row.createMany({
        data: chunk.map((r, j) => ({
          tenant_id: run.tenant_id,
          job_id: id,
          row_no: i + j + 1,
          line_no: i + j + 2,
          raw: r.raw,
        })),
      });
    }
    return id;
  }

  /** Starts the dry run (or, after one, the commit) of a child import, as the import API would. */
  private async startChild(
    tx: Tx,
    run: RunRow,
    id: string,
    phase: 'dry_running' | 'committing',
  ): Promise<void> {
    await tx.import_job.update({
      where: { id },
      data: {
        state: phase,
        cursor_row: 0,
        rows_processed: 0,
        ...(phase === 'dry_running'
          ? { plan_create: 0, plan_update: 0, plan_skip: 0, plan_error: 0, dry_run_digest: null }
          : {}),
        done_create: 0,
        done_update: 0,
        done_skip: 0,
        done_error: 0,
        started_at: new Date(),
        finished_at: null,
        cancel_requested: false,
        error: null,
      },
    });
    await this.d.jobs.enqueue(IMPORT_STEP_JOB, { tenantId: run.tenant_id, importId: id }, { tx });
  }

  /** The plan or result counters and the reasons of a finished child import, into the run's report. */
  private async childCounts(
    tx: Tx,
    id: string,
    c: Counts,
    phase: 'dry_run' | 'commit',
  ): Promise<void> {
    const job = await tx.import_job.findUnique({ where: { id } });
    if (!job) return;
    if (phase === 'dry_run') {
      c.plan = {
        create: job.plan_create,
        update: job.plan_update,
        skip: job.plan_skip,
        error: job.plan_error,
      };
    } else {
      c.result = {
        created: job.done_create,
        updated: job.done_update,
        skipped: job.done_skip,
        error: job.done_error,
      };
    }
    // The reasons of this phase were reset when the stage started; the ones written since (the build's: a value
    // that does not fit its type, a custom field added to a category ...) stay. They were dropped here before
    // (M5 run 2026-12-09: the report showed no reason for a value left out).
    const col = phase === 'dry_run' ? 'errors' : 'result_errors';
    const errors = await tx.$queryRaw<Array<{ code: string; message: string; n: number }>>`
      select coalesce(e->>'code', 'error') as code, min(e->>'message') as message, count(*)::int as n
        from app.import_row r, jsonb_array_elements(case when ${col} = 'errors' then r.errors else r.result_errors end) e
       where r.job_id = ${id}::uuid and (case when ${col} = 'errors' then r.plan = 'error' else r.result = 'error' end)
       group by 1 order by 3 desc limit 30`;
    const skips = await tx.$queryRaw<Array<{ code: string; message: string; n: number }>>`
      select coalesce(warnings->-1->>'code', 'skipped') as code, min(warnings->-1->>'message') as message, count(*)::int as n
        from app.import_row
       where job_id = ${id}::uuid and (case when ${phase} = 'dry_run' then plan = 'skip' else result = 'skipped' end)
       group by 1 order by 3 desc limit 30`;
    for (const r of [...errors, ...skips])
      c.reasons.push({ phase, code: r.code, message: (r.message ?? '').slice(0, 300), n: r.n });
    if (job.state === 'failed' && job.error)
      c.reasons.push({ phase, code: 'import-failed', message: job.error.slice(0, 300), n: 1 });
  }

  private async buildSpec(tx: Tx, run: RunRow, stage: string, mode: Mode): Promise<ChildSpec> {
    const s = await this.source(tx, run, mode);
    switch (stage) {
      case 'locations':
        return buildLocations(s);
      case 'users':
        return buildPeople(s);
      case 'assets':
        return buildAssets(s);
      case 'licenses': {
        const keys = new Map<string, string>();
        for (const id of s.records.get('licenses')?.keys() ?? []) {
          const k = await s.keyOf(id);
          if (k) keys.set(id, k);
        }
        return buildLicenses(s, (id) => keys.get(id));
      }
      default:
        return buildSeats(s);
    }
  }

  private addBuildReasons(c: Counts, spec: ChildSpec, phase: 'dry_run' | 'commit'): void {
    const by = new Map<string, { message: string; n: number }>();
    for (const r of spec.reasons) {
      const hit = by.get(r.code);
      if (hit) hit.n++;
      else by.set(r.code, { message: r.message, n: 1 });
    }
    for (const [code, v] of by) c.reasons.push({ phase, code, message: v.message, n: v.n });
  }

  // ---------------------------------------------------------------------------------------- dry run

  private async dryRunStep(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    ctx: TenantJobContext,
  ): Promise<void> {
    const counts = this.counts(run);
    const children = { ...((run.child_jobs ?? {}) as Record<string, string>) };
    const stages = commitStages(run).filter((s) => s in CHILD_STAGE);
    if (!cp.dry) {
      // first step: the old preview imports are closed, the direct stages planned, the child imports built
      await this.closeChildren(tx, run, Object.values(children));
      for (const k of Object.keys(children)) delete children[k];
      const s = await this.source(tx, run, 'preview');
      for (const stage of commitStages(run).filter((x) => !(x in CHILD_STAGE))) {
        const c = (counts[stage as ReportType] ??= emptyCounts());
        c.reasons = c.reasons.filter((r) => r.phase === 'fetch');
        c.plan = { create: 0, update: 0, skip: 0, error: 0 };
        await this.planDirect(tx, run, stage, s, c);
      }
      for (const stage of stages) {
        const c = (counts[stage as ReportType] ??= emptyCounts());
        c.reasons = c.reasons.filter((r) => r.phase === 'fetch');
        const spec = await this.buildSpec(tx, run, stage, 'preview');
        this.addBuildReasons(c, spec, 'dry_run');
        if (stage === 'license_seats') {
          const { free } = seatCounts(s);
          if (free > 0)
            c.reasons.push({
              phase: 'dry_run',
              code: 'free-seat',
              message: "Free seats are not records here: they are counted in the licence's seats.",
              n: free,
            });
        }
        if (spec.rows.length > 0) children[stage] = await this.createChild(tx, run, spec);
      }
      cp.dry = { order: stages.filter((st) => children[st]), idx: 0 };
      if (cp.dry.order.length > 0)
        await this.startChild(tx, run, children[cp.dry.order[0]!]!, 'dry_running');
      await this.save(tx, run, {
        checkpoint: cp,
        counts,
        child_jobs: children,
        stage: cp.dry.order[0] ?? null,
      });
      return this.next(tx, run.tenant_id, run, cp.seq!, cp.dry.order.length > 0 ? 1 : 0);
    }
    const dry = cp.dry;
    while (dry.idx < dry.order.length) {
      const stage = dry.order[dry.idx]!;
      const job = await tx.import_job.findUnique({
        where: { id: children[stage]! },
        select: { state: true },
      });
      if (job && ['dry_running', 'analyzing'].includes(job.state)) {
        await this.save(tx, run, { checkpoint: cp, stage });
        return this.next(tx, run.tenant_id, run, cp.seq!, 2);
      }
      await this.childCounts(
        tx,
        children[stage]!,
        (counts[stage as ReportType] ??= emptyCounts()),
        'dry_run',
      );
      dry.idx++;
      if (dry.idx < dry.order.length) {
        const nextStage = dry.order[dry.idx]!;
        await this.startChild(tx, run, children[nextStage]!, 'dry_running');
        await this.save(tx, run, { checkpoint: cp, counts, stage: nextStage });
        return this.next(tx, run.tenant_id, run, cp.seq!, 2);
      }
    }
    // done: the digest covers every child import's reviewed dry run and the plan of the direct stages
    const digests = await tx.import_job.findMany({
      where: { id: { in: Object.values(children) } },
      select: { id: true, dry_run_digest: true },
    });
    const digest = sha(
      JSON.stringify({
        children: digests.map((d) => [d.id, d.dry_run_digest]).sort(),
        plan: Object.entries(counts).map(([k, c]) => [k, c?.plan]),
        objects: run.objects,
        history: run.include_history,
        files: run.include_files,
      }),
    );
    delete cp.dry;
    await this.save(tx, run, {
      state: 'dry_run_done',
      stage: null,
      checkpoint: cp,
      counts,
      dry_run_digest: digest,
      dry_run_at: new Date(),
      error: null,
    });
    await this.d.audit.write(tx, {
      action: 'snipeit_run.dry_run_completed',
      entityType: 'snipeit_run',
      entityId: run.id,
      meta: { snipeit_run_id: run.id },
    });
    ctx.logger.info({ run_id: run.id }, 'snipeit dry run complete');
  }

  // ----------------------------------------------------------------------------------------- commit

  private async commitStep(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    ctx: TenantJobContext,
  ): Promise<void> {
    const counts = this.counts(run);
    cp.commit ??= { stages: commitStages(run), idx: 0, offset: 0 };
    const cm = cp.commit;
    const children = { ...((run.child_jobs ?? {}) as Record<string, string>) };
    if (cm.idx >= cm.stages.length) {
      delete cp.commit;
      await this.save(tx, run, { counts, child_jobs: children });
      return this.end(tx, { ...run, child_jobs: children }, cp, 'completed', ctx);
    }
    const stage = cm.stages[cm.idx]!;
    const c = (counts[stage as ReportType] ??= emptyCounts());
    const advance = async (afterSeconds = 0) => {
      cm.idx++;
      cm.offset = 0;
      delete cm.sub;
      delete cm.child;
      await this.save(tx, run, {
        checkpoint: cp,
        counts,
        child_jobs: children,
        stage,
        error: null,
        next_request_at: null,
      });
      return this.next(tx, run.tenant_id, run, cp.seq!, afterSeconds);
    };

    if (stage in CHILD_STAGE) {
      if (!cm.sub) {
        c.reasons = c.reasons.filter((r) => r.phase !== 'commit');
        if (stage === 'assets') await this.addCategoryFields(tx, run, c);
        const spec = await this.buildSpec(tx, run, stage, 'commit');
        this.addBuildReasons(c, spec, 'commit');
        if (spec.rows.length === 0) return advance();
        const id = await this.createChild(tx, run, spec);
        children[`${stage}:commit`] = id;
        cm.child = id;
        cm.sub = 'dry';
        await this.startChild(tx, run, id, 'dry_running');
        await this.save(tx, run, { checkpoint: cp, counts, child_jobs: children, stage });
        return this.next(tx, run.tenant_id, run, cp.seq!, 1);
      }
      const job = await tx.import_job.findUnique({ where: { id: cm.child! } });
      if (!job) return advance();
      if (['dry_running', 'committing', 'analyzing'].includes(job.state)) {
        await this.save(tx, run, { checkpoint: cp, stage });
        return this.next(tx, run.tenant_id, run, cp.seq!, 2);
      }
      if (cm.sub === 'dry' && job.state === 'dry_run_done') {
        cm.sub = 'commit';
        await this.startChild(tx, run, job.id, 'committing');
        await this.save(tx, run, { checkpoint: cp, stage });
        return this.next(tx, run.tenant_id, run, cp.seq!, 2);
      }
      // committed (or failed / cancelled): the crosswalk learns what each row became
      await this.childCounts(tx, job.id, c, 'commit');
      await this.harvest(tx, run, stage, job.id);
      if (stage === 'licenses')
        await this.blankKeys(tx, { child_jobs: { license: job.id } as never });
      return advance();
    }

    if (stage === 'files') return this.filesStep(tx, run, cp, c, counts, children, advance, ctx);

    // a direct stage: a batch of staged records per step
    const s = await this.source(tx, run, 'commit');
    const type = stage === 'history' ? 'history' : stage;
    const ids = [...(s.records.get(type)?.keys() ?? [])].sort(
      (a, b) => Number(a) - Number(b) || a.localeCompare(b),
    );
    if (cm.offset === 0) {
      c.result = { created: 0, updated: 0, skipped: 0, error: 0 };
      c.reasons = c.reasons.filter((r) => r.phase !== 'commit');
    }
    const batch = ids.slice(cm.offset, cm.offset + DIRECT_BATCH);
    const learned: Array<{ type: string; ext: string; entity: string; id: string }> = [];
    for (const id of batch) {
      const rec = s.records.get(type)!.get(id)!;
      const out = await this.applyDirect(tx, run, stage as DirectStage | 'history', id, rec, s);
      const key =
        out.result === 'created'
          ? 'created'
          : out.result === 'skipped'
            ? 'skipped'
            : out.result === 'updated'
              ? 'updated'
              : 'error';
      c.result[key]++;
      if (out.reason) bump(c, 'commit', out.reason.code, out.reason.message);
      if (out.id) {
        learned.push({ type: stage, ext: id, entity: out.entity!, id: out.id });
        s.crosswalk = ((orig) => (t: string, x: string) =>
          t === stage && x === id ? out.id : orig(t, x))(s.crosswalk);
      }
    }
    await this.remember(tx, run, learned);
    cm.offset += batch.length;
    if (cm.offset >= ids.length) return advance();
    await this.save(tx, run, { checkpoint: cp, counts, stage });
    return this.next(tx, run.tenant_id, run, cp.seq!);
  }

  /**
   * ED-71, amendment 2026-12-09: a Snipe-IT custom field whose key is already a field of other categories only (so it
   * could not become an organisation-wide field) is added to each category of the imported assets that has a value
   * for it: same key, name, type, options and checks as the field that exists, so the value is kept and reads the
   * same everywhere. The field that exists is left as it is. Runs before the assets are built (the categories exist).
   */
  private async addCategoryFields(tx: Tx, run: RunRow, c: Counts): Promise<void> {
    const s = await this.source(tx, run, 'commit');
    const auth = this.auth(run);
    for (const [key, categoryIds] of categoryFieldsToAdd(s)) {
      const like = await tx.custom_field_def.findFirst({
        where: { key, archived_at: null },
        orderBy: { created_at: 'asc' },
      });
      if (!like) continue;
      for (const categoryId of categoryIds) {
        const out = await this.inRow(tx, () =>
          this.d.customFields.create(auth, {
            category_id: categoryId,
            key,
            label: like.label,
            data_type: like.data_type,
            ...(like.options !== null ? { options: like.options } : {}),
            ...(like.validation !== null ? { validation: like.validation } : {}),
            ...(like.help_text ? { help_text: like.help_text } : {}),
            show_in_list: like.show_in_list,
          } as never),
        );
        if (out.ok)
          bump(
            c,
            'commit',
            'custom-field-added',
            'A custom field that existed only in other categories was added to the category of the assets with a value (same key, name and type).',
          );
        else if (out.error instanceof ApiProblem)
          bump(
            c,
            'commit',
            'custom-field-not-added',
            `The custom field ${key} could not be added to a category: ${out.error.detail ?? out.error.message}`,
          );
        else throw out.error;
      }
    }
  }

  /** What each row of a committed child import became, into the crosswalk. */
  private async harvest(tx: Tx, run: RunRow, stage: string, jobId: string): Promise<void> {
    const entity = CHILD_STAGE[stage]!;
    const rows = await tx.$queryRaw<Array<{ ext: string; id: string | null; dup: string | null }>>`
      select r.raw->>0 as ext, coalesce(r.created_id, r.entity_id) as id,
             (select coalesce(d.created_id, d.entity_id) from app.import_row d
               where d.job_id = r.job_id and d.row_no = r.dup_of)::text as dup
        from app.import_row r where r.job_id = ${jobId}::uuid and r.result in ('created', 'updated', 'skipped')`;
    await this.remember(
      tx,
      run,
      rows
        .map((r) => ({ type: stage, ext: r.ext, entity, id: r.id ?? r.dup ?? '' }))
        .filter((r) => r.id !== '' && r.ext),
    );
  }

  // --------------------------------------------------------------------------- direct stages: plan

  private async planDirect(
    tx: Tx,
    run: RunRow,
    stage: string,
    s: Source,
    c: Counts,
  ): Promise<void> {
    const type = stage === 'files' ? 'assets' : stage;
    const recs = s.records.get(type) ?? new Map<string, Obj>();
    if (stage === 'files') {
      // listed per asset at commit time; the estimate says how long
      c.plan.create = 0;
      return;
    }
    for (const [id, rec] of recs) {
      const verdict = await this.planOne(tx, stage, id, rec, s);
      c.plan[verdict.plan]++;
      if (verdict.reason) bump(c, 'dry_run', verdict.reason.code, verdict.reason.message);
    }
    void run;
  }

  private async planOne(
    tx: Tx,
    stage: string,
    id: string,
    rec: Obj,
    s: Source,
  ): Promise<{
    plan: 'create' | 'update' | 'skip' | 'error';
    reason?: { code: string; message: string };
  }> {
    if (s.crosswalk(stage, id))
      return {
        plan: 'skip',
        reason: { code: 'exists', message: 'Imported by an earlier run; left unchanged.' },
      };
    const name = text(rec, 'name');
    switch (stage) {
      case 'companies':
        return { plan: 'skip', reason: COMPANY_REASON };
      case 'custom_fields': {
        if (
          rec.field_encrypted === true ||
          rec.field_encrypted === 1 ||
          rec.field_encrypted === '1'
        )
          return { plan: 'skip', reason: ENCRYPTED_REASON };
        const key = customKeyFrom(id, name);
        if (!s.customDefs.has(key)) return { plan: 'create' };
        return s.customScope(key)?.global
          ? {
              plan: 'skip',
              reason: {
                code: 'exists',
                message: 'A custom field with this key exists; its values go there.',
              },
            }
          : {
              plan: 'skip',
              reason: {
                code: 'exists-in-categories',
                message:
                  'A custom field with this key exists in some categories; the import adds it to the categories of the assets that have a value.',
              },
            };
      }
      case 'status_labels':
        return s.statuses.some((x) => normKey(x.name) === normKey(name))
          ? {
              plan: 'skip',
              reason: {
                code: 'exists',
                message: 'A status label of this name exists; it is used.',
              },
            }
          : { plan: 'create' };
      case 'suppliers':
      case 'manufacturers':
      case 'departments': {
        if (!name) return { plan: 'error', reason: NO_NAME };
        const table =
          stage === 'suppliers'
            ? 'vendor'
            : stage === 'manufacturers'
              ? 'manufacturer'
              : 'department';
        const hit = await this.byName(tx, table, name);
        return hit
          ? {
              plan: 'skip',
              reason: { code: 'exists', message: 'One of this name exists; it is used.' },
            }
          : { plan: 'create' };
      }
      case 'categories': {
        if (!name) return { plan: 'error', reason: NO_NAME };
        const kind = categoryKind(rec);
        const hit = await tx.category.findFirst({
          where: { archived_at: null, kind, name: { equals: name, mode: 'insensitive' } },
          select: { id: true },
        });
        return hit
          ? {
              plan: 'skip',
              reason: {
                code: 'exists',
                message: 'A category of this name and kind exists; it is used.',
              },
            }
          : { plan: 'create' };
      }
      case 'models': {
        if (!name) return { plan: 'error', reason: NO_NAME };
        const cat = ref(rec, 'category');
        if (!cat)
          return {
            plan: 'error',
            reason: { code: 'no-category', message: 'A model without a category.' },
          };
        return { plan: 'create' };
      }
      case 'accessories':
      case 'consumables':
        return name ? { plan: 'create' } : { plan: 'error', reason: NO_NAME };
      case 'maintenances': {
        const asset = ref(rec, 'asset');
        if (!asset)
          return {
            plan: 'error',
            reason: { code: 'no-asset', message: 'A maintenance without an asset.' },
          };
        if (!s.records.get('assets')?.has(asset.id) && !s.crosswalk('assets', asset.id))
          return {
            plan: 'skip',
            reason: {
              code: 'asset-not-imported',
              message: 'Its asset is not among the imported assets.',
            },
          };
        return { plan: 'create' };
      }
      case 'history': {
        const action = text(rec, 'action_type') ?? '';
        if (!/^check(out|in)/i.test(action))
          return {
            plan: 'skip',
            reason: { code: 'not-custody', message: 'Not a check-out or check-in.' },
          };
        const item = ref(rec, 'item');
        if (!item || (!s.records.get('assets')?.has(item.id) && !s.crosswalk('assets', item.id)))
          return {
            plan: 'skip',
            reason: {
              code: 'asset-not-imported',
              message: 'Its asset is not among the imported assets.',
            },
          };
        return { plan: 'create' };
      }
      default:
        return { plan: 'skip' };
    }
  }

  private async byName(
    tx: Tx,
    table: 'vendor' | 'manufacturer' | 'department',
    name: string,
  ): Promise<string | null> {
    const where = {
      archived_at: null,
      name: { equals: name.trim(), mode: 'insensitive' as const },
    };
    const hit =
      table === 'vendor'
        ? await tx.vendor.findFirst({ where, select: { id: true } })
        : table === 'manufacturer'
          ? await tx.manufacturer.findFirst({ where, select: { id: true } })
          : await tx.department.findFirst({ where, select: { id: true } });
    return hit?.id ?? null;
  }

  // -------------------------------------------------------------------------- direct stages: apply

  private async inRow<T>(
    tx: Tx,
    fn: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    await tx.$executeRaw`savepoint snipeit_row`;
    try {
      const value = await fn();
      await tx.$executeRaw`release savepoint snipeit_row`;
      return { ok: true, value };
    } catch (error) {
      await tx.$executeRaw`rollback to savepoint snipeit_row`;
      await tx.$executeRaw`release savepoint snipeit_row`;
      return { ok: false, error };
    }
  }

  private async applyDirect(
    tx: Tx,
    run: RunRow,
    stage: DirectStage | 'history',
    id: string,
    rec: Obj,
    s: Source,
  ): Promise<{
    result: 'created' | 'updated' | 'skipped' | 'error';
    id?: string;
    entity?: string;
    reason?: { code: string; message: string };
  }> {
    const verdict = await this.planOne(tx, stage, id, rec, s);
    const existing = s.crosswalk(stage, id);
    if (verdict.plan === 'error') return { result: 'error', reason: verdict.reason! };
    if (
      verdict.plan === 'skip' &&
      stage !== 'custom_fields' &&
      stage !== 'status_labels' &&
      !['suppliers', 'manufacturers', 'departments', 'categories'].includes(stage)
    )
      return { result: 'skipped', ...(verdict.reason ? { reason: verdict.reason } : {}) };
    if (existing)
      return {
        result: 'skipped',
        reason: { code: 'exists', message: 'Imported by an earlier run; left unchanged.' },
      };
    const auth = this.auth(run);
    const out = await this.inRow(tx, () => this.createDirect(tx, run, auth, stage, id, rec, s));
    if (out.ok) return out.value;
    if (out.error instanceof ApiProblem)
      return {
        result: 'error',
        reason: {
          code: out.error.code ?? 'invalid',
          message: (out.error.detail ?? out.error.message).slice(0, 300),
        },
      };
    throw out.error;
  }

  private async createDirect(
    tx: Tx,
    run: RunRow,
    auth: AuthContext,
    stage: DirectStage | 'history',
    id: string,
    rec: Obj,
    s: Source,
  ): Promise<{
    result: 'created' | 'skipped' | 'error';
    id?: string;
    entity?: string;
    reason?: { code: string; message: string };
  }> {
    const name = (text(rec, 'name') ?? '').slice(0, 200);
    const made = (entity: string, newId: string) => ({
      result: 'created' as const,
      id: newId,
      entity,
    });
    const found = (entity: string, oldId: string) => ({
      result: 'skipped' as const,
      id: oldId,
      entity,
      reason: { code: 'exists', message: 'One of this name exists; it is used.' },
    });
    switch (stage) {
      case 'custom_fields': {
        if (
          rec.field_encrypted === true ||
          rec.field_encrypted === 1 ||
          rec.field_encrypted === '1'
        )
          return { result: 'skipped', reason: ENCRYPTED_REASON };
        const key = customKeyFrom(id, name);
        const hit = await tx.custom_field_def.findFirst({
          where: { key, archived_at: null },
          select: { id: true },
        });
        if (hit) return found('custom_field_def', hit.id);
        const t = customTypeOf(rec);
        const res = await this.d.customFields.create(auth, {
          key,
          label: (name || key).slice(0, 100),
          data_type: t.data_type,
          ...(t.data_type === 'select' ? { options: t.options.map((v) => ({ value: v })) } : {}),
          help_text: `From Snipe-IT (${id})`.slice(0, 200),
          show_in_list: false,
        } as never);
        return made('custom_field_def', res.data.id as string);
      }
      case 'status_labels': {
        const hit = s.statuses.find((x) => normKey(x.name) === normKey(name));
        if (hit) return found('status_label', hit.id);
        const type = text(rec, 'type', 'status_type') ?? 'deployable';
        const color = text(rec, 'color');
        const res = await this.d.statusLabels.create(auth, {
          name: (name || `Status ${id}`).slice(0, 100),
          state_type: ['deployable', 'pending', 'undeployable', 'archived'].includes(type)
            ? type
            : 'deployable',
          ...(color && /^#[0-9a-fA-F]{6}$/.test(color) ? { color: color.toLowerCase() } : {}),
        } as never);
        s.statuses.push({ id: res.data.id as string, name, state_type: type, is_default: false });
        return made('status_label', res.data.id as string);
      }
      case 'suppliers': {
        const hit = await this.byName(tx, 'vendor', name);
        if (hit) return found('vendor', hit);
        const email = text(rec, 'email');
        const url = text(rec, 'url');
        const address = [
          text(rec, 'address'),
          text(rec, 'address2'),
          text(rec, 'city'),
          text(rec, 'state'),
          text(rec, 'zip'),
          text(rec, 'country'),
        ]
          .filter(Boolean)
          .join(', ');
        const full = {
          name,
          ...(text(rec, 'contact') ? { contact_name: text(rec, 'contact')!.slice(0, 200) } : {}),
          ...(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { contact_email: email } : {}),
          ...(text(rec, 'phone') ? { phone: text(rec, 'phone')!.slice(0, 50) } : {}),
          ...(url && /^https?:\/\//i.test(url) ? { url } : {}),
          ...(address ? { address: address.slice(0, 1000) } : {}),
          ...(text(rec, 'notes') ? { notes: text(rec, 'notes')!.slice(0, 5000) } : {}),
        };
        const res = await this.withFallback(
          tx,
          () => this.d.vendors.create(auth, full as never),
          () => this.d.vendors.create(auth, { name } as never),
        );
        return made('vendor', res.data.id as string);
      }
      case 'manufacturers': {
        const hit = await this.byName(tx, 'manufacturer', name);
        if (hit) return found('manufacturer', hit);
        const url = text(rec, 'url');
        const supportUrl = text(rec, 'support_url');
        const email = text(rec, 'support_email');
        const full = {
          name,
          ...(url && /^https?:\/\//i.test(url) ? { url } : {}),
          ...(supportUrl && /^https?:\/\//i.test(supportUrl) ? { support_url: supportUrl } : {}),
          ...(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? { support_email: email } : {}),
          ...(text(rec, 'support_phone')
            ? { support_phone: text(rec, 'support_phone')!.slice(0, 50) }
            : {}),
        };
        const res = await this.withFallback(
          tx,
          () => this.d.manufacturers.create(auth, full as never),
          () => this.d.manufacturers.create(auth, { name } as never),
        );
        return made('manufacturer', res.data.id as string);
      }
      case 'departments': {
        const hit = await this.byName(tx, 'department', name);
        if (hit) return found('department', hit);
        const res = await this.d.departments.create(auth, { name } as never, {
          snipeit_run_id: run.id,
        });
        return made('department', res.data.id as string);
      }
      case 'categories': {
        const kind = categoryKind(rec);
        const hit = await tx.category.findFirst({
          where: { archived_at: null, kind, name: { equals: name, mode: 'insensitive' } },
          select: { id: true },
        });
        if (hit) return found('category', hit.id);
        const res = await this.d.categories.create(auth, {
          name: name.slice(0, 100),
          kind,
        } as never);
        return made('category', res.data.id as string);
      }
      case 'models': {
        const cat = ref(rec, 'category');
        const categoryId = cat ? s.crosswalk('categories', cat.id) : undefined;
        if (!categoryId)
          return {
            result: 'error',
            reason: { code: 'category-missing', message: 'Its category was not imported.' },
          };
        const catRow = await tx.category.findUnique({
          where: { id: categoryId },
          select: { kind: true },
        });
        if (catRow?.kind !== 'asset')
          return {
            result: 'skipped',
            reason: {
              code: 'not-asset-category',
              message: 'Its category is not an asset category.',
            },
          };
        const man = ref(rec, 'manufacturer');
        const manufacturerId = man ? (s.crosswalk('manufacturers', man.id) ?? null) : null;
        const modelNumber = text(rec, 'model_number')?.slice(0, 200) ?? null;
        const hit = await tx.$queryRaw<Array<{ id: string }>>`
          select id from app.asset_model where archived_at is null and lower(name) = lower(${name})
             and manufacturer_id is not distinct from ${manufacturerId}::uuid and model_number is not distinct from ${modelNumber}
             and category_id = ${categoryId}::uuid limit 1`;
        if (hit[0]) return found('asset_model', hit[0].id);
        const res = await this.d.models.create(auth, {
          category_id: categoryId,
          manufacturer_id: manufacturerId,
          name,
          ...(modelNumber ? { model_number: modelNumber } : {}),
          ...(text(rec, 'notes') ? { notes: text(rec, 'notes')!.slice(0, 5000) } : {}),
        } as never);
        return made('asset_model', res.data.id as string);
      }
      case 'accessories':
      case 'consumables': {
        const kind = stage === 'accessories' ? 'accessory' : 'consumable';
        const categoryId = await this.stockCategory(tx, auth, ref(rec, 'category'), kind, s);
        const man = ref(rec, 'manufacturer');
        const sup = ref(rec, 'supplier');
        const loc = ref(rec, 'location');
        const minor = minorUnits(rec, 'purchase_cost');
        const currency =
          (await tx.tenant.findFirst({ select: { base_currency: true } }))?.base_currency ?? 'USD';
        const common = {
          category_id: categoryId,
          name,
          ...(man && s.crosswalk('manufacturers', man.id)
            ? { manufacturer_id: s.crosswalk('manufacturers', man.id) }
            : {}),
          ...(sup && s.crosswalk('suppliers', sup.id)
            ? { vendor_id: s.crosswalk('suppliers', sup.id) }
            : {}),
          ...(loc && s.crosswalk('locations', loc.id)
            ? { location_id: s.crosswalk('locations', loc.id) }
            : {}),
          ...(text(rec, 'model_number')
            ? { model_number: text(rec, 'model_number')!.slice(0, 200) }
            : {}),
          ...(text(rec, 'notes') ? { notes: text(rec, 'notes')!.slice(0, 10000) } : {}),
        };
        if (kind === 'accessory') {
          const res = await this.d.accessories.create(auth, {
            ...common,
            qty_total: Math.max(0, Math.trunc(num(rec, 'qty') ?? 0)),
            ...(num(rec, 'min_qty', 'min_amt') !== undefined
              ? { min_qty: Math.max(0, Math.trunc(num(rec, 'min_qty', 'min_amt')!)) }
              : {}),
            ...(day(rec, 'purchase_date') ? { purchase_date: day(rec, 'purchase_date') } : {}),
            ...(minor !== undefined ? { purchase_cost: { amount_minor: minor, currency } } : {}),
          } as never);
          return made('accessory', res.data.id as string);
        }
        const res = await this.d.consumables.create(auth, {
          ...common,
          initial_qty: Math.max(0, Math.trunc(num(rec, 'remaining', 'remaining_qty', 'qty') ?? 0)),
          ...(num(rec, 'min_amt', 'min_qty') !== undefined
            ? { min_qty: Math.max(0, Math.trunc(num(rec, 'min_amt', 'min_qty')!)) }
            : {}),
          ...(minor !== undefined ? { unit_cost: { amount_minor: minor, currency } } : {}),
        } as never);
        return made('consumable', res.data.id as string);
      }
      case 'maintenances':
        return this.importMaintenance(tx, run, id, rec, s);
      case 'history':
        return this.importHistory(tx, run, id, rec, s);
      default:
        return { result: 'skipped', reason: COMPANY_REASON };
    }
  }

  private async withFallback<T>(
    tx: Tx,
    full: () => Promise<T>,
    plain: () => Promise<T>,
  ): Promise<T> {
    const first = await this.inInner(tx, full);
    if (first.ok) return first.value;
    if (first.error instanceof ApiProblem && first.error.code !== 'conflict') return plain();
    throw first.error;
  }

  private async inInner<T>(
    tx: Tx,
    fn: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
    await tx.$executeRaw`savepoint snipeit_inner`;
    try {
      const value = await fn();
      await tx.$executeRaw`release savepoint snipeit_inner`;
      return { ok: true, value };
    } catch (error) {
      await tx.$executeRaw`rollback to savepoint snipeit_inner`;
      await tx.$executeRaw`release savepoint snipeit_inner`;
      return { ok: false, error };
    }
  }

  /** The category of an accessory or consumable: the imported one when it has the right kind, else "Accessories" / "Consumables". */
  private async stockCategory(
    tx: Tx,
    auth: AuthContext,
    cat: { id: string; name: string | undefined } | undefined,
    kind: 'accessory' | 'consumable',
    s: Source,
  ): Promise<string> {
    const mine = cat ? s.crosswalk('categories', cat.id) : undefined;
    if (mine) {
      const row = await tx.category.findUnique({ where: { id: mine }, select: { kind: true } });
      if (row?.kind === kind) return mine;
    }
    const name = cat?.name ?? (kind === 'accessory' ? 'Accessories' : 'Consumables');
    const hit = await tx.category.findFirst({
      where: { archived_at: null, kind, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (hit) return hit.id;
    const res = await this.d.categories.create(auth, { name: name.slice(0, 100), kind } as never);
    return res.data.id as string;
  }

  /** A Snipe-IT maintenance -> a repair record of the asset (historical: no status change of the asset). */
  private async importMaintenance(tx: Tx, run: RunRow, id: string, rec: Obj, s: Source) {
    const asset = ref(rec, 'asset');
    const assetId = asset ? s.crosswalk('assets', asset.id) : undefined;
    if (!assetId)
      return {
        result: 'skipped' as const,
        reason: {
          code: 'asset-not-imported',
          message: 'Its asset is not among the imported assets.',
        },
      };
    const typeName = (
      text(
        isObj(rec.maintenance_type_details) ? rec.maintenance_type_details : undefined,
        'name',
      ) ??
      text(rec, 'asset_maintenance_type', 'maintenance_type') ??
      ''
    ).toLowerCase();
    const kind = typeName.includes('repair')
      ? 'repair'
      : typeName.includes('upgrade')
        ? 'upgrade'
        : /inspect|calibrat|pat|test|audit/.test(typeName)
          ? 'inspection'
          : 'maintenance';
    const started = instant(rec, 'start_date');
    const completed = instant(rec, 'completion_date');
    const startAt = started ? new Date(started) : new Date();
    const doneAt = completed ? new Date(completed) : null;
    const minor = minorUnits(rec, 'cost');
    const currency =
      (await tx.tenant.findFirst({ select: { base_currency: true } }))?.base_currency ?? 'USD';
    const sup = ref(rec, 'supplier');
    const vendorId = sup ? (s.crosswalk('suppliers', sup.id) ?? null) : null;
    const newId = uuidv7();
    const title = (text(rec, 'title') ?? typeName ?? 'Maintenance').slice(0, 200) || 'Maintenance';
    await tx.maintenance_record.create({
      data: {
        id: newId,
        tenant_id: run.tenant_id,
        asset_id: assetId,
        kind,
        status: doneAt ? 'completed' : 'open',
        title,
        description: text(rec, 'notes')?.slice(0, 10000) ?? null,
        reported_at: startAt,
        started_at: startAt,
        completed_at: doneAt && doneAt >= startAt ? doneAt : doneAt ? startAt : null,
        vendor_id: vendorId,
        cost_minor: minor !== undefined ? BigInt(minor) : null,
        currency: minor !== undefined ? currency : null,
        ticket_ref: `snipeit:${id}`,
        created_by: run.requested_by,
        updated_by: run.requested_by,
      },
    });
    await this.d.audit.write(tx, {
      action: 'maintenance_record.created',
      entityType: 'maintenance_record',
      entityId: newId,
      after: { asset_id: assetId, kind, title, status: doneAt ? 'completed' : 'open' },
      meta: { snipeit_run_id: run.id, source: 'snipeit' },
    });
    return { result: 'created' as const, id: newId, entity: 'maintenance_record' };
  }

  /** A check-out or check-in of the activity report -> an event of the asset's timeline, at its own time. */
  private async importHistory(tx: Tx, run: RunRow, id: string, rec: Obj, s: Source) {
    const item = ref(rec, 'item');
    const assetId = item ? s.crosswalk('assets', item.id) : undefined;
    if (!assetId)
      return {
        result: 'skipped' as const,
        reason: {
          code: 'asset-not-imported',
          message: 'Its asset is not among the imported assets.',
        },
      };
    const action = (text(rec, 'action_type') ?? '').toLowerCase();
    const out = action.startsWith('checkout');
    const at = instant(rec, 'created_at') ?? instant(rec, 'action_date');
    const when = at ? new Date(at) : new Date();
    const target = isObj(rec.target) ? rec.target : undefined;
    const targetName = text(target, 'name');
    const targetType = (text(target, 'type') ?? '').toLowerCase();
    const summary =
      `${out ? 'Checked out' : 'Checked in'}${targetName ? `${out ? ' to' : ' from'} ${targetName}` : ''} (Snipe-IT)`.slice(
        0,
        500,
      );
    const newId = uuidv7();
    await tx.$executeRaw`
      insert into app.asset_history (id, tenant_id, asset_id, at, event_type, actor_type, actor_id, summary, payload, request_id)
      values (${newId}::uuid, ${run.tenant_id}::uuid, ${assetId}::uuid, ${when}::timestamptz,
              ${out ? 'checked_out' : 'checked_in'}, 'integration', null, ${summary},
              ${JSON.stringify({ source: 'snipeit', snipeit_log_id: id, target: targetName ?? null, target_type: targetType || null, note: text(rec, 'note')?.slice(0, 500) ?? null, by: text(isObj(rec.admin) ? rec.admin : undefined, 'name') ?? null })}::jsonb,
              ${`snipeit:${run.id}`})`;
    return { result: 'created' as const, id: newId, entity: 'asset_history' };
  }

  // ----------------------------------------------------------------------------------------- files

  private async filesStep(
    tx: Tx,
    run: RunRow,
    cp: Checkpoint,
    c: Counts,
    counts: CountsMap,
    children: Record<string, string>,
    advance: (after?: number) => Promise<void>,
    ctx: TenantJobContext,
  ): Promise<void> {
    const cm = cp.commit!;
    const client = await this.client(tx, run);
    if (!client)
      return this.fail(
        tx,
        run,
        cp,
        'The connection of this import is gone (deleted). The files were not imported.',
        ctx,
      );
    const xw = await this.crosswalkMap(tx, run);
    const assets = (await this.stagedIds(tx, run, 'assets')).filter((id) => xw.has(`assets:${id}`));
    if (cm.offset === 0 && c.source === null) c.source = 0;
    const max = this.d.config.SNIPEIT_MAX_FILE_BYTES;
    const auth = this.auth(run);
    const started = Date.now();
    const learned: Array<{ type: string; ext: string; entity: string; id: string }> = [];
    try {
      while (
        cm.offset < assets.length &&
        client.requests < STEP_REQUESTS &&
        Date.now() - started < STEP_MS
      ) {
        const assetId = assets[cm.offset]!;
        const page = await client.page(
          `/hardware/${encodeURIComponent(assetId)}/files`,
          0,
          'asset files',
        );
        c.source = (c.source ?? 0) + page.rows.length;
        for (const f of page.rows) {
          const fileId = text(f, 'id');
          if (!fileId) continue;
          const ext = `${assetId}:${fileId}`;
          if (xw.has(`files:${ext}`)) {
            c.result.skipped++;
            bump(c, 'commit', 'exists', 'Imported by an earlier run; left unchanged.');
            continue;
          }
          c.staged++;
          const filename = (text(f, 'filename', 'name', 'file') ?? `file-${fileId}`)
            .split(/[\\/]/)
            .pop()!
            .slice(0, 255);
          let body: Buffer;
          let type: string;
          try {
            ({ body, contentType: type } = await client.download(
              `/hardware/${encodeURIComponent(assetId)}/files/${encodeURIComponent(fileId)}`,
              max,
            ));
          } catch (err) {
            if (
              err instanceof SnipeItError &&
              (err.kind === 'too-large' || err.kind === 'not-found' || err.kind === 'forbidden')
            ) {
              c.result.error++;
              bump(
                c,
                'commit',
                err.kind === 'too-large' ? 'file-too-large' : 'file-unavailable',
                err.kind === 'too-large'
                  ? `Larger than ${Math.round(max / 1048576)} MB; not imported.`
                  : err.message,
              );
              continue;
            }
            throw err;
          }
          const declared = guessType(filename, type);
          try {
            checkDeclaredType(declared, filename);
          } catch {
            c.result.error++;
            bump(
              c,
              'commit',
              'file-type-not-allowed',
              'A file type uploads do not accept; not imported.',
            );
            continue;
          }
          const out = await this.inRow(tx, async () => {
            const res = await this.d.attachments.create(auth, {
              entity_type: 'asset',
              entity_id: xw.get(`assets:${assetId}`)!,
              kind: 'document',
              filename,
              content_type: declared,
              size_bytes: body.length,
              sha256: createHash('sha256').update(body).digest('hex'),
            } as never);
            const attId = (res.attachment as { id: string }).id;
            const row = await tx.attachment.findUnique({
              where: { id: attId },
              select: { storage_key: true },
            });
            await this.d.storage.write(row!.storage_key, body, { contentType: declared });
            // the scan job is queued by `complete`, as for every upload
            await this.d.attachments.complete(auth, attId);
            return attId;
          });
          if (out.ok) {
            c.result.created++;
            learned.push({ type: 'files', ext, entity: 'attachment', id: out.value });
          } else if (out.error instanceof ApiProblem) {
            c.result.error++;
            bump(
              c,
              'commit',
              out.error.code ?? 'rejected',
              (out.error.detail ?? out.error.message).slice(0, 300),
            );
          } else throw out.error;
        }
        cm.offset++;
      }
    } catch (err) {
      await this.remember(tx, run, learned);
      if (!(err instanceof SnipeItError)) throw err;
      return this.onSourceError(
        tx,
        run,
        cp,
        err,
        { counts, child_jobs: children, requests_made: { increment: client.requests } },
        ctx,
      );
    }
    await this.remember(tx, run, learned);
    if (cm.offset >= assets.length) {
      await this.save(tx, run, { requests_made: { increment: client.requests } });
      return advance();
    }
    await this.save(tx, run, {
      checkpoint: cp,
      counts,
      stage: 'files',
      requests_made: { increment: client.requests },
    });
    return this.next(tx, run.tenant_id, run, cp.seq!, client.waitMs() / 1000);
  }

  // ----------------------------------------------------------------------------------------- sweep

  /**
   * Every 5 minutes per tenant: runs that are "running" but have not moved for ten minutes lost their job (queued
   * again); waiting runs (fetched, dry_run_done) untouched for 7 days are cancelled; failed runs older than a day
   * lose their one-off connection (ED-71: a credential is not kept for a run nobody resumes).
   */
  async sweep(
    _payload: { tenantId: string },
    ctx: TenantJobContext,
    now: Date = new Date(),
  ): Promise<void> {
    const tx = ctx.tx;
    const stale = await tx.$queryRaw<
      Array<{ id: string; checkpoint: Checkpoint; next_request_at: Date | null }>
    >`
      select id, checkpoint, next_request_at from app.snipeit_run
       where state in ('fetching','dry_running','committing')
         and updated_at < ${now}::timestamptz - interval '10 minutes'
         and (next_request_at is null or next_request_at < ${now}::timestamptz)
       limit 20`;
    for (const r of stale) {
      await this.d.jobs.enqueue(
        SNIPEIT_STEP_JOB,
        { tenantId: ctx.tenantId, runId: r.id, seq: r.checkpoint?.seq ?? 0 },
        { tx, singletonKey: `snipeit-sweep:${r.id}` },
      );
    }
    const idle = await tx.$queryRaw<Array<{ id: string }>>`
      select id from app.snipeit_run where state in ('fetched','dry_run_done')
         and updated_at < ${now}::timestamptz - interval '7 days' limit 20`;
    for (const r of idle) {
      const run = await this.load(tx, r.id);
      if (run) await this.end(tx, run, this.cp(run), 'cancelled', ctx);
    }
    const failed = await tx.$queryRaw<Array<{ id: string }>>`
      select r.id from app.snipeit_run r join app.integration_connection c on c.id = r.connection_id
       where r.state = 'failed' and not c.saved and r.finished_at < ${now}::timestamptz - interval '1 day' limit 20`;
    for (const r of failed) {
      const run = await this.load(tx, r.id);
      if (run) await this.forget(tx, run);
    }
    if (stale.length + idle.length + failed.length > 0)
      ctx.logger.info(
        { stale: stale.length, idle: idle.length, failed: failed.length },
        'snipeit sweep',
      );
  }
}

const COMPANY_REASON = {
  code: 'companies-not-imported',
  message:
    'Companies are not imported: one organisation per account (multi-company is planned for v2). Their records are imported into the organisation.',
};
const ENCRYPTED_REASON = {
  code: 'encrypted-field',
  message: 'An encrypted Snipe-IT custom field: not imported (no encrypted custom fields here).',
};
const NO_NAME = { code: 'no-name', message: 'No name.' };

function categoryKind(rec: Obj): string {
  const t = (text(rec, 'category_type', 'type') ?? 'asset').toLowerCase();
  return CATEGORY_KINDS.has(t) ? t : 'asset';
}

function bump(
  c: Counts,
  phase: Counts['reasons'][number]['phase'],
  code: string,
  message: string,
): void {
  const hit = c.reasons.find((r) => r.phase === phase && r.code === code);
  if (hit) hit.n++;
  else if (c.reasons.length < 60)
    c.reasons.push({ phase, code, message: message.slice(0, 300), n: 1 });
}

function reportOf(entity: ChildSpec['entity']): ReportType {
  return (Object.entries(CHILD_STAGE).find(([, e]) => e === entity)?.[0] ?? 'assets') as ReportType;
}

const EXT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};

/** The content type to declare: the file name's (Snipe-IT often answers `application/octet-stream`). */
function guessType(filename: string, answered: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  return EXT_TYPES[ext] ?? answered;
}
