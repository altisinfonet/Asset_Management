import pg from 'pg';

/**
 * Owner-path database maintenance (runs as `app_owner` over a DIRECT connection, like the migrator):
 * partition rotation, the schema lint and the role audit. The runtime role cannot execute any of it.
 */

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/** Connects directly with `databaseUrl`, runs `fn`, disconnects. */
export async function withOwnerClient<T>(
  databaseUrl: string,
  fn: (client: pg.Client) => Promise<T>,
  applicationName = 'maintenance',
): Promise<T> {
  const client = new pg.Client({
    connectionString: databaseUrl,
    application_name: applicationName,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates the monthly partitions of every partitioned table (audit_log, later asset_history) for the
 * `months` months starting at `from`'s month, plus the default partitions. Idempotent; returns how
 * many partitions were created. The rotation job calls this monthly (M1-TEN-06); `migrate` calls it
 * after every deploy, so the window rolls forward with no manual step.
 *
 * Creating a partition is DDL: it needs locks on the partitioned parent and its default partition, so
 * it can deadlock with (or time out behind) transactions that are writing to the same tables right
 * now. The call is one statement = one transaction, so a deadlock victim rolled back completely and
 * simply running it again is safe (idempotent): it is retried a few times with a growing pause for
 * `deadlock_detected` (40P01) and `lock_not_available` (55P03) before the error is surfaced.
 *
 * The DDL must be the side that gives up, not the application's transaction (ED-28, "Partition DDL
 * yields"). A partition of asset_history clones its foreign keys, so creating one locks the parent and
 * then app.asset / app.assignment, while a custody transaction locks them the other way round: a lock
 * cycle, in which the deadlock detector cancels whichever process checks first, often the check-in (a
 * 500 to the user). Two layers keep the DDL on the yielding side:
 *  - `app.ensure_partitions` (migration 0180) takes every lock it needs up front with NOWAIT, so it
 *    never waits while holding a lock; a lock that is taken fails it at once with 55P03, having done
 *    nothing;
 *  - here, the call runs in its own transaction with a `lock_timeout` far below `deadlock_timeout`
 *    (1 s by default), which bounds any wait the function still meets (55P03 as well).
 * Either 55P03, and a 40P01, rolls back and is retried with a growing, jittered pause, so a busy writer
 * delays the rotation and never the reverse. Every caller passes a dedicated autocommit connection.
 */
export async function ensurePartitions(
  client: Queryable,
  from: Date = new Date(),
  months = 12,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = '${PARTITION_LOCK_TIMEOUT_MS}ms'`);
      const { rows } = await client.query(
        'select app.ensure_partitions($1::date, $2::int) as created',
        [from.toISOString().slice(0, 10), months],
      );
      await client.query('commit');
      return Number(rows[0]?.created ?? 0);
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      if (!isPartitionLockConflict(err) || attempt >= PARTITION_ATTEMPTS) throw err;
      await pause(partitionRetryPause(attempt));
    }
  }
}

/**
 * The errors after which partition DDL is retried: 55P03 `lock_not_available` (a NOWAIT lock of
 * `app.ensure_partitions` that is taken, or the `lock_timeout` of `ensurePartitions`) and 40P01
 * `deadlock_detected` (a DDL caller outside the function, or a database without migration 0180).
 */
export function isPartitionLockConflict(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '55P03' || code === '40P01';
}

/** Pause before the next attempt: 250 ms per attempt so far plus up to 100 ms of jitter. */
export function partitionRetryPause(attempt: number, random: () => number = Math.random): number {
  return 250 * attempt + Math.floor(random() * 100);
}

export const PARTITION_ATTEMPTS = 10;
const PARTITION_LOCK_TIMEOUT_MS = 200;

/** Violations reported by `app.schema_lint()` (empty = clean). */
export async function schemaLint(client: Queryable): Promise<string[]> {
  const { rows } = await client.query('select violation from app.schema_lint() order by violation');
  return rows.map((r) => String(r.violation));
}

/**
 * Role audit (M1-DB-02): the runtime role and every role that can use the application schemas
 * (reporting, support, future roles) must be neither superuser nor BYPASSRLS (FORCE RLS does not
 * bind either); the runtime role must not be able to create objects, own objects or become the owner.
 */
export async function auditRoles(client: Queryable): Promise<string[]> {
  const violations: string[] = [];

  const privileged = await client.query(`
    select r.rolname, r.rolsuper, r.rolbypassrls
      from pg_roles r
     where (r.rolsuper or r.rolbypassrls)
       and r.rolname not like 'pg\\_%'
       and (
         r.rolname like 'app\\_%'
         or exists (
           select 1 from pg_namespace n, lateral aclexplode(n.nspacl) x
            where n.nspname in ('app', 'identity') and x.grantee = r.oid))`);
  for (const r of privileged.rows) {
    violations.push(
      `role ${String(r.rolname)} is ${r.rolsuper ? 'superuser' : 'BYPASSRLS'} but can use the application schemas`,
    );
  }

  const runtime = await client.query(`
    select r.rolname,
           r.rolcreaterole, r.rolcreatedb, r.rolreplication,
           has_database_privilege(r.rolname, current_database(), 'CREATE') as db_create,
           pg_has_role(r.rolname, 'app_owner', 'member') as is_owner_member
      from pg_roles r where r.rolname = 'app_user'`);
  const u = runtime.rows[0];
  if (!u) {
    violations.push('role app_user does not exist (run docker/postgres/init/01-roles.sql)');
  } else {
    if (u.rolcreaterole) violations.push('app_user has CREATEROLE');
    if (u.rolcreatedb) violations.push('app_user has CREATEDB');
    if (u.rolreplication) violations.push('app_user has REPLICATION');
    if (u.db_create) violations.push('app_user has CREATE on the database');
    if (u.is_owner_member) violations.push('app_user is a member of app_owner');
  }

  const owned = await client.query(`
    select count(*)::int as n from pg_class c join pg_roles r on r.oid = c.relowner
     where r.rolname = 'app_user' and c.relnamespace in ('app'::regnamespace, 'identity'::regnamespace, 'public'::regnamespace)`);
  if (Number(owned.rows[0]?.n) > 0)
    violations.push('app_user owns objects in the application schemas');

  violations.push(...(await auditOperatorRole(client)));
  return violations;
}

/**
 * What the operator console's role may touch (M4-TOPS-01, ED-58): exactly these tables with exactly these
 * table-level privileges. `operator_account` additionally has column-level UPDATE on three columns (login
 * bookkeeping); accounts are inserted only by the CLI as the owner.
 */
export const OPERATOR_ROLE_PRIVILEGES: Readonly<Record<string, readonly string[]>> = {
  'identity.tenant_directory': ['SELECT'],
  'identity.operator_account': ['SELECT'],
  'identity.operator_session': ['SELECT', 'INSERT', 'UPDATE'],
  'identity.operator_audit': ['SELECT', 'INSERT'],
  'identity.tenant_overview': ['SELECT', 'INSERT', 'UPDATE'],
};
const OPERATOR_ACCOUNT_UPDATABLE = ['totp_last_used_step', 'last_login_at', 'updated_at'];
const OPERATOR_TABLES = [
  'identity.operator_account',
  'identity.operator_session',
  'identity.operator_audit',
  'identity.tenant_overview',
];
const TABLE_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
];

/**
 * Role audit of `app_operator` (ED-58): an ordinary login role (no CREATEROLE, CREATEDB, REPLICATION, no CREATE
 * on the database, member of no role, owns nothing, no USAGE on schema `app`), whose privileges on the
 * application schemas are exactly {@link OPERATOR_ROLE_PRIVILEGES}; and `app_user` has none on the operator
 * tables. Together: the console cannot read tenant data, and a tenant request cannot read an operator session.
 */
async function auditOperatorRole(client: Queryable): Promise<string[]> {
  const violations: string[] = [];
  const role = await client.query(`
    select r.rolcreaterole, r.rolcreatedb, r.rolreplication,
           has_database_privilege(r.oid, current_database(), 'CREATE') as db_create,
           has_schema_privilege(r.oid, 'app', 'USAGE') as app_usage,
           (select count(*)::int from pg_auth_members m where m.member = r.oid) as memberships
      from pg_roles r where r.rolname = 'app_operator'`);
  const o = role.rows[0];
  if (!o) {
    violations.push('role app_operator does not exist (run docker/postgres/init/01-roles.sql)');
    return violations;
  }
  if (o.rolcreaterole) violations.push('app_operator has CREATEROLE');
  if (o.rolcreatedb) violations.push('app_operator has CREATEDB');
  if (o.rolreplication) violations.push('app_operator has REPLICATION');
  if (o.db_create) violations.push('app_operator has CREATE on the database');
  if (o.app_usage) violations.push('app_operator has USAGE on schema app (tenant data)');
  if (Number(o.memberships) > 0) violations.push('app_operator is a member of another role');

  const owned = await client.query(`
    select count(*)::int as n from pg_class c join pg_roles r on r.oid = c.relowner
     where r.rolname = 'app_operator'`);
  if (Number(owned.rows[0]?.n) > 0) violations.push('app_operator owns objects');

  const grants = await client.query(
    `select n.nspname || '.' || c.relname as rel, p.priv,
            has_table_privilege('app_operator', c.oid, p.priv) as whole,
            -- column privileges exist for SELECT, INSERT, UPDATE and REFERENCES only
            case when p.priv in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                 then has_any_column_privilege('app_operator', c.oid, p.priv)
                 else has_table_privilege('app_operator', c.oid, p.priv) end as any_column,
            case when p.priv in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
                 then has_any_column_privilege('app_user', c.oid, p.priv)
                 else has_table_privilege('app_user', c.oid, p.priv) end as app_user_any
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      cross join unnest($1::text[]) as p(priv)
      where n.nspname in ('app', 'identity', 'public') and c.relkind in ('r', 'p', 'v', 'm', 'f')`,
    [TABLE_PRIVILEGES],
  );
  for (const g of grants.rows) {
    const rel = String(g.rel);
    const priv = String(g.priv);
    const allowed = OPERATOR_ROLE_PRIVILEGES[rel] ?? [];
    if (g.whole && !allowed.includes(priv)) {
      violations.push(`app_operator has ${priv} on ${rel}`);
    } else if (
      !g.whole &&
      g.any_column &&
      !(rel === 'identity.operator_account' && priv === 'UPDATE')
    ) {
      violations.push(`app_operator has column ${priv} on ${rel}`);
    }
    if (OPERATOR_TABLES.includes(rel) && g.app_user_any) {
      violations.push(`app_user has ${priv} on ${rel} (operator table)`);
    }
  }
  const accountColumns = await client.query(`
    select a.attname from pg_attribute a
     where a.attrelid = 'identity.operator_account'::regclass and a.attnum > 0 and not a.attisdropped
       and has_column_privilege('app_operator', a.attrelid, a.attnum, 'UPDATE')`);
  for (const c of accountColumns.rows) {
    if (!OPERATOR_ACCOUNT_UPDATABLE.includes(String(c.attname))) {
      violations.push(`app_operator may UPDATE identity.operator_account.${String(c.attname)}`);
    }
  }
  return violations;
}
