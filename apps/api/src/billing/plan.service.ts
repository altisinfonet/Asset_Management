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
import {
  type AuditRetentionView,
  auditRetentionView,
  readRetentionState,
} from '../plan-limits/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { SalesDemoPolicy } from '../sales-demo/policy.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import type { CheckoutResponse, MandateMethod, ProviderKind } from './adapters/adapter.js';
import { type BillingInterval, NO_PRICES, type PlanPrices } from './catalogue.js';
import {
  BillingEngine,
  checkoutUnavailable,
  mandateMethodsOf,
  phoneAlwaysRequired,
  providerOption,
  type ProviderOption,
} from './engine.service.js';
import type { InvoiceRow } from './invoices.js';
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

/**
 * 0.8.2: why the plan page shows the prices in this currency, and the tax sentence under them: `billing_country` (the
 * country of the billing details), `default_country` (no billing details yet: the server's `BILLING_DEFAULT_COUNTRY`),
 * `fallback` (INR while `wanted_currency`, the paying country's own, has no price at all); `gst` = the prices are
 * before GST and GST is added (INR), `before_tax` = another currency (an export when paid by a card from abroad).
 */
interface Pricing {
  currency_reason: 'billing_country' | 'default_country' | 'fallback' | null;
  paying_country: string | null;
  wanted_currency: string | null;
  tax_note: 'gst' | 'before_tax' | null;
}

const NO_PRICING: Pricing = {
  currency_reason: null,
  paying_country: null,
  wanted_currency: null,
  tax_note: null,
};

/** What a new checkout of the organisation offers (`PlanService.payingWith`). */
interface Paying {
  kind: ProviderKind | 'none';
  currency: string | null;
  prices: PlanPrices;
  methods: MandateMethod[];
  phoneRequired: boolean;
  providers: ProviderOption[];
  pricing: Pricing;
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

/** The plans of the "Upgrade" choice, in order, with the card plans' prices from OUR catalogue (ED-85). */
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

const n = (v: bigint | number) => Number(v);

/** An invoice or credit note as `GET /v1/plan/invoices` shows it (ED-85: ours, with GST). */
export function invoiceDto(inv: InvoiceRow, subscriptionRef: string | null) {
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    id: inv.id,
    number: inv.number,
    kind: inv.kind,
    subscription_id: subscriptionRef,
    status: inv.kind === 'credit_note' ? 'credited' : 'paid',
    amount: n(inv.amount_total),
    amount_paid: inv.kind === 'credit_note' ? null : n(inv.amount_total),
    amount_taxable: n(inv.amount_taxable),
    cgst: n(inv.cgst),
    sgst: n(inv.sgst),
    igst: n(inv.igst),
    tax_rate_percent: inv.tax_rate_bp / 100,
    currency: inv.currency,
    place_of_supply: inv.place_of_supply,
    supply_type: inv.supply_type,
    description: inv.description,
    issued_at: inv.created_at.toISOString(),
    issued_on: day(inv.issued_on),
    paid_at: inv.kind === 'credit_note' ? null : inv.created_at.toISOString(),
    period_start: day(inv.period_start),
    period_end: day(inv.period_end),
    original_invoice_id: inv.original_invoice_id,
    url: `/v1/plan/invoices/${inv.id}/pdf`,
    // ED-89: who issued it: us (a GST tax invoice) or the Merchant of Record
    issuer: 'asset_tracker' as ProviderKind | 'asset_tracker',
    // ED-99: the tax Stripe Tax collected on top of it for a customer abroad (not GST), and its name
    foreign_tax:
      inv.foreign_tax_amount !== null && n(inv.foreign_tax_amount) > 0
        ? { amount: n(inv.foreign_tax_amount), label: inv.foreign_tax_label ?? '' }
        : null,
  };
}

/**
 * ED-89: a payment billed by the Merchant of Record, as an entry of the invoice list: ITS invoice (number, total with
 * its tax), the PDF fetched from it through our API. Our tax columns are 0: the tax is the provider's, on its invoice;
 * for us the sale to the Merchant of Record is an export of services.
 */
