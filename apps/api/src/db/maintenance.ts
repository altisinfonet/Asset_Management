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
           pg_has_role(r.rolname, 'app_owner', 'member') as is_owner_member,
           (select count(*)::int from pg_auth_members m where m.member = r.oid) as memberships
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
    // ED-61 / ED-62: it must never be able to SET ROLE into a narrow role (sign-in, operator, retention)
    else if (Number(u.memberships) > 0) violations.push('app_user is a member of another role');
  }

  const owned = await client.query(`
    select count(*)::int as n from pg_class c join pg_roles r on r.oid = c.relowner
     where r.rolname = 'app_user' and c.relnamespace in ('app'::regnamespace, 'identity'::regnamespace, 'public'::regnamespace)`);
  if (Number(owned.rows[0]?.n) > 0)
    violations.push('app_user owns objects in the application schemas');

  violations.push(...(await auditNarrowRoles(client)));
  return violations;
}

/**
 * A role's exact privileges on the application schemas: whole-table privileges per relation (anything not listed
 * is none) and, separately, column-level grants (`{ 'identity.x': { UPDATE: ['status'] } }`). The role audit
 * checks both directions: nothing beyond the set, and nothing of the set missing (a grant lost in a migration is
 * caught as surely as a widened one).
 */
export interface RolePrivileges {
  tables: Readonly<Record<string, readonly string[]>>;
  columns?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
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
  // M6-BILL-05 (ED-77, migration 0510): the Plan action and the contract reminders; approvals of a second Free
  // organisation (decision 30); M6-TOPS-01 (ED-78, 0520): the sign-ups waiting for approval and the funnel (read)
  'identity.tenant_plan': ['SELECT', 'INSERT', 'UPDATE'],
  // free_org_approval: unused since 0.6.7 (founder 2026-12-11, ED-78 amendment); grants kept until the table is dropped
  'identity.free_org_approval': ['SELECT', 'INSERT'],
  'identity.signup_request': ['SELECT'],
  'identity.signup_funnel': ['SELECT'],
  // M6-BILL-01 (ED-79, migration 0560): an organisation's Razorpay subscription and the webhook events (read only)
  'identity.billing_subscription': ['SELECT'],
  'identity.billing_event': ['SELECT'],
  // M6-BILL-01 (ED-85, migration 0780): the operator manages the payment providers and the routing rules, and reads
  // which provider each organisation's subscription, mandate and payments use (and the counts that refuse a removal)
  'identity.payment_provider': ['SELECT', 'INSERT', 'UPDATE'],
  'identity.payment_route': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  // plan decision 37 (ED-88, migration 0798): the Prices page writes the price list and the currency of a paying country
  'identity.plan_price': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'identity.billing_currency_rule': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'identity.plan_subscription': ['SELECT'],
  'identity.payment_mandate': ['SELECT'],
  'identity.billing_payment': ['SELECT'],
  // M6-TOPS-04 (ED-82, migration 0620): the support console reads the active grants and starts and ends sessions
  'identity.support_grant_lookup': ['SELECT'],
  'identity.support_session_lookup': ['SELECT', 'INSERT', 'UPDATE'],
  // M6-TOPS-06 follow-up (ED-83, migration 0700): the Support requests page reads the copy of each message
  'identity.support_request_lookup': ['SELECT'],
  // ED-87 (migration 0830): the operator switches the languages on and off (and their "beta" mark)
  'identity.platform_language': ['SELECT'],
  // M6-TOPS-03 (ED-96, migration 0940): per-organisation usage; every process adds its counts through this role, the
  // scheduler's jobs roll up and delete, the console reads
  'identity.tenant_usage_hourly': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'identity.tenant_usage_daily': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  'identity.tenant_usage_summary': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  // M6-TOPS-02 (ED-94, migration 0890): Cancel organisation, Undo cancel and the legal hold
  'identity.tenant_lifecycle': ['SELECT', 'INSERT', 'UPDATE'],
  // ED-101 (migration 1000): the console's Settings (three rows, changed only), and the images, which are never
  // changed or deleted; every process reads the settings in force through this role
  'identity.service_setting': ['SELECT', 'UPDATE'],
  'identity.service_image': ['SELECT', 'INSERT'],
};
const OPERATOR_PRIVILEGES: RolePrivileges = {
  tables: OPERATOR_ROLE_PRIVILEGES,
  columns: {
    'identity.operator_account': {
      UPDATE: ['totp_last_used_step', 'last_login_at', 'updated_at'],
    },
    // M6-BILL-03 (ED-81, migration 0600): an operator marks a paid but unfinished sign-up's refund as done
    'identity.billing_subscription': {
      UPDATE: ['refund_status', 'resolved_at', 'resolved_by'],
    },
    // ED-85 (migration 0780): the same for the subscriptions of the payments engine
    'identity.plan_subscription': {
      UPDATE: ['refund_status', 'resolved_at', 'resolved_by'],
    },
    // ED-87 (migration 0830): a language's switches
    'identity.platform_language': {
      UPDATE: ['available', 'beta', 'updated_at', 'updated_by'],
    },
    // ED-86 (migration 0815): each organisation's paying country (the console's column and filter), nothing else of
    // the billing details
    'identity.billing_profile': {
      SELECT: ['tenant_id', 'country'],
    },
  },
};

