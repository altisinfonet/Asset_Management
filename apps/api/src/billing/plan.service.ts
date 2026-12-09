import { Inject, Injectable } from '@nestjs/common';
import { type AuthContext, permits, RateLimitService } from '../auth/index.js';
import {
  type CardPlanKey,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  type Entitlements,
  PLANS,
  planUsage,
  type PlanUsage,
  WARNING_SHARE,
} from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { checkoutUnavailable, PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';

type Warning =
  | 'assets_near_limit'
  | 'assets_at_limit'
  | 'users_near_limit'
  | 'users_at_limit'
  | 'licenses_near_limit'
  | 'licenses_at_limit'
  | 'contract_ending'
  | 'in_grace'
  | 'lapsed';

const DAY_MS = 86_400_000;
/** "Your contract ends soon" from this many days before the end. */
const CONTRACT_ENDING_DAYS = 30;

/** The warnings of `GET /v1/plan` (M4-LIC-02: a warning at 90 % of a limit). Pure, for the unit tests. */
export function planWarnings(e: Entitlements, usage: PlanUsage, now = new Date()): Warning[] {
  const out: Warning[] = [];
  const check = (limit: number | null, used: number, near: Warning, at: Warning) => {
    if (limit === null) return;
    if (used >= limit) out.push(at);
    else if (used >= Math.ceil(limit * WARNING_SHARE)) out.push(near);
  };
  check(e.limits.assets, usage.active_assets, 'assets_near_limit', 'assets_at_limit');
  check(e.limits.users, usage.users, 'users_near_limit', 'users_at_limit');
  check(e.limits.licenses, usage.licenses, 'licenses_near_limit', 'licenses_at_limit');
  if (e.lapsed) out.push('lapsed');
  else if (e.inGrace) out.push('in_grace');
  else if (e.contract?.end) {
    const endsAt = Date.parse(`${e.contract.end}T00:00:00Z`) + DAY_MS;
    if (endsAt - now.getTime() <= CONTRACT_ENDING_DAYS * DAY_MS) out.push('contract_ending');
  }
  return out;
}

/** Holds `organisation:manage` organisation-wide (a location-scoped grant never gives it). */
function isOrganisationAdmin(auth: AuthContext): boolean {
  return (
    permits(auth.permissions, 'organisation:manage') &&
    auth.grants.some(
      (g) => g.scopeType !== 'location' && permits(g.permissions, 'organisation:manage'),
    )
  );
}

/** The plans of the "Upgrade" choice, in order. */
function offers() {
  return (['free', 'starter', 'pro', 'enterprise'] as const).map((key) => {
    const p = PLANS[key];
    return {
      key: p.key,
      name: p.name,
      price: p.price,
      limits: { ...p.limits },
      includes: [...p.includes],
      features: { ...p.features },
      addons_allowed: [...p.addonsAllowed],
      api_requests_per_minute: p.apiRequestsPerMinute,
      by_agreement: p.byAgreement,
      checkout: key === 'starter' || key === 'pro',
    };
  });
}

/**
 * The organisation's own view of its plan (M6-BILL-02, ED-77): `GET /v1/plan` (usage, limits, warnings, modules) and
 * the placeholder card checkout `POST /v1/plan/checkout` (M6-BILL-01 seam: the fake provider in development and
 * tests). A checkout writes the plan row on the sign-in pool (`app_identity` may insert and update
 * `identity.tenant_plan`), last, inside the tenant transaction that audits it (ED-61 order).
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly rateLimit: RateLimitService,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  async get(auth: AuthContext) {
    const { e, usage } = await this.tx(auth, async (trx) => ({
      e: await this.source.entitlementsFor(auth.tenantId, trx),
      usage: await planUsage(trx),
    }));
    const dto = this.dto(e, usage, await this.rateLimit.limitFor(auth.tenantId));
    // the counts and the contract are for the organisation's administrators; everybody gets the plan, the limits,
    // the warnings and the modules (the banner, the locked menu items)
    return isOrganisationAdmin(auth) ? dto : { ...dto, usage: null, contract: null };
  }

  dto(e: Entitlements, usage: PlanUsage, apiRate: number | null) {
    const invoiced = e.payment === 'invoiced';
    return {
      plan: { key: e.plan.key, name: e.plan.name },
      payment: e.payment,
      managed_by_account_manager: invoiced,
      checkout_available: this.provider.available && !invoiced,
      checkout_placeholder: this.provider.placeholder,
      limits: { ...e.limits },
      usage,
      warnings: planWarnings(e, usage),
      modules: { ...e.modules },
      features: { ...e.features },
      addons: [...e.addons],
      api_requests_per_minute: apiRate,
      contract: e.contract
        ? { start: e.contract.start, end: e.contract.end, grace_ends_on: e.contract.graceEndsOn }
        : null,
      includes: [...PLANS[e.plan.key].includes],
      offers: offers(),
    };
  }

  /** Placeholder card checkout: Starter or Pro at once with the fake provider; refused without one. */
  async checkout(auth: AuthContext, plan: CardPlanKey) {
    if (!this.provider.available) throw checkoutUnavailable();
    const current = await this.source.entitlementsFor(auth.tenantId);
    if (current.payment === 'invoiced') {
      throw checkoutUnavailable(
        'Your plan is managed by your account manager. Ask them to change it.',
      );
    }
    if (current.configuredPlan.key === plan && !current.lapsed) {
      throw problem.conflict(`The organisation is already on the ${PLANS[plan].name} plan.`);
    }
    const target = PLANS[plan];
    await this.tx(auth, async (trx) => {
      const usage = await planUsage(trx);
      if (target.limits.assets !== null && usage.active_assets > target.limits.assets) {
        throw problem.conflict(
          `The ${target.name} plan allows ${target.limits.assets.toLocaleString('en-GB')} active assets and ${usage.active_assets.toLocaleString('en-GB')} are in use. Retire assets first or choose a bigger plan.`,
        );
      }
      const paid = await this.provider.checkout({ plan, tenantId: auth.tenantId });
      await this.audit.write(trx, {
        action: 'plan.changed',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before: { plan: current.configuredPlan.key, payment: current.payment },
        after: { plan, payment: 'card' },
        meta: { provider: paid.provider, placeholder: this.provider.placeholder },
      });
      // ED-61 order: the sign-in pool's write last, after every tenant check and the audit row.
      await this.identity.tx(async (itx) => {
        await writeCardPlan(itx, auth.tenantId, plan, paid.reference, 'checkout');
        await recordFunnel(itx, 'checkout_completed', { tenantId: auth.tenantId });
      });
    });
    this.source.invalidate(auth.tenantId);
    this.rateLimit.forget(auth.tenantId);
    return this.get(auth);
  }
}

