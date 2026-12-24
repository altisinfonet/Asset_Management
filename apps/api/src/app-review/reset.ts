import { createHash, randomBytes } from 'node:crypto';
import { bootstrapTenant, ensureDefaultCategories } from '../bootstrap/bootstrap-tenant.js';
import type { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { SecretBox, StorageAdapter } from '../ports/index.js';
import {
  findTenantBySlug,
  isSalesDemoSettings,
  seedStocktake,
  tenantObjectKeysOf,
  tenantSettings,
  wipeDemoTenant,
} from '../demo/index.js';
import { IDENTITY_TENANT_TABLES } from '../retention/tenant-purge.js';
import { seedTenantData, type SeedTenantSpec } from '../seed/seed.js';
import type { TenancyService, Tx } from '../tenancy/index.js';
import { APP_REVIEW_SETTING, isAppReviewSettings } from './policy.js';

/** The organisation's slug unless configured (`APP_REVIEW_TENANT_SLUG`) or given (`--slug`). */
export const DEFAULT_REVIEW_SLUG = 'app-review';
export const REVIEW_ORGANISATION_NAME = 'Axemtra Demo';
export const REVIEWER_NAME = 'App Reviewer';
/** The assets whose labels are on the reviewer sheet: their label codes are the same after every reset. */
export const SHEET_LABELS = 6;
/** The role of the reviewer: assets, people, loans, stocktakes and licences; no users, plan, billing or settings. */
export const REVIEWER_ROLE = 'asset_manager';

/**
 * What a reset keeps of the organisation: the organisation itself, its company, roles and status labels, the
 * reviewer's login (user, role, notification choices, phones), the label templates, its plan usage, onboarding and
 * daily-job ledgers, the mail queue and support access. Everything else of schema `app` is deleted and the demo data
 * written again. In `identity` it keeps the reviewer's sign-in (email, password, sessions, phone tokens) and the plan.
 */
export const KEEP_TABLES: ReadonlySet<string> = new Set([
  'tenant',
  'company',
  'role',
  'role_assignment',
  'user_account',
  'status_label',
  'label_template',
  'notification_preference',
  'notification_rule',
  'plan_usage',
  'tenant_onboarding',
  'daily_job_run',
  'mail_outbox',
  'support_grant',
  'support_session',
  'push_device',
]);

/** Sign-in rows of the organisation a reset deletes: what the reviewer could have added or changed. */
export const RESET_IDENTITY_TABLES = [
  'api_key_lookup',
  'invitation_token',
  'mfa_factor',
  'mfa_recovery_code',
  'mfa_challenge',
  'password_reset_token',
  'account_deletion',
  'external_identity',
  'receipt_token',
] as const satisfies ReadonlyArray<(typeof IDENTITY_TENANT_TABLES)[number]>;

export class ReviewTenantRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewTenantRefusedError';
  }
}

export interface ReviewTenantDeps {
  /** The runtime role (`DATABASE_URL`): the demo data, in the organisation's tenant transaction. */
  tenancy: TenancyService;
  /** The retention role (`RETENTION_DATABASE_URL`): the wipe. */
  retention: TenancyService;
  /** The sign-in pool (`IDENTITY_DATABASE_URL`): the reviewer's login. Without it a reset leaves the login as it is. */
  identity?: IdentityDb | null;
  storage?: StorageAdapter | null;
  secretBox?: SecretBox;
}

export interface ResetResult {
  tenantId: string;
  slug: string;
  /** Rows deleted per table. */
  deleted: Record<string, number>;
  assets: number;
  people: number;
  /** The reviewer's login was switched on again and unlocked (needs the sign-in pool). */
  loginRestored: boolean;
}

/** The label code of sheet label `i` (32 hex characters like every label code; the same after every reset). */
export function reviewLabelCode(slug: string, i: number): string {
  return createHash('sha256').update(`app-review:${slug}:${i}`).digest('hex').slice(0, 32);
}

/** A password for the reviewer: 20 random characters, shown once. */
export function generateReviewerPassword(): string {
  return `Review-${randomBytes(15).toString('base64url')}`;
}

function seedSpec(slug: string): SeedTenantSpec {
  return { name: REVIEW_ORGANISATION_NAME, slug, domain: `${slug}.example`, plan: 'pro' };
}

/**
 * Creates the App Review demo organisation, or makes sure it is complete (M6-MOBL-01, ED-95): the organisation (Pro,
 * marked `app_review`, no MFA policy), the reviewer's login (Asset manager, active, no second factor, a password), then
 * a reset to the demo data. Returns the password when one was set (first creation, `newPassword`, or a login without
 * one): it is shown ONCE and never stored in clear. An existing organisation of that slug that is not marked as the
 * App Review organisation is refused (a typo must never wipe a customer).
 */