const SIUD = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const;

/**
 * The sign-in role (M4-DB-01, ED-61, migration 0240): the `identity` tables of authentication and nothing else
 * (no USAGE on schema `app`, no operator table). The security log is append-only and blind (INSERT only); the
 * directory is read, and only its `status` column may change (suspend / reactivate).
 */
export const IDENTITY_ROLE_PRIVILEGES: RolePrivileges = {
  tables: {
    'identity.tenant_directory': ['SELECT'],
    'identity.login_identity': SIUD,
    // DELETE since 0280 (ED-65): an email changed by an administrator drops the login's password.
    'identity.credential': SIUD,
    'identity.mfa_factor': SIUD,
    'identity.mfa_recovery_code': SIUD,
    'identity.session': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.api_key_lookup': ['SELECT', 'INSERT', 'DELETE'],
    'identity.invitation_token': ['SELECT', 'INSERT', 'DELETE'],
    'identity.external_identity': ['SELECT', 'INSERT', 'DELETE'],
    'identity.security_event': ['INSERT'],
    'identity.password_reset_token': SIUD,
    'identity.mfa_challenge': SIUD,
    'identity.auth_throttle': SIUD,
    'identity.mobile_auth_code': SIUD,
    'identity.mobile_token': SIUD,
    // V1.1-6 (ED-109, migration 1080): the link in the receiver's mail is found before any tenant is known
    'identity.receipt_token': SIUD,
    // M5-API-02 (ED-75, migration 0440): the rate limit's counters, and the per-organisation override (read only;
    // our staff set it with the CLI as the owner)
    'identity.api_request_window': SIUD,
    'identity.tenant_api_limit': ['SELECT'],
    // M6-BILL-02 / M6-TOPS-01 (ED-77, ED-78, migrations 0510, 0520): self-service sign-up creates the organisation's
    // plan row and the checkout changes it; the sign-up requests, the funnel (append-only) and the approvals it uses up
    'identity.tenant_plan': ['SELECT', 'INSERT', 'UPDATE'],
    // free_org_approval: unused since 0.6.7 (ED-78 amendment of 2026-12-11); grants kept until the table is dropped
    'identity.free_org_approval': ['SELECT', 'UPDATE'],
    'identity.signup_request': SIUD,
    'identity.signup_funnel': ['INSERT'],
    // M6-BILL-01 (ED-79, migration 0560): Razorpay checkouts, their verification and the webhook write the
    // subscriptions and the events received, and a plan change caused by Razorpay is written to the operator audit
    // log (append-only, like the retention role's purge entry) in the same transaction as the plan row
    'identity.billing_subscription': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.billing_event': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.operator_audit': ['INSERT'],
    // M6-BILL-01/03/05 (ED-85, migration 0780): checkout, confirmation, webhooks, the renewal scheduler and the
    // billing details: the providers and routes are read (to route and decrypt), never written; the subscriptions,
    // mandates, payments, webhook events, billing profiles, invoice series and invoices are written
    'identity.payment_provider': ['SELECT'],
    'identity.payment_route': ['SELECT'],
    // plan decision 37 (ED-88, migration 0798): checkouts, the plan page and the renewals read the price list
    'identity.plan_price': ['SELECT'],
    'identity.billing_currency_rule': ['SELECT'],
    'identity.plan_subscription': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.payment_mandate': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.billing_payment': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.payment_event': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.billing_profile': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.invoice_series': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.billing_invoice': ['SELECT', 'INSERT', 'UPDATE'],
    // ED-85 phase 2 (0.7.2, migration 0795): an operator's refund runs in the payments engine on this pool (the
    // refund, its payment and its credit note in one transaction); the providers' webhooks update its state
    'identity.billing_refund': ['SELECT', 'INSERT', 'UPDATE'],
    // AUDIT B.159 (migration 1121): the notice of a price increase per subscription, written and mailed by the engine
    'identity.price_notice': ['SELECT', 'INSERT', 'UPDATE'],
    // M6-MOBL-02 (ED-80, migration 0580): "Delete my account" and an Administrator's deletion of an account: the
    // request, its confirmation and cancel links (the erasure itself is the retention role's)
    'identity.account_deletion': SIUD,
    // M6-TOPS-04 (ED-82, migration 0620): an Administrator grants and revokes support access; every support request
    // is authenticated against its session (last seen, ended), and a revocation ends the sessions
    'identity.support_grant_lookup': ['SELECT', 'INSERT', 'UPDATE'],
    'identity.support_session_lookup': ['SELECT', 'UPDATE'],
    // M6-TOPS-06 follow-up (ED-83, migration 0700): the api copies each Contact support message for the operator
    // console, blind (INSERT only, like the security log)
    'identity.support_request_lookup': ['INSERT'],
  },
  columns: {
    'identity.tenant_directory': { UPDATE: ['status'] },
    // AUDIT B.109 (migration 0850): the authentication of a support session accepts it only while the operator who
    // started it is active; the id and the status of the account, nothing else of it
    'identity.operator_account': { SELECT: ['id', 'status'] },
  },
};