export function externalInvoiceDto(
  p: Awaited<ReturnType<BillingEngine['externalInvoices']>>[number],
) {
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  const total = n(p.provider_amount_total ?? p.amount_total);
  return {
    id: p.id,
    number: p.provider_invoice_number ?? p.provider_order_id ?? p.id,
    kind: 'invoice' as const,
    subscription_id: p.reference,
    status: n(p.refunded_amount) > 0 ? 'credited' : 'paid',
    amount: total,
    amount_paid: total,
    amount_taxable: n(p.amount_total),
    cgst: 0,
    sgst: 0,
    igst: 0,
    tax_rate_percent: 0,
    currency: p.currency,
    place_of_supply: p.payer_country ?? '',
    supply_type: 'export' as const,
    description: `${PLANS[p.plan_key].name} plan, ${p.billing_interval}${p.period_start && p.period_end ? ` (${day(p.period_start)} to ${day(p.period_end)})` : ''}`,
    issued_at: p.paid_at.toISOString(),
    issued_on: day(p.paid_at),
    paid_at: p.paid_at.toISOString(),
    period_start: day(p.period_start),
    period_end: day(p.period_end),
    original_invoice_id: null,
    url: `/v1/plan/invoices/${p.id}/pdf`,
    issuer: p.provider_kind as ProviderKind | 'asset_tracker',
    foreign_tax: null,
  };
}

/**
 * The organisation's own view of its plan (M6-BILL-02, ED-77, ED-85): `GET /v1/plan` (usage, limits, warnings,
 * modules, the card subscription), the checkout, its confirmation, cancel, "Approve your renewal", the billing details
 * and the invoices. The payments themselves are the engine's ({@link BillingEngine}).
 */