export type FunnelEvent =
  'signup_started' | 'email_verified' | 'organisation_created' | 'checkout_completed';

/**
 * One event of the sign-up funnel (M6-TOPS-01, ED-78), on the sign-in pool. A plain INSERT: the sign-in role may only
 * append to `identity.signup_funnel` (no SELECT, so no `RETURNING`).
 */
export async function recordFunnel(
  itx: Tx,
  event: FunnelEvent,
  ref: { signupId?: string; tenantId?: string },
): Promise<void> {
  await itx.$executeRaw`
    insert into identity.signup_funnel (id, event, signup_id, tenant_id)
    values (${uuidv7()}::uuid, ${event}, ${ref.signupId ?? null}::uuid, ${ref.tenantId ?? null}::uuid)`;
}

/** The plan row of a card plan (checkout and sign-up on a paid plan): written on the sign-in pool. */
export async function writeCardPlan(
  itx: Tx,
  tenantId: string,
  plan: CardPlanKey,
  reference: string,
  by: string,
  signupEmail?: string,
): Promise<void> {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const values = {
    plan_key: plan,
    payment: 'card',
    asset_limit: null,
    user_limit: null,
    addons: [],
    contract_start: today,
    contract_end: null,
    grace_days: null,
    provider: 'fake',
    provider_ref: reference,
    reminders_sent: [],
    lapse_recorded_at: null,
    updated_at: new Date(),
    updated_by: by,
  };
  await itx.tenant_plan.upsert({
    where: { tenant_id: tenantId },
    create: {
      tenant_id: tenantId,
      ...values,
      ...(signupEmail ? { signup_email: signupEmail } : {}),
    },
    update: values,
    select: { tenant_id: true },
  });
}
