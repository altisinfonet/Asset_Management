import {
  DEFAULT_LANGUAGE,
  DEFAULT_LOCALE,
  initialCountry,
  initialTimeZone,
  normaliseLanguage,
  normaliseLocale,
  organisationDefaults,
} from '@assettracker/schemas';
import { z } from 'zod';
import { generateToken, hashToken, type IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { availableLanguages } from '../languages/index.js';
import { offerOnboarding } from '../onboarding/index.js';
import {
  afterTenantCommit,
  asBytes,
  isUniqueViolation,
  type TenancyService,
  type Tx,
} from '../tenancy/index.js';

export const DEFAULT_CATEGORIES = [
  { name: 'Laptops', tag_prefix: 'LAP' },
  { name: 'Desktops', tag_prefix: 'DSK' },
  { name: 'Monitors', tag_prefix: 'MON' },
  { name: 'Phones and tablets', tag_prefix: 'MOB' },
  { name: 'Peripherals', tag_prefix: 'PER' },
  { name: 'Network equipment', tag_prefix: 'NET' },
] as const;

const INVITATION_TTL_DAYS = 7;

const inputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  adminEmail: z.string().trim().toLowerCase().pipe(z.email()),
  adminName: z.string().trim().min(1).max(200).optional(),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'slug must be 3-40 chars of a-z, 0-9 and -')
    .optional(),
  /** Left out: the country's usual currency (ED-86; it was always USD before 0.8.0). */
  baseCurrency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  /**
   * [ORG-INTL] ED-86: the organisation's country, usually from the creating browser (`navigator.languages`, else its
   * `Accept-Language`). Any value is accepted: an ISO 3166-1 code is used, anything else (or none) gives IN. The
   * currency (unless given), the first day of the week and the financial year start follow from it.
   */
  country: z
    .string()
    .max(10)
    .nullish()
    .transform((v) => initialCountry(v)),
  /**
   * ED-84: the organisation's time zone, usually the creating browser's (`Intl...resolvedOptions().timeZone`). Any
   * value is accepted: a zone of the list is stored under its current IANA name, anything else (or none) gives
   * `Asia/Kolkata`. Only used when the call creates the organisation.
   */
  timeZone: z
    .string()
    .max(100)
    .nullish()
    .transform((v) => initialTimeZone(v)),
  /**
   * ED-87: the organisation's language and regional format, usually from the creating browser (`Accept-Language`,
   * or what the person chose on the sign-up page). Never refused: a language that is not of the list or not switched
   * on gives English, a format not of the list gives `en-IN`.
   */
  language: z
    .string()
    .max(35)
    .nullish()
    .transform((v) => normaliseLanguage(v) ?? DEFAULT_LANGUAGE),
  locale: z
    .string()
    .max(35)
    .nullish()
    .transform((v) => normaliseLocale(v) ?? DEFAULT_LOCALE),
});
export type BootstrapTenantInput = z.input<typeof inputSchema>;

export interface BootstrapTenantResult {
  tenantId: string;
  slug: string;
  /** false when the tenant (same slug) already existed: the call only filled in what was missing. */
  created: boolean;
  adminUserId: string;
  adminEmail: string;
  /**
   * Single-use invitation secret for the admin (only the hash is stored). Present only when this
   * call created the invitation; the mail sender (M1-AUTH) delivers it. Never log it in production.
   */
  invitationToken?: string;
}

export interface BootstrapTenantOptions {
  /**
   * Runs inside the bootstrap transaction, in the new tenant's context, only when this call CREATED the tenant
   * (M4-TOPS-01: the operator console queues the owner's invitation mail here, so the mail exists iff the tenant
   * does). Throwing rolls the whole bootstrap back.
   */
  onCreated?: (trx: Tx, result: BootstrapTenantResult) => Promise<void>;
  /**
   * M4-TOPS-03 (ED-60): whether the new organisation's administrators get the first-run set-up guide (default
   * true). The demo seed passes false: its organisations are already set up.
   */
  offerSetupGuide?: boolean;
}

/**
 * The two pools a bootstrap writes through: the tenant data as `app_user` (or the owner in the demo seed) and
 * the sign-in rows (the admin's email lookup and invitation token) as `app_identity` (M4-DB-01, ED-61).
 */