/**
 * What the runtime role (every tenant query of api, worker and scheduler) may do in schema `identity` (ED-61):
 * read the directory (every role checks an organisation's status) and insert into it (`app.provision_tenant`
 * creates the row in the tenant's creation transaction). Nothing else: no password, session, token, MFA,
 * throttle, security-log or operator row.
 */
export const RUNTIME_IDENTITY_PRIVILEGES: RolePrivileges = {
  tables: {
    'identity.tenant_directory': ['SELECT', 'INSERT'],
    // ED-87 (migration 0830): which languages the operator switched on (a person's effective language, a mail's)
    'identity.platform_language': ['SELECT'],
  },
  // M6-BILL-02 (ED-77, migration 0510): every role reads its organisation's plan (entitlements), like the status;
  // only the plan columns, never the note, the sign-up email or the payment provider's reference
  columns: {
    // M6-TOPS-05 (ED-94, migration 0890): the storage clean-up never removes a file of an organisation under a legal hold
    'identity.tenant_lifecycle': { SELECT: ['tenant_id', 'legal_hold'] },
    // ED-101 (migration 1000): only which settings are switched on, never a setting or a secret
    'identity.service_setting': { SELECT: ['section', 'active', 'version'] },
    'identity.tenant_plan': {
      SELECT: [
        'tenant_id',
        'plan_key',
        'payment',
        'asset_limit',
        'user_limit',
        'addons',
        'contract_start',
        'contract_end',
        'grace_days',
        // M6-TOPS-03 (ED-81, migration 0600): the operator's storage and audit-retention overrides
        'storage_limit_bytes',
        'audit_retention_months',
      ],
    },
  },
};

