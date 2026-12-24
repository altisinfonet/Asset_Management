import { randomBytes } from 'node:crypto';
import { organisationDefaults } from '@assettracker/schemas';
import { bootstrapTenant, ensureDefaultCategories } from '../bootstrap/bootstrap-tenant.js';
import {
  demoKindOf,
  findTenantBySlug,
  SALES_DEMO_OWNER_SETTING,
  SALES_DEMO_SETTING,
  salesDemoOwnerOf,
  seedStocktake,
  tenantObjectKeysOf,
  tenantSettings,
  wipeDemoTenant,
} from '../demo/index.js';
import type { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { SecretBox, StorageAdapter } from '../ports/index.js';
import type { IDENTITY_TENANT_TABLES } from '../retention/tenant-purge.js';
import { seedTenantData } from '../seed/seed.js';
import type { TenancyService, Tx } from '../tenancy/index.js';
import { DEFAULT_STATUS_LABELS } from './status-labels.js';

/** The organisation's slug unless configured (`SALES_DEMO_TENANT_SLUG`) or given (`--slug`). */
export const DEFAULT_SALES_SLUG = 'sales-demo';
export const SALES_ORGANISATION_NAME = 'Axemtra Sales Demo';
export const SALES_OWNER_NAME = 'Demo Owner';
/** The Owner holds the Administrator role, organisation-wide: the founder shows every screen. */
export const SALES_OWNER_ROLE = 'tenant_admin';
/** The fake domain of the demo data (RFC 2606). */
const SALES_DOMAIN = 'sales-demo.example';
const MAX_REFILL_ATTEMPTS = 3;

/**
 * What a reset keeps of the organisation: the organisation, its company and built-in roles, the Owner's login (user,
 * role, notification choices, phones), its plan usage, onboarding and daily-job ledgers, the mail queue and support
 * access. Unlike App Review, the status labels, label templates and notification rules are deleted and written again,
 * so what a prospect changed there is undone too.
 */
export const SALES_KEEP_TABLES: ReadonlySet<string> = new Set([
  'tenant',
  'company',
  'role',
  'role_assignment',
  'user_account',
  'notification_preference',
  'plan_usage',
  'tenant_onboarding',
  'daily_job_run',
  'mail_outbox',
  'support_grant',
  'support_session',
  'push_device',
]);

/** Sign-in rows of the organisation a reset deletes, all of them. */
export const SALES_RESET_IDENTITY_TABLES = [
  'api_key_lookup',
  'invitation_token',
  'password_reset_token',
  'account_deletion',
  'receipt_token',
  'billing_profile',
] as const satisfies ReadonlyArray<(typeof IDENTITY_TENANT_TABLES)[number]>;

/** Sign-in rows of every login but the Owner's: the Owner keeps the password, sessions, two-step sign-in and links. */
export const SALES_USER_IDENTITY_TABLES = [
  'login_identity',
  'credential',
  'session',
  'mfa_factor',
  'mfa_recovery_code',
  'mfa_challenge',
  'mobile_auth_code',
  'external_identity',
] as const satisfies ReadonlyArray<(typeof IDENTITY_TENANT_TABLES)[number]>;

/**
 * The kept tables whose rows name a user: only the Owner's stay. Every foreign key from a kept table to
 * `app.user_account` must be here, or the delete of another login fails (a NULL value is kept: `col <> owner`).
 */
export const SALES_USER_APP_TABLES = [
  ['role_assignment', 'user_id'],
  ['notification_preference', 'user_id'],
  ['push_device', 'user_id'],
  ['support_grant', 'granted_by'],
] as const;

/**
 * Rows that point at a support grant of another login rather than naming the user: they go with the grant (an ended
 * support session is kept on its own, so without this every later reset would fail on its foreign key). The grant's
 * copies on the sign-in side go too, so the operator console never shows a grant that no longer exists.
 */
export const SALES_USER_VIA_TABLES = [
  {
    table: 'app.support_session',
    column: 'grant_id',
    parent: 'app.support_grant',
    parentUserColumn: 'granted_by',
  },
  {
    table: 'identity.support_session_lookup',
    column: 'grant_id',
    parent: 'app.support_grant',
    parentUserColumn: 'granted_by',
  },
  {
    table: 'identity.support_grant_lookup',
    column: 'id',
    parent: 'app.support_grant',
    parentUserColumn: 'granted_by',
  },
] as const;

export class SalesDemoRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SalesDemoRefusedError';
  }
}