export async function ensureReviewTenant(
  deps: ReviewTenantDeps & {
    identity: IdentityDb;
    hashPassword: (password: string) => Promise<string>;
  },
  input: { slug: string; email: string; newPassword?: boolean; reset?: boolean },
): Promise<ResetResult & { created: boolean; password: string | null; reviewerEmail: string }> {
  const existing = await findTenantBySlug(deps.tenancy, input.slug);
  if (existing) {
    const settings = await tenantSettings(deps.tenancy, existing.tenantId);
    // ED-110: the sales demo organisation is never made the App Review organisation
    if (isSalesDemoSettings(settings) && !isAppReviewSettings(settings)) {
      throw new ReviewTenantRefusedError(
        `The organisation ${input.slug} is the sales demo organisation: nothing was changed.`,
      );
    }
    if (!isAppReviewSettings(settings)) {
      throw new ReviewTenantRefusedError(
        `The organisation ${input.slug} exists and is not the App Review demo organisation: nothing was changed.`,
      );
    }
  }
  const email = input.email.trim().toLowerCase();
  // the ONE organisation-creation path (provisioning, categories, label templates); only when it does not exist yet
  const created = !existing;
  const tenantId = existing
    ? existing.tenantId
    : (
        await bootstrapTenant(
          { tenancy: deps.tenancy, identity: deps.identity },
          {
            name: REVIEW_ORGANISATION_NAME,
            slug: input.slug,
            adminEmail: email,
            adminName: REVIEWER_NAME,
            baseCurrency: 'USD',
            country: 'US',
            timeZone: 'UTC',
          },
          { offerSetupGuide: false },
        )
      ).tenantId;
  const reviewer = await deps.tenancy.withTenantTx({ tenantId }, async (trx) => {
    await markReviewTenant(trx, tenantId);
    const [user] = await trx.$queryRaw<Array<{ id: string }>>`
      select id::text as id from app.user_account where lower(email) = ${email} limit 1`;
    let id = user?.id;
    const added = !id;
    if (!id) {
      // the organisation exists with another reviewer address: this one is added as a second reviewer
      id = uuidv7();
      await trx.user_account.create({
        data: { id, tenant_id: tenantId, email, display_name: REVIEWER_NAME, status: 'active' },
      });
    } else {
      await trx.user_account.update({
        where: { id },
        data: { status: 'active', mfa_enabled: false, archived_at: null },
      });
    }
    await setReviewerRole(trx, tenantId, id);
    return { id, added };
  });
  const reviewerId = reviewer.id;
  // ED-61: the sign-in row points at the user row, so it is written after that commit
  await deps.identity.tx(async (itx) => {
    const has = await itx.login_identity.count({
      where: { tenant_id: tenantId, user_id: reviewerId },
    });
    if (has === 0) {
      await itx.login_identity.create({
        data: { tenant_id: tenantId, user_id: reviewerId, email_lower: email, status: 'active' },
      });
    } else {
      await itx.login_identity.update({
        where: { tenant_id_user_id: { tenant_id: tenantId, user_id: reviewerId } },
        data: { status: 'active' },
      });
    }
  });

  const hasPassword = await deps.identity.tx(
    async (itx) =>
      (await itx.credential.count({ where: { tenant_id: tenantId, user_id: reviewerId } })) > 0,
  );
  let password: string | null = null;
  if (created || input.newPassword || !hasPassword) {
    password = generateReviewerPassword();
    const hash = await deps.hashPassword(password);
    await deps.identity.tx(async (itx) => {
      await itx.credential.upsert({
        where: { tenant_id_user_id: { tenant_id: tenantId, user_id: reviewerId } },
        create: { tenant_id: tenantId, user_id: reviewerId, password_hash: hash },
        update: {
          password_hash: hash,
          must_change: false,
          failed_attempts: 0,
          locked_until: null,
          password_changed_at: new Date(),
        },
      });
      // a new password ends the sign-ins made with the old one
      if (!created) {
        await itx.session.updateMany({
          where: { tenant_id: tenantId, user_id: reviewerId, revoked_at: null },
          data: { revoked_at: new Date() },
        });
      }
    });
    // ED-95: the phones of those sign-ins stop getting push notifications
    if (!created) {
      await deps.tenancy.withTenantTx({ tenantId }, (trx) =>
        trx.push_device.deleteMany({ where: { user_id: reviewerId } }),
      );
    }
  }
  // ED-77: Pro, so every feature the store listing shows is there; set by us, never paid
  await deps.identity.tx((itx) =>
    itx.tenant_plan.upsert({
      where: { tenant_id: tenantId },
      create: {
        tenant_id: tenantId,
        plan_key: 'pro',
        payment: 'none',
        note: 'App Review demo organisation',
        updated_by: 'cli:demo:review-tenant',
      },
      update: {},
      select: { tenant_id: true },
    }),
  );

  const reset =
    created || input.reset
      ? await resetReviewTenant(deps, { slug: input.slug })
      : {
          tenantId,
          slug: input.slug,
          deleted: {},
          assets: await deps.tenancy.withTenantTx({ tenantId }, (trx) => trx.asset.count()),
          people: await deps.tenancy.withTenantTx({ tenantId }, (trx) => trx.person.count()),
          loginRestored: false,
        };
  return { ...reset, created, password, reviewerEmail: email };
}

