import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import { demoKindOf, tenantSettings } from '../demo/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { JOB_QUEUE, type JobQueue } from '../ports/index.js';
import {
  DEMO_RESET_STALE_SECONDS,
  type DemoWritten,
  SALES_DEMO_RESET_JOB,
} from '../sales-demo/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';

export interface OperatorDemoResetDto {
  state: 'none' | 'running' | 'succeeded' | 'failed';
  requested_at: string | null;
  finished_at: string | null;
  written: DemoWritten | null;
  reason: string | null;
}

const ALREADY_RUNNING = 'A reset of this organisation is already running.';
const STILL_WAITING = 'A reset is still waiting for the scheduler.';
const NOT_QUEUED = 'The reset could not be queued. Try again in a moment.';
const DID_NOT_FINISH =
  'The reset did not finish (is the scheduler running?). Press Reset demo data again.';

interface LatestRequest {
  requested_at: Date;
  stale: boolean;
  outcome: 'succeeded' | 'failed' | null;
  finished_at: Date | null;
  detail: { written?: DemoWritten; reason?: string } | null;
}

/** The newest accepted request of an organisation and its result, both from the operator audit log. */
async function latestRequest(trx: Tx, tenantId: string): Promise<LatestRequest | null> {
  const [row] = await trx.$queryRaw<LatestRequest[]>`
    select a.at as requested_at,
           a.at < now() - make_interval(secs => ${DEMO_RESET_STALE_SECONDS}::int) as stale,
           r.outcome, r.at as finished_at, r.detail
      from identity.operator_audit a
      left join lateral (
        select outcome, at, detail from identity.operator_audit
         where tenant_id = a.tenant_id and action = 'operator.organisation.demo_reset'
           and detail ->> 'request_id' = a.detail ->> 'request_id'
         order by at desc, id desc
         limit 1) r on true
     where a.tenant_id = ${tenantId}::uuid and a.action = 'operator.organisation.demo_reset_requested'
       and a.outcome = 'succeeded'
     order by a.at desc, a.id desc
     limit 1`;
  return row ?? null;
}

function resetDto(row: LatestRequest | null): OperatorDemoResetDto {
  if (!row) {
    return { state: 'none', requested_at: null, finished_at: null, written: null, reason: null };
  }
  const state = row.outcome ?? (row.stale ? 'failed' : 'running');
  return {
    state,
    requested_at: row.requested_at.toISOString(),
    finished_at: row.finished_at?.toISOString() ?? null,
    written: state === 'succeeded' ? (row.detail?.written ?? null) : null,
    reason:
      state === 'failed' ? (row.outcome ? (row.detail?.reason ?? null) : DID_NOT_FINISH) : null,
  };
}

/**
 * "Reset demo data" of the operator console (ED-110): the api only checks and queues, the scheduler resets. The one
 * thing read from the organisation is its settings (which demo it is), as the system on the application pool. The
 * request and the refusal are written to the operator audit log, which also carries the state the console shows.
 */
@Injectable()
export class OperatorDemoResetService {
  private readonly logger = new Logger(OperatorDemoResetService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    private readonly tenancy: TenancyService,
    private readonly audit: OperatorAuditService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
  ) {}

  async request(
    tenantId: string,
    operator: OperatorContext,
    client: ClientInfo,
  ): Promise<OperatorDemoResetDto> {
    const requestId = uuidv7();
    const entry = {
      action: 'operator.organisation.demo_reset_requested' as const,
      operatorId: operator.operatorId,
      subject: operator.email,
      tenantId,
      client: { ip: client.ip, userAgent: client.userAgent },
      detail: { request_id: requestId },
    };
    // a refusal is returned, not thrown, inside the transaction: its audit row has to commit
    const result = await operatorTx(this.db, async (trx) => {
      // one request of an organisation at a time, across every api process
      await trx.$executeRaw`
        select pg_advisory_xact_lock(hashtextextended(${`${SALES_DEMO_RESET_JOB}:${tenantId}`}, 0))`;
      const latest = await latestRequest(trx, tenantId);
      const refusal = await this.refusal(trx, tenantId, latest);
      if (refusal) {
        await this.audit.record({ ...entry, outcome: 'failed' }, trx);
        return refusal;
      }
      const requestedAt = await this.audit.record(entry, trx);
      const queued: OperatorDemoResetDto = {
        state: 'running',
        requested_at: requestedAt.toISOString(),
        finished_at: null,
        written: null,
        reason: null,
      };
      // The last step before the commit, thrown inside the transaction: no request row without a queued job. The
      // queue cannot join this transaction (the operator role has no pgboss grants, ED-58). Known limit: if the
      // commit fails after this, the job still runs and only the audit trail has a gap.
      await this.enqueue(tenantId, requestId, operator.operatorId, {
        stale: latest !== null && latest.outcome === null && latest.stale,
      });
      return queued;
    }).catch(async (err: unknown) => {
      if (err instanceof ApiProblem && (err.code === 'conflict' || err.code === 'unavailable')) {
        await this.audit
          .record({ ...entry, outcome: 'failed' })
          .catch((e: unknown) => this.logger.error(`operator audit write failed: ${String(e)}`));
      }
      throw err;
    });
    if (result instanceof ApiProblem) throw result;
    return result;
  }

  async status(tenantId: string): Promise<OperatorDemoResetDto> {
    return operatorTx(this.db, async (trx) => {
      if ((await this.directorySlug(trx, tenantId)) === null) {
        throw problem.notFound('Organisation not found.');
      }
      return resetDto(await latestRequest(trx, tenantId));
    });
  }

  private async directorySlug(trx: Tx, tenantId: string): Promise<string | null> {
    const row = await trx.tenant_directory.findUnique({
      where: { tenant_id: tenantId },
      select: { slug: true },
    });
    return row?.slug ?? null;
  }

  /** Why this organisation cannot be reset now, or null. */
  private async refusal(
    trx: Tx,
    tenantId: string,
    latest: LatestRequest | null,
  ): Promise<ApiProblem | null> {
    const slug = await this.directorySlug(trx, tenantId);
    if (slug === null) return problem.notFound('Organisation not found.');
    if (demoKindOf(await tenantSettings(this.tenancy, tenantId)) !== 'sales_demo') {
      return problem.conflict(`${slug} is not the sales demo organisation: nothing was reset.`);
    }
    return resetDto(latest).state === 'running' ? problem.conflict(ALREADY_RUNNING) : null;
  }

  /** `stale`: the newest request never reported back, so a job still waiting is one the scheduler never took. */
  private async enqueue(
    tenantId: string,
    requestId: string,
    operatorId: string,
    { stale }: { stale: boolean },
  ): Promise<void> {
    let id: string | null;
    try {
      id = await this.jobs.enqueue(
        SALES_DEMO_RESET_JOB,
        { organisationId: tenantId, requestId, operatorId },
        { singletonKey: tenantId },
      );
    } catch (err) {
      this.logger.error(
        `the sales demo reset could not be queued: ${err instanceof Error ? err.constructor.name : 'unknown'}`,
      );
      throw new ApiProblem({ code: 'unavailable', detail: NOT_QUEUED });
    }
    // null: a job of this organisation is still waiting in the queue
    if (!id) throw problem.conflict(stale ? STILL_WAITING : ALREADY_RUNNING);
  }
}