export interface SalesDemoDeps {
  /** The runtime role (`DATABASE_URL`): the demo data, in the organisation's tenant transaction. */
  tenancy: TenancyService;
  /** The retention role (`RETENTION_DATABASE_URL`): the wipe. */
  retention: TenancyService;
  /** The sign-in pool (`IDENTITY_DATABASE_URL`): the Owner's login. */
  identity: IdentityDb;
  storage?: StorageAdapter | null;
  secretBox?: SecretBox;
  /** Where a failed refill attempt is reported (its error message only). Default: `console.warn`. */
  warn?: (message: string) => void;
  /** Test seam only: runs in each refill transaction, after the organisation's row is written. */
  beforeRefill?: (attempt: number) => Promise<void>;
}

/** What a reset wrote. `loans` counts `app.assignment` rows; `records` is the sum of the five. */
export interface DemoWritten {
  records: number;
  assets: number;
  people: number;
  locations: number;
  loans: number;
  licences: number;
}

export interface SalesResetResult {
  tenantId: string;
  slug: string;
  /** Rows deleted per table. */
  deleted: Record<string, number>;
  written: DemoWritten;
  /** The refill transactions it took (1 unless one failed). */
  attempts: number;
}

/** A password for the Owner: 20 random characters, shown once. */
export function generateSalesOwnerPassword(): string {
  return `Demo-${randomBytes(15).toString('base64url')}`;
}

async function demoWritten(trx: Tx): Promise<DemoWritten> {
  const [assets, people, locations, loans, licences] = [
    await trx.asset.count(),
    await trx.person.count(),
    await trx.location.count(),
    await trx.assignment.count(),
    await trx.license.count(),
  ];
  return {
    records: assets + people + locations + loans + licences,
    assets,
    people,
    locations,
    loans,
    licences,
  };
}

/** The Owner holds exactly one role assignment: Administrator, organisation-wide. */
async function setOwnerRole(trx: Tx, tenantId: string, userId: string): Promise<void> {
  const role = await trx.role.findFirstOrThrow({
    where: { key: SALES_OWNER_ROLE, is_builtin: true },
    select: { id: true },
  });
  await trx.role_assignment.deleteMany({ where: { user_id: userId } });
  await trx.role_assignment.create({
    data: {
      id: uuidv7(),
      tenant_id: tenantId,
      user_id: userId,
      role_id: role.id,
      scope_type: 'tenant',
    },
  });
}

/**
 * One reset of an organisation at a time, whoever asked (the console's job or the CLI). The lock is held by a
 * transaction of its own on the retention pool (which therefore needs a second connection for the wipe): the pool
 * goes through PgBouncer in transaction mode, where a session-level advisory lock would not stay with its caller.
 * The end of that transaction releases it, also after a failure or a lost process. Its key is not the console's
 * request lock: a request must answer while a reset runs, and a job must not be refused by its own request.
 */
function withResetLock<T>(
  retention: TenancyService,
  tenantId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return retention.withPreTenantTx(
    async (trx) => {
      const [lock] = await trx.$queryRaw<Array<{ taken: boolean }>>`
        select pg_try_advisory_xact_lock(hashtextextended(${`sales_demo.reset.run:${tenantId}`}, 0)) as taken`;
      if (!lock?.taken) {
        throw new SalesDemoRefusedError('A reset of this organisation is already running.');
      }
      return fn();
    },
    // longer than the wipe and every refill attempt together
    { maxWaitMs: 30_000, timeoutMs: 60 * 60_000 },
  );
}