const TABLE_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
];
/** Column privileges exist for these only. */
const COLUMN_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];

/**
 * An ordinary login role of ours: no CREATEROLE, CREATEDB, REPLICATION, no CREATE on the database, member of no
 * role, owns nothing; `appUsage: false` = no USAGE on schema `app` (no tenant data at all).
 */
async function auditLoginRole(
  client: Queryable,
  role: string,
  opts: { appUsage: boolean; mayOwnObjects?: boolean },
): Promise<string[] | null> {
  const violations: string[] = [];
  const found = await client.query(
    `select r.rolcreaterole, r.rolcreatedb, r.rolreplication,
            has_database_privilege(r.oid, current_database(), 'CREATE') as db_create,
            has_schema_privilege(r.oid, 'app', 'USAGE') as app_usage,
            (select string_agg(n.nspname, ', ' order by n.nspname) from pg_namespace n
              where n.nspname in ('app', 'identity', 'public')
                and has_schema_privilege(r.oid, n.oid, 'CREATE')) as schema_create,
            (select count(*)::int from pg_auth_members m where m.member = r.oid) as memberships,
            (select count(*)::int from pg_class c where c.relowner = r.oid) as owned
       from pg_roles r where r.rolname = $1`,
    [role],
  );
  const o = found.rows[0];
  if (!o) return null;
  if (o.rolcreaterole) violations.push(`${role} has CREATEROLE`);
  if (o.rolcreatedb) violations.push(`${role} has CREATEDB`);
  if (o.rolreplication) violations.push(`${role} has REPLICATION`);
  if (o.db_create) violations.push(`${role} has CREATE on the database`);
  if (o.schema_create) violations.push(`${role} has CREATE on schema ${String(o.schema_create)}`);
  if (o.app_usage && !opts.appUsage) {
    violations.push(`${role} has USAGE on schema app (tenant data)`);
  }
  if (Number(o.memberships) > 0) violations.push(`${role} is a member of another role`);
  if (Number(o.owned) > 0 && !opts.mayOwnObjects) violations.push(`${role} owns objects`);
  return violations;
}

/**
 * `role`'s privileges on every relation of `schemas` against {@link RolePrivileges}, both ways: a privilege the set
 * does not list is a violation ("<role> has X on t" / "<role> has column X on t"), and so is one it lists that the
 * role lacks ("<role> lacks X on t").
 */
export async function auditRolePrivileges(
  client: Queryable,
  role: string,
  expected: RolePrivileges,
  schemas: readonly string[],
  options: { skipPartitions?: boolean } = {},
): Promise<string[]> {
  const violations: string[] = [];
  const { rows } = await client.query(
    `select n.nspname || '.' || c.relname as rel, p.priv,
            has_table_privilege($1, c.oid, p.priv) as whole,
            case when p.priv = any($4::text[])
                 then has_any_column_privilege($1, c.oid, p.priv)
                 else has_table_privilege($1, c.oid, p.priv) end as any_column
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      cross join unnest($2::text[]) as p(priv)
      where n.nspname = any($3::text[]) and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and not ($5::boolean and c.relispartition)`,
    [role, TABLE_PRIVILEGES, schemas, COLUMN_PRIVILEGES, options.skipPartitions ?? false],
  );
  const seen = new Set<string>();
  for (const g of rows) {
    const rel = String(g.rel);
    const priv = String(g.priv);
    seen.add(rel);
    const allowed = expected.tables[rel] ?? [];
    const columnGrant = expected.columns?.[rel]?.[priv];
    if (g.whole && !allowed.includes(priv)) {
      violations.push(`${role} has ${priv} on ${rel}`);
    } else if (!g.whole && allowed.includes(priv)) {
      violations.push(`${role} lacks ${priv} on ${rel}`);
    } else if (!g.whole && g.any_column && !columnGrant) {
      violations.push(`${role} has column ${priv} on ${rel}`);
    }
  }
  for (const rel of Object.keys(expected.tables)) {
    if (!seen.has(rel)) violations.push(`${role}: ${rel} does not exist`);
  }
  for (const [rel, byPriv] of Object.entries(expected.columns ?? {})) {
    for (const [priv, columns] of Object.entries(byPriv)) {
      const { rows: cols } = await client.query(
        `select a.attname,
                has_column_privilege($1, a.attrelid, a.attnum, $3) as granted
           from pg_attribute a
          where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped`,
        [role, rel, priv],
      );
      for (const c of cols) {
        const name = String(c.attname);
        if (c.granted && !columns.includes(name)) {
          violations.push(`${role} may ${priv} ${rel}.${name}`);
        } else if (!c.granted && columns.includes(name)) {
          violations.push(`${role} lacks ${priv} on ${rel}.${name}`);
        }
      }
    }
  }
  return violations;
}

