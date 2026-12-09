import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../../auth/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import { ApiProblem, type ListSpec, type Page, listPage, problem } from '../../platform/index.js';
import {
  AUDIT_WRITER,
  JOB_QUEUE,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type JobQueue,
  type OutboxPublisher,
} from '../../ports/index.js';
import { PlanEnforcement } from '../../control-plane/index.js';
import { RegistryBase } from '../../registry/index.js';
import { TenancyService, type Tx } from '../../tenancy/index.js';
import { ConnectionsService } from '../connections.service.js';
import type { PageQuery, RunCommit, RunCreate } from '../schemas.js';
import { normaliseBaseUrl, sourceKeyOf } from './client.js';
import { SNIPE_OBJECTS, type SnipeObject, fetchPlan, withDependencies } from './objects.js';
import { SNIPEIT_STEP_JOB, SnipeItRunner, commitStages } from './runner.js';

type RunRow = NonNullable<Awaited<ReturnType<Tx['snipeit_run']['findUnique']>>>;

const RUNNING = ['fetching', 'dry_running', 'committing'];
const SPEC: ListSpec = { sortable: { created_at: { kind: 'date' } }, defaultSort: '-created_at' };
const CHILD_ENTITY: Record<string, string> = {
  locations: 'location',
  users: 'person',
  assets: 'asset',
  licenses: 'license',
  license_seats: 'license_seat',
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Where the run is, as a share of its phase (by stage). */
function progressOf(r: RunRow) {
  const cp = (r.checkpoint ?? {}) as {
    fetch?: Record<string, { done: boolean }>;
    dry?: { order: string[]; idx: number };
    commit?: { stages: string[]; idx: number };
  };
  let phase: 'fetch' | 'dry_run' | 'commit' | null = null;
  let done = 0;
  let total = 0;
  if (r.state === 'fetching') {
    phase = 'fetch';
    const plan = fetchPlan(r.objects as SnipeObject[], r.include_history);
    total = plan.length;
    done = plan.filter((t) => cp.fetch?.[t]?.done).length;
  } else if (r.state === 'dry_running') {
    phase = 'dry_run';
    total = cp.dry?.order.length ?? 0;
    done = cp.dry?.idx ?? 0;
  } else if (r.state === 'committing') {
    phase = 'commit';
    total = cp.commit?.stages.length ?? commitStages(r).length;
    done = cp.commit?.idx ?? 0;
  } else if (r.state === 'completed') {
    total = done = 1;
  }
  return {
    phase,
    stage: r.stage,
    done,
    total,
    percent:
      total > 0
        ? Math.min(100, Math.round((done / total) * 100))
        : r.state === 'completed'
          ? 100
          : 0,
  };
}

/** Schema `SnipeItRun`. */
export function runDto(r: RunRow): Record<string, unknown> {
  const children = (r.child_jobs ?? {}) as Record<string, string>;
  const childImports: Record<string, string> = {};
  for (const [key, id] of Object.entries(children)) {
    const [stage, phase] = key.split(':');
    const entity = CHILD_ENTITY[stage!];
    if (!entity) continue;
    // the commit's own import wins over the preview's
    if (phase === 'commit' || !childImports[entity]) childImports[entity] = id;
  }
  return {
    id: r.id,
    state: r.state,
    failed_phase: r.failed_phase,
    connection_id: r.connection_id,
    base_url: r.base_url,
    objects: r.objects,
    include_history: r.include_history,
    include_files: r.include_files,
    stage: r.stage,
    progress: progressOf(r),
    counts: r.counts ?? {},
    child_imports: childImports,
    estimate: r.estimate ?? null,
    requests_made: r.requests_made,
    throttled: r.throttled,
    next_request_at: iso(r.next_request_at),
    dry_run_digest: r.dry_run_digest,
    cancel_requested: r.cancel_requested,
    error: r.error,
    requested_by: r.requested_by,
    started_at: iso(r.started_at),
    fetched_at: iso(r.fetched_at),
    dry_run_at: iso(r.dry_run_at),
    committed_at: iso(r.committed_at),
    finished_at: iso(r.finished_at),
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

/**
 * The Snipe-IT runs (M5-SNIPE-01..05, ED-71), API side: the state machine and its checks. Every phase is worker
 * work (`snipeit.step`, ids only), queued in the same transaction as the state change.
 */
@Injectable()
export class SnipeItRunsService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    private readonly connections: ConnectionsService,
    private readonly runner: SnipeItRunner,
    private readonly plans: PlanEnforcement,
  ) {
    super(tenancy, audit, outbox);
  }

  private async lock(trx: Tx, id: string): Promise<RunRow> {
    const rows = await trx.$queryRaw<
      RunRow[]
    >`select * from app.snipeit_run where id = ${id}::uuid for update`;
    if (!rows[0]) throw problem.notFound('Snipe-IT import not found.');
    return rows[0];
  }

  private wrongState(run: { state: string }, doing: string, allowed: string[]): ApiProblem {
    return new ApiProblem({
      code: 'import-wrong-state',
      detail: `The import is "${run.state}"; ${doing} is only possible when it is ${allowed.map((s) => `"${s}"`).join(', ')}.`,
      extensions: { state: run.state, allowed },
    });
  }

  private async enqueue(trx: Tx, auth: AuthContext, run: RunRow, seq: number): Promise<void> {
    await this.jobs.enqueue(
      SNIPEIT_STEP_JOB,
      { tenantId: auth.tenantId, runId: run.id, seq },
      { tx: trx },
    );
  }

  private async audited(
    trx: Tx,
    verb: string,
    run: RunRow,
    meta: Record<string, unknown> = {},
  ): Promise<void> {
    await this.audit.write(trx, {
      action: `snipeit_run.${verb}`,
      entityType: 'snipeit_run',
      entityId: run.id,
      meta: { snipeit_run_id: run.id, ...meta },
    });
  }

  async list(auth: AuthContext, query: PageQuery): Promise<Page<Record<string, unknown>>> {
    return this.tx(auth, async (trx) => {
      const page = await listPage({
        query: {
          limit: query.limit,
          include_total: false,
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
        spec: SPEC,
        filters: {},
        fetch: ({ take, orderBy, where }) =>
          trx.snipeit_run.findMany({
            ...(where ? { where } : {}),
            orderBy,
            take,
          }) as unknown as Promise<Array<RunRow & Record<string, unknown>>>,
      });
      return { data: page.data.map(runDto), page: page.page };
    });
  }

  async get(
    auth: AuthContext,
    id: string,
  ): Promise<{ data: Record<string, unknown>; version: number }> {
    return this.tx(auth, async (trx) => {
      const row = await trx.snipeit_run.findUnique({ where: { id } });
      if (!row) throw problem.notFound('Snipe-IT import not found.');
      return { data: runDto(row), version: row.version };
    });
  }

  async create(auth: AuthContext, body: RunCreate): Promise<Record<string, unknown>> {
    return this.tx(auth, async (trx) => {
      const busy = await trx.snipeit_run.count({ where: { state: { in: RUNNING } } });
      if (busy > 0)
        throw new ApiProblem({
          code: 'conflict',
          detail:
            'Another Snipe-IT import of the organisation is running. Wait for it to finish or cancel it.',
        });
      let conn;
      if (body.connection_id) {
        conn = await trx.integration_connection.findUnique({ where: { id: body.connection_id } });
        if (!conn || !conn.saved)
          throw problem.validation([
            {
              pointer: '/connection_id',
              message: 'No saved connection with this id.',
              code: 'not-found',
            },
          ]);
      } else {
        const c = body.connection!;
        let host = 'Snipe-IT';
        try {
          host = new URL(normaliseBaseUrl(c.base_url)).host;
        } catch {
          /* checked by insert */
        }
        conn = await this.connections.insert(
          trx,
          auth,
          {
            label: c.label ?? `Snipe-IT ${host}`.slice(0, 100),
            base_url: c.base_url,
            token: c.token,
            rate_per_minute: c.rate_per_minute,
            page_size: c.page_size,
          },
          c.save,
        );
      }
      const objects = withDependencies(body.objects ?? [...SNIPE_OBJECTS]);
      const id = uuidv7();
      const row = await trx.snipeit_run.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          requested_by: auth.userId,
          created_by: auth.userId,
          connection_id: conn.id,
          state: 'fetching',
          base_url: conn.base_url,
          source_key: sourceKeyOf(conn.base_url),
          objects,
          include_history: body.include_history,
          include_files: body.include_files,
          checkpoint: { seq: 0 },
          started_at: new Date(),
        },
      });
      await this.enqueue(trx, auth, row, 0);
      await this.audited(trx, 'created', row, {
        objects,
        include_history: body.include_history,
        include_files: body.include_files,
        connection_saved: conn.saved,
      });
      return runDto(row);
    });
  }

  /** Moves the run to a running phase and queues its next step. */
  private async start(
    trx: Tx,
    auth: AuthContext,
    run: RunRow,
    data: Record<string, unknown>,
  ): Promise<RunRow> {
    const cp = { ...((run.checkpoint ?? {}) as Record<string, unknown>) };
    const seq = ((cp.seq as number | undefined) ?? 0) + 1;
    cp.seq = seq;
    const updated = await trx.snipeit_run.update({
      where: { id: run.id },
      data: {
        ...data,
        checkpoint: { ...cp, ...((data.checkpoint as object) ?? {}), seq },
      } as never,
    });
    await this.enqueue(trx, auth, updated, seq);
    return updated;
  }

  async dryRun(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    return this.tx(auth, async (trx) => {
      const run = await this.lock(trx, id);
      if (!['fetched', 'dry_run_done'].includes(run.state))
        throw this.wrongState(run, 'a dry run', ['fetched', 'dry_run_done']);
      const cp = { ...((run.checkpoint ?? {}) as Record<string, unknown>) };
      delete cp.dry;
      delete cp.commit;
      const row = await this.start(
        trx,
        auth,
        { ...run, checkpoint: cp as never },
        {
          state: 'dry_running',
          dry_run_digest: null,
          dry_run_at: null,
          error: null,
          checkpoint: cp,
        },
      );
      await this.audited(trx, 'dry_run_requested', row);
      return runDto(row);
    });
  }

  async commit(auth: AuthContext, id: string, body: RunCommit): Promise<Record<string, unknown>> {
    return this.tx(auth, async (trx) => {
      const run = await this.lock(trx, id);
      if (run.state !== 'dry_run_done') throw this.wrongState(run, 'an import', ['dry_run_done']);
      if (run.dry_run_digest !== body.dry_run_digest)
        throw new ApiProblem({
          code: 'import-stale-dry-run',
          detail:
            'This is not the latest dry run of the import. Review the latest one and import that.',
          extensions: { current_digest: run.dry_run_digest },
        });
      if (run.include_files && !run.connection_id) throw this.missing();
      // M6-BILL-02 (ED-77): the assets and licences the dry run would create must fit the plan, or nothing is
      // imported (each created asset is checked again by the registry when it runs)
      const planned = (run.counts ?? {}) as Record<
        string,
        { plan?: { create?: number } } | undefined
      >;
      await this.plans.assertAssetCapacity(trx, auth.tenantId, planned.assets?.plan?.create ?? 0);
      if ((planned.licenses?.plan?.create ?? 0) > 0) {
        await this.plans.assertLicenseCapacity(trx, auth.tenantId, planned.licenses!.plan!.create!);
      }
      const cp = { ...((run.checkpoint ?? {}) as Record<string, unknown>) };
      delete cp.commit;
      cp.retries = 0;
      const row = await this.start(
        trx,
        auth,
        { ...run, checkpoint: cp as never },
        {
          state: 'committing',
          error: null,
          checkpoint: cp,
        },
      );
      await this.audited(trx, 'commit_requested', row);
      return runDto(row);
    });
  }

  private missing(): ApiProblem {
    return new ApiProblem({
      code: 'integration-connection-missing',
      detail:
        'The connection of this import is gone (deleted, or purged after the import ended). Start a new import with the address and token.',
    });
  }

  async cancel(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    return this.tx(auth, async (trx) => {
      const run = await this.lock(trx, id);
      if (run.state === 'completed' || run.state === 'cancelled')
        throw this.wrongState(run, 'cancelling', [
          'fetching',
          'fetched',
          'dry_running',
          'dry_run_done',
          'committing',
          'failed',
        ]);
      if (RUNNING.includes(run.state)) {
        const cp = (run.checkpoint ?? {}) as { seq?: number };
        const row = await trx.snipeit_run.update({
          where: { id },
          data: { cancel_requested: true },
        });
        // the next step ends it; a step waiting out a Retry-After is overtaken (same step number)
        await this.enqueue(trx, auth, row, cp.seq ?? 0);
        await this.audited(trx, 'cancel_requested', row);
        return runDto(row);
      }
      await this.runner.end(trx, run, (run.checkpoint ?? {}) as never, 'cancelled', {
        logger: { info: () => undefined } as never,
      });
      return runDto((await trx.snipeit_run.findUnique({ where: { id } }))!);
    });
  }

  async resume(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
    return this.tx(auth, async (trx) => {
      const run = await this.lock(trx, id);
      if (run.state !== 'failed' || !run.failed_phase)
        throw this.wrongState(run, 'resuming', ['failed']);
      if (!run.connection_id && (run.failed_phase === 'fetching' || run.include_files))
        throw this.missing();
      const row = await this.start(trx, auth, run, {
        state: run.failed_phase,
        failed_phase: null,
        error: null,
        finished_at: null,
        next_request_at: null,
        checkpoint: { retries: 0 },
      });
      await this.audited(trx, 'resumed', row, { phase: run.failed_phase });
      return runDto(row);
    });
  }
}