/** The marked organisation and its Owner, or a refusal. Nothing is changed before this passes. */
async function salesDemoTarget(
  deps: SalesDemoDeps,
  target: { tenantId: string } | { slug: string },
): Promise<{ tenantId: string; slug: string; ownerId: string }> {
  const found =
    'slug' in target
      ? await findTenantBySlug(deps.tenancy, target.slug).then((t) =>
          t ? { tenantId: t.tenantId, slug: target.slug } : null,
        )
      : await deps.tenancy
          .withPreTenantTx((trx) =>
            trx.tenant_directory.findUnique({
              where: { tenant_id: target.tenantId },
              select: { slug: true },
            }),
          )
          .then((t) => (t ? { tenantId: target.tenantId, slug: t.slug } : null));
  const name = 'slug' in target ? target.slug : target.tenantId;
  if (!found) throw new SalesDemoRefusedError(`No organisation ${name}.`);
  const settings = await tenantSettings(deps.tenancy, found.tenantId);
  const kind = demoKindOf(settings);
  if (kind === 'app_review') {
    throw new SalesDemoRefusedError(
      `${found.slug} is the App Review demo organisation: nothing was reset.`,
    );
  }
  if (kind !== 'sales_demo') {
    throw new SalesDemoRefusedError(
      `${found.slug} is not the sales demo organisation (cli demo:sales-tenant creates it): nothing was reset.`,
    );
  }
  const ownerId = salesDemoOwnerOf(settings);
  // the wipe keeps this one login and deletes every other: it must be a login of THIS organisation
  const ownerHere =
    ownerId !== null &&
    (await deps.tenancy.withTenantTx({ tenantId: found.tenantId }, (trx) =>
      trx.user_account.count({ where: { id: ownerId } }),
    )) === 1;
  if (!ownerId || !ownerHere) {
    throw new SalesDemoRefusedError(
      `${found.slug} has no Owner login of its own (settings.${SALES_DEMO_OWNER_SETTING}): nothing was reset.`,
    );
  }
  return { ...found, ownerId };
}

/**
 * Puts the sales demo organisation back to its demo data (ED-110), one reset at a time ({@link withResetLock}):
 *  1. refused unless it is marked `sales_demo` (and not `app_review`) with an Owner who is a login of its own;
 *  2. as the retention role, in ONE statement: every row of every tenant table but {@link SALES_KEEP_TABLES}, every
 *     login but the Owner's (app and sign-in rows), the roles that are not built in, the scoped role assignments and
 *     the sign-in rows of {@link SALES_RESET_IDENTITY_TABLES}; then the stored files, so a failed wipe keeps them;
 *  3. as the runtime role, in ONE tenant transaction: the organisation's name and default settings, its company, the
 *     Owner active as Administrator, the default status labels, categories and label templates, the demo data and an
 *     open stocktake. A failed refill is tried again from the wiped state, at most 3 times in all;
 *  4. on the sign-in pool: the Owner's login active and unlocked. Sessions and two-step sign-in are kept.
 */
export async function resetSalesDemoTenant(
  deps: SalesDemoDeps,
  target: { tenantId: string } | { slug: string },
): Promise<SalesResetResult> {
  const found = await salesDemoTarget(deps, target);
  return withResetLock(deps.retention, found.tenantId, () => resetTarget(deps, found));
}