/**
 * Role audit of the narrow login roles (ED-58, ED-61): `app_operator` and `app_identity` are ordinary login roles
 * with no USAGE on schema `app`, whose privileges on the application schemas are exactly their sets; `app_user`
 * holds exactly {@link RUNTIME_IDENTITY_PRIVILEGES} in schema `identity`. Together: the console cannot read tenant
 * data, the sign-in role cannot read tenant data, and a tenant query can reach no password, session, token or
 * operator row.
 */
async function auditNarrowRoles(client: Queryable): Promise<string[]> {
  const violations: string[] = [];
  for (const [role, expected] of [
    ['app_operator', OPERATOR_PRIVILEGES],
    ['app_identity', IDENTITY_ROLE_PRIVILEGES],
  ] as const) {
    const basics = await auditLoginRole(client, role, { appUsage: false });
    if (!basics) {
      violations.push(`role ${role} does not exist (run docker/postgres/init/01-roles.sql)`);
      continue;
    }
    violations.push(...basics);
    violations.push(
      ...(await auditRolePrivileges(client, role, expected, ['app', 'identity', 'public'])),
    );
  }
  violations.push(
    ...(await auditRolePrivileges(client, 'app_user', RUNTIME_IDENTITY_PRIVILEGES, ['identity'])),
  );
  violations.push(...(await auditRetentionRole(client)));
  return violations;
}

/** The organisation's sign-in and control-plane rows the retention role reads and deletes (ED-62). */
export const RETENTION_IDENTITY_TABLES = [
  'login_identity',
  'credential',
  'mfa_factor',
  'mfa_recovery_code',
  'mfa_challenge',
  'session',
  'mobile_token',
  'mobile_auth_code',
  'password_reset_token',
  'invitation_token',
  // V1.1-6 (ED-109): the organisation's confirmation links
  'receipt_token',
  'api_key_lookup',
  'external_identity',
  'security_event',
  'tenant_directory',
  'tenant_overview',
  // M5-API-02 (ED-75): the organisation's rate limit counters and override
  'api_request_window',
  'tenant_api_limit',
  // M6 (ED-77, ED-78): the organisation's plan, its completed sign-up and the sign-up funnel events
  'tenant_plan',
  'signup_request',
  'signup_funnel',
  // M6-BILL-01 (ED-79): the organisation's Razorpay subscriptions and webhook events
  'billing_subscription',
  'billing_event',
  // M6-BILL-01 (ED-85): the payments engine's subscriptions, mandates, payments, webhook events and billing details;
  // the refunds (0795) point at the payments. AUDIT B.163 (ED-112, migration 1140): the purge keeps the subscriptions,
  // payments, refunds and event ids; the billing retention deletes them, with the invoices and credit notes, after 8
  // financial years
  'billing_invoice',
  'billing_refund',
  'billing_payment',
  'payment_mandate',
  // AUDIT B.159 (1121): the notices of price increases point at the subscriptions
  'price_notice',
  'plan_subscription',
  'payment_event',
  'billing_profile',
  // M6-MOBL-02 (ED-80): the organisation's account deletions (the scheduler erases the due ones and deletes the row)
  'account_deletion',
  // M6-TOPS-04 (ED-82): its support sessions and grants (the sessions point at the grants)
  'support_session_lookup',
  'support_grant_lookup',
  // M6-TOPS-06 follow-up (ED-83): the copies of its Contact support messages
  'support_request_lookup',
  // M6-TOPS-03 (ED-96): its usage counters
  'tenant_usage_hourly',
  'tenant_usage_daily',
  'tenant_usage_summary',
  // M6-TOPS-02 (ED-94): its cancellation and legal hold (the scheduler's purge reads it; it goes with the organisation)
  'tenant_lifecycle',
] as const;