export interface BootstrapDatabases {
  tenancy: TenancyService;
  identity: IdentityDb;
}

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : `${slug}-org`.replace(/^-/, '');
}

/**
 * Creates a tenant with everything it needs to be usable (M1-TEN-09): tenant row, default company,
 * built-in roles and status labels (app.provision_tenant), default categories, and the first
 * administrator (invited, role tenant_admin, invitation token). The tenant side is one transaction,
 * so a failure there leaves nothing behind; the administrator's email lookup and invitation token
 * are rows of the sign-in pool whose foreign keys point at rows of that transaction, so they are
 * written right after it commits (ED-61: if that step fails, the call throws and the operator
 * console's Resend invitation writes both again). Idempotent per slug: a second call returns the
 * existing tenant and only adds what is missing. This is the ONE code path for Cloud signup, the
 * CLI and the Self-hosted first run.
 */
export async function bootstrapTenant(
  db: BootstrapDatabases,
  rawInput: BootstrapTenantInput,
  options: BootstrapTenantOptions = {},
): Promise<BootstrapTenantResult> {
  const input = inputSchema.parse(rawInput);
  const slug = input.slug ?? slugify(input.name);
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) {
    throw new Error(`cannot derive a valid slug from "${input.name}"; pass an explicit slug`);
  }

  for (let attempt = 0; ; attempt++) {
    try {
      return await bootstrapOnce(db, input, slug, options);
    } catch (err) {
      // Two concurrent bootstraps of the same slug: the loser retries as "already exists".
      if (attempt === 0 && isUniqueViolation(err)) continue;
      throw err;
    }
  }
}

async function bootstrapOnce(
  { tenancy, identity }: BootstrapDatabases,
  input: z.output<typeof inputSchema>,
  slug: string,
  options: BootstrapTenantOptions,
): Promise<BootstrapTenantResult> {
  const existing = await tenancy.withPreTenantTx((trx) =>
    trx.tenant_directory.findUnique({ where: { slug }, select: { tenant_id: true } }),
  );
  const tenantId = existing?.tenant_id ?? uuidv7();
  const created = !existing;

  return tenancy.withTenantTx({ tenantId }, async (trx) => {
    // [ORG-INTL] ED-86: the country's currency, first day of the week and financial year start
    const defaults = organisationDefaults(input.country);
    const baseCurrency = input.baseCurrency ?? defaults.base_currency;
    if (created) {
      await trx.$executeRaw`select app.provision_tenant(${tenantId}::uuid, ${input.name}, ${slug}, ${baseCurrency}, 'us-1')`;
      // ED-84: the new organisation's day and mail hour follow its zone; ED-86: its country and what follows from it
      await trx.$executeRaw`
        update app.tenant
           set time_zone = ${input.timeZone}, country = ${defaults.country},
               first_day_of_week = ${defaults.first_day_of_week}::smallint,
               financial_year_start_month = ${defaults.financial_year_start_month}::smallint
         where id = ${tenantId}::uuid`;
      // ED-87: its language (only one the operator switched on) and regional format
      const language = (await availableLanguages(trx)).includes(input.language)
        ? input.language
        : DEFAULT_LANGUAGE;
      await trx.$executeRaw`update app.tenant set language = ${language}, locale = ${input.locale} where id = ${tenantId}::uuid`;
    }
    await ensureDefaultCategories(trx, tenantId);
    // M2-TAG-02: the fixed label templates (own function, idempotent; also fills a tenant that lacks them)
    await trx.$executeRaw`select app.seed_label_templates(${tenantId}::uuid)`;
    const admin = await ensureAdmin(trx, identity, tenantId, input.adminEmail, input.adminName);

    if (created) {
      // M4-TOPS-03 (ED-60): the set-up guide and the activation events start with the organisation.
      await offerOnboarding(
        trx,
        tenantId,
        options.offerSetupGuide === false ? 'not_offered' : 'open',
      );
      // audit_log is a partitioned table: written with a tagged-template raw statement.
      const diff = JSON.stringify({
        after: {
          name: input.name,
          slug,
          adminEmail: input.adminEmail,
          time_zone: input.timeZone,
          locale: input.locale,
          // [ORG-INTL] ED-86
          country: defaults.country,
          base_currency: baseCurrency,
          first_day_of_week: defaults.first_day_of_week,
          financial_year_start_month: defaults.financial_year_start_month,
        },
      });
      await trx.$executeRaw`
        insert into app.audit_log (id, tenant_id, actor_type, action, entity_type, entity_id, diff)
        values (${uuidv7()}::uuid, ${tenantId}::uuid, 'system', 'tenant.bootstrap', 'tenant',
                ${tenantId}::uuid, ${diff}::jsonb)`;
      await trx.outbox_event.create({
        data: {
          id: uuidv7(),
          tenant_id: tenantId,
          event_type: 'tenant.created',
          aggregate_type: 'tenant',
          aggregate_id: tenantId,
          payload: { slug },
        },
      });
    }

    const result: BootstrapTenantResult = {
      tenantId,
      slug,
      created,
      adminUserId: admin.userId,
      adminEmail: input.adminEmail,
      ...(admin.invitationToken ? { invitationToken: admin.invitationToken } : {}),
    };
    if (created && options.onCreated) await options.onCreated(trx, result);
    return result;
  });
}