@Injectable()
export class PlanService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly rateLimit: RateLimitService,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    private readonly engine: BillingEngine,
  ) {}

  /** ED-110: no payments in the sales demo organisation; asked before any provider call or record. */
  private assertPayments(auth: AuthContext): Promise<void> {
    return new SalesDemoPolicy(this.tenancy).assertAllowed(auth, 'payments');
  }

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  /**
   * What a new checkout of this organisation offers (ED-88): the currency of its paying country (billing details,
   * else `BILLING_DEFAULT_COUNTRY`) and the prices in it, the providers the customer may choose (the first
   * preselected: its kind, methods and mobile-number need are 0.7.x's single answers).
   */
  private async payingWith(tenantId: string): Promise<Paying> {
    const profile = await this.engine.profile(tenantId);
    const country = profile?.country ?? this.config.BILLING_DEFAULT_COUNTRY;
    const { currency, prices, providers, source, wanted } =
      await this.engine.checkoutContext(country);
    const first = providers[0];
    return {
      kind: first?.kind ?? 'none',
      currency,
      prices,
      // 0.8.2: the methods of this currency (UPI AutoPay only in INR)
      methods: mandateMethodsOf(first?.adapter, currency),
      phoneRequired: phoneAlwaysRequired(first?.adapter, currency),
      providers: providers.map((p) => providerOption(p, currency)),
      pricing: {
        currency_reason:
          source === 'fallback'
            ? 'fallback'
            : profile?.country
              ? 'billing_country'
              : 'default_country',
        paying_country: country,
        wanted_currency: wanted,
        tax_note: currency === 'INR' ? 'gst' : 'before_tax',
      },
    };
  }

  async get(auth: AuthContext) {
    const soft = {
      days: this.config.PLAN_SOFT_LIMIT_DAYS,
      percent: this.config.PLAN_SOFT_LIMIT_PERCENT,
    };
    const { e, usage, overSince, retention, storageSince, cleanupOn } = await this.tx(
      auth,
      async (trx) => {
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
        const [stored] = await trx.$queryRaw<
          Array<{ since: Date | null; cleanup_on: Date | null }>
        >`
        select storage_over_since as since,
               -- M6-TOPS-05 (ED-94): the removal day, once the first warning went out and until it ran
               case when cleanup_warned_30_at is not null and cleanup_done_at is null then cleanup_due_on end
                 as cleanup_on
          from app.plan_usage`;
        const over = e.quotas.storageBytes !== null && usage.storage_bytes > e.quotas.storageBytes;
        const storageSince = over ? (stored?.since ?? null) : null;
        const cleanupOn =
          over && this.config.STORAGE_CLEANUP_ENABLED && stored?.cleanup_on
            ? stored.cleanup_on.toISOString().slice(0, 10)
            : null;
        return { e, usage, overSince, retention, storageSince, cleanupOn };
      },
    );
    const admin = isOrganisationAdmin(auth);
    const [paying, subscription, online, locationRefusal] = await Promise.all([
      this.payingWith(auth.tenantId).catch((): Paying => ({
        kind: 'none',
        currency: null,
        prices: NO_PRICES,
        methods: [],
        phoneRequired: false,
        providers: [],
        pricing: NO_PRICING,
      })),
      admin ? this.engine.view(auth.tenantId) : Promise.resolve(null),
      this.engine.available().catch(() => false),
      // 0.8.3: a checkout refused for the customer's location (the page says why and what to do)
      admin ? this.engine.locationRefusal(auth.tenantId).catch(() => null) : Promise.resolve(null),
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
      { available: paying.kind !== 'none', kind: subscription?.provider ?? paying.kind },
      paying.prices,
      softRunning,
      retention,
      storageSince,
      cleanupOn,
    );
    // the counts, the contract and the subscription are for the organisation's administrators; everybody gets the
    // plan, the limits, the warnings and the modules (the banner, the locked menu items)
    // 0.7.1: card or UPI AutoPay, chosen before the checkout where the provider allows both
    const methods = dto.checkout_available ? paying.methods : [];
    // 0.7.2: the routed provider needs the payer's mobile number whatever is chosen (Cashfree, PayU)
    const phoneRequired = dto.checkout_available && paying.phoneRequired;
    // ED-88: the providers the customer chooses from (the first preselected) and the currency of the prices
    const providers = dto.checkout_available ? paying.providers : [];
    // 0.8.2: why this currency and which tax sentence (the page says both), and whether online payment works but no
    // provider takes this currency ("no payment option for USD yet")
    const pricing = {
      ...paying.pricing,
      no_payment_option:
        online &&
        paying.kind === 'none' &&
        paying.currency !== null &&
        !dto.managed_by_account_manager,
    };
    return admin
      ? {
          ...dto,
          payment_methods: methods,
          phone_required: phoneRequired,
          payment_providers: providers,
          currency: paying.currency,
          ...pricing,
          subscription,
          soft_limit: softLimit,
          location_refusal: locationRefusal,
        }
      : {
          ...dto,
          payment_methods: methods,
          phone_required: phoneRequired,
          payment_providers: providers,
          currency: paying.currency,
          ...pricing,
          usage: null,
          contract: null,
          subscription: null,
          soft_limit: softLimit,
          location_refusal: null,
        };
  }

  dto(
    e: Entitlements,
    usage: PlanUsage,
    apiRate: number | null,
    provider: { available: boolean; kind: ProviderKind | 'none' } = {
      available: false,
      kind: 'none',
    },
    prices: PlanPrices = NO_PRICES,
    softLimitRunning = false,
    retention: AuditRetentionView | null = null,
    storageOverSince: Date | null = null,
    storageCleanupOn: string | null = null,
  ) {
    const invoiced = e.payment === 'invoiced';
    return {
      plan: { key: e.plan.key, name: e.plan.name },
      payment: e.payment,
      managed_by_account_manager: invoiced,
      checkout_available: provider.available && !invoiced,
      checkout_placeholder: provider.kind === 'fake',
      payment_provider: provider.kind,
      limits: { ...e.limits, storage_bytes: e.quotas.storageBytes },
      quotas: quotasDto(e.quotas),
      audit_retention: retention ?? {
        max_months: Math.min(e.quotas.auditRetentionMonths, this.config.AUDIT_LOG_RETENTION_MONTHS),
        in_force_months: this.config.AUDIT_LOG_RETENTION_MONTHS,
        pending: null,
      },
      usage,
      storage_over_since: storageOverSince ? storageOverSince.toISOString() : null,
      // M6-TOPS-05 (ED-94): the day the oldest files are removed, once the first warning went out
      storage_cleanup_on: storageCleanupOn,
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
   * Card checkout (ED-77, ED-85): our subscription and its first payment, through the provider the customer chose
   * among `payment_providers` (ED-88; absent: the first offered). The fake provider pays at once; a real one answers `checkout` and the plan
   * changes when the payment is verified (`confirm`, or the provider's signed webhook). Change plan (Starter <-> Pro,
   * or the interval) is a new subscription that replaces the current one once paid (no proration, ED-79). Refused
   * without a provider, for an invoiced plan, without a price, and for a plan smaller than the active assets in use.
   */
  async checkout(
    auth: AuthContext,
    plan: CardPlanKey,
    interval: BillingInterval = 'monthly',
    phone?: string,
    method?: MandateMethod,
    providerId?: string,
    /** 0.8.3: the client address (location evidence). */
    clientIp?: string | null,
  ) {
    await this.assertPayments(auth);
    if (!(await this.engine.available())) throw checkoutUnavailable();
    const current = await this.source.entitlementsFor(auth.tenantId);
    if (current.payment === 'invoiced') {
      throw checkoutUnavailable(
        'Your plan is managed by your account manager. Ask them to change it.',
      );
    }
    const card = await this.engine.current(auth.tenantId);
    const live =
      card !== null && ['active', 'pending_approval', 'past_due', 'grace'].includes(card.status);
    const sameCard =
      live &&
      card!.plan_key === plan &&
      card!.billing_interval === interval &&
      card!.status === 'active';
    if (
      current.configuredPlan.key === plan &&
      !current.lapsed &&
      (sameCard || current.payment !== 'card')
    ) {
      throw problem.conflict(`The organisation is already on the ${PLANS[plan].name} plan.`);
    }
    const target = PLANS[plan];
    const orgName = await this.tx(auth, async (trx) => {
      const usage = await planUsage(trx);
      if (target.limits.assets !== null && usage.active_assets > target.limits.assets) {
        throw problem.conflict(
          `The ${target.name} plan allows ${target.limits.assets.toLocaleString('en-GB')} active assets and ${usage.active_assets.toLocaleString('en-GB')} are in use. Retire assets first or choose a bigger plan.`,
        );
      }
      const [t] = await trx.$queryRaw<Array<{ name: string }>>`select name from app.tenant limit 1`;
      return t?.name ?? null;
    });
    // ED-89: a subscription billed by a Merchant of Record (Paddle) changes plan THERE, on the same subscription (the
    // provider prorates), as long as the customer stays with it and in its currency; otherwise a new checkout
    // replaces it as for every provider
    // ED-99: Stripe changes the plan on the same subscription only within the same billing period (another period
    // would make Stripe start and invoice a new one at once): another period is a new checkout
    if (
      live &&
      card!.billed_externally &&
      (!providerId || providerId === card!.provider_id) &&
      (card!.provider_kind !== 'stripe' || card!.billing_interval === interval)
    ) {
      const paying = await this.payingWith(auth.tenantId).catch(() => null);
      if (paying?.currency === card!.currency) {
        await this.engine.changeExternal(auth.tenantId, card!, plan, interval, auth.principalId);
        this.source.invalidate(auth.tenantId);
        this.rateLimit.forget(auth.tenantId);
        return this.get(auth);
      }
    }
    const started = await this.engine.startCheckout({
      owner: { kind: 'tenant', tenantId: auth.tenantId },
      plan,
      interval,
      payer: {
        name: auth.user.displayName,
        email: auth.user.email,
        contact: phone ?? (await this.engine.payerPhone(auth.tenantId)),
      },
      customerName: orgName,
      createdBy: auth.user.email,
      replaces: live ? card!.id : null,
      actorId: auth.principalId,
      method: method ?? null,
      providerId: providerId ?? null,
      clientIp: clientIp ?? null,
    });
    this.source.invalidate(auth.tenantId);
    this.rateLimit.forget(auth.tenantId);
    if (started.status === 'pending')
      return { ...(await this.get(auth)), checkout: started.checkout };
    return this.get(auth);
  }

  /** The provider's checkout answer, verified on the server before the plan changes (ED-85). */
  async confirm(auth: AuthContext, response: CheckoutResponse & { checkout_id?: string }) {
    await this.assertPayments(auth);
    await this.engine.confirm(
      { kind: 'tenant', tenantId: auth.tenantId },
      response,
      auth.principalId,
    );
    this.source.invalidate(auth.tenantId);
    this.rateLimit.forget(auth.tenantId);
    return this.get(auth);
  }

  /** Cancel at the end of the paid period; audited. */
  async cancelSubscription(auth: AuthContext) {
    await this.assertPayments(auth);
    await this.engine.cancel(auth.tenantId, auth.principalId);
    return this.get(auth);
  }

  /** "Approve your renewal" / "Pay now": a checkout for the renewal waiting for the customer (ED-85). */
  async approveRenewal(
    auth: AuthContext,
    method?: MandateMethod,
    providerId?: string,
    clientIp?: string | null,
  ) {
    await this.assertPayments(auth);
    const started = await this.engine.approveRenewal(
      auth.tenantId,
      {
        name: auth.user.displayName,
        email: auth.user.email,
        contact: await this.engine.payerPhone(auth.tenantId),
      },
      auth.principalId,
      method ?? null,
      providerId ?? null,
      clientIp ?? null,
    );
    this.source.invalidate(auth.tenantId);
    if (started.status === 'pending')
      return { ...(await this.get(auth)), checkout: started.checkout };
    return this.get(auth);
  }

  /** Our GST invoices and credit notes of the organisation (ED-85). */
  async invoices(auth: AuthContext) {
    const rows = await this.engine.invoices.list(auth.tenantId);
    const refs = new Map<string, string>();
    for (const r of rows) {
      if (r.subscription_id && !refs.has(r.subscription_id)) {
        refs.set(r.subscription_id, `sub_${r.subscription_id.replace(/-/g, '')}`);
      }
    }
    // ED-89: the Merchant of Record's invoices (its own, with the local tax) beside ours, newest first
    const external = (await this.engine.externalInvoices(auth.tenantId)).map(externalInvoiceDto);
    const ours = rows.map((r) =>
      invoiceDto(r, r.subscription_id ? refs.get(r.subscription_id)! : null),
    );
    return {
      data: [...ours, ...external].sort((a, b) => b.issued_at.localeCompare(a.issued_at)),
    };
  }

  /** Our invoice's PDF, or (ED-89) the Merchant of Record's invoice of one of our payments, fetched from it. */
  async invoicePdf(auth: AuthContext, id: string) {
    const external = await this.engine.externalInvoicePdf(auth.tenantId, id);
    return external ?? this.engine.invoices.pdfFor(auth.tenantId, id);
  }

  async billingDetails(auth: AuthContext) {
    const p = await this.engine.profile(auth.tenantId);
    // 0.7.2: before the details are entered, the mobile number given at the paid sign-up (or its newest checkout)
    const phone = p?.phone ?? (await this.engine.payerPhone(auth.tenantId));
    return {
      legal_name: p?.legal_name ?? null,
      address_line1: p?.address_line1 ?? null,
      address_line2: p?.address_line2 ?? null,
      city: p?.city ?? null,
      postal_code: p?.postal_code ?? null,
      state_code: p?.state_code ?? null,
      country: p?.country ?? 'IN',
      gstin: p?.gstin ?? null,
      // [ORG-INTL] ED-86: the region (India: the GST state) and the tax ID with its kind (India: the GSTIN)
      region: p ? (p.country === 'IN' ? p.state_code : p.region) : null,
      tax_id_type: p?.gstin ? 'in_gstin' : (p?.tax_id_type ?? null),
      tax_id: p?.gstin ?? p?.tax_id ?? null,
      email: p?.email ?? null,
      phone,
      updated_at: p?.updated_at.toISOString() ?? null,
    };
  }

  async saveBillingDetails(auth: AuthContext, body: Parameters<BillingEngine['saveProfile']>[1]) {
    await this.engine.saveProfile(auth.tenantId, body, auth.user.email);
    await this.tx(auth, (trx) =>
      this.audit.write(trx, {
        action: 'plan.billing_details_updated',
        entityType: 'tenant',
        entityId: auth.tenantId,
        before: null,
        after: {
          country: body.country,
          state_code: body.state_code ?? null,
          gstin: body.gstin ? 'set' : null,
          // [ORG-INTL] ED-86
          region: body.region ?? null,
          tax_id_type: body.tax_id_type ?? null,
          tax_id: body.tax_id ? 'set' : null,
        },
        meta: {},
      }),
    );
    return this.billingDetails(auth);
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
  provider: ProviderKind = 'fake',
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