/** Columns the retention role may update (DSAR anonymisation in place, Contact support messages cleared, and the directory's status). */
export const RETENTION_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  'app.person': {
    UPDATE: [
      'display_name',
      'first_name',
      'last_name',
      'email',
      'phone',
      'employee_ref',
      'department',
      'job_title',
      'notes',
      'status',
      'archived_at',
    ],
  },
  'app.user_account': {
    UPDATE: [
      'email',
      'display_name',
      'status',
      'locale',
      'timezone',
      'mfa_enabled',
      'last_login_at',
      'archived_at',
    ],
  },
  'identity.tenant_directory': { UPDATE: ['status'] },
  // V1.1-6 (ED-109, migration 1080): a person's erasure clears what the receiver typed
  'app.assignment': { UPDATE: ['acceptance_typed_name', 'acceptance_comment'] },
  // M6-TOPS-03 (ED-81, migration 0600): the storage counter's trigger runs when the organisation purge or a person's
  // erasure deletes attachments
  'app.plan_usage': { UPDATE: ['storage_bytes', 'updated_at'] },
  // ED-83 amendment (founder 2026-12-11, migration 0720): a person's erasure clears the text and the user agent of
  // their Contact support messages
  'app.support_request': { UPDATE: ['message', 'user_agent'] },
  // 0.8.5 (ED-93, migration 0880): the scheduled sign-up sweep clears an expired request's secrets (F-2); erasure clears
  // the organisation's sign-up email and the console's owner address (F-3); the retention periods of the operator audit
  // and of the operator sessions read only the columns of their rule (F-1)
  // ... and (0.8.7, ED-98, migration 0980) the provider identity of a sign-up made with Google or Microsoft
  'identity.signup_request': {
    UPDATE: ['status', 'password_hash', 'token_hash', 'federated_provider', 'federated_subject'],
  },
  'identity.tenant_plan': { UPDATE: ['signup_email'] },
  'identity.tenant_overview': { UPDATE: ['owner_email'] },
  'identity.operator_audit': { SELECT: ['id', 'at', 'action'] },
  'identity.operator_session': { SELECT: ['id', 'expires_at', 'idle_expires_at', 'revoked_at'] },
  // M6-TOPS-02 (ED-94, migration 0890): the scheduler records the last notice before the purge
  'identity.tenant_lifecycle': { UPDATE: ['purge_after', 'purge_notice_at', 'updated_at'] },
  // AUDIT B.163 (ED-112, migration 1140): the purge keeps the payment records without the payer's personal data and
  // never charged again
  'identity.plan_subscription': {
    UPDATE: [
      'customer_name',
      'customer_email',
      'customer_phone',
      'created_by',
      'refund_note',
      'mandate_id',
      'next_charge_at',
      'cancel_at_period_end',
      'status',
      'abandoned_at',
      'ended_at',
      'updated_at',
    ],
  },
  'identity.billing_payment': { UPDATE: ['status', 'failure_reason', 'updated_at'] },
};