export async function ensureDefaultCategories(trx: Tx, tenantId: string): Promise<void> {
  const have = new Set(
    (
      await trx.category.findMany({
        where: { kind: 'asset', archived_at: null },
        select: { name: true },
      })
    ).map((r) => r.name.toLowerCase()),
  );
  const missing = DEFAULT_CATEGORIES.filter((c) => !have.has(c.name.toLowerCase()));
  if (missing.length === 0) return;
  await trx.category.createMany({
    data: missing.map((c) => ({ id: uuidv7(), tenant_id: tenantId, kind: 'asset', ...c })),
  });
}

/**
 * Adds a login-capable user with one role at tenant scope (and its login identity, written on the sign-in
 * pool once the caller's tenant transaction committed: ED-61). Returns the user id.
 */
export async function addUser(
  trx: Tx,
  identity: IdentityDb,
  tenantId: string,
  user: { email: string; displayName: string; roleKey: string; status: 'invited' | 'active' },
): Promise<string> {
  const email = user.email.trim().toLowerCase();
  const role = await trx.role.findFirstOrThrow({
    where: { key: user.roleKey },
    select: { id: true },
  });
  const userId = uuidv7();
  await trx.user_account.create({
    data: {
      id: userId,
      tenant_id: tenantId,
      email,
      display_name: user.displayName,
      status: user.status,
    },
  });
  await trx.role_assignment.create({
    data: {
      id: uuidv7(),
      tenant_id: tenantId,
      user_id: userId,
      role_id: role.id,
      scope_type: 'tenant',
    },
  });
  afterTenantCommit(() =>
    identity.tx((itx) =>
      itx.login_identity.create({
        data: { tenant_id: tenantId, user_id: userId, email_lower: email },
      }),
    ),
  );
  return userId;
}

async function ensureAdmin(
  trx: Tx,
  identity: IdentityDb,
  tenantId: string,
  email: string,
  displayName: string | undefined,
): Promise<{ userId: string; invitationToken?: string }> {
  // lower(email) is an expression Prisma cannot filter on: a tagged-template raw query does it.
  const [existing] = await trx.$queryRaw<Array<{ id: string }>>`
    select id::text as id from app.user_account
    where lower(email) = ${email} and archived_at is null limit 1`;
  if (existing) return { userId: existing.id };

  const userId = await addUser(trx, identity, tenantId, {
    email,
    displayName: displayName ?? email.split('@')[0]!,
    roleKey: 'tenant_admin',
    status: 'invited',
  });

  const role = await trx.role.findFirstOrThrow({
    where: { key: 'tenant_admin' },
    select: { id: true },
  });
  const invitationId = uuidv7();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 3600 * 1000);
  await trx.invitation.create({
    data: {
      id: invitationId,
      tenant_id: tenantId,
      user_id: userId,
      email,
      role_id: role.id,
      expires_at: expiresAt,
    },
  });
  const invitationToken = generateToken();
  afterTenantCommit(() =>
    identity.tx((itx) =>
      itx.invitation_token.create({
        data: {
          token_hash: asBytes(hashToken(invitationToken)),
          tenant_id: tenantId,
          invitation_id: invitationId,
          expires_at: expiresAt,
        },
      }),
    ),
  );
  return { userId, invitationToken };
}