async function markReviewTenant(trx: Tx, tenantId: string): Promise<void> {
  await trx.$executeRaw`
    update app.tenant
       set settings = coalesce(settings, '{}'::jsonb)
                      || jsonb_build_object(${APP_REVIEW_SETTING}::text, true, 'mfa_required', 'off')
     where id = ${tenantId}::uuid`;
}

/** The reviewer holds exactly the reviewer role, organisation-wide (never Administrator). */
async function setReviewerRole(trx: Tx, tenantId: string, userId: string): Promise<void> {
  const role = await trx.role.findFirstOrThrow({
    where: { key: REVIEWER_ROLE },
    select: { id: true },
  });
  await trx.role_assignment.deleteMany({
    where: { user_id: userId, NOT: { role_id: role.id, scope_type: 'tenant' } },
  });
  const has = await trx.role_assignment.count({
    where: { user_id: userId, role_id: role.id, scope_type: 'tenant' },
  });
  if (has === 0) {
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
}

/**
 * Puts the App Review demo organisation back to its demo data (the CLI's `--reset` and the scheduler's nightly reset):
 *  1. as the retention role, under the organisation's own RLS context: its stored files, then in ONE statement every
 *     row of every tenant table but {@link KEEP_TABLES}, the location-scoped role assignments and the sign-in rows of
 *     {@link RESET_IDENTITY_TABLES} (writable CTEs: the foreign keys are checked at the end of the statement);
 *  2. as the runtime role, in the organisation's tenant transaction: the marks (`app_review`, no MFA policy), the
 *     reviewer switched on with no second factor and the reviewer role, the default categories and label templates,
 *     the demo data (locations, people, 200 assets with custody, repairs, stock, loaner pool and loans, licences), an
 *     open stocktake, and the sheet's label codes;
 *  3. with the sign-in pool when given: the reviewer's login active and unlocked.
 * Refused unless the organisation is marked `app_review`. Idempotent: two resets leave the same data.
 */
export async function resetReviewTenant(
  deps: ReviewTenantDeps,
  input: { slug: string },
): Promise<ResetResult> {
  const found = await findTenantBySlug(deps.tenancy, input.slug);
  if (!found) throw new ReviewTenantRefusedError(`No organisation with the slug ${input.slug}.`);
  const tenantId = found.tenantId;
  const marked = isAppReviewSettings(await tenantSettings(deps.tenancy, tenantId));
  if (!marked) {
    throw new ReviewTenantRefusedError(
      `${input.slug} is not the App Review demo organisation (cli demo:review-tenant creates it): nothing was reset.`,
    );
  }

  // 1. the wipe, as app_retention
  const keys = await tenantObjectKeysOf(deps.retention, tenantId);
  if (deps.storage) for (const key of keys) await deps.storage.delete(key);
  const deleted = await wipeDemoTenant(deps.retention, tenantId, {
    keepTables: KEEP_TABLES,
    identityTables: RESET_IDENTITY_TABLES,
    locationScopedAssignments: true,
  });

  // 2. the demo data, as app_user
  const seeded = await deps.tenancy.withTenantTx(
    { tenantId },
    async (trx) => {
      await markReviewTenant(trx, tenantId);
      const reviewers = await trx.user_account.findMany({ select: { id: true } });
      for (const r of reviewers) {
        await trx.user_account.update({
          where: { id: r.id },
          data: { status: 'active', mfa_enabled: false, archived_at: null },
        });
        await setReviewerRole(trx, tenantId, r.id);
      }
      await ensureDefaultCategories(trx, tenantId);
      await trx.$executeRaw`select app.seed_label_templates(${tenantId}::uuid)`;
      await seedTenantData(trx, null, tenantId, seedSpec(input.slug), deps.secretBox, {
        logins: false,
        webhooks: false,
      });
      await seedStocktake(trx, tenantId, reviewers[0]?.id ?? null);
      // the sheet's labels: the first assets by tag keep the same codes after every reset
      const first = await trx.asset.findMany({
        where: { archived_at: null },
        orderBy: [{ asset_tag: 'asc' }],
        take: SHEET_LABELS,
        select: { id: true },
      });
      for (const [i, a] of first.entries()) {
        await trx.asset.update({
          where: { id: a.id },
          data: { label_code: reviewLabelCode(input.slug, i) },
        });
      }
      return { assets: await trx.asset.count(), people: await trx.person.count(), reviewers };
    },
    { maxWaitMs: 30_000, timeoutMs: 10 * 60_000 },
  );

  // 3. the reviewer's login, on the sign-in pool
  let loginRestored = false;
  if (deps.identity?.enabled) {
    const ids = seeded.reviewers.map((r) => r.id);
    await deps.identity.tx(async (itx) => {
      await itx.login_identity.updateMany({
        where: { tenant_id: tenantId, user_id: { in: ids } },
        data: { status: 'active' },
      });
      await itx.credential.updateMany({
        where: { tenant_id: tenantId, user_id: { in: ids } },
        data: { failed_attempts: 0, locked_until: null, must_change: false },
      });
    });
    loginRestored = true;
  }
  return {
    tenantId,
    slug: input.slug,
    deleted,
    assets: seeded.assets,
    people: seeded.people,
    loginRestored,
  };
}