async function resetTarget(
  deps: SalesDemoDeps,
  { tenantId, slug, ownerId }: { tenantId: string; slug: string; ownerId: string },
): Promise<SalesResetResult> {
  const keys = await tenantObjectKeysOf(deps.retention, tenantId);
  const deleted = await wipeDemoTenant(deps.retention, tenantId, {
    keepTables: SALES_KEEP_TABLES,
    identityTables: SALES_RESET_IDENTITY_TABLES,
    keepUserId: ownerId,
    userScopedApp: SALES_USER_APP_TABLES,
    userScopedIdentity: SALES_USER_IDENTITY_TABLES,
    userScopedVia: SALES_USER_VIA_TABLES,
    dropNonBuiltinRoles: true,
    locationScopedAssignments: true,
  });
  if (deps.storage) for (const key of keys) await deps.storage.delete(key);

  // ED-110: one transaction cannot span the two roles; a failed refill rolls back to the wiped state and is retried
  let written: DemoWritten;
  let attempts = 1;
  for (; ; attempts++) {
    try {
      written = await refill(deps, tenantId, slug, ownerId, attempts);
      break;
    } catch (err) {
      (deps.warn ?? ((m: string) => console.warn(m)))(
        `sales demo reset of ${slug}: refill attempt ${attempts} of ${MAX_REFILL_ATTEMPTS} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      if (attempts >= MAX_REFILL_ATTEMPTS) throw err;
    }
  }

  await deps.identity.tx(async (itx) => {
    await itx.login_identity.updateMany({
      where: { tenant_id: tenantId, user_id: ownerId },
      data: { status: 'active' },
    });
    await itx.credential.updateMany({
      where: { tenant_id: tenantId, user_id: ownerId },
      data: { failed_attempts: 0, locked_until: null },
    });
  });
  return { tenantId, slug, deleted, written, attempts };
}

function refill(
  deps: SalesDemoDeps,
  tenantId: string,
  slug: string,
  ownerId: string,
  attempt: number,
): Promise<DemoWritten> {
  return deps.tenancy.withTenantTx(
    { tenantId },
    async (trx) => {
      const us = organisationDefaults('US');
      const settings = JSON.stringify({
        [SALES_DEMO_SETTING]: true,
        [SALES_DEMO_OWNER_SETTING]: ownerId,
      });
      // branding is an operator setting (ED-101): there is none of the organisation to restore
      await trx.$executeRaw`
        update app.tenant
           set name = ${SALES_ORGANISATION_NAME}, settings = ${settings}::jsonb, base_currency = 'USD',
               language = 'en', locale = 'en-US', time_zone = 'UTC', country = 'US',
               first_day_of_week = ${us.first_day_of_week}::smallint,
               financial_year_start_month = ${us.financial_year_start_month}::smallint
         where id = ${tenantId}::uuid`;
      await deps.beforeRefill?.(attempt);
      await trx.company.updateMany({
        where: { is_default: true },
        data: { name: SALES_ORGANISATION_NAME, code: null, archived_at: null },
      });
      // mfa_enabled is the Owner's own: a reset never turns two-step sign-in off
      await trx.user_account.update({
        where: { id: ownerId },
        data: { status: 'active', archived_at: null },
      });
      await setOwnerRole(trx, tenantId, ownerId);
      await trx.status_label.createMany({
        data: DEFAULT_STATUS_LABELS.map((l) => ({ id: uuidv7(), tenant_id: tenantId, ...l })),
      });
      await ensureDefaultCategories(trx, tenantId);
      await trx.$executeRaw`select app.seed_label_templates(${tenantId}::uuid)`;
      await seedTenantData(
        trx,
        null,
        tenantId,
        { name: SALES_ORGANISATION_NAME, slug, domain: SALES_DOMAIN, plan: 'pro' },
        deps.secretBox,
        { logins: false, webhooks: false },
      );
      await seedStocktake(trx, tenantId, ownerId);
      return demoWritten(trx);
    },
    { maxWaitMs: 30_000, timeoutMs: 10 * 60_000 },
  );
}

/**
 * Creates the sales demo organisation, or makes sure it is complete (`cli demo:sales-tenant`, ED-110): the
 * organisation (Pro, marked `sales_demo` with its Owner), the ONE Owner login (Administrator, active, a password), then
 * a reset to the demo data on creation or with `reset`. Another `email` changes the Owner's address. The password is
 * returned when one was set (creation, `newPassword`, or a login without one): shown ONCE, never stored in clear. An
 * existing organisation that is not the sales demo organisation is refused (a typo must never wipe a customer).
 */
export async function ensureSalesTenant(
  deps: SalesDemoDeps & { hashPassword: (password: string) => Promise<string> },
  input: { slug: string; email?: string; newPassword?: boolean; reset?: boolean },
): Promise<SalesResetResult & { created: boolean; password: string | null; ownerEmail: string }> {
  const existing = await findTenantBySlug(deps.tenancy, input.slug);
  let ownerId: string | null = null;
  if (existing) {
    const settings = await tenantSettings(deps.tenancy, existing.tenantId);
    const kind = demoKindOf(settings);
    if (kind === 'app_review') {
      throw new SalesDemoRefusedError(
        `The organisation ${input.slug} is the App Review demo organisation: nothing was changed.`,
      );
    }
    if (kind !== 'sales_demo') {
      throw new SalesDemoRefusedError(
        `The organisation ${input.slug} exists and is not the sales demo organisation: nothing was changed.`,
      );
    }
    ownerId = salesDemoOwnerOf(settings);
  } else if (!input.email) {
    throw new SalesDemoRefusedError(
      '--email is needed the first time: use an address you read (the demo sends mail only to it).',
    );
  }
  const email = input.email?.trim().toLowerCase();

  const created = !existing;
  let tenantId: string;
  if (existing) {
    tenantId = existing.tenantId;
  } else {
    // the ONE organisation-creation path; the mark is written in its transaction, so it never exists unmarked
    const boot = await bootstrapTenant(
      { tenancy: deps.tenancy, identity: deps.identity },
      {
        name: SALES_ORGANISATION_NAME,
        slug: input.slug,
        adminEmail: email!,
        adminName: SALES_OWNER_NAME,
        baseCurrency: 'USD',
        country: 'US',
        timeZone: 'UTC',
      },
      {
        offerSetupGuide: false,
        onCreated: (trx, result) =>
          trx.$executeRaw`
            update app.tenant
               set settings = coalesce(settings, '{}'::jsonb)
                              || jsonb_build_object(${SALES_DEMO_SETTING}::text, true,
                                                    ${SALES_DEMO_OWNER_SETTING}::text, ${result.adminUserId}::text)
             where id = ${result.tenantId}::uuid`.then(() => undefined),
      },
    );
    tenantId = boot.tenantId;
    ownerId = boot.adminUserId;
  }
  const owner = ownerId;

  const ownerEmail = await deps.tenancy.withTenantTx({ tenantId }, async (trx) => {
    const row = owner
      ? await trx.user_account.findUnique({ where: { id: owner }, select: { email: true } })
      : null;
    if (!owner || !row) {
      throw new SalesDemoRefusedError(
        `The organisation ${input.slug} has no Owner login of its own (settings.${SALES_DEMO_OWNER_SETTING}): nothing was changed.`,
      );
    }
    if (email) {
      const [taken] = await trx.$queryRaw<Array<{ id: string }>>`
        select id::text as id from app.user_account where lower(email) = ${email} and id <> ${owner}::uuid limit 1`;
      if (taken) {
        throw new SalesDemoRefusedError(
          `Another login of the organisation ${input.slug} already uses ${email}: nothing was changed.`,
        );
      }
    }
    await trx.user_account.update({
      where: { id: owner },
      data: { status: 'active', archived_at: null, ...(email ? { email } : {}) },
    });
    await setOwnerRole(trx, tenantId, owner);
    return email ?? row.email.toLowerCase();
  });
  const ownerUserId = owner!;

  // ED-61: the sign-in row points at the user row, so it is written after that commit
  await deps.identity.tx(async (itx) => {
    const key = { tenant_id_user_id: { tenant_id: tenantId, user_id: ownerUserId } };
    const has = await itx.login_identity.count({
      where: { tenant_id: tenantId, user_id: ownerUserId },
    });
    if (has === 0) {
      await itx.login_identity.create({
        data: {
          tenant_id: tenantId,
          user_id: ownerUserId,
          email_lower: ownerEmail,
          status: 'active',
        },
      });
    } else {
      await itx.login_identity.update({
        where: key,
        data: { status: 'active', email_lower: ownerEmail },
      });
    }
  });

  const hasPassword = await deps.identity.tx(
    async (itx) =>
      (await itx.credential.count({ where: { tenant_id: tenantId, user_id: ownerUserId } })) > 0,
  );
  let password: string | null = null;
  if (created || input.newPassword || !hasPassword) {
    password = generateSalesOwnerPassword();
    const hash = await deps.hashPassword(password);
    await deps.identity.tx(async (itx) => {
      await itx.credential.upsert({
        where: { tenant_id_user_id: { tenant_id: tenantId, user_id: ownerUserId } },
        create: {
          tenant_id: tenantId,
          user_id: ownerUserId,
          password_hash: hash,
          must_change: false,
        },
        update: {
          password_hash: hash,
          must_change: false,
          failed_attempts: 0,
          locked_until: null,
          password_changed_at: new Date(),
        },
      });
      // a new password ends the sign-ins made with the old one; two-step sign-in stays
      if (!created) {
        await itx.session.updateMany({
          where: { tenant_id: tenantId, user_id: ownerUserId, revoked_at: null },
          data: { revoked_at: new Date() },
        });
      }
    });
    // ED-95: the phones of those sign-ins stop getting push notifications
    if (!created) {
      await deps.tenancy.withTenantTx({ tenantId }, (trx) =>
        trx.push_device.deleteMany({ where: { user_id: ownerUserId } }),
      );
    }
  }
  // ED-77: Pro, so every feature is there to show; set by us, never paid
  await deps.identity.tx((itx) =>
    itx.tenant_plan.upsert({
      where: { tenant_id: tenantId },
      create: {
        tenant_id: tenantId,
        plan_key: 'pro',
        payment: 'none',
        note: 'Sales demo organisation',
        updated_by: 'cli:demo:sales-tenant',
      },
      update: {},
      select: { tenant_id: true },
    }),
  );

  const reset =
    created || input.reset
      ? await resetSalesDemoTenant(deps, { tenantId })
      : {
          tenantId,
          slug: input.slug,
          deleted: {},
          written: await deps.tenancy.withTenantTx({ tenantId }, (trx) => demoWritten(trx)),
          attempts: 0,
        };
  return { ...reset, created, password, ownerEmail };
}
