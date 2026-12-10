import { Inject, Injectable } from '@nestjs/common';
import { type AuthContext, permits, RateLimitService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  assetsOverLimitSince,
  type CardPlanKey,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  type Entitlements,
  PLANS,
  planUsage,
  type PlanUsage,
  softAssetLimit,
  softLimitEndsAt,
  WARNING_SHARE,
} from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import {
  type AuditRetentionView,
  auditRetentionView,
  readRetentionState,
} from '../plan-limits/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { CardBillingService, type CheckoutPayment } from './card-billing.service.js';
import {
  type BillingInterval,
  checkoutUnavailable,
  NO_PRICES,
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type PlanPrices,
  pricesNotSet,
} from './payment-provider.js';

type Warning =
  | 'assets_near_limit'
  | 'assets_at_limit'
  | 'assets_over_limit'
  | 'users_near_limit'
  | 'users_at_limit'
  | 'licenses_near_limit'
  | 'licenses_at_limit'
  | 'storage_near_limit'
  | 'storage_at_limit'
  | 'storage_over_limit'
  | 'audit_retention_reducing'
  | 'contract_ending'
  | 'in_grace'
  | 'lapsed';

const DAY_MS = 86_400_000;
/** "Your contract ends soon" from this many days before the end. */
const CONTRACT_ENDING_DAYS = 30;

/**
 * The warnings of `GET /v1/plan` (M4-LIC-02: a warning at 90 % of a limit). `softLimitRunning`: a paid card plan is
 * over its asset limit while the soft limit runs (ED-79): `assets_over_limit` instead of `assets_at_limit`. Pure,
 * for the unit tests.
 */
