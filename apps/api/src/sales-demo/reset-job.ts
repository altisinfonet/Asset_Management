import { uuidv7 } from '../ids/uuidv7.js';
import type { Tx } from '../tenancy/index.js';
import {
  type DemoWritten,
  resetSalesDemoTenant,
  type SalesDemoDeps,
  SalesDemoRefusedError,
} from './reset.js';

/** The job the operator console queues; the scheduler runs it (ED-110). */
export const SALES_DEMO_RESET_JOB = 'sales_demo.reset';
/** A request with no result after this long counts as failed, and another may be made. */
export const DEMO_RESET_STALE_SECONDS = 15 * 60;

export interface SalesDemoResetPayload {
  organisationId: string;
  requestId: string;
  operatorId: string | null;
}

export interface SalesDemoResetRun {
  outcome: 'succeeded' | 'failed';
  written?: DemoWritten;
  reason?: string;
}

/**
 * Writes the result of a requested reset to the operator audit log, on a connection that may insert there (the
 * retention role, or the sign-in pool). A plain insert: neither role may read the row back.
 */
export async function recordDemoReset(
  trx: Pick<Tx, '$executeRaw'>,
  payload: SalesDemoResetPayload,
  outcome: SalesDemoResetRun['outcome'],
  detail: Record<string, unknown>,
): Promise<void> {
  const json = JSON.stringify({ request_id: payload.requestId, ...detail });
  await trx.$executeRaw`
    insert into identity.operator_audit (id, action, outcome, operator_id, tenant_id, detail)
    values (${uuidv7()}::uuid, 'operator.organisation.demo_reset', ${outcome}, ${payload.operatorId}::uuid,
            ${payload.organisationId}::uuid, ${json}::jsonb)`;
}

/**
 * The scheduler's half of "Reset demo data": runs the reset and writes ONE result row to the operator audit log, which
 * is what the console reads. Never throws. Only the sales demo organisation is reset (`resetSalesDemoTenant` refuses
 * every other one).
 */
export async function runSalesDemoReset(
  deps: SalesDemoDeps,
  payload: SalesDemoResetPayload,
): Promise<SalesDemoResetRun> {
  const warn = deps.warn ?? ((m: string) => console.warn(m));
  let run: SalesDemoResetRun;
  let detail: Record<string, unknown>;
  try {
    const result = await resetSalesDemoTenant(deps, { tenantId: payload.organisationId });
    run = { outcome: 'succeeded', written: result.written };
    detail = {
      written: result.written,
      deleted_total: Object.values(result.deleted).reduce((sum, n) => sum + n, 0),
      attempts: result.attempts,
    };
  } catch (err) {
    let reason: string;
    if (err instanceof SalesDemoRefusedError) {
      reason = err.message;
    } else {
      // the class only: a message could quote a row
      const kind = err instanceof Error ? err.constructor.name : 'unknown';
      warn(`sales demo reset failed: ${kind}`);
      reason = `The reset failed: ${kind}. Press Reset demo data again.`;
    }
    run = { outcome: 'failed', reason };
    detail = { reason };
  }
  try {
    await deps.retention.withPreTenantTx((trx) =>
      recordDemoReset(trx, payload, run.outcome, detail),
    );
  } catch (err) {
    warn(
      `sales demo reset: the result could not be recorded: ${
        err instanceof Error ? err.constructor.name : 'unknown'
      }`,
    );
  }
  return run;
}
