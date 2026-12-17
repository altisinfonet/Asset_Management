import type { TenancyService, Tx, TxOptions } from '../tenancy/index.js';

declare const identityBrand: unique symbol;

/**
 * A transaction on the sign-in pool (role `app_identity`, M4-DB-01, ED-61). Same Prisma surface as a tenant
 * {@link Tx}, branded so a tenant transaction cannot be passed where identity rows are written (the compiler
 * refuses it); the role itself refuses every table of schema `app` (42501), so the reverse fails at run time.
 */
export type IdentityTx = Tx & { readonly [identityBrand]: true };

/** Callbacks of an open identity transaction, run once it committed ({@link afterIdentityCommit}). */
const commitHooks = new WeakMap<object, Array<() => Promise<unknown>>>();

/**
 * Runs `fn` once the identity transaction `itx` has COMMITTED (never when it rolls back), after `IdentityDb.tx`'s
 * callback returned and before `tx` resolves. For the tenant side of a change of the sign-in tables that must follow
 * it without being in the same transaction (ED-61: an identity callback never opens a tenant transaction itself), such
 * as the push tokens of a revoked sign-in (M6-MOBL-03). A hook that throws is reported on stderr and does not fail
 * the caller: hooks are best-effort clean-ups whose data has a safety net of its own.
 */
export function afterIdentityCommit(itx: IdentityTx, fn: () => Promise<unknown>): void {
  const hooks = commitHooks.get(itx);
  if (!hooks) throw new Error('afterIdentityCommit needs an open IdentityDb.tx transaction');
  hooks.push(fn);
}

/**
 * The `identity` schema's own connection pool (ED-61). `app_identity` holds the tables of authentication
 * (passwords, sessions, phone tokens, MFA, throttling, reset and invitation tokens, API-key lookups) and nothing
 * else; `app_user`, which every tenant query runs as, no longer reaches them (migration 0240).
 *
 * Rules for callers (the auth module and the few control-plane writers):
 *  - every identity read or write runs in {@link IdentityDb.tx}, a transaction of its own that commits when the
 *    callback returns; it is never one transaction with tenant data;
 *  - inside a tenant transaction an identity transaction may be opened (a second connection from ANOTHER pool,
 *    so no pool can deadlock on itself); the reverse never: an identity callback never opens a tenant one;
 *  - a flow that changes both sides orders the two commits so that a failure in between never grants access
 *    without its tenant side (status checks, audit row): see the flow notes in ED-61.
 *
 * `null` pool: a role without `IDENTITY_DATABASE_URL` (worker, scheduler, migrate): any use throws.
 */
export class IdentityDb {
  constructor(private readonly db: TenancyService | null) {}

  get enabled(): boolean {
    return this.db !== null;
  }

  tx<T>(fn: (itx: IdentityTx) => Promise<T>, options?: TxOptions): Promise<T> {
    if (!this.db) {
      return Promise.reject(
        new Error(
          'the identity pool is not configured on this process (IDENTITY_DATABASE_URL, api role only)',
        ),
      );
    }
    const hooks: Array<() => Promise<unknown>> = [];
    return this.db
      .withPreTenantTx((trx) => {
        hooks.length = 0; // a retried callback registers its hooks again
        commitHooks.set(trx, hooks);
        return fn(trx as IdentityTx);
      }, options)
      .then(async (result) => {
        for (const hook of hooks.splice(0)) {
          try {
            await hook();
          } catch (err) {
            console.error('identity after-commit hook failed:', err);
          }
        }
        return result;
      });
  }

  /** Cheap round trip for the readiness probe. */
  async ping(): Promise<void> {
    await this.tx((itx) => itx.$queryRaw`select 1 as ok`);
  }

  poolStats(): ReturnType<TenancyService['poolStats']> | null {
    return this.db?.poolStats() ?? null;
  }

  async close(): Promise<void> {
    await this.db?.onModuleDestroy();
  }
}
