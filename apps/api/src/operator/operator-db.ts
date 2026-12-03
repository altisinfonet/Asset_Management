import { problem } from '../platform/index.js';
import type { TenancyService, Tx } from '../tenancy/index.js';

/**
 * The operator console's own connection pool (ED-58): role `app_operator`, `OPERATOR_DATABASE_URL`, through
 * PgBouncer. The role holds privileges on the control-plane operator tables and SELECT on the tenant directory
 * ONLY (migration 0232; the role audit enforces it), so nothing that runs on this pool can read tenant data,
 * whatever the query. `null` when the console is off (no URL, or not the `api` role).
 *
 * It is a second {@link TenancyService} (the only owner of a Prisma client) used solely through
 * `withPreTenantTx`: there is no tenant context on this pool, and RLS-protected tables are not even granted.
 */
export const OPERATOR_DB = Symbol('OPERATOR_DB');
export type OperatorDb = TenancyService | null;

/** Runs `fn` in a transaction on the operator pool; 404 when the console is not enabled on this server. */
export function operatorTx<T>(db: OperatorDb, fn: (trx: Tx) => Promise<T>): Promise<T> {
  if (!db) throw problem.notFound('The operator console is not enabled on this server.');
  return db.withPreTenantTx(fn);
}