export function planWarnings(
  e: Entitlements,
  usage: PlanUsage,
  now = new Date(),
  softLimitRunning = false,
  auditReducing = false,
  storageOverSince: Date | null = null,
): Warning[] {
  const out: Warning[] = [];
  const check = (limit: number | null, used: number, near: Warning, at: Warning) => {
    if (limit === null) return;
    if (used >= limit) out.push(at);
    else if (used >= Math.ceil(limit * WARNING_SHARE)) out.push(near);
  };
  if (softLimitRunning && e.limits.assets !== null && usage.active_assets > e.limits.assets)
    out.push('assets_over_limit');
  else check(e.limits.assets, usage.active_assets, 'assets_near_limit', 'assets_at_limit');
  check(e.limits.users, usage.users, 'users_near_limit', 'users_at_limit');
  check(e.limits.licenses, usage.licenses, 'licenses_near_limit', 'licenses_at_limit');
  // ED-81: the stored files (at the limit only a new upload is refused); over it since a day (a smaller plan, a
  // lapse) is its own warning, with the date (the daily job records it)
  const storageLimit = e.quotas.storageBytes;
  if (storageLimit !== null && usage.storage_bytes > storageLimit && storageOverSince)
    out.push('storage_over_limit');
  else check(storageLimit, usage.storage_bytes, 'storage_near_limit', 'storage_at_limit');
  if (auditReducing) out.push('audit_retention_reducing');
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

/** The plans of the "Upgrade" choice, in order, with the card plans' prices from the payment provider. */
function offers(prices: PlanPrices) {
  return (['free', 'starter', 'pro', 'enterprise'] as const).map((key) => {
    const p = PLANS[key];
    return {
      key: p.key,
      name: p.name,
      price: p.price,
      prices: key === 'starter' || key === 'pro' ? { ...prices[key] } : null,
      limits: { ...p.limits, storage_bytes: p.quotas.storageBytes },
      quotas: quotasDto(p.quotas),
      includes: [...p.includes],
      features: { ...p.features },
      addons_allowed: [...p.addonsAllowed],
      api_requests_per_minute: p.apiRequestsPerMinute,
      by_agreement: p.byAgreement,
      checkout: key === 'starter' || key === 'pro',
    };
  });
}

/** The plan's quotas as the contract names them (ED-81). */
function quotasDto(q: Entitlements['quotas']) {
  return {
    storage_bytes: q.storageBytes,
    audit_retention_months: q.auditRetentionMonths,
    concurrent_imports: q.concurrentImports,
    concurrent_exports: q.concurrentExports,
    import_rows: q.importRows,
  };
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
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly cards: CardBillingService,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  async get(auth: AuthContext) {
    const soft = {
      days: this.config.PLAN_SOFT_LIMIT_DAYS,
      percent: this.config.PLAN_SOFT_LIMIT_PERCENT,
    };
    const { e, usage, overSince, retention, storageSince } = await this.tx(auth, async (trx) => {
      const e = await this.source.entitlementsFor(auth.tenantId, trx);
      const usage = await planUsage(trx);
      const limit = e.limits.assets;
      const overSince =
        limit !== null && usage.active_assets > limit && softAssetLimit(e, soft)
          ? await assetsOverLimitSince(trx, limit)
          : null;
      const retention = auditRetentionView(
        e,
        await readRetentionState(trx),
        this.config.AUDIT_LOG_RETENTION_MONTHS,
      );
      // the day the organisation went over its storage (the daily job); only while it is over now
      const [stored] = await trx.$queryRaw<Array<{ since: Date | null }>>`
        select storage_over_since as since from app.plan_usage`;
      const storageSince =
        e.quotas.storageBytes !== null && usage.storage_bytes > e.quotas.storageBytes
          ? (stored?.since ?? null)
          : null;
      return { e, usage, overSince, retention, storageSince };
    });
    const admin = isOrganisationAdmin(auth);
    const [prices, subscription] = await Promise.all([
      this.provider.prices().catch(() => NO_PRICES),
      admin ? this.cards.view(auth.tenantId) : Promise.resolve(null),
    ]);
    const limit = softAssetLimit(e, soft);
    const softEnds = limit && overSince ? softLimitEndsAt(overSince, limit.days) : null;
    const softLimit =
      limit && overSince && softEnds
        ? {
            assets_ceiling: limit.ceiling,
            over_since: overSince.toISOString(),
            ends_at: softEnds.toISOString(),
          }
        : null;
    const softRunning =
      softEnds !== null &&
      softEnds.getTime() > Date.now() &&
      limit !== null &&
      usage.active_assets <= limit.ceiling;
    const dto = this.dto(
      e,
      usage,
      await this.rateLimit.limitFor(auth.tenantId),
      prices,
      softRunning,
      retention,
      storageSince,
    );
    // the counts, the contract and the subscription are for the organisation's administrators; everybody gets the
    // plan, the limits, the warnings and the modules (the banner, the locked menu items)
    return admin
      ? { ...dto, subscription, soft_limit: softLimit }
      : { ...dto, usage: null, contract: null, subscription: null, soft_limit: softLimit };
  }

  dto(
    e: Entitlements,
    usage: PlanUsage,
    apiRate: number | null,
    prices: PlanPrices = NO_PRICES,
    softLimitRunning = false,
    retention: AuditRetentionView | null = null,
    storageOverSince: Date | null = null,
  ) {
    const invoiced = e.payment === 'invoiced';
    return {
      plan: { key: e.plan.key, name: e.plan.name },
      payment: e.payment,
      managed_by_account_manager: invoiced,
      checkout_available: this.provider.available && !invoiced,
      checkout_placeholder: this.provider.placeholder,
      payment_provider: this.provider.name,
      limits: { ...e.limits, storage_bytes: e.quotas.storageBytes },
      quotas: quotasDto(e.quotas),
      audit_retention: retention ?? {
        max_months: Math.min(e.quotas.auditRetentionMonths, this.config.AUDIT_LOG_RETENTION_MONTHS),
        in_force_months: this.config.AUDIT_LOG_RETENTION_MONTHS,
        pending: null,
      },
      usage,
      storage_over_since: storageOverSince ? storageOverSince.toISOString() : null,
      warnings: planWarnings(
        e,
        usage,
        new Date(),
        softLimitRunning,
        retention?.pending != null,
        storageOverSince,
      ),
      modules: { ...e.modules },
      features: { ...e.features },
      addons: [...e.addons],
      api_requests_per_minute: apiRate,
      contract: e.contract
        ? { start: e.contract.start, end: e.contract.end, grace_ends_on: e.contract.graceEndsOn }
        : null,
      includes: [...PLANS[e.plan.key].includes],
      offers: offers(prices),
    };
  }

  /**
   * Card checkout (ED-77, ED-79). The fake provider: Starter or Pro at once. Razorpay: a subscription is created for
   * the organisation and the answer carries what Razorpay Checkout needs (`checkout`); the plan changes only when the
   * payment is verified (`confirm`, or a signed webhook). Change plan (Starter <-> Pro, or the interval) is a new
   * subscription that replaces the current one once paid (no proration, ED-79). Refused without a provider, for an
   * invoiced plan, without a price (F-23), and for a plan smaller than the active assets in use.
   */
  async checkout(auth: AuthContext, plan: CardPlanKey, interval: BillingInterval = 'monthly') {
    if (!this.provider.available) throw checkoutUnavailable();
    const current = await this.source.entitlementsFor(auth.tenantId);
    if (current.payment === 'invoiced') {
      throw checkoutUnavailable(
        'Your plan is managed by your account manager. Ask them to change it.',
      );
    }
    const card = this.cards.razorpay ? await this.cards.currentRow(auth.tenantId) : null;
    const sameRazorpay =
      card !== null &&
      card.plan_key === plan &&
      card.billing_interval === interval &&
      !['cancelled', 'completed', 'expired', 'pending', 'halted'].includes(card.status);
    if (
      current.configuredPlan.key === plan &&
      !current.lapsed &&
      (!this.cards.razorpay || sameRazorpay || current.payment !== 'card')
    ) {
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
    });
    const started = await this.cards.start({
      plan,
      interval,
      tenantId: auth.tenantId,
      email: auth.user.email,
      name: auth.user.displayName,
      createdBy: auth.user.email,
      ...(card && card.tenant_id ? { replaces: card.id } : {}),
    });
    if (started.status === 'pending') {
      return { ...(await this.get(auth)), checkout: started.checkout };
    }
    await this.tx(auth, async (trx) => {
      await this.audit.write(trx, {
        action: 'plan.changed',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before: { plan: current.configuredPlan.key, payment: current.payment },
        after: { plan, payment: 'card' },
        meta: { provider: started.provider, placeholder: this.provider.placeholder },
      });
      // ED-61 order: the sign-in pool's write last, after every tenant check and the audit row.
      await this.identity.tx(async (itx) => {
        await writeCardPlan(itx, auth.tenantId, plan, started.reference, 'checkout');
        await recordFunnel(itx, 'checkout_completed', { tenantId: auth.tenantId });
      });
    });
    this.source.invalidate(auth.tenantId);
    this.rateLimit.forget(auth.tenantId);
    return this.get(auth);
  }

  /**
   * Razorpay Checkout's success, sent by the page (ED-79): verified on the server (the subscription is this
   * organisation's, the signature is Razorpay's, Razorpay reports it paid on the configured plan) before the plan
   * changes. Audited in both logs as the person who paid; counted in the funnel.
   */
  async confirm(auth: AuthContext, payment: CheckoutPayment) {
    if (!this.cards.razorpay)
      throw checkoutUnavailable('There is no checkout to confirm on this server.');
    const { row, sub } = await this.cards.verifyCheckout(
      { kind: 'tenant', tenantId: auth.tenantId },
      payment,
    );
    const applied = await this.cards.apply(row, sub, {
      cause: 'checkout',
      actorId: auth.principalId,
    });
    if (applied?.decision.kind === 'activate' && !applied.decision.recovered) {
      await this.identity.tx((itx) =>
        recordFunnel(itx, 'checkout_completed', { tenantId: auth.tenantId }),
      );
    }
    this.source.invalidate(auth.tenantId);
    this.rateLimit.forget(auth.tenantId);
    return this.get(auth);
  }

  /** Cancel subscription at the end of the paid period (Razorpay); audited. */
  async cancelSubscription(auth: AuthContext) {
    await this.cards.cancel(auth.tenantId, auth.principalId);
    return this.get(auth);
  }

  /** The Razorpay invoices (receipts) of the organisation. */
  invoices(auth: AuthContext) {
    return this.cards.invoices(auth.tenantId);
  }

  /** Whether a price is set for the plan and interval (Razorpay); the fake provider needs none. */
  async assertPriced(plan: CardPlanKey, interval: BillingInterval): Promise<void> {
    if (this.provider.name !== 'razorpay') return;
    const prices = await this.provider.prices();
    if (!prices[plan][interval]) throw pricesNotSet();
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
  provider: 'fake' | 'razorpay' = 'fake',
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
    provider,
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