/**
 * Role audit of `app_retention` (M4-DB-02, ED-62): an ordinary login role (member of nothing, no CREATE...) whose
 * privileges are exactly SELECT and DELETE on EVERY tenant table of schema `app` (read from the catalogue: a tenant
 * table created without the grant is reported), the columns above, SELECT and DELETE on the organisation's sign-in
 * rows, INSERT on the operator audit and on the audit log (an organisation's `audit_log.purged` entry, ED-73),
 * nothing else (no other INSERT, no UPDATE of the audit log or the asset history). It owns exactly the monthly partitions of `audit_log`, `asset_history` and `webhook_delivery` (so that it alone drops
 * them), every one of them, and nothing else; `app_owner` is a member of it (the partition hand-over).
 */
async function auditRetentionRole(client: Queryable): Promise<string[]> {
  const violations: string[] = [];
  const basics = await auditLoginRole(client, 'app_retention', {
    appUsage: true,
    mayOwnObjects: true,
  });
  if (!basics) {
    return ['role app_retention does not exist (run docker/postgres/init/01-roles.sql)'];
  }
  violations.push(...basics);
  const { rows: tenantTables } = await client.query(`
    select 'app.' || c.relname as rel from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition`);
  const tables: Record<string, readonly string[]> = {};
  for (const t of tenantTables) tables[String(t.rel)] = ['SELECT', 'DELETE'];
  // M5-AUD-02 (ED-73, migration 0400): an organisation's audit purge writes its own `audit_log.purged` entry
  tables['app.audit_log'] = ['SELECT', 'DELETE', 'INSERT'];
  for (const t of RETENTION_IDENTITY_TABLES) tables[`identity.${t}`] = ['SELECT', 'DELETE'];
  // ED-93 (migration 0880): the retention periods of the operator audit and the operator sessions
  tables['identity.operator_audit'] = ['INSERT', 'DELETE'];
  tables['identity.operator_session'] = ['DELETE'];
  // M6-TOPS-02 (ED-94, migration 0890): the tombstone of a purged organisation, append-only
  tables['identity.tenant_tombstone'] = ['SELECT', 'INSERT'];
  violations.push(
    ...(await auditRolePrivileges(
      client,
      'app_retention',
      { tables, columns: RETENTION_COLUMNS },
      ['app', 'identity', 'public'],
      // it owns the monthly partitions (checked below); nobody holds a grant on any partition (schema lint)
      { skipPartitions: true },
    )),
  );
  const { rows: owned } = await client.query(`
    select c.relname, r.rolname as owner,
           exists (select 1 from pg_inherits i join pg_class p on p.oid = i.inhparent
                    where i.inhrelid = c.oid and p.relnamespace = 'app'::regnamespace
                      and p.relname in ('audit_log', 'asset_history', 'webhook_delivery')
                      and c.relname ~ ('^' || p.relname || '_[0-9]{4}_[0-9]{2}$')) as monthly
      from pg_class c join pg_roles r on r.oid = c.relowner
     -- tables only: a table's indexes and TOAST table follow its owner
     where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
       and (r.rolname = 'app_retention'
        or (c.relnamespace = 'app'::regnamespace and c.relispartition
            and c.relname ~ '^(audit_log|asset_history|webhook_delivery)_[0-9]{4}_[0-9]{2}$'))`);
  for (const o of owned) {
    if (o.owner === 'app_retention' && !o.monthly) {
      violations.push(`app_retention owns ${String(o.relname)}`);
    } else if (o.owner !== 'app_retention' && o.monthly) {
      violations.push(`app.${String(o.relname)} is not owned by app_retention (it cannot drop it)`);
    }
  }
  const { rows: member } = await client.query(
    `select pg_has_role('app_owner', 'app_retention', 'USAGE') as ok`,
  );
  if (!member[0]?.ok) {
    violations.push(
      'app_owner is not a member of app_retention (run docker/postgres/init/01-roles.sql)',
    );
  }
  return violations;
}
