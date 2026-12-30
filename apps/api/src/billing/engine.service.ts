import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { SecurityLogService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  type CardPlanKey,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  PLANS,
} from '../control-plane/index.js';
import { IdentityDb, type IdentityTx } from '../identity/index.js';
import { mailDate, mailMoney, mailText, type Translator } from '../mail/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  type AuditWriter,
  OUTBOX_PUBLISHER,
  type OutboxPublisher,
} from '../ports/index.js';
import { Prisma, TenancyService } from '../tenancy/index.js';
import {
  type CheckoutResponse,
  isAbroadOnly,
  isExternallyBilled,
  isMerchantOfRecord,
  type MandateMethod,
  type MandateResult,
  methodsForCurrency,
  type PaymentProviderAdapter,
  type ProviderKind,
  type ProviderPayment,
  providerProblem,
  UPI_CURRENCY,
  VerificationError,
} from './adapters/adapter.js';
import { addInterval, type BillingInterval, type PlanPrices } from './catalogue.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { supplyForPayment, taxOn } from './gst.js';
import { InvoiceService } from './invoices.js';
import { IpCountryService } from './ip-country.js';
import { decideLocation, type LocationRefusal, storedEvidence } from './location.js';
import { PRICE_NOTICE_DAYS, PriceList, pricesOf } from './prices.js';
import { ProviderRegistry, type ResolvedProvider } from './providers.service.js';
import { RefundService } from './refunds.js';

/** Who a checkout belongs to: an organisation (the plan page), a sign-up, or a signed-in person's new organisation. */
export type CheckoutOwner =
  | { kind: 'tenant'; tenantId: string }
  | { kind: 'signup'; signupId: string }
  | { kind: 'in_app'; email: string; signupId: string };

export type SubscriptionStatus =
  | 'incomplete'
  | 'active'
  | 'pending_approval'
  | 'past_due'
  | 'grace'
  | 'cancelled'
  | 'lapsed'
  | 'replaced'
  | 'abandoned';

export interface SubscriptionRow {
  id: string;
  reference: string;
  tenant_id: string | null;
  signup_id: string | null;
  created_by: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  plan_key: CardPlanKey;
  billing_interval: BillingInterval;
  currency: string;
  price: bigint | number;
  provider_id: string | null;
  provider_kind: ProviderKind;
  mandate_id: string | null;
  status: SubscriptionStatus;
  current_period_start: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  next_charge_at: Date | null;
  renewal_attempts: number;
  grace_ends_at: Date | null;
  payment_failed_at: Date | null;
  replaces_id: string | null;
  activated_at: Date | null;
  abandoned_at: Date | null;
  created_at: Date;
  cancel_requested_at: Date | null;
  claimed_at: Date | null;
  /**
   * ED-89 / ED-99: the provider runs the subscription (Paddle, Stripe): never charged by our renewal job. Paddle (a
   * Merchant of Record) also invoices; Stripe's payments get our invoice.
   */
  billed_externally: boolean;
}

export interface PaymentRow {
  id: string;
  subscription_id: string;
  tenant_id: string | null;
  provider_id: string | null;
  provider_kind: ProviderKind;
  kind: 'first' | 'renewal';
  attempt: number;
  period_start: Date | null;
  period_end: Date | null;
  currency: string;
  amount_taxable: bigint | number;
  amount_tax: bigint | number;
  amount_total: bigint | number;
  status: 'created' | 'pending' | 'requires_approval' | 'paid' | 'failed' | 'cancelled';
  provider_order_id: string | null;
  provider_payment_id: string | null;
  requested_at: Date | null;
  paid_at: Date | null;
  refunded_amount: bigint | number;
  failure_reason: string | null;
  payer_international: boolean | null;
  /** 0.8.3: the location evidence (migration 0860). */
  billing_country: string | null;
  ip_country: string | null;
  location_basis: string | null;
  location_mismatch: boolean;
  created_at: Date;
}

export interface MandateRow {
  id: string;
  provider_id: string | null;
  provider_kind: ProviderKind;
  provider_customer_id: string | null;
  provider_token_id: string | null;
  method: string;
  label: string | null;
  max_amount: bigint | number;
  status: string;
  international: boolean | null;
}

/** The public checkout (`ProviderCheckout` of the contract): what the page opens; nothing has changed yet. */
export interface ProviderCheckoutDto {
  provider: ProviderKind;
  provider_id: string | null;
  checkout_id: string;
  key_id: string | null;
  order_id: string | null;
  customer_id: string | null;
  recurring: boolean;
  /** A hosted checkout reached by a form POST (PayU): the page posts these fields there; null for a script checkout. */
  form: { action: string; method: 'POST'; fields: Record<string, string> } | null;
  /** Cashfree only: the checkout session cashfree.js opens, and its `mode`. */
  session_id?: string;
  environment?: 'sandbox' | 'production';
  /** ED-99 (Stripe Checkout): the provider's hosted page the browser goes to; it comes back to our page. */
  redirect_url?: string;
  amount: number;
  currency: string;
  /** Our subscription's reference (`sub_...`); kept for 0.6.x clients (deprecated). */
  subscription_id: string;
  plan: CardPlanKey;
  interval: BillingInterval;
  name: string;
  description: string;
  prefill: { name: string | null; email: string | null; contact?: string | null };
  notes: Record<string, string>;
}

/** The provider's own checkout session (Cashfree), only when it has one. */
function sessionOf(checkout: {
  sessionId?: string | null;
  environment?: 'sandbox' | 'production' | null;
  redirectUrl?: string | null;
}): Pick<ProviderCheckoutDto, 'session_id' | 'environment' | 'redirect_url'> {
  return {
    ...(checkout.sessionId ? { session_id: checkout.sessionId } : {}),
    ...(checkout.environment ? { environment: checkout.environment } : {}),
    ...(checkout.redirectUrl ? { redirect_url: checkout.redirectUrl } : {}),
  };
}

export type CheckoutOutcome =
  | { status: 'paid'; subscription: SubscriptionRow }
  | { status: 'pending'; checkout: ProviderCheckoutDto };

const SUB_COLUMNS =
  Prisma.raw(`id::text as id, reference, tenant_id::text as tenant_id, signup_id::text as signup_id,
  created_by, customer_name, customer_email, customer_phone, plan_key, billing_interval, currency, price, provider_id::text as provider_id,
  provider_kind, mandate_id::text as mandate_id, status, current_period_start, current_period_end, cancel_at_period_end,
  next_charge_at, renewal_attempts, grace_ends_at, payment_failed_at, replaces_id::text as replaces_id, activated_at,
  abandoned_at, created_at, cancel_requested_at, claimed_at, billed_externally`);
const PAY_COLUMNS =
  Prisma.raw(`id::text as id, subscription_id::text as subscription_id, tenant_id::text as tenant_id,
  provider_id::text as provider_id, provider_kind, kind, attempt, period_start, period_end, currency, amount_taxable,
  amount_tax, amount_total, status, provider_order_id, provider_payment_id, requested_at, paid_at, refunded_amount,
  failure_reason, payer_international, billing_country, ip_country, location_basis, location_mismatch, created_at`);
/**
 * AUDIT B.102: the payment's current order joins its `earlier_orders` before it is replaced (another provider, or the
 * same one again), so a late payment of it is still matched. In an UPDATE's SET: the values are the row's old ones.
 */
const KEEP_ORDER =
  Prisma.raw(`earlier_orders = case when provider_order_id is null then earlier_orders
  else earlier_orders || jsonb_build_array(jsonb_build_object('provider_id', provider_id, 'provider_kind', provider_kind,
    'order_id', provider_order_id, 'at', now())) end`);
/** The failure reason of a renewal debit stopped at the provider because the customer cancelled (AUDIT B.102). */
const STOPPED_BY_CANCEL = 'Stopped: the subscription was cancelled before the debit.';
/** The mark of a renewal debit that could no longer be stopped when the customer cancelled: refunded when it comes. */
const DEBIT_AFTER_CANCEL = 'Cancelled during the debit: refunded when it is debited.';
/** The failure reason of a first checkout that expired unpaid (AUDIT B.102). */
const CHECKOUT_EXPIRED = 'checkout expired';
/** 0.8.3: the failure reason (and refund reason) of a payment refused for the customer's location. */
export const LOCATION_REFUSED: Record<LocationRefusal, string> = {
  card_issued_in_india:
    'Refused: the card was issued in India, so the plan is billed in India in INR with GST. Refunded in full.',
  located_in_india:
    'Refused: the billing details or the address place the customer in India, so the plan is billed in INR with GST. Refunded in full.',
};

/** 0.8.3: the customer's problem when a payment is refused for its location (`payment-location-mismatch`). */
export function locationMismatch(reason: LocationRefusal, currency: string): ApiProblem {
  return new ApiProblem({
    code: 'payment-location-mismatch',
    detail:
      reason === 'card_issued_in_india'
        ? `Your card was issued in India, so this plan is billed in India in rupees with GST, not in ${currency}. The payment was refunded in full. Set India as the billing country in Billing details and pay again.`
        : `Your billing details or your connection place you in India, so this plan is billed in India in rupees with GST, not in ${currency}. The payment was refunded in full. Set India as the billing country in Billing details and pay again.`,
    extensions: { reason, currency },
  });
}

/**
 * ED-89: a checkout through the Merchant of Record (Paddle) for a customer the evidence already places in India (the
 * billing country, the client address's country, or the card of the organisation's last payment), refused BEFORE
 * anything is recorded or charged (`409 payment-location-mismatch`, nothing to refund).
 */
const sells = (provider: string) => (provider === 'Stripe' ? 'is offered' : 'sells');

export function merchantOfRecordRefused(
  reason: LocationRefusal,
  currency: string,
  provider: string,
): ApiProblem {
  return new ApiProblem({
    code: 'payment-location-mismatch',
    detail:
      reason === 'card_issued_in_india'
        ? `${provider} ${sells(provider)} only to customers outside India, and your last payment was made with a card issued in India: this plan is billed in India in rupees with GST, not in ${currency}. Nothing was charged. Set India as the billing country in Billing details and pay again.`
        : `${provider} ${sells(provider)} only to customers outside India, and your billing details or your connection place you in India: this plan is billed in India in rupees with GST, not in ${currency}. Nothing was charged. Set India as the billing country in Billing details and pay again.`,
    extensions: { reason, currency },
  });
}

/**
 * ED-89: a subscription billed by a Merchant of Record whose period ended is given this long for the provider's
 * renewal (its `transaction.completed`) to arrive before our grace starts: Paddle renews at the period end itself.
 */
const EXTERNAL_RENEWAL_MARGIN_MS = 24 * 3_600_000;

const LIVE = ['active', 'pending_approval', 'past_due', 'grace'] as const;
const n = (v: bigint | number) => Number(v);
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const DAY_MS = 86_400_000;
export const CHECKOUT_NAME = 'Axemtra';

/** ED-89: what a Merchant of Record reports with a payment, as `markPaid` takes it (nothing for our other providers). */
export function merchantOfRecordFields(
  p: Partial<
    Pick<
      ProviderPayment,
      'payerCountry' | 'invoiceNumber' | 'amountCharged' | 'external' | 'foreignTax'
    >
  >,
): {
  payerCountry: string | null;
  invoiceNumber: string | null;
  amountCharged: number | null;
  period: { start: Date; end: Date } | null;
  foreignTax: { amount: number; label: string } | null;
} {
  return {
    payerCountry: p.payerCountry ?? null,
    invoiceNumber: p.invoiceNumber ?? null,
    amountCharged: p.amountCharged ?? null,
    period: p.external?.period ?? null,
    foreignTax: p.foreignTax ?? null,
  };
}

/** `sub_` + the uuid's 32 hex digits: our subscription's public reference. */
export const subscriptionReference = (id: string) => `sub_${id.replace(/-/g, '')}`;

export function checkoutUnavailable(
  detail = 'Online payment is not available yet. Contact us to change your plan.',
): ApiProblem {
  return new ApiProblem({ code: 'checkout-unavailable', detail });
}

/**
 * 0.8.2: online payment works, but no provider takes the payer's currency (its "Currencies accepted", or UPI only).
 */
export function noProviderFor(currency: string): string {
  return `There is no way to pay in ${currency} online yet. Contact us to change your plan.`;
}

/** No price is set for this plan and interval in the customer's currency. */
export function pricesNotSet(): ApiProblem {
  return checkoutUnavailable('Prices are not set yet, so this plan cannot be bought online yet.');
}

/**
 * The methods a customer may choose for the first payment of a mandate through this adapter ([]: no choice). With a
 * `currency` (0.8.2): UPI AutoPay only in INR, so a payment in any other currency is by card only.
 */
export function mandateMethodsOf(
  adapter: PaymentProviderAdapter | null | undefined,
  currency?: string | null,
): MandateMethod[] {
  return adapter?.mandateMethods ? methodsForCurrency(adapter.mandateMethods(), currency) : [];
}

/**
 * The method a checkout uses when the customer chose none (0.8.2): outside INR a card (the only method left; Razorpay
 * would otherwise make an order without a mobile number UPI AutoPay), else the adapter's own default (null).
 */
export function defaultMethodFor(
  adapter: PaymentProviderAdapter | null | undefined,
  currency: string | null | undefined,
): MandateMethod | null {
  if (!currency || currency === UPI_CURRENCY) return null;
  return mandateMethodsOf(adapter, currency).includes('card') ? 'card' : null;
}

/**
 * The method a customer chose for the first payment of a mandate (0.7.1), checked before anything is recorded: one
 * the provider allows (a provider restricted to one method refuses the other), and a card e-mandate only with the
 * payer's mobile number (the bank's pre-debit notifications; Razorpay refuses a card mandate without one). Absent:
 * the adapter's own default. 0.7.2: whatever the method, the mobile number a provider needs for every checkout
 * (Cashfree, PayU: `requiresPhone`). 0.8.2: UPI AutoPay only for a payment in INR (`currency`); outside INR the
 * method is a card even when none was sent. `422 validation` at `/method` or `/phone`. Answers the method the checkout
 * uses (null: the adapter's own default). Pure, for the unit tests.
 */
export function checkMandateMethod(
  adapter: PaymentProviderAdapter,
  method: MandateMethod | null | undefined,
  contact: string | null | undefined,
  currency: string | null = null,
): MandateMethod | null {
  const allowed = mandateMethodsOf(adapter, currency);
  if (method && !allowed.includes(method)) {
    const name = (m: MandateMethod) => (m === 'card' ? 'card' : 'UPI AutoPay');
    const upiOutsideInr =
      method === 'upi' &&
      currency !== null &&
      currency !== UPI_CURRENCY &&
      mandateMethodsOf(adapter).includes('upi');
    throw problem.validation(
      [
        {
          pointer: '/method',
          code: 'method-unavailable',
          message: upiOutsideInr
            ? `UPI AutoPay takes payments in INR only and this payment is in ${currency}: choose card, or leave method out.`
            : allowed.length > 0
              ? `This payment provider takes the first payment by ${allowed.map(name).join(' or ')} only: choose ${allowed.join(' or ')}, or leave method out.`
              : "This payment provider's own checkout offers the methods: leave method out.",
        },
      ],
      'This payment method is not offered for this payment.',
    );
  }
  const used = method ?? defaultMethodFor(adapter, currency);
  if (!contact && phoneRequired(adapter, used)) {
    const always = phoneAlwaysRequired(adapter, currency);
    throw problem.validation(
      [
        {
          pointer: '/phone',
          code: 'phone-required',
          message: always
            ? "This payment provider needs the payer's mobile number for every payment (its notifications and the saved payment method): add one with the country code (phone, or Billing details)."
            : "Paying by card sets up a card e-mandate, which needs the payer's mobile number: add one (Billing details, or phone) or choose UPI AutoPay.",
        },
      ],
      always
        ? 'A mobile number is needed for this payment.'
        : 'A mobile number is needed to pay by card.',
    );
  }
  return used;
}

/**
 * Whether the first payment through this adapter needs the payer's mobile number (0.7.2): the adapter says
 * (`requiresPhone`: Cashfree and PayU always, Razorpay for a card); an adapter that does not say: a card only.
 */
export function phoneRequired(
  adapter: PaymentProviderAdapter | null | undefined,
  method: MandateMethod | null | undefined,
): boolean {
  if (!adapter) return false;
  return adapter.requiresPhone ? adapter.requiresPhone(method ?? null) : method === 'card';
}

/**
 * `phone_required` of the sign-up step and the plan (0.7.2): the routed provider needs the mobile number whatever the
 * customer chooses (Cashfree, PayU, Razorpay restricted to cards). A card's own need, where the customer chooses, is
 * known to the page from `payment_methods`. 0.8.2: for a payment in `currency` (outside INR a card only, so a
 * provider whose card needs the number needs it whatever).
 */
export function phoneAlwaysRequired(
  adapter: PaymentProviderAdapter | null | undefined,
  currency: string | null = null,
): boolean {
  if (!adapter) return false;
  const methods = mandateMethodsOf(adapter, currency);
  const choices: Array<MandateMethod | null> = methods.length > 0 ? methods : [null];
  return (
    choices.every((m) => phoneRequired(adapter, m)) &&
    phoneRequired(adapter, defaultMethodFor(adapter, currency))
  );
}

/** The public names of the provider kinds (the customer sees these, not the operator's own labels). */
export const PROVIDER_NAMES: Record<ProviderKind, string> = {
  razorpay: 'Razorpay',
  cashfree: 'Cashfree Payments',
  payu: 'PayU',
  paddle: 'Paddle',
  stripe: 'Stripe',
  fake: 'Test payment provider',
};

/**
 * A provider the customer may choose at a checkout (ED-88, `payment_providers` of the contract): its id (`null`: the
 * built-in test provider), kind, public name, the methods it takes for the first payment and whether it always needs
 * the payer's mobile number.
 */
export interface ProviderOption {
  id: string | null;
  kind: ProviderKind;
  label: string;
  methods: MandateMethod[];
  phone_required: boolean;
}

/** A provider as offered for a payment in `currency` (0.8.2: UPI AutoPay only in INR). */
export function providerOption(
  p: ResolvedProvider,
  currency: string | null = null,
): ProviderOption {
  return {
    id: p.id,
    kind: p.kind,
    label: PROVIDER_NAMES[p.kind] ?? p.kind,
    methods: mandateMethodsOf(p.adapter, currency),
    phone_required: phoneAlwaysRequired(p.adapter, currency),
  };
}

/**
 * The provider the customer chose (`provider_id`) among those offered, else the first offered (ED-88). One that is not
 * offered for this checkout (unknown, disabled, not in the availability list for the currency and country) is
 * `422 validation` at `/provider_id` (`provider-unavailable`), before anything is recorded. Pure, for the unit tests.
 */
export function chooseProvider<T extends { id: string | null }>(
  offered: readonly T[],
  providerId: string | null | undefined,
): T | null {
  if (!providerId) return offered[0] ?? null;
  const found = offered.find((p) => p.id === providerId);
  if (found) return found;
  throw problem.validation(
    [
      {
        pointer: '/provider_id',
        code: 'provider-unavailable',
        message:
          offered.length > 0
            ? 'This payment provider is not offered for this payment: choose one of payment_providers, or leave provider_id out.'
            : 'No payment provider is offered for this payment.',
      },
    ],
    'This payment provider is not offered for this payment.',
  );
}

/**
 * When a renewal is asked for (ED-85): a charge on the mandate `BILLING_DEBIT_LEAD_HOURS` (48) before the renewal date
 * (the provider's pre-debit notification goes out at least 24 hours before the debit, RBI), plus the provider's own
 * pre-debit notice where it makes us send one before it debits (`noticeHours`; PayU 48: asked 96 hours ahead, debited
 * 48 hours ahead); a renewal above the provider's limit of automatic debits (INR 15,000) is approved by the customer
 * instead, and the approval is asked for `BILLING_APPROVAL_LEAD_DAYS` (7) before the renewal date. Pure, for the unit
 * tests.
 */
export function renewalSchedule(
  periodEnd: Date,
  amount: number,
  limit: number | null,
  config: Pick<AppConfig, 'BILLING_DEBIT_LEAD_HOURS' | 'BILLING_APPROVAL_LEAD_DAYS'>,
  noticeHours: number | null = null,
): { needsApproval: boolean; at: Date } {
  const needsApproval = limit !== null && amount > limit;
  const lead = needsApproval
    ? config.BILLING_APPROVAL_LEAD_DAYS * DAY_MS
    : (config.BILLING_DEBIT_LEAD_HOURS + Math.max(0, noticeHours ?? 0)) * 3_600_000;
  return { needsApproval, at: new Date(periodEnd.getTime() - lead) };
}

/** The hours before each new attempt after a failed renewal charge (`BILLING_RETRY_HOURS`). */
export function retryHours(config: Pick<AppConfig, 'BILLING_RETRY_HOURS'>): number[] {
  return config.BILLING_RETRY_HOURS.split(',')
    .map(Number)
    .filter((h) => h > 0);
}

/**
 * The payments engine (ED-85, plan decision 36): OUR subscriptions, renewals, grace and invoices; the providers only
 * receive payments. Everything runs on the sign-in pool (`app_identity`), which already writes the plan row
 * (`identity.tenant_plan`, the one entitlement source of ED-77); the organisation's own audit entries follow in its
 * tenant transaction. A payment is accepted only from the provider's signed checkout answer (verified against OUR
 * order and amount) or from the provider itself (a signed webhook or our polling, the state always fetched).
 */
@Injectable()
export class BillingEngine {
  private readonly logger = new Logger(BillingEngine.name);

  constructor(
    private readonly identity: IdentityDb,
    private readonly tenancy: TenancyService,
    private readonly securityLog: SecurityLogService,
    readonly registry: ProviderRegistry,
    readonly prices: PriceList,
    readonly invoices: InvoiceService,
    readonly refunds: RefundService,
    private readonly mailer: ControlPlaneMailer,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly ipCountry: IpCountryService,
  ) {}

  available(): Promise<boolean> {
    return this.registry.available();
  }

  /** The methods of a new checkout without billing details (a sign-up): the cell's default country routes. */
  async newCheckoutMethods(): Promise<MandateMethod[]> {
    return (await this.newCheckoutOptions()).payment_methods;
  }

  /**
   * What a new checkout of a paying country offers (ED-88): its currency (`PriceList.forCountry`), the prices in it,
   * and the providers the customer may choose, in order (the availability list; the first is preselected).
   */
  async checkoutContext(country: string): Promise<{
    currency: string;
    prices: PlanPrices;
    providers: ResolvedProvider[];
    /** 0.8.2: `fallback` = INR because `wanted` (the country's own currency) has no price at all. */
    source: 'exception' | 'default' | 'fallback';
    wanted: string;
  }> {
    const { currency, prices, source, wanted } = await this.prices.forCountry(country);
    const providers = await this.registry.eligible(currency, country).catch(() => []);
    return { currency, prices, providers, source, wanted };
  }

  /**
   * What the page of a new checkout without billing details asks before it (a sign-up, "Create an organisation"):
   * the providers to choose from (`payment_providers`, ED-88), card or UPI AutoPay of the preselected one
   * (`payment_methods`, 0.7.1) and whether it needs the mobile number whatever is chosen (`phone_required`, 0.7.2:
   * Cashfree, PayU). The cell's default country (`BILLING_DEFAULT_COUNTRY`) decides the currency and the providers.
   */
  async newCheckoutOptions(): Promise<{
    payment_methods: MandateMethod[];
    phone_required: boolean;
    payment_providers: ProviderOption[];
  }> {
    const { providers, currency } = await this.checkoutContext(
      this.config.BILLING_DEFAULT_COUNTRY,
    ).catch(() => ({ providers: [] as ResolvedProvider[], currency: null }));
    const first = providers[0];
    // 0.8.2: the methods of the checkout's currency (UPI AutoPay only in INR)
    return {
      payment_methods: mandateMethodsOf(first?.adapter, currency),
      phone_required: phoneAlwaysRequired(first?.adapter, currency),
      payment_providers: providers.map((p) => providerOption(p, currency)),
    };
  }

  /**
   * The payer's mobile number of an organisation (0.7.2): its billing details', else the one given at its newest
   * paid checkout (a paid sign-up or "Create an organisation" asks for it; the billing details need an address the sign-up
   * does not ask, so the number is kept on the subscription and used wherever the billing details have none).
   */
  async payerPhone(tenantId: string): Promise<string | null> {
    const profile = await this.profile(tenantId);
    if (profile?.phone) return profile.phone;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ customer_phone: string | null }>>`
          select customer_phone from identity.plan_subscription
           where tenant_id = ${tenantId}::uuid and customer_phone is not null and activated_at is not null
           order by activated_at desc limit 1`,
    );
    return rows[0]?.customer_phone ?? null;
  }

  /** ED-89: the card country of the organisation's newest paid payment (location evidence), or null. */
  private async lastCardCountry(tenantId: string): Promise<string | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ card_country: string | null }>>`
          select card_country from identity.billing_payment
           where tenant_id = ${tenantId}::uuid and status = 'paid' and card_country is not null
           order by paid_at desc limit 1`,
    );
    return rows[0]?.card_country ?? null;
  }

  // ---------------------------------------------------------------------------------------------- rows

  async subscription(id: string): Promise<SubscriptionRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          SubscriptionRow[]
        >`select ${SUB_COLUMNS} from identity.plan_subscription where id = ${id}::uuid`,
    );
    return rows[0] ?? null;
  }

  /** The subscription the organisation's plan row points at (its card plan), if any. */
  async current(tenantId: string): Promise<SubscriptionRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription s
           where s.tenant_id = ${tenantId}::uuid
             and s.reference = (select provider_ref from identity.tenant_plan p
                                 where p.tenant_id = ${tenantId}::uuid and p.payment = 'card')`,
    );
    return rows[0] ?? null;
  }

  private async mandate(id: string | null): Promise<MandateRow | null> {
    if (!id) return null;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<MandateRow[]>`
          select id::text as id, provider_id::text as provider_id, provider_kind, provider_customer_id,
                 provider_token_id, method, label, max_amount, status, international
            from identity.payment_mandate where id = ${id}::uuid`,
    );
    return rows[0] ?? null;
  }

  private async payment(where: Prisma.Sql): Promise<PaymentRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          PaymentRow[]
        >`select ${PAY_COLUMNS} from identity.billing_payment where ${where} limit 1`,
    );
    return rows[0] ?? null;
  }

  /** A sign-up's (or an in-app creation's) paid subscription whose organisation was never created: used, not charged again. */
  async unclaimed(
    owner: Exclude<CheckoutOwner, { kind: 'tenant' }>,
  ): Promise<SubscriptionRow | null> {
    const rows = await this.identity.tx((itx) =>
      owner.kind === 'signup'
        ? itx.$queryRaw<SubscriptionRow[]>`
            select ${SUB_COLUMNS} from identity.plan_subscription
             where signup_id = ${owner.signupId}::uuid and tenant_id is null and created_by = 'signup'
               and activated_at is not null and abandoned_at is null
             order by created_at desc limit 1`
        : itx.$queryRaw<SubscriptionRow[]>`
            select ${SUB_COLUMNS} from identity.plan_subscription
             where tenant_id is null and created_by = ${`in_app:${owner.email}`} and activated_at is not null
               and abandoned_at is null
             order by created_at desc limit 1`,
    );
    return rows[0] ?? null;
  }

  private ownedBy(row: SubscriptionRow, owner: CheckoutOwner): boolean {
    switch (owner.kind) {
      case 'tenant':
        return row.tenant_id === owner.tenantId;
      case 'signup':
        return (
          row.tenant_id === null && row.signup_id === owner.signupId && row.created_by === 'signup'
        );
      case 'in_app':
        return row.tenant_id === null && row.created_by === `in_app:${owner.email}`;
    }
  }

  /**
   * AUDIT B.102: a paid creation that can no longer create anything: abandoned (by the sweep of unfinished sign-ups,
   * or a checkout that failed or expired) or refunded. Only for a checkout without an organisation (a sign-up, an
   * in-app creation): an organisation's own refunds never change its subscription (0.7.2).
   */
  private unusable(sub: SubscriptionRow, pay: PaymentRow): boolean {
    if (sub.tenant_id !== null) return sub.status === 'abandoned';
    return (
      sub.abandoned_at !== null ||
      sub.status === 'abandoned' ||
      n(pay.refunded_amount) > 0 ||
      pay.status === 'cancelled'
    );
  }

  /**
   * AUDIT B.102: the creation of an organisation CLAIMS the paid subscription of its sign-up or in-app creation before
   * anything is created: only while it has no organisation, is not abandoned and nothing of it was refunded, and nobody
   * else claimed it in the last hour (a creation that crashed). The sweep of unfinished sign-ups skips a claimed row,
   * so the sweep and a creation exclude each other (a link extended past the sweep changes nothing). Refused like a bad
   * payment (`payment-verification-failed`, reason `abandoned`).
   */
  async claimForCreation(subId: string): Promise<SubscriptionRow> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          update identity.plan_subscription s set claimed_at = now(), updated_at = now()
           where s.id = ${subId}::uuid and s.tenant_id is null and s.abandoned_at is null and s.status <> 'abandoned'
             and s.activated_at is not null and (s.claimed_at is null or s.claimed_at < now() - interval '1 hour')
             and not exists (select 1 from identity.billing_payment p
                              where p.subscription_id = s.id and p.refunded_amount > 0)
          returning ${SUB_COLUMNS}`,
    );
    if (!rows[0]) throw this.refused('abandoned');
    return rows[0];
  }

  /** The creation failed before the organisation existed: the claim ends (the sweep may take the row later). */
  async releaseClaim(subId: string): Promise<void> {
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.plan_subscription set claimed_at = null, updated_at = now()
           where id = ${subId}::uuid and tenant_id is null`,
    );
  }

  private refused(reason: string): ApiProblem {
    void this.securityLog.record({
      eventType: 'other',
      detail: { kind: 'payment_verification_failed', reason },
    });
    return new ApiProblem({
      code: 'payment-verification-failed',
      detail:
        'The payment could not be verified, so nothing was changed. If money was taken, it is refunded or we will sort it out: contact us.',
    });
  }

  /** The organisation's billing details (country and state decide the currency and the place of supply). */
  async profile(tenantId: string) {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<{
            legal_name: string;
            address_line1: string;
            address_line2: string | null;
            city: string;
            postal_code: string | null;
            state_code: string | null;
            country: string;
            gstin: string | null;
            email: string | null;
            phone: string | null;
            updated_at: Date;
            region: string | null;
            tax_id_type: string | null;
            tax_id: string | null;
          }>
        >`
          select legal_name, address_line1, address_line2, city, postal_code, state_code, country, gstin, email, phone,
                 updated_at, region, tax_id_type, tax_id
            from identity.billing_profile where tenant_id = ${tenantId}::uuid`,
    );
    return rows[0] ?? null;
  }

  async saveProfile(
    tenantId: string,
    body: {
      legal_name: string;
      address_line1: string;
      address_line2?: string | null | undefined;
      city: string;
      postal_code?: string | null | undefined;
      state_code?: string | null | undefined;
      country: string;
      gstin?: string | null | undefined;
      email?: string | null | undefined;
      phone?: string | null | undefined;
      // [ORG-INTL] ED-86
      region?: string | null | undefined;
      tax_id_type?: string | null | undefined;
      tax_id?: string | null | undefined;
    },
    by: string,
  ): Promise<void> {
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          insert into identity.billing_profile
            (tenant_id, legal_name, address_line1, address_line2, city, postal_code, state_code, country, gstin, email, phone,
             region, tax_id_type, tax_id, updated_at, updated_by)
          values (${tenantId}::uuid, ${body.legal_name}, ${body.address_line1}, ${body.address_line2 ?? null},
                  ${body.city}, ${body.postal_code ?? null}, ${body.state_code ?? null}, ${body.country},
                  ${body.gstin ?? null}, ${body.email ?? null}, ${body.phone ?? null},
                  ${body.region ?? null}, ${body.tax_id_type ?? null}, ${body.tax_id ?? null}, now(), ${by})
          on conflict (tenant_id) do update
            set legal_name = excluded.legal_name, address_line1 = excluded.address_line1,
                address_line2 = excluded.address_line2, city = excluded.city, postal_code = excluded.postal_code,
                state_code = excluded.state_code, country = excluded.country, gstin = excluded.gstin,
                email = excluded.email, phone = excluded.phone, region = excluded.region,
                tax_id_type = excluded.tax_id_type, tax_id = excluded.tax_id,
                updated_at = now(), updated_by = excluded.updated_by`,
    );
  }

  /**
   * The amounts of a payment for a customer (taxable = the price list's price; GST on top). GST rule of 2026-12-15:
   * the tax must be known before the charge, so a payment in INR is charged as domestic unless the saved payment method
   * is known to be foreign (`international`, a renewal on a foreign card's mandate); a first payment found to be made
   * with a foreign card is turned into an export after it is verified and the GST part refunded (`markPaid`).
   */
  private amounts(
    price: number,
    customer: { country: string | null; stateCode: string | null },
    payment: { currency: string; international?: boolean | null },
  ) {
    const supply = supplyForPayment(customer, this.invoices.supplier().state_code, payment);
    const tax = taxOn(price, this.config.BILLING_GST_RATE_BP, supply.supplyType);
    return { taxable: price, tax, total: price + tax };
  }

  /**
   * ED-99: the GST inside an amount a provider charged on its own (a Stripe renewal: our price plus the GST of the
   * place of supply, as given to Stripe): split back into the taxable value and the tax for our invoice. A payment
   * outside INR, or one the provider reports made with a card from outside India, is an export (the GST part is then
   * refunded by `markPaid`, as for a first payment).
   */
  private splitCharged(
    total: number,
    currency: string,
    profile: { country: string | null; state_code: string | null } | null,
    international: boolean | null,
  ): { taxable: number; tax: number } {
    const supply = supplyForPayment(
      { country: profile?.country ?? null, stateCode: profile?.state_code ?? null },
      this.invoices.supplier().state_code,
      // charged as domestic: the GST is inside it whatever the card (a foreign card gets it back with a credit note)
      { currency, international: currency === 'INR' ? null : international },
    );
    if (supply.supplyType === 'export') return { taxable: total, tax: 0 };
    const rate = this.config.BILLING_GST_RATE_BP;
    const taxable = Math.round((total * 10_000) / (10_000 + rate));
    return { taxable, tax: total - taxable };
  }

  // ------------------------------------------------------------------------------------------ checkout

  /**
   * Starts paying for a plan (the plan page, sign-up, "Create an organisation", Change plan): our subscription
   * (`incomplete`) and its first payment are recorded, the provider chosen by the operator's routing, and the
   * provider's checkout created with a mandate for the renewals. The fake provider pays at once (development and
   * tests); a real provider answers what the browser opens.
   */
  async startCheckout(input: {
    owner: CheckoutOwner;
    plan: CardPlanKey;
    interval: BillingInterval;
    payer: { name: string | null; email: string | null; contact?: string | null };
    customerName: string | null;
    createdBy: string;
    replaces?: string | null;
    actorId?: string;
    /** Card or UPI AutoPay, chosen in our page (0.7.1); absent: the provider's default. */
    method?: MandateMethod | null;
    /** The provider the customer chose among `payment_providers` (ED-88); absent: the first offered. */
    providerId?: string | null;
    /** 0.8.3: the client address (the trusted-proxy one): its country is evidence of the customer's location. */
    clientIp?: string | null;
  }): Promise<CheckoutOutcome> {
    if (!(await this.available())) throw checkoutUnavailable();
    const profile = input.owner.kind === 'tenant' ? await this.profile(input.owner.tenantId) : null;
    const country = profile?.country ?? null;
    // without billing details: the cell's country (BILLING_DEFAULT_COUNTRY) decides, and no address decides the GST
    const routeCountry = country ?? this.config.BILLING_DEFAULT_COUNTRY;
    const { currency, prices, providers } = await this.checkoutContext(routeCountry);
    const price = prices[input.plan][input.interval];
    if (!price) throw pricesNotSet();
    const provider = chooseProvider(providers, input.providerId);
    if (!provider) throw checkoutUnavailable(noProviderFor(currency));
    // 0.8.2: UPI AutoPay only in INR; outside INR a card even when the customer chose none
    const method = checkMandateMethod(
      provider.adapter,
      input.method,
      input.payer.contact,
      currency,
    );
    const amounts = this.amounts(
      price.amount,
      { country, stateCode: profile?.state_code ?? null },
      { currency, international: null },
    );
    const subId = uuidv7();
    const reference = subscriptionReference(subId);
    const payId = uuidv7();
    const ipCountry = this.ipCountry.countryOf(input.clientIp);
    const tenantId = input.owner.kind === 'tenant' ? input.owner.tenantId : null;
    const signupId = input.owner.kind === 'tenant' ? null : input.owner.signupId;
    // ED-89: a Merchant of Record sells only to customers outside India: refused before anything is recorded when the
    // evidence already says India (the billing country, the client address, or the card of the last payment). ED-99:
    // Stripe also runs the subscription (`billed_externally`) but we sell: the evidence rule of 0.8.3 applies after
    // the payment too, and (founder decision 2026-12-18) Stripe is for customers outside India only, like Paddle
    const external = isExternallyBilled(provider.kind);
    if (isAbroadOnly(provider.kind)) {
      const lastCard = tenantId ? await this.lastCardCountry(tenantId) : null;
      if (lastCard === 'IN') {
        throw merchantOfRecordRefused(
          'card_issued_in_india',
          currency,
          PROVIDER_NAMES[provider.kind],
        );
      }
      if (country === 'IN' || ipCountry === 'IN' || currency === 'INR') {
        throw merchantOfRecordRefused('located_in_india', currency, PROVIDER_NAMES[provider.kind]);
      }
    }
    await this.identity.tx(async (itx) => {
      await itx.$executeRaw`
        insert into identity.plan_subscription
          (id, reference, tenant_id, signup_id, created_by, customer_name, customer_email, customer_phone, plan_key, billing_interval,
           currency, price, provider_id, provider_kind, status, replaces_id, billed_externally)
        values (${subId}::uuid, ${reference}, ${tenantId}::uuid, ${signupId}::uuid, ${input.createdBy.slice(0, 320)},
                ${input.customerName?.slice(0, 200) ?? null}, ${input.payer.email}, ${input.payer.contact ?? null}, ${input.plan}, ${input.interval},
                ${currency}, ${price.amount}, ${provider.id}::uuid, ${provider.kind}, 'incomplete',
                ${input.replaces ?? null}::uuid, ${external})`;
      await itx.$executeRaw`
        insert into identity.billing_payment
          (id, subscription_id, tenant_id, provider_id, provider_kind, kind, currency, amount_taxable, amount_tax,
           amount_total, status, billing_country, ip_country)
        values (${payId}::uuid, ${subId}::uuid, ${tenantId}::uuid, ${provider.id}::uuid, ${provider.kind}, 'first',
                ${currency}, ${amounts.taxable}, ${amounts.tax}, ${amounts.total}, 'created', ${country}, ${ipCountry})`;
    });
    const description = `${PLANS[input.plan].name} plan, ${input.interval}`;
    const notes = {
      subscription: reference,
      payment: payId,
      plan: input.plan,
      interval: input.interval,
      ...(tenantId ? { tenant_id: tenantId } : {}),
      ...(signupId ? { signup_id: signupId } : {}),
    };
    let started;
    try {
      started = await provider.adapter.createCheckout({
        paymentId: payId,
        subscriptionRef: reference,
        amount: amounts.total,
        currency,
        description,
        payer: input.payer,
        mandate: {
          maxAmount: amounts.total,
          frequency: input.interval,
          expireAt: Math.floor(addInterval(new Date(), 'yearly', 10).getTime() / 1000),
        },
        customerId: null,
        notes,
        method,
      });
    } catch (err) {
      await this.identity.tx(async (itx) => {
        await itx.$executeRaw`update identity.billing_payment set status = 'cancelled', updated_at = now() where id = ${payId}::uuid`;
        await itx.$executeRaw`update identity.plan_subscription set status = 'abandoned', updated_at = now() where id = ${subId}::uuid`;
      });
      throw providerProblem(err, this.logger);
    }
    const pay = (await this.payment(Prisma.sql`id = ${payId}::uuid`))!;
    if (started.kind === 'paid') {
      const done = await this.markPaid(
        pay,
        {
          providerPaymentId: started.providerPaymentId,
          providerOrderId: started.providerOrderId,
          mandate: started.mandate,
          international: started.international ?? null,
          cardCountry: started.cardCountry ?? null,
        },
        { cause: 'checkout', ...(input.actorId ? { actorId: input.actorId } : {}) },
      );
      if (done === 'location_refused') throw await this.locationProblem(payId);
      return { status: 'paid', subscription: (await this.subscription(subId))! };
    }
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_payment set provider_order_id = ${started.providerOrderId}, updated_at = now()
           where id = ${payId}::uuid`,
    );
    return {
      status: 'pending',
      checkout: {
        provider: provider.kind,
        provider_id: provider.id,
        checkout_id: payId,
        key_id: started.checkout.keyId,
        order_id: started.checkout.orderId,
        customer_id: started.checkout.customerId,
        recurring: started.checkout.recurring,
        form: started.checkout.form ?? null,
        ...sessionOf(started.checkout),
        amount: amounts.total,
        currency,
        subscription_id: reference,
        plan: input.plan,
        interval: input.interval,
        name: CHECKOUT_NAME,
        description,
        prefill: {
          name: input.payer.name,
          email: input.payer.email,
          contact: input.payer.contact ?? null,
        },
        notes,
      },
    };
  }

  /**
   * The browser's answer after paying at the provider: the payment must be one this server created for exactly this
   * owner (looked up by our checkout id or the provider's order id in OUR table: another organisation's is refused like
   * a bad signature), the provider's signature must match OUR order id, and the provider must report it paid with our
   * amount. Then the subscription is active, the plan row and the invoice written. Repeating it changes nothing.
   */
  async confirm(
    owner: CheckoutOwner,
    response: CheckoutResponse & { checkout_id?: string },
    actorId?: string,
  ): Promise<SubscriptionRow> {
    const pay = response.checkout_id
      ? await this.payment(Prisma.sql`id = ${response.checkout_id}::uuid`)
      : response.razorpay_order_id
        ? await this.payment(Prisma.sql`provider_order_id = ${response.razorpay_order_id}`)
        : null;
    if (!pay || !pay.provider_order_id) throw this.refused('unknown_payment');
    const sub = await this.subscription(pay.subscription_id);
    if (!sub || !this.ownedBy(sub, owner)) throw this.refused('unknown_payment');
    // AUDIT B.102: a paid creation that the sweep abandoned and refunded (or that expired) creates nothing, ever
    if (this.unusable(sub, pay) && pay.status !== 'created') throw this.refused('abandoned');
    if (pay.status === 'paid') return sub;
    const provider = await this.registry.byId(pay.provider_id, pay.provider_kind);
    if (!provider) throw this.refused('provider_removed');
    let result;
    try {
      result = await provider.adapter.verifyCheckout(
        {
          providerOrderId: pay.provider_order_id,
          amount: n(pay.amount_total),
          currency: pay.currency,
        },
        response,
      );
    } catch (err) {
      if (err instanceof VerificationError) throw this.refused(err.reason);
      throw providerProblem(err, this.logger);
    }
    if (!result.providerPaymentId) throw this.refused('payment_id');
    const done = await this.markPaid(
      pay,
      {
        providerPaymentId: result.providerPaymentId,
        providerOrderId: pay.provider_order_id,
        mandate: result.mandate,
        international: result.international ?? null,
        cardCountry: result.cardCountry ?? null,
        ...merchantOfRecordFields(result),
      },
      { cause: 'checkout', ...(actorId ? { actorId } : {}) },
    );
    // paid after the checkout expired (or was abandoned): refunded, nothing activated
    if (done === 'refunded') throw this.refused('expired');
    // 0.8.3: the evidence places the customer in India and the payment is not in INR: refunded, nothing activated
    if (done === 'location_refused') throw await this.locationProblem(pay.id);
    return (await this.subscription(sub.id))!;
  }

  /**
   * A hosted checkout's return (PayU, ED-85 phase 2): the provider posts the customer's browser back to
   * `POST /v1/billing/checkout-return/{checkoutId}` (no session: a cross-site form POST carries no cookie). The
   * provider's answer is verified like a confirmation (its hash over OUR order id and amount, then the payment asked of
   * the provider itself) and a verified payment is marked paid here; the browser is then sent to the page that
   * confirms it through the API with the session (`result`: `paid`, `pending` or `failed`). Nothing in the answer is
   * trusted on its own; a refused answer changes nothing.
   */
  async checkoutReturn(
    checkoutId: string,
    response: CheckoutResponse,
  ): Promise<{ result: 'paid' | 'pending' | 'failed'; owner: 'tenant' | 'signup' | null }> {
    const pay = await this.payment(Prisma.sql`id = ${checkoutId}::uuid`);
    if (!pay || !pay.provider_order_id) return { result: 'failed', owner: null };
    const sub = await this.subscription(pay.subscription_id);
    const owner = sub?.tenant_id ? 'tenant' : 'signup';
    // AUDIT B.102: an abandoned or refunded creation is never "paid" again
    if (!sub || (this.unusable(sub, pay) && pay.status === 'paid')) {
      return { result: 'failed', owner };
    }
    if (pay.status === 'paid') return { result: 'paid', owner };
    // created, or expired (a payment that still arrives is verified, then refunded by markPaid)
    const expired = pay.status === 'cancelled' && pay.failure_reason === CHECKOUT_EXPIRED;
    if (pay.status !== 'created' && !expired) return { result: 'failed', owner };
    const provider = await this.registry.byId(pay.provider_id, pay.provider_kind);
    if (!provider) return { result: 'failed', owner };
    try {
      const result = await provider.adapter.verifyCheckout(
        {
          providerOrderId: pay.provider_order_id,
          amount: n(pay.amount_total),
          currency: pay.currency,
        },
        response,
      );
      if (!result.providerPaymentId) throw new VerificationError('payment_id');
      const done = await this.markPaid(
        pay,
        {
          providerPaymentId: result.providerPaymentId,
          providerOrderId: pay.provider_order_id,
          mandate: result.mandate,
          international: result.international ?? null,
          cardCountry: result.cardCountry ?? null,
          ...merchantOfRecordFields(result),
        },
        { cause: 'checkout' },
      );
      return {
        result: done === 'refunded' || done === 'location_refused' ? 'failed' : 'paid',
        owner,
      };
    } catch (err) {
      if (err instanceof VerificationError) {
        if (err.reason === 'status_pending') return { result: 'pending', owner };
        if (err.reason !== 'status_failure') {
          this.logger.warn(`checkout return of ${pay.id} refused: ${err.reason}`);
        }
        return { result: 'failed', owner };
      }
      // the provider could not be asked: its webhook (or the page's own confirmation) completes the payment
      this.logger.warn(`checkout return of ${pay.id}: the provider could not be asked`);
      return { result: 'pending', owner };
    }
  }

  // ---------------------------------------------------------------------------------- paid / failed

  /**
   * A payment is paid (checkout, webhook, polling, the fake): idempotent per payment. In ONE transaction on the
   * sign-in pool: the payment, the mandate, the subscription's new period and renewal schedule, the plan row (the
   * entitlement source), the operator audit entry and the invoice (its number taken in this transaction: no gap).
   * Then the organisation's audit entry, the replaced subscription's mandate cancelled at its provider, the PDF and
   * the mail.
   *
   * AUDIT B.102: `pay` carries the provider and order that were actually paid (a superseded order's too: the payment
   * then records it, and its current order joins `earlier_orders`). A payment that must not count is recorded and
   * refunded in full instead (`refunded`): a first payment whose checkout expired or was abandoned (no invoice, the
   * subscription abandoned), a renewal the customer cancelled before it was debited (invoice and credit note; the
   * period does not move). The same payment paid a SECOND time (another order) is refunded through the provider that
   * took it. GST rule of 2026-12-15: a payment the provider reports made with a card from outside India is an export:
   * its invoice has no GST and the GST charged is refunded (credit note).
   *
   * 0.8.3 (ED-88 amendment, AUDIT B.114): the location evidence (billing country, IP country, card country) decides
   * where the customer is (`decideLocation`) BEFORE any invoice; it is stored with the payment and the invoice. A
   * payment not in INR from a customer the evidence places in India (an Indian card or UPI; no card country and the
   * billing or IP country says India) is refused: nothing is activated or invoiced, the payment is refunded in full and
   * marked failed (`location_refused`); a renewal so refused stops the automatic charges of the subscription (its
   * saved card is marked Indian) and asks the customer to switch.
   */
  async markPaid(
    pay: PaymentRow,
    result: {
      providerPaymentId: string;
      providerOrderId: string | null;
      mandate: MandateResult | null;
      international?: boolean | null;
      /** 0.8.3: the card's issuing country as the provider named it. */
      cardCountry?: string | null;
      /** ED-89 (a Merchant of Record): the country its checkout collected, its invoice number and total, its period. */
      payerCountry?: string | null;
      invoiceNumber?: string | null;
      amountCharged?: number | null;
      period?: { start: Date; end: Date } | null;
      /** ED-99 (Stripe Tax): the tax the provider added on top of our amount (shown on our invoice). */
      foreignTax?: { amount: number; label: string } | null;
    },
    ctx: { cause: 'checkout' | 'webhook' | 'renewal' | 'poll'; actorId?: string; now?: Date },
  ): Promise<'paid' | 'refunded' | 'refund_failed' | 'location_refused' | null> {
    const now = ctx.now ?? new Date();
    const provider = await this.registry.byId(pay.provider_id, pay.provider_kind);
    const limit = provider?.adapter.autoDebitLimit(pay.currency) ?? null;
    // ED-89: a Merchant of Record's payment: no invoice of ours (the provider invoices), never charged by us again.
    // ED-99: Stripe runs the subscription too (never charged by us) but we sell: our invoice
    const external = isExternallyBilled(pay.provider_kind);
    const mor = isMerchantOfRecord(pay.provider_kind);
    const payerCountry = result.payerCountry ?? null;
    const out = await this.identity.tx(async (itx) => {
      const subs = await itx.$queryRaw<SubscriptionRow[]>`
        select ${SUB_COLUMNS} from identity.plan_subscription where id = ${pay.subscription_id}::uuid for update`;
      const sub = subs[0]!;
      const fresh = await itx.$queryRaw<PaymentRow[]>`
        select ${PAY_COLUMNS} from identity.billing_payment where id = ${pay.id}::uuid for update`;
      const row = fresh[0];
      if (!row) return null;
      // 0.8.3: refused for its location and refunded: a late report of the same payment changes nothing
      if (row.status === 'failed' && row.location_mismatch) return null;
      if (row.status === 'paid') {
        // paid a second time through another order: that money goes back (never lost, never a second period)
        return row.provider_payment_id && row.provider_payment_id !== result.providerPaymentId
          ? { kind: 'duplicate' as const }
          : null;
      }
      const unwanted = this.unwantedPayment(sub, row, now);
      const international = result.international ?? row.payer_international ?? null;
      // 0.8.3: where the customer is, from the evidence (decided before any invoice)
      const evidence = {
        currency: pay.currency,
        // ED-89: the country the Merchant of Record's checkout collected is billing evidence too: India wins
        billingCountry:
          payerCountry === 'IN' ? 'IN' : (row.billing_country ?? payerCountry ?? null),
        ipCountry: row.ip_country,
        card: {
          international,
          country: result.cardCountry ?? result.mandate?.cardCountry ?? null,
          upi: result.mandate?.method === 'upi',
        },
      };
      const decision = decideLocation(evidence);
      const refusal = unwanted ? null : decision.refusal;
      if (decision.mismatch) {
        this.logger.warn(
          `payment ${pay.id} in ${pay.currency}: the location evidence disagrees (billing ${row.billing_country ?? '-'}, IP ${row.ip_country ?? '-'}, card ${decision.cardCountry ?? (international === true ? 'outside India' : '-')}): ${refusal ? 'refused and refunded' : `decided ${decision.location} (${decision.basis})`}`,
        );
      }
      // GST rule of 2026-12-15: charged as domestic, paid with a foreign card: an export of the whole amount charged
      const gstRefund =
        !unwanted && international === true && pay.currency === 'INR' ? n(row.amount_tax) : 0;
      const newOrder = result.providerOrderId ?? pay.provider_order_id;
      await itx.$executeRaw`
        update identity.billing_payment
           set earlier_orders = case
                 when provider_order_id is null or ${newOrder}::text is null
                   or (provider_order_id = ${newOrder} and provider_id is not distinct from ${pay.provider_id}::uuid)
                 then earlier_orders
                 else earlier_orders || jsonb_build_array(jsonb_build_object('provider_id', provider_id,
                   'provider_kind', provider_kind, 'order_id', provider_order_id, 'at', now())) end,
               status = 'paid', provider_payment_id = ${result.providerPaymentId},
               provider_order_id = coalesce(${newOrder}, provider_order_id),
               provider_id = ${pay.provider_id}::uuid, provider_kind = ${pay.provider_kind}, paid_at = ${now},
               failure_reason = ${unwanted ? unwanted.note : null},
               payer_international = ${international},
               card_country = ${decision.cardCountry}, location = ${decision.location},
               location_basis = ${decision.basis}, location_mismatch = ${decision.mismatch},
               amount_taxable = case when ${gstRefund > 0} then amount_total else amount_taxable end,
               amount_tax = case when ${gstRefund > 0} then 0 else amount_tax end,
               payer_country = coalesce(${payerCountry}, payer_country),
               provider_invoice_number = coalesce(${result.invoiceNumber?.slice(0, 100) ?? null}, provider_invoice_number),
               provider_amount_total = coalesce(${result.amountCharged ?? null}::bigint, provider_amount_total),
               updated_at = now()
         where id = ${pay.id}::uuid`;
      if (refusal) {
        // AUDIT B.159 (H4): refused and its full refund owed, in this transaction (a restart never loses the refund)
        const note = LOCATION_REFUSED[refusal];
        await itx.$executeRaw`
          update identity.billing_payment
             set status = 'failed', failed_at = ${now}, failure_reason = ${note}, updated_at = now()
           where id = ${pay.id}::uuid`;
        const owed = await this.refunds.owe(itx, {
          paymentId: pay.id,
          amount: n(pay.amount_total),
          reason: note,
          key: `auto-location-${pay.id}`,
        });
        if (pay.kind === 'first') {
          // nothing is activated, nothing invoiced: the creation is abandoned like an expired checkout
          await itx.$executeRaw`
            update identity.plan_subscription set status = 'abandoned', ended_at = coalesce(ended_at, ${now}),
                   updated_at = now()
             where id = ${sub.id}::uuid and status = 'incomplete'`;
        } else {
          // the saved card is Indian: never charged again in this currency; the customer approves or switches
          if (sub.mandate_id) {
            await itx.$executeRaw`
              update identity.payment_mandate set international = false, updated_at = now()
               where id = ${sub.mandate_id}::uuid`;
          }
          await itx.$executeRaw`
            update identity.plan_subscription
               set status = case when status = 'active' then 'pending_approval' else status end, updated_at = now()
             where id = ${sub.id}::uuid`;
        }
        return {
          kind: 'refused' as const,
          refusal,
          evidence: storedEvidence(evidence, decision),
          sub,
          owed,
        };
      }
      if (unwanted) {
        let invoiceId: string | null = null;
        if (pay.kind === 'first') {
          await itx.$executeRaw`
            update identity.plan_subscription set status = 'abandoned', ended_at = coalesce(ended_at, ${now}),
                   updated_at = now()
             where id = ${sub.id}::uuid and status = 'incomplete'`;
        } else if (!mor) {
          // the money was taken: invoiced (the period it was asked for) so that the refund has its credit note
          invoiceId = await this.invoices.issueInTx(itx, {
            paymentId: pay.id,
            tenantId: sub.tenant_id,
            signupId: sub.signup_id,
            subscriptionId: sub.id,
            plan: sub.plan_key,
            interval: sub.billing_interval,
            periodStart: row.period_start,
            periodEnd: row.period_end,
            currency: pay.currency,
            amountTaxable: n(row.amount_taxable),
            amountTax: n(row.amount_tax),
            fallbackCustomer: { name: sub.customer_name, email: sub.customer_email },
            issuedAt: now,
            international,
            locationEvidence: storedEvidence(evidence, decision),
          });
        }
        // AUDIT B.159 (H4): its full refund owed, in this transaction
        const owed = await this.refunds.owe(itx, {
          paymentId: pay.id,
          amount: n(pay.amount_total),
          reason: unwanted.note,
          key: `auto-${unwanted.cause}-${pay.id}`,
        });
        return { kind: 'unwanted' as const, unwanted, invoiceId, sub, owed };
      }
      // ED-89: a Merchant of Record's first payment pays the period IT bills (its renewals come on its own dates)
      const firstPeriod = external && pay.kind === 'first' ? (result.period ?? null) : null;
      const start =
        pay.kind === 'first'
          ? (firstPeriod?.start ?? now)
          : (pay.period_start ?? sub.current_period_end ?? now);
      const end =
        pay.kind === 'first'
          ? (firstPeriod?.end ?? addInterval(now, sub.billing_interval))
          : (pay.period_end ?? addInterval(start, sub.billing_interval));
      let mandateId = sub.mandate_id;
      let oldMandate: string | null = null;
      if (result.mandate && result.mandate.tokenId) {
        const mid = uuidv7();
        await itx.$executeRaw`
          insert into identity.payment_mandate
            (id, provider_id, provider_kind, subscription_id, tenant_id, provider_customer_id, provider_token_id, method,
             label, max_amount, currency, status, confirmed_at, international)
          values (${mid}::uuid, ${pay.provider_id}::uuid, ${pay.provider_kind}, ${sub.id}::uuid, ${sub.tenant_id}::uuid,
                  ${result.mandate.customerId}, ${result.mandate.tokenId}, ${result.mandate.method}, ${result.mandate.label},
                  ${n(pay.amount_total)}, ${pay.currency}, ${result.mandate.status},
                  ${result.mandate.status === 'active' ? now : null},
                  ${result.mandate.international ?? international})
          on conflict (provider_id, provider_token_id) where provider_token_id is not null do nothing`;
        const found = await itx.$queryRaw<Array<{ id: string }>>`
          select id::text as id from identity.payment_mandate
           where subscription_id = ${sub.id}::uuid and provider_token_id = ${result.mandate.tokenId}`;
        if (found[0] && found[0].id !== sub.mandate_id) {
          oldMandate = sub.mandate_id;
          mandateId = found[0].id;
        }
      }
      // ED-88: an approved renewal paid through another provider moves the subscription there; the old provider's
      // saved payment method can no longer be charged by it, so it is replaced (or cleared) and cancelled
      const moved =
        pay.kind === 'renewal' &&
        ((pay.provider_id ?? null) !== (sub.provider_id ?? null) ||
          pay.provider_kind !== sub.provider_kind);
      if (moved && mandateId !== null && mandateId === sub.mandate_id) {
        oldMandate = sub.mandate_id;
        mandateId = null;
      }
      const renewalTotal = n(pay.amount_total);
      const schedule = renewalSchedule(
        end,
        renewalTotal,
        limit,
        this.config,
        provider?.adapter.preDebitNoticeHours?.() ?? null,
      );
      const wasLate =
        sub.status === 'grace' || sub.status === 'past_due' || sub.status === 'pending_approval';
      await itx.$executeRaw`
        update identity.plan_subscription
           set status = 'active', current_period_start = ${start}, current_period_end = ${end},
               activated_at = coalesce(activated_at, ${now}), mandate_id = ${mandateId}::uuid,
               next_charge_at = ${sub.cancel_at_period_end || external ? null : schedule.at}, renewal_attempts = 0,
               grace_ends_at = null, payment_failed_at = null,
               provider_id = case when ${moved} then ${pay.provider_id}::uuid else provider_id end,
               provider_kind = case when ${moved} then ${pay.provider_kind} else provider_kind end,
               updated_at = now()
         where id = ${sub.id}::uuid`;
      if (moved) {
        sub.provider_id = pay.provider_id;
        sub.provider_kind = pay.provider_kind;
      }
      if (oldMandate) {
        await itx.$executeRaw`
          update identity.payment_mandate set status = 'cancelled', cancelled_at = ${now}, updated_at = now()
           where id = ${oldMandate}::uuid and status <> 'cancelled'`;
      }
      let replaced: SubscriptionRow | null = null;
      if (pay.kind === 'first' && sub.replaces_id) {
        const old = await itx.$queryRaw<SubscriptionRow[]>`
          update identity.plan_subscription
             set status = 'replaced', ended_at = ${now}, next_charge_at = null, updated_at = now()
           where id = ${sub.replaces_id}::uuid and status in ('active','pending_approval','past_due','grace','cancelled')
          returning ${SUB_COLUMNS}`;
        replaced = old[0] ?? null;
        await itx.$executeRaw`
          update identity.billing_payment set status = 'cancelled', updated_at = now()
           where subscription_id = ${sub.replaces_id}::uuid and status in ('created','requires_approval')`;
      }
      let before: { plan: string; payment: string } | null = null;
      if (sub.tenant_id) {
        const plans = await itx.$queryRaw<Array<{ plan_key: string; payment: string }>>`
          select plan_key, payment from identity.tenant_plan where tenant_id = ${sub.tenant_id}::uuid for update`;
        before = plans[0]
          ? { plan: plans[0].plan_key, payment: plans[0].payment }
          : { plan: 'free', payment: 'none' };
        await writeEnginePlan(
          itx,
          sub.tenant_id,
          sub.plan_key,
          sub.reference,
          sub.provider_kind,
          `${pay.provider_kind}:${ctx.cause}`,
          now,
        );
        const change = pay.kind === 'first' ? 'activated' : wasLate ? 'recovered' : 'renewed';
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid,
                  ${pay.kind === 'first' ? 'operator.organisation.plan_checkout' : 'operator.organisation.plan_payment'},
                  'succeeded', null, ${pay.provider_kind}, ${sub.tenant_id}::uuid, null,
                  ${JSON.stringify({
                    provider: pay.provider_kind,
                    provider_id: pay.provider_id,
                    subscription_id: sub.reference,
                    payment_id: pay.id,
                    cause: ctx.cause,
                    change,
                    amount: n(pay.amount_total),
                    currency: pay.currency,
                    period_end: end.toISOString(),
                    before,
                    after: { plan: sub.plan_key, payment: 'card' },
                  })}::jsonb)`;
        if (pay.kind === 'first') {
          await itx.$executeRaw`
            insert into identity.signup_funnel (id, event, signup_id, tenant_id)
            values (${uuidv7()}::uuid, 'checkout_completed', null, ${sub.tenant_id}::uuid)`;
        }
      }
      // ED-89: the Merchant of Record issues the customer's invoice (with the local tax); none of ours
      const invoiceId = mor
        ? null
        : await this.invoices.issueInTx(itx, {
            paymentId: pay.id,
            tenantId: sub.tenant_id,
            signupId: sub.signup_id,
            subscriptionId: sub.id,
            plan: sub.plan_key,
            interval: sub.billing_interval,
            periodStart: start,
            periodEnd: end,
            currency: pay.currency,
            amountTaxable: gstRefund > 0 ? n(row.amount_total) : n(row.amount_taxable),
            amountTax: gstRefund > 0 ? 0 : n(row.amount_tax),
            fallbackCustomer: { name: sub.customer_name, email: sub.customer_email },
            issuedAt: now,
            international,
            locationEvidence: storedEvidence(evidence, decision),
            // ED-99: the tax Stripe Tax calculated on top of our price for a customer abroad (never GST)
            foreignTax: result.foreignTax ?? null,
          });
      // GST rule of 2026-12-15: the GST part of an export goes back; AUDIT B.159 (H4): owed in this transaction
      const gstOwed =
        gstRefund > 0
          ? await this.refunds.owe(itx, {
              paymentId: pay.id,
              amount: gstRefund,
              reason: 'GST charged on an export (the card was issued outside India)',
              key: `auto-gst-${pay.id}`,
            })
          : null;
      return {
        kind: 'paid' as const,
        sub,
        before,
        end,
        invoiceId,
        replaced,
        oldMandate,
        wasLate,
        gstOwed,
      };
    });
    if (!out) return null;
    if (out.kind === 'duplicate') {
      return this.refundDuplicate(pay, result.providerPaymentId, provider, now);
    }
    // ED-89: a Merchant of Record's subscription of a payment that does not count must not renew: ended at once
    const endExternal = async (sub: SubscriptionRow) => {
      if (!external || !provider?.adapter.externalBilling) return;
      const token =
        result.mandate?.tokenId ?? (await this.mandate(sub.mandate_id))?.provider_token_id ?? null;
      if (!token) return;
      try {
        await provider.adapter.externalBilling.cancelSubscription(token, 'now');
      } catch (err) {
        this.logger.error(
          `${pay.provider_kind} subscription ${token} of refused payment ${pay.id} could not be cancelled: cancel it on its dashboard (${String(err)})`,
        );
      }
    };
    if (out.kind === 'refused') {
      await this.refuseForLocation(out.sub, pay, out.refusal, out.evidence, out.owed, now);
      await endExternal(out.sub);
      return 'location_refused';
    }
    if (out.kind === 'unwanted') {
      if (pay.kind === 'first') await endExternal(out.sub);
      if (out.invoiceId) await this.invoices.finish(out.invoiceId);
      // the owed refund (sent once; the renewals job sends it when this never runs)
      const refunded = out.owed
        ? await this.refunds.executeOwed(out.owed, now, { cause: out.unwanted.cause })
        : 'manual';
      return refunded === 'refunded' ? 'refunded' : 'refund_failed';
    }
    const { sub } = out;
    if (sub.tenant_id) {
      this.source.invalidate(sub.tenant_id);
      await this.auditTenant(sub.tenant_id, ctx.actorId, {
        action: pay.kind === 'first' || out.wasLate ? 'plan.changed' : 'plan.renewed',
        before: out.before,
        after: { plan: sub.plan_key, payment: 'card' },
        meta: {
          provider: pay.provider_kind,
          subscription_id: sub.reference,
          cause: ctx.cause,
          period_end: out.end.toISOString(),
          ...(out.wasLate ? { recovered: true } : {}),
        },
      });
    }
    if (out.replaced) await this.stopMandate(out.replaced.mandate_id, out.replaced);
    if (out.oldMandate) await this.stopMandate(out.oldMandate, sub);
    if (out.invoiceId) await this.invoices.finish(out.invoiceId);
    if (out.gstOwed) {
      // GST rule of 2026-12-15: the card is foreign, the supply an export: the GST charged goes back (credit note)
      await this.refunds.executeOwed(out.gstOwed, now);
    }
    return 'paid';
  }

  /**
   * Whether a payment that the provider reports paid must NOT count (AUDIT B.102), and the note of its refund: a first
   * payment whose checkout expired (`BILLING_CHECKOUT_EXPIRY_HOURS`) or was abandoned; a renewal cancelled before its
   * debit (stopped at the provider, or asked before the customer cancelled at the period end).
   */
  private unwantedPayment(
    sub: SubscriptionRow,
    row: PaymentRow,
    now: Date,
  ): { cause: 'expired' | 'abandoned' | 'cancelled'; note: string } | null {
    if (row.kind === 'first') {
      const expiredAt =
        row.created_at.getTime() + this.config.BILLING_CHECKOUT_EXPIRY_HOURS * 3_600_000;
      if (
        (row.status === 'cancelled' && row.failure_reason === CHECKOUT_EXPIRED) ||
        (row.status === 'created' && expiredAt < now.getTime())
      ) {
        return { cause: 'expired', note: 'Paid after the checkout expired: refunded in full.' };
      }
      if (row.status === 'cancelled' || sub.status === 'abandoned' || sub.abandoned_at !== null) {
        return {
          cause: 'abandoned',
          note: 'Paid after the checkout was abandoned: refunded in full.',
        };
      }
      return null;
    }
    // cancelled while its debit was under way and could not be stopped (`cancel`): marked, refunded when it comes
    const askedBeforeCancel = sub.cancel_at_period_end && row.failure_reason === DEBIT_AFTER_CANCEL;
    if (row.status === 'cancelled' || askedBeforeCancel) {
      return {
        cause: 'cancelled',
        note: 'Debited after the subscription was cancelled: refunded in full.',
      };
    }
    return null;
  }

  /**
   * AUDIT B.102: the same payment paid a second time through another of its orders (the customer paid two checkout
   * pages): that money goes back in full through the provider that took it, with our reference; never a second period.
   */
  private async refundDuplicate(
    pay: PaymentRow,
    providerPaymentId: string,
    provider: ResolvedProvider | null,
    now: Date,
  ): Promise<'refunded' | 'refund_failed'> {
    const reference = `atr${createHash('sha256').update(`${pay.id}|${providerPaymentId}`).digest('hex').slice(0, 20)}`;
    let outcome: 'refunded' | 'refund_failed' = 'refund_failed';
    let refundId: string | null = null;
    try {
      if (!provider) throw new Error('the provider was removed');
      const r = await provider.adapter.refund(providerPaymentId, n(pay.amount_total), {
        reason: 'paid twice',
        refund: reference,
        payment: pay.id,
      });
      refundId = r.refundId;
      outcome = 'refunded';
    } catch (err) {
      this.logger.error(
        `payment ${pay.id} was paid twice (${pay.provider_kind} ${providerPaymentId}) and the refund did not go through: refund it on the provider's dashboard (${String(err)})`,
      );
    }
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.billing.payment_refunded',
                  ${outcome === 'refunded' ? 'succeeded' : 'failed'}, null, 'scheduler', ${pay.tenant_id}::uuid, null,
                  ${JSON.stringify({
                    automatic: true,
                    cause: 'paid_twice',
                    payment_id: pay.id,
                    provider: pay.provider_kind,
                    provider_id: pay.provider_id,
                    provider_payment_id: providerPaymentId,
                    provider_refund_id: refundId,
                    reference,
                    amount: n(pay.amount_total),
                    currency: pay.currency,
                    at: now.toISOString(),
                  })}::jsonb)`,
    );
    return outcome;
  }

  /**
   * 0.8.3: a payment refused for the customer's location (`markPaid`, which marked it failed with the reason and owes
   * its refund in the same transaction, AUDIT B.159): refunded in full through the provider that took it (no invoice
   * was issued, so no credit note) and audited for the operator with the evidence (`operator.billing.payment_refunded`,
   * cause `location_mismatch`). A renewal: the payer is asked to switch (the "approve your renewal" mail, with why).
   */
  private async refuseForLocation(
    sub: SubscriptionRow,
    pay: PaymentRow,
    refusal: LocationRefusal,
    evidence: ReturnType<typeof storedEvidence>,
    owed: string | null,
    now: Date,
  ): Promise<void> {
    // AUDIT B.159 (H4): marked failed and its refund owed in markPaid's transaction; sent here (else by the job)
    if (owed) {
      await this.refunds.executeOwed(owed, now, {
        refusal,
        subscription_id: sub.reference,
        kind: pay.kind,
        full: true,
        evidence,
      });
    }
    // ED-89: a Merchant of Record's subscription is ended instead (there is nothing to approve)
    if (pay.kind === 'renewal' && !isMerchantOfRecord(pay.provider_kind)) {
      await this.mailPayer(sub, (t, f) => ({
        title: t('billing.approve.title'),
        body: t('billing.approve.body', {
          plan: PLANS[sub.plan_key].name,
          day: f.day(pay.period_start ?? now),
          amount: f.money(n(pay.amount_total), pay.currency),
          why: t('billing.approve.why.location'),
        }),
        ctaLabel: t('billing.cta.approve'),
      }));
    }
  }

  /** 0.8.3: the customer's problem for a payment `markPaid` refused for its location. */
  private async locationProblem(paymentId: string): Promise<ApiProblem> {
    const pay = await this.payment(Prisma.sql`id = ${paymentId}::uuid`);
    return locationMismatch(
      pay?.location_basis === 'card_india' ? 'card_issued_in_india' : 'located_in_india',
      pay?.currency ?? 'INR',
    );
  }

  /**
   * 0.8.3: the organisation's last first payment refused for its location in the last 7 days, unless a plan was paid
   * since (`GET /v1/plan` `location_refusal`: the page says why and what to do, also after a webhook refused it).
   */
  async locationRefusal(
    tenantId: string,
  ): Promise<{ reason: LocationRefusal; currency: string; at: string } | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ location_basis: string | null; currency: string; failed_at: Date }>>`
          select p.location_basis, p.currency, p.failed_at from identity.billing_payment p
           where p.tenant_id = ${tenantId}::uuid and p.kind = 'first' and p.status = 'failed' and p.location_mismatch
             and p.failed_at > now() - interval '7 days'
             and not exists (select 1 from identity.billing_payment q
                              where q.tenant_id = p.tenant_id and q.kind = 'first' and q.status = 'paid'
                                and q.paid_at > p.failed_at)
           order by p.failed_at desc limit 1`,
    );
    const r = rows[0];
    if (!r) return null;
    return {
      reason: r.location_basis === 'card_india' ? 'card_issued_in_india' : 'located_in_india',
      currency: r.currency,
      at: r.failed_at.toISOString(),
    };
  }

  /** A renewal charge failed: the next attempt is scheduled (while the grace lasts) and the payer told once. */
  async markFailed(pay: PaymentRow, reason: string, now = new Date()): Promise<boolean> {
    const out = await this.identity.tx(async (itx) => {
      const fresh = await itx.$queryRaw<PaymentRow[]>`
        select ${PAY_COLUMNS} from identity.billing_payment where id = ${pay.id}::uuid for update`;
      if (!fresh[0] || fresh[0].status === 'paid' || fresh[0].status === 'failed') return null;
      await itx.$executeRaw`
        update identity.billing_payment
           set status = 'failed', failed_at = ${now}, failure_reason = ${reason.slice(0, 300)}, updated_at = now()
         where id = ${pay.id}::uuid`;
      if (pay.kind === 'first') return { first: true as const };
      const subs = await itx.$queryRaw<SubscriptionRow[]>`
        select ${SUB_COLUMNS} from identity.plan_subscription where id = ${pay.subscription_id}::uuid for update`;
      const sub = subs[0]!;
      if (!(LIVE as readonly string[]).includes(sub.status)) return null;
      const attempts = sub.renewal_attempts + 1;
      const delays = retryHours(this.config);
      const graceEnd =
        sub.grace_ends_at ??
        new Date(
          (sub.current_period_end ?? now).getTime() +
            this.config.BILLING_PAYMENT_GRACE_DAYS * DAY_MS,
        );
      const nextAt =
        attempts <= delays.length
          ? new Date(now.getTime() + delays[attempts - 1]! * 3_600_000)
          : null;
      const next = nextAt && nextAt < graceEnd ? nextAt : null;
      const firstFailure = sub.payment_failed_at === null;
      const status = sub.status === 'grace' ? 'grace' : 'past_due';
      await itx.$executeRaw`
        update identity.plan_subscription
           set status = ${status}, renewal_attempts = ${attempts},
               payment_failed_at = coalesce(payment_failed_at, ${now}), next_charge_at = ${next}, updated_at = now()
         where id = ${sub.id}::uuid`;
      if (sub.tenant_id) {
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.organisation.plan_payment', 'failed', null, ${pay.provider_kind},
                  ${sub.tenant_id}::uuid, null,
                  ${JSON.stringify({ provider: pay.provider_kind, subscription_id: sub.reference, payment_id: pay.id, change: 'charge_failed', attempt: attempts, next_attempt_at: next?.toISOString() ?? null })}::jsonb)`;
      }
      return { first: false as const, sub, firstFailure, next, graceEnd };
    });
    if (!out || out.first) return out !== null;
    const { sub } = out;
    if (sub.tenant_id && out.firstFailure) {
      await this.auditTenant(sub.tenant_id, undefined, {
        action: 'plan.payment_failed',
        before: null,
        after: null,
        meta: {
          provider: pay.provider_kind,
          subscription_id: sub.reference,
          reason: reason.slice(0, 200),
        },
        notify: { plan: PLANS[sub.plan_key].name, graceEndsOn: isoDay(out.graceEnd) },
      });
    }
    await this.mailPayer(sub, (t, f) => ({
      title: t('billing.payment-failed.title', { plan: PLANS[sub.plan_key].name }),
      body: t('billing.payment-failed.body', {
        amount: f.money(n(pay.amount_total), pay.currency),
        reason: reason.slice(0, 150),
        retry: out.next
          ? t('billing.payment-failed.retry', { day: f.day(out.next) })
          : t('billing.payment-failed.no-retry'),
        graceEnd: f.day(out.graceEnd),
      }),
      ctaLabel: t('billing.cta.pay'),
    }));
    return true;
  }

  private async auditTenant(
    tenantId: string,
    actorId: string | undefined,
    entry: {
      action: string;
      before: unknown;
      after: unknown;
      meta: Record<string, unknown>;
      notify?: { plan: string; graceEndsOn: string | null };
    },
  ): Promise<void> {
    try {
      await this.tenancy.withTenantTx(
        { tenantId, ...(actorId ? { actorId } : {}) },
        async (trx) => {
          await this.audit.write(trx, {
            action: entry.action,
            entityType: 'tenant',
            entityId: tenantId,
            before: entry.before as Record<string, unknown> | null,
            after: entry.after as Record<string, unknown> | null,
            meta: entry.meta,
          });
          if (entry.notify) {
            await this.outbox.publish(trx, {
              type: 'plan.payment_failed',
              aggregateType: 'tenant',
              aggregateId: tenantId,
              payload: entry.notify,
            });
          }
        },
      );
    } catch (err) {
      // the control-plane rows are written; the organisation's entry is best effort (a purged organisation)
      this.logger.error(`audit of a billing change failed: ${String(err)}`);
    }
  }

  /**
   * The payer's billing email: the billing details' invoice email, else whoever started the checkout. ED-87: the texts are built from the mail catalogue in the organisation's language, the amounts and days in its
   * regional format (`build` gets the translator and the formatters).
   */
  private async mailPayer(
    sub: SubscriptionRow,
    build: (
      t: Translator,
      f: { money: (minor: number, currency: string) => string; day: (d: Date | null) => string },
    ) => { title: string; body: string; ctaLabel?: string },
  ): Promise<boolean> {
    const profile = sub.tenant_id ? await this.profile(sub.tenant_id) : null;
    const to = profile?.email ?? sub.customer_email;
    if (!to) return false;
    const regional = await this.mailer.regionalFor(sub.tenant_id);
    const t = mailText(regional.language);
    const mail = build(t, {
      money: (minor, currency) => mailMoney(minor, currency, regional.locale),
      day: (d) => (d ? mailDate(d, regional.locale) : ''),
    });
    return this.mailer.send(to, {
      title: mail.title,
      body: mail.body,
      url: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/settings/plan`,
      ctaLabel: mail.ctaLabel ?? t('billing.cta.plan'),
      language: regional.language,
    });
  }

  /** Cancels a mandate at its provider (best effort; a failure is logged for the operators). */
  private async stopMandate(mandateId: string | null, sub: SubscriptionRow): Promise<void> {
    const m = await this.mandate(mandateId);
    if (!m) return;
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.payment_mandate set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now()),
                 updated_at = now() where id = ${m.id}::uuid`,
    );
    try {
      // the mandate's own provider (ED-88: an approved renewal may have moved the subscription to another one)
      const provider = await this.registry.byId(m.provider_id, m.provider_kind);
      await provider?.adapter.cancelMandate({
        customerId: m.provider_customer_id,
        tokenId: m.provider_token_id,
        method: m.method,
      });
    } catch (err) {
      this.logger.error(
        `mandate of ${sub.reference} could not be cancelled at the provider: cancel it on its dashboard (${String(err)})`,
      );
    }
  }

  /** After a sign-up's or an in-app creation's organisation exists: the paid subscription and its rows are its. */
  async attach(itx: IdentityTx, subId: string, tenantId: string): Promise<void> {
    // AUDIT B.102: never an abandoned (swept, refunded) subscription; the caller's transaction fails without it
    const attached = await itx.$executeRaw`
      update identity.plan_subscription set tenant_id = ${tenantId}::uuid, claimed_at = null, updated_at = now()
       where id = ${subId}::uuid and tenant_id is null and abandoned_at is null and status <> 'abandoned'`;
    if (attached === 0) {
      throw new Error(
        `the paid subscription ${subId} is no longer available (abandoned or already used)`,
      );
    }
    await itx.$executeRaw`update identity.billing_payment set tenant_id = ${tenantId}::uuid where subscription_id = ${subId}::uuid`;
    await itx.$executeRaw`update identity.payment_mandate set tenant_id = ${tenantId}::uuid where subscription_id = ${subId}::uuid`;
    await itx.$executeRaw`update identity.billing_invoice set tenant_id = ${tenantId}::uuid where subscription_id = ${subId}::uuid and tenant_id is null`;
    await itx.$executeRaw`
      insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
      select ${uuidv7()}::uuid, 'operator.organisation.plan_checkout', 'succeeded', null, s.provider_kind,
             ${tenantId}::uuid, null,
             jsonb_build_object('provider', s.provider_kind, 'subscription_id', s.reference, 'cause', 'signup',
                                'change', 'activated', 'after', jsonb_build_object('plan', s.plan_key, 'payment', 'card'))
        from identity.plan_subscription s where s.id = ${subId}::uuid`;
  }

  // --------------------------------------------------------------------------------------- webhooks

  /**
   * `POST /v1/billing/webhooks/{providerId}` (public): the provider's signature over the raw body is checked first
   * (constant time; a bad one is `400` and goes to the security log); an event id already received FOR THIS PROVIDER
   * answers `200` and changes nothing; the payment it names is looked up in OUR table and its state FETCHED from the
   * provider (late, repeated and out-of-order events are harmless). Provider unreachable: `502`, nothing recorded.
   */
  async webhook(
    providerId: string,
    rawBody: string | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ status: string }> {
    const kinds = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ kind: ProviderKind }>>`
          select kind from identity.payment_provider where id = ${providerId}::uuid and removed_at is null`,
    );
    const provider = kinds[0] ? await this.registry.byId(providerId, kinds[0].kind) : null;
    if (!provider) throw problem.notFound('No payment provider with this id.');
    let fact;
    try {
      if (rawBody === undefined) throw new VerificationError('no_body');
      fact = provider.adapter.parseWebhook(rawBody, headers);
    } catch (err) {
      if (err instanceof VerificationError) throw this.refused(err.reason);
      throw err;
    }
    // AUDIT B.102: an unsigned notice (PayU's refund notices) is never acted on and never stored, unless it names a
    // refund we issued (then it is noted against that refund's payment, once)
    if (fact.signed === false) {
      const ref = fact.kind === 'refund' ? (fact.refundReference ?? null) : null;
      const refund = ref
        ? await this.identity.tx(
            (itx) =>
              itx.$queryRaw<Array<{ payment_id: string; tenant_id: string | null }>>`
                select payment_id::text as payment_id, tenant_id::text as tenant_id from identity.billing_refund
                 where provider_id = ${providerId}::uuid
                   and ('atr' || right(replace(id::text, '-', ''), 20)) = ${ref}
                 limit 1`,
          )
        : [];
      if (!refund[0]) return { status: 'ignored' };
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            insert into identity.payment_event (provider_id, event_id, event, payment_id, tenant_id, outcome)
            values (${providerId}::uuid, ${fact.eventId}, ${fact.event}, ${refund[0]!.payment_id}::uuid,
                    ${refund[0]!.tenant_id}::uuid, 'refund_noted_unsigned')
            on conflict (provider_id, event_id) do nothing`,
      );
      return { status: 'refund_noted_unsigned' };
    }
    const seen = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ outcome: string }>>`
          select outcome from identity.payment_event where provider_id = ${providerId}::uuid and event_id = ${fact.eventId}`,
    );
    if (seen.length > 0) return { status: 'duplicate' };
    let outcome = 'ignored';
    let payId: string | null = null;
    let tenantId: string | null = null;
    if (fact.kind === 'payment' && (fact.providerPaymentId || fact.providerOrderId)) {
      const pay =
        (fact.providerPaymentId
          ? await this.payment(
              Prisma.sql`provider_id = ${providerId}::uuid and provider_payment_id = ${fact.providerPaymentId}`,
            )
          : null) ??
        (fact.providerOrderId
          ? await this.payment(
              Prisma.sql`provider_id = ${providerId}::uuid and provider_order_id = ${fact.providerOrderId}`,
            )
          : null) ??
        (fact.providerOrderId
          ? await this.byEarlierOrder(providerId, provider.kind, fact.providerOrderId)
          : null);
      if (!pay && provider.adapter.externalBilling) {
        // ED-89: a payment the Merchant of Record made on its own subscription (a renewal): recorded here
        const r = await this.externalPayment(providerId, provider, fact);
        outcome = r.outcome;
        payId = r.payId;
        tenantId = r.tenantId;
      } else if (!pay) outcome = 'unknown_payment';
      else {
        payId = pay.id;
        tenantId = pay.tenant_id;
        let state;
        try {
          state = await provider.adapter.fetchPayment({
            providerOrderId: pay.provider_order_id ?? fact.providerOrderId,
            providerPaymentId: fact.providerPaymentId ?? pay.provider_payment_id,
          });
        } catch (err) {
          throw providerProblem(err, this.logger);
        }
        outcome = await this.applyState(pay, state, 'webhook');
      }
    } else if (fact.kind === 'mandate' && fact.tokenId && fact.mandateStatus) {
      // AUDIT B.102: the mandate's state is asked of the provider where it can be (the event id header is not signed,
      // PayU's mandate hashes carry no timestamp: a replayed event proves nothing), and a cancelled mandate never
      // becomes active again from a webhook (a new mandate comes with a new payment)
      const known = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<Array<{ provider_customer_id: string | null; status: string }>>`
            select provider_customer_id, status from identity.payment_mandate
             where provider_id = ${providerId}::uuid and provider_token_id = ${fact.tokenId}`,
      );
      let status: string | null = fact.mandateStatus;
      if (known[0] && provider.adapter.fetchMandate) {
        try {
          status = await provider.adapter.fetchMandate({
            customerId: known[0].provider_customer_id,
            tokenId: fact.tokenId,
          });
        } catch (err) {
          throw providerProblem(err, this.logger);
        }
      }
      if (!known[0]) outcome = 'unknown_mandate';
      else if (!status || status === known[0].status) outcome = 'unchanged';
      else if (known[0].status === 'cancelled') outcome = 'mandate_stays_cancelled';
      else {
        const updated = await this.identity.tx(
          (itx) =>
            itx.$queryRaw<Array<{ tenant_id: string | null }>>`
              update identity.payment_mandate
                 set status = ${status}, updated_at = now(),
                     confirmed_at = case when ${status === 'active'} then coalesce(confirmed_at, now()) else confirmed_at end,
                     cancelled_at = case when ${status === 'cancelled'} then coalesce(cancelled_at, now()) else cancelled_at end
               where provider_id = ${providerId}::uuid and provider_token_id = ${fact.tokenId} and status <> 'cancelled'
              returning tenant_id::text as tenant_id`,
        );
        outcome = updated.length > 0 ? `mandate_${status}` : 'mandate_stays_cancelled';
        tenantId = updated[0]?.tenant_id ?? null;
      }
    } else if (fact.kind === 'refund') {
      // 0.7.2: an operator's refund follows the provider's signed refund events (pending, processed, failed)
      outcome = (await this.refunds.applyWebhook(providerId, fact)) ?? 'refund_noted';
    } else if (
      fact.kind === 'subscription' &&
      fact.subscriptionId &&
      provider.adapter.externalBilling
    ) {
      // ED-89: the Merchant of Record's subscription changed: its state is fetched, ours follows it
      const r = await this.followExternalSubscription(providerId, provider, fact.subscriptionId);
      outcome = r.outcome;
      tenantId = r.tenantId;
    }
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          insert into identity.payment_event (provider_id, event_id, event, payment_id, tenant_id, outcome)
          values (${providerId}::uuid, ${fact.eventId}, ${fact.event}, ${payId}::uuid, ${tenantId}::uuid, ${outcome.slice(0, 60)})
          on conflict (provider_id, event_id) do nothing`,
    );
    return { status: outcome };
  }

  /**
   * AUDIT B.102: the payment one of whose EARLIER orders (`earlier_orders`: another provider's, or the same provider's
   * before a new checkout) this is, seen as that order: its provider and order id, so that the payment made through it
   * is fetched there and recorded as made there.
   */
  private async byEarlierOrder(
    providerId: string,
    kind: ProviderKind,
    orderId: string,
  ): Promise<PaymentRow | null> {
    const probe = JSON.stringify([{ provider_id: providerId, order_id: orderId }]);
    const row = await this.payment(Prisma.sql`earlier_orders @> ${probe}::jsonb`);
    return row
      ? { ...row, provider_id: providerId, provider_kind: kind, provider_order_id: orderId }
      : null;
  }

  // ------------------------------------------------------------------- ED-89: a Merchant of Record

  /**
   * Our subscription of a Merchant of Record's subscription: by its saved "mandate" (the provider's subscription id is
   * its token), else by OUR reference that the provider carries back (`custom_data.at_subscription`, copied from the
   * checkout's transaction).
   */
  private async externalSubscriptionRow(
    providerId: string,
    externalId: string,
    customData: Record<string, string>,
  ): Promise<SubscriptionRow | null> {
    const byMandate = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription
           where id = (select m.subscription_id from identity.payment_mandate m
                        where m.provider_id = ${providerId}::uuid and m.provider_token_id = ${externalId}
                        order by m.created_at desc limit 1)`,
    );
    if (byMandate[0]) return byMandate[0];
    const ref = customData.at_subscription;
    if (!ref || !/^sub_[0-9a-f]{32}$/.test(ref)) return null;
    const byRef = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription
           where reference = ${ref} and provider_id = ${providerId}::uuid and billed_externally`,
    );
    return byRef[0] ?? null;
  }

  /**
   * ED-89: a `transaction.*` event of a payment we did not create (the Merchant of Record renewed its subscription, or
   * billed a change): the transaction is FETCHED; only a paid one with its subscription and the period it pays is
   * recorded, as the renewal payment of that period (unique per subscription and period: a repeated event finds it),
   * then marked paid like any payment (the period moves, the plan row, no invoice of ours). A paid transaction without
   * a period (a one-off charge) is only noted.
   */
  private async externalPayment(
    providerId: string,
    provider: ResolvedProvider,
    fact: { providerOrderId: string | null; subscriptionId?: string | null },
  ): Promise<{ outcome: string; payId: string | null; tenantId: string | null }> {
    if (!fact.providerOrderId) return { outcome: 'unknown_payment', payId: null, tenantId: null };
    let state: ProviderPayment;
    try {
      state = await provider.adapter.fetchPayment({
        providerOrderId: fact.providerOrderId,
        providerPaymentId: null,
      });
    } catch (err) {
      throw providerProblem(err, this.logger);
    }
    // ED-99: the FIRST invoice of a Stripe subscription (paid before the Checkout Session's event or the page's
    // confirmation arrived): it pays our first payment, named by our reference in the subscription's metadata. Not
    // Paddle's: its custom data keeps our first payment's reference on every renewal transaction
    const firstRef = isMerchantOfRecord(provider.kind)
      ? null
      : state.external?.customData.at_payment;
    if (firstRef && /^[0-9a-f-]{36}$/.test(firstRef)) {
      const first = await this.payment(
        Prisma.sql`id = ${firstRef}::uuid and provider_id = ${providerId}::uuid and kind = 'first'`,
      );
      if (first) {
        const outcome = await this.applyState(first, state, 'webhook');
        return { outcome, payId: first.id, tenantId: first.tenant_id };
      }
    }
    const externalId = state.external?.subscriptionId ?? fact.subscriptionId ?? null;
    if (!externalId) return { outcome: 'unknown_payment', payId: null, tenantId: null };
    const sub = await this.externalSubscriptionRow(
      providerId,
      externalId,
      state.external?.customData ?? {},
    );
    if (!sub) return { outcome: 'unknown_subscription', payId: null, tenantId: null };
    if (state.status !== 'paid') {
      return { outcome: state.status, payId: null, tenantId: sub.tenant_id };
    }
    const period = state.external?.period ?? null;
    if (!period || state.amount === null || state.currency !== sub.currency) {
      this.logger.warn(
        `${provider.kind} transaction ${fact.providerOrderId} of ${sub.reference} has no period or another currency: noted only`,
      );
      return { outcome: 'external_charge_noted', payId: null, tenantId: sub.tenant_id };
    }
    const profile = sub.tenant_id ? await this.profile(sub.tenant_id) : null;
    // ED-99: we sell through Stripe, so a renewal it charged is invoiced by us: in INR its amount holds our GST (the
    // price we gave Stripe was the price plus the GST of the place of supply), split back out here; outside INR an
    // export (Stripe Tax, if any, is on top of our amount and shown apart)
    const split = isMerchantOfRecord(provider.kind)
      ? { taxable: state.amount, tax: 0 }
      : this.splitCharged(state.amount, sub.currency, profile, state.international ?? null);
    const id = uuidv7();
    await this.identity.tx(async (itx) => {
      const attempts = await itx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.billing_payment
         where subscription_id = ${sub.id}::uuid and period_start = ${period.start}`;
      await itx.$executeRaw`
        insert into identity.billing_payment
          (id, subscription_id, tenant_id, provider_id, provider_kind, kind, attempt, period_start, period_end, currency,
           amount_taxable, amount_tax, amount_total, status, provider_order_id, requested_at, billing_country)
        values (${id}::uuid, ${sub.id}::uuid, ${sub.tenant_id}::uuid, ${providerId}::uuid, ${provider.kind},
                'renewal', ${(attempts[0]?.n ?? 0) + 1}, ${period.start}, ${period.end}, ${sub.currency},
                ${split.taxable}, ${split.tax}, ${state.amount}, 'pending', ${fact.providerOrderId}, now(),
                ${profile?.country ?? null})
        on conflict do nothing`;
    });
    const pay = await this.payment(
      Prisma.sql`provider_id = ${providerId}::uuid and provider_order_id = ${fact.providerOrderId}`,
    );
    if (!pay) {
      // another transaction already pays this period (it stays the payment of record)
      return { outcome: 'period_already_paid', payId: null, tenantId: sub.tenant_id };
    }
    const outcome = await this.applyState(pay, state, 'webhook');
    return { outcome, payId: pay.id, tenantId: sub.tenant_id };
  }

  /**
   * ED-89: a `subscription.*` event of the Merchant of Record: the subscription is FETCHED (never the event's word) and
   * ours follows it, exactly like our own engine's states:
   *  - `past_due` (a renewal failed; the provider retries): our period ended unpaid: the grace starts (`endPeriod`);
   *  - `canceled`, `paused`, or a cancellation or pause scheduled: no renewal: ours ends at the period end (Free
   *    after it, through the scheduler's `endPeriod`); a cancellation the provider later removed is removed here too;
   *  - `active`: a renewal is recorded by its `transaction.completed` (the period and the plan row move there).
   * A subscription whose payment was not linked yet (the event came before the transaction's) gets its mandate here.
   */
  private async followExternalSubscription(
    providerId: string,
    provider: ResolvedProvider,
    externalId: string,
    now = new Date(),
  ): Promise<{ outcome: string; tenantId: string | null }> {
    let ext;
    try {
      ext = await provider.adapter.externalBilling!.fetchSubscription(externalId);
    } catch (err) {
      throw providerProblem(err, this.logger);
    }
    const sub = await this.externalSubscriptionRow(providerId, externalId, ext.customData);
    if (!sub) return { outcome: 'unknown_subscription', tenantId: null };
    const live = (LIVE as readonly string[]).includes(sub.status);
    if (!live) return { outcome: 'unchanged', tenantId: sub.tenant_id };
    if (!sub.mandate_id) {
      // the subscription event came before the transaction's: its "mandate" is the provider's subscription
      const mid = uuidv7();
      await this.identity.tx(async (itx) => {
        await itx.$executeRaw`
          insert into identity.payment_mandate
            (id, provider_id, provider_kind, subscription_id, tenant_id, provider_customer_id, provider_token_id, method,
             label, max_amount, currency, status, confirmed_at)
          values (${mid}::uuid, ${providerId}::uuid, ${provider.kind}, ${sub.id}::uuid, ${sub.tenant_id}::uuid,
                  ${ext.customerId}, ${externalId}, 'unknown', null, ${n(sub.price)}, ${sub.currency}, 'active', now())
          on conflict (provider_id, provider_token_id) where provider_token_id is not null do nothing`;
        await itx.$executeRaw`
          update identity.plan_subscription
             set mandate_id = (select id from identity.payment_mandate
                                where provider_id = ${providerId}::uuid and provider_token_id = ${externalId}),
                 updated_at = now()
           where id = ${sub.id}::uuid and mandate_id is null`;
      });
    }
    const ends =
      ext.status === 'canceled' ||
      ext.status === 'paused' ||
      ext.cancelScheduled ||
      ext.pauseScheduled;
    if (ext.status === 'past_due') {
      if (sub.status === 'grace') return { outcome: 'unchanged', tenantId: sub.tenant_id };
      const end = sub.current_period_end ?? now;
      const at = end.getTime() > now.getTime() ? end : now;
      const changed = await this.endPeriod({ ...sub, current_period_end: end }, at);
      return { outcome: changed ? 'subscription_past_due' : 'unchanged', tenantId: sub.tenant_id };
    }
    // in the grace (a renewal failed) ours ends when the grace runs out, whatever Paddle does next
    if (sub.status === 'grace') return { outcome: 'unchanged', tenantId: sub.tenant_id };
    if (ends && !sub.cancel_at_period_end) {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.plan_subscription
               set cancel_at_period_end = true, cancel_requested_at = coalesce(cancel_requested_at, now()),
                   next_charge_at = null, updated_at = now()
             where id = ${sub.id}::uuid`,
      );
      if (sub.tenant_id) {
        await this.auditTenant(sub.tenant_id, undefined, {
          action: 'plan.subscription_cancelled',
          before: { cancel_at_period_end: false },
          after: { cancel_at_period_end: true },
          meta: {
            provider: sub.provider_kind,
            subscription_id: sub.reference,
            period_end: isoDay(sub.current_period_end),
            by: sub.provider_kind,
            status: ext.status,
          },
        });
      }
      return {
        outcome: `subscription_${ext.status === 'active' ? 'cancel_scheduled' : ext.status}`,
        tenantId: sub.tenant_id,
      };
    }
    if (!ends && sub.cancel_at_period_end && ext.status === 'active') {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.plan_subscription
               set cancel_at_period_end = false, cancel_requested_at = null, updated_at = now()
             where id = ${sub.id}::uuid and status in ('active','pending_approval','past_due')`,
      );
      return { outcome: 'subscription_resumed', tenantId: sub.tenant_id };
    }
    return { outcome: 'unchanged', tenantId: sub.tenant_id };
  }

  /**
   * ED-89: Change plan on a subscription billed by a Merchant of Record: the SAME subscription at the provider gets the
   * other plan or period at our price list's price in its currency (`changeSubscription`: Paddle prorates, billed with
   * the next renewal); once the provider accepted it, ours and the plan row follow at once. Refused while a payment is
   * overdue (Paddle: "You can't update a subscription that's past_due") or when the price list has no price for it in
   * the subscription's currency.
   */
  async changeExternal(
    tenantId: string,
    sub: SubscriptionRow,
    plan: CardPlanKey,
    interval: BillingInterval,
    actorId: string,
  ): Promise<void> {
    if (sub.status !== 'active' || sub.cancel_at_period_end) {
      throw problem.conflict(
        sub.cancel_at_period_end
          ? 'The subscription ends at the end of the period: choose the plan again after it ends.'
          : 'A payment of the subscription is overdue: update the payment method first, then change the plan.',
      );
    }
    const prices = pricesOf(await this.prices.rows(), sub.currency);
    const price = prices[plan][interval];
    if (!price) throw pricesNotSet();
    const provider = await this.registry.byId(sub.provider_id, sub.provider_kind);
    const mandate = await this.mandate(sub.mandate_id);
    if (!provider?.adapter.externalBilling || !mandate?.provider_token_id) {
      throw checkoutUnavailable('The plan cannot be changed online right now. Contact us.');
    }
    // ED-99: a provider that is not the Merchant of Record (Stripe) charges our price with the GST of the place of
    // supply in it (we invoice it); Paddle adds its own tax to the price
    let charged = price.amount;
    if (!isMerchantOfRecord(sub.provider_kind)) {
      const profile = await this.profile(tenantId);
      charged = this.amounts(
        price.amount,
        { country: profile?.country ?? null, stateCode: profile?.state_code ?? null },
        { currency: sub.currency, international: mandate.international },
      ).total;
    }
    try {
      await provider.adapter.externalBilling.changeSubscription(mandate.provider_token_id, {
        plan,
        interval,
        amount: charged,
        currency: sub.currency,
        description: `${PLANS[plan].name} plan, ${interval}`,
      });
    } catch (err) {
      throw providerProblem(err, this.logger);
    }
    const before = { plan: sub.plan_key, interval: sub.billing_interval };
    await this.identity.tx(async (itx) => {
      await itx.$executeRaw`
        update identity.plan_subscription
           set plan_key = ${plan}, billing_interval = ${interval}, price = ${price.amount}, updated_at = now()
         where id = ${sub.id}::uuid`;
      await writeEnginePlan(
        itx,
        tenantId,
        plan,
        sub.reference,
        sub.provider_kind,
        `${sub.provider_kind}:change`,
      );
      await itx.$executeRaw`
        insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
        values (${uuidv7()}::uuid, 'operator.organisation.plan_payment', 'succeeded', null, ${sub.provider_kind},
                ${tenantId}::uuid, null,
                ${JSON.stringify({ provider: sub.provider_kind, subscription_id: sub.reference, change: 'plan_changed', before, after: { plan, interval }, proration: 'prorated_next_billing_period' })}::jsonb)`;
    });
    this.source.invalidate(tenantId);
    await this.auditTenant(tenantId, actorId, {
      action: 'plan.changed',
      before: { plan: sub.plan_key, payment: 'card' },
      after: { plan, payment: 'card' },
      meta: {
        provider: sub.provider_kind,
        subscription_id: sub.reference,
        interval,
        proration: 'prorated_next_billing_period',
      },
    });
  }

  /**
   * ED-89: the Merchant of Record's invoices of the organisation's payments (Paddle's own, with the local tax), as the
   * Plan and billing page lists them beside ours: one per paid payment of a `billed_externally` subscription.
   */
  async externalInvoices(tenantId: string) {
    return this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<{
            id: string;
            subscription_id: string;
            reference: string;
            provider_kind: ProviderKind;
            plan_key: CardPlanKey;
            billing_interval: BillingInterval;
            currency: string;
            amount_total: bigint;
            provider_amount_total: bigint | null;
            provider_invoice_number: string | null;
            provider_order_id: string | null;
            payer_country: string | null;
            refunded_amount: bigint;
            period_start: Date | null;
            period_end: Date | null;
            paid_at: Date;
          }>
        >`
          select p.id::text as id, p.subscription_id::text as subscription_id, s.reference, p.provider_kind, s.plan_key,
                 s.billing_interval, p.currency, p.amount_total, p.provider_amount_total, p.provider_invoice_number,
                 p.provider_order_id, p.payer_country, p.refunded_amount, p.period_start, p.period_end, p.paid_at
            from identity.billing_payment p
            join identity.plan_subscription s on s.id = p.subscription_id
           where p.tenant_id = ${tenantId}::uuid and p.status = 'paid' and s.billed_externally
             -- ED-99: only a Merchant of Record's (Paddle); Stripe's payments have our own invoices
             and p.provider_kind = 'paddle'
           order by p.paid_at desc limit 200`,
    );
  }

  /** ED-89: the Merchant of Record's invoice PDF of one of the organisation's payments (fetched from the provider). */
  async externalInvoicePdf(
    tenantId: string,
    paymentId: string,
  ): Promise<{ number: string; body: Buffer } | null> {
    const pay = await this.payment(
      Prisma.sql`id = ${paymentId}::uuid and tenant_id = ${tenantId}::uuid and status = 'paid'`,
    );
    if (!pay || !isMerchantOfRecord(pay.provider_kind) || !pay.provider_order_id) return null;
    const provider = await this.registry.byId(pay.provider_id, pay.provider_kind);
    if (!provider?.adapter.externalBilling?.invoicePdf) {
      throw problem.conflict(
        'The invoice is with the payment provider, which was removed: contact us.',
      );
    }
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ provider_invoice_number: string | null }>>`
          select provider_invoice_number from identity.billing_payment where id = ${paymentId}::uuid`,
    );
    try {
      const body = await provider.adapter.externalBilling.invoicePdf!(pay.provider_order_id);
      return { number: rows[0]?.provider_invoice_number ?? pay.provider_order_id, body };
    } catch (err) {
      throw providerProblem(err, this.logger);
    }
  }

  /** Applies a payment's state as the provider reports it (webhook, polling). */
  private async applyState(
    pay: PaymentRow,
    state: {
      status: 'pending' | 'paid' | 'failed';
      providerPaymentId: string | null;
      failureReason: string | null;
      amount: number | null;
      mandate: MandateResult | null;
      international?: boolean | null;
      cardCountry?: string | null;
    } & Partial<
      Pick<ProviderPayment, 'payerCountry' | 'invoiceNumber' | 'amountCharged' | 'external'>
    >,
    cause: 'webhook' | 'poll',
    now = new Date(),
  ): Promise<string> {
    if (state.status === 'paid') {
      // AUDIT B.102: a "paid" without the amount (or the provider's payment id) proves nothing
      if (state.amount === null || state.amount !== n(pay.amount_total)) return 'amount_mismatch';
      if (!state.providerPaymentId) return 'unverified';
      // the same payment again (a repeated event) changes nothing; ANOTHER payment of it is a duplicate (refunded)
      if (
        pay.status === 'paid' &&
        (!pay.provider_payment_id || pay.provider_payment_id === state.providerPaymentId)
      ) {
        return 'unchanged';
      }
      const done = await this.markPaid(
        pay,
        {
          providerPaymentId: state.providerPaymentId,
          providerOrderId: pay.provider_order_id,
          // a first payment is confirmed by the browser's signed answer; the webhook completes it when the page closed
          mandate: pay.kind === 'first' ? state.mandate : null,
          international: state.international ?? null,
          cardCountry: state.cardCountry ?? null,
          ...merchantOfRecordFields(state),
        },
        { cause, now },
      );
      return done ?? 'unchanged';
    }
    if (state.status === 'failed') {
      if (pay.status !== 'pending') return 'unchanged';
      const done = await this.markFailed(pay, state.failureReason ?? 'The payment failed.', now);
      return done ? 'failed' : 'unchanged';
    }
    return 'pending';
  }

  // ------------------------------------------------------------------------------------- renewals

  /**
   * The hourly renewal job (ED-85): charges due renewals, polls the pending ones, ends periods (cancelled, grace) and
   * graces (lapsed). Idempotent per subscription and period: a renewal payment is unique per subscription and period
   * start while open or paid, and a due subscription is CLAIMED (its `next_charge_at` cleared in the same statement
   * that selects it), so a second scheduler or a re-run does nothing twice. `now` is injected by the tests.
   * AUDIT B.159 (ED-111): a subscription of a suspended or cancelled organisation is never charged; its renewal waits
   * (`next_charge_at` kept) and its period ends as usual (the grace, then Free) unless the organisation is active again.
   */
  async runRenewals(
    now: Date = new Date(),
    opts: { only?: string[] } = {},
  ): Promise<{
    charged: number;
    approvals: number;
    polled: number;
    ended: number;
    lapsed: number;
  }> {
    const stats = { charged: 0, approvals: 0, polled: 0, ended: 0, lapsed: 0 };
    // the tests run on a shared database: they scope a run to their own subscriptions
    const scope = opts.only ? Prisma.sql` and id = any(${opts.only}::uuid[])` : Prisma.empty;
    const payScope = opts.only
      ? Prisma.sql` and subscription_id = any(${opts.only}::uuid[])`
      : Prisma.empty;
    // 0. AUDIT B.159 (H3): the notices of price increases written and mailed before any renewal is priced
    await this.syncPriceNotices(now, opts).catch((err) => {
      this.logger.error(`price increase notices failed: ${String(err)}`);
      return null;
    });
    // AUDIT B.159 (H2): a renewal whose claim was lost (the process stopped inside it) is due again
    await this.rearmRenewals(now, now, scope).catch((err) => {
      this.logger.error(`re-arming lost renewals failed: ${String(err)}`);
      return 0;
    });
    // 1. due renewals
    for (let i = 0; i < 200; i++) {
      const claimed = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<SubscriptionRow[]>`
            update identity.plan_subscription set next_charge_at = null, updated_at = now()
             where id = (select id from identity.plan_subscription
                          where next_charge_at <= ${now} and status in ('active','pending_approval','past_due','grace')
                            and cancel_at_period_end = false
                            -- AUDIT B.159 (ED-111): never while the organisation is suspended or cancelled
                            and (tenant_id is null or exists (
                                  select 1 from identity.tenant_directory d
                                   where d.tenant_id = plan_subscription.tenant_id and d.status = 'active')) ${scope}
                          order by next_charge_at limit 1 for update skip locked)
            returning ${SUB_COLUMNS}`,
      );
      const sub = claimed[0];
      if (!sub) break;
      const r = await this.renew(sub, now).catch(async (err) => {
        this.logger.error(`renewal of ${sub.reference} failed: ${String(err)}`);
        // AUDIT B.159: the claim cleared `next_charge_at`; tried again in an hour (never lost)
        await this.rearmRenewals(
          new Date(now.getTime() + 3_600_000),
          now,
          Prisma.sql` and id = ${sub.id}::uuid`,
          { fresh: true },
        ).catch((e) => this.logger.error(`renewal of ${sub.reference} not re-armed: ${String(e)}`));
        return 'error' as const;
      });
      if (r === 'charged') stats.charged++;
      if (r === 'approval') stats.approvals++;
    }
    // 2. pending debits: ask the provider (a webhook may have been missed)
    const pending = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<PaymentRow[]>`
          select ${PAY_COLUMNS} from identity.billing_payment
           where status = 'pending' and requested_at < ${new Date(now.getTime() - 3_600_000)}
             and (checked_at is null or checked_at < ${new Date(now.getTime() - 3_600_000)}) ${payScope}
           order by requested_at limit 100`,
    );
    for (const pay of pending) {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`update identity.billing_payment set checked_at = ${now} where id = ${pay.id}::uuid`,
      );
      const provider = await this.registry.byId(pay.provider_id, pay.provider_kind);
      if (!provider) continue;
      try {
        const state = await provider.adapter.fetchPayment({
          providerOrderId: pay.provider_order_id,
          providerPaymentId: pay.provider_payment_id,
        });
        await this.applyState(pay, state, 'poll', now);
        stats.polled++;
      } catch (err) {
        this.logger.warn(`polling payment ${pay.id} failed: ${String(err)}`);
      }
    }
    // 3. periods that ended without a renewal: cancelled at the period end, or the grace starts
    const ended = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription
           where status in ('active','pending_approval','past_due') and current_period_end <= ${now}
             -- ED-89: a Merchant of Record renews at the period end itself: its renewal gets a margin to arrive
             and (not billed_externally or cancel_at_period_end
                  or current_period_end <= ${new Date(now.getTime() - EXTERNAL_RENEWAL_MARGIN_MS)}) ${scope}
           order by current_period_end limit 200`,
    );
    for (const sub of ended) {
      if (await this.endPeriod(sub, now)) stats.ended++;
    }
    // 4. graces that ran out: lapsed (the plan row's own rule already applies the Free limits)
    const lapsed = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          update identity.plan_subscription
             set status = 'lapsed', ended_at = ${now}, next_charge_at = null, updated_at = now()
           where status = 'grace' and grace_ends_at <= ${now} ${scope}
          returning ${SUB_COLUMNS}`,
    );
    for (const sub of lapsed) {
      stats.lapsed++;
      await this.identity.tx(
        (itx) => itx.$executeRaw`
          update identity.billing_payment set status = 'cancelled', updated_at = now()
           where subscription_id = ${sub.id}::uuid and status in ('created','requires_approval')`,
      );
      // ED-89: the Merchant of Record stops retrying too (our plan is Free now; it must not charge later)
      if (sub.billed_externally) await this.stopMandate(sub.mandate_id, sub);
      await this.mailPayer(sub, (t) => ({
        title: t('billing.ended.title', { plan: PLANS[sub.plan_key].name }),
        body: t('billing.ended.body', { plan: PLANS[sub.plan_key].name }),
        ctaLabel: t('billing.cta.choose'),
      }));
    }
    // 5. unpaid first checkouts that expired (AUDIT B.102)
    await this.expireCheckouts(now, opts).catch((err) => {
      this.logger.error(`expiring unpaid checkouts failed: ${String(err)}`);
      return 0;
    });
    // 6. AUDIT B.159 (H4): automatic refunds owed and never sent (the process stopped after the payment's commit)
    await this.refunds.runOwed(now, opts).catch((err) => {
      this.logger.error(`sending owed refunds failed: ${String(err)}`);
      return 0;
    });
    if (!opts.only) await this.invoices.catchUp().catch(() => 0);
    return stats;
  }

  /**
   * AUDIT B.159 (H2): a renewal is claimed by clearing `next_charge_at`; when `renew` then throws (a database blip, the
   * provider's settings not read) or the process stops inside it, nothing set it again and the subscription was never
   * charged (grace, then Free). This sets it again (`at`) for every live subscription that renews through us, is not
   * cancelled at its period end, has no `next_charge_at`, and has no payment of its next period beyond `created` (a
   * failed attempt, an approval asked, a pending debit or a paid one each schedule themselves). `fresh`: the caller's own
   * claim just failed; otherwise (the sweep) only a claim older than an hour is taken back, so a renewal still running
   * in another process is never charged twice, and only a period ending within the approval lead
   * (`BILLING_APPROVAL_LEAD_DAYS`), at the debit time at the earliest. Answers how many were re-armed.
   */
  private async rearmRenewals(
    at: Date,
    now: Date,
    scope: Prisma.Sql,
    opts: { fresh?: boolean } = {},
  ): Promise<number> {
    const horizon = new Date(now.getTime() + this.config.BILLING_APPROVAL_LEAD_DAYS * DAY_MS);
    const debitLead = this.config.BILLING_DEBIT_LEAD_HOURS * 3_600_000;
    const rows = await this.identity.tx(
      (itx) => itx.$queryRaw<Array<{ id: string; reference: string }>>`
        update identity.plan_subscription
           set next_charge_at = ${
             opts.fresh
               ? at
               : Prisma.sql`greatest(${at}::timestamptz, current_period_end - ${debitLead} * interval '1 millisecond')`
           },
               updated_at = now()
         where next_charge_at is null and status in ('active','pending_approval','past_due','grace')
           and cancel_at_period_end = false and not billed_externally
           and current_period_end is not null and current_period_end <= ${horizon}
           ${opts.fresh ? Prisma.empty : Prisma.sql` and updated_at < now() - interval '1 hour'`}
           and not exists (select 1 from identity.billing_payment p
                            where p.subscription_id = plan_subscription.id
                              and p.period_start = plan_subscription.current_period_end
                              and p.status <> 'created') ${scope}
        returning id::text as id, reference`,
    );
    for (const r of rows) {
      if (!opts.fresh) this.logger.warn(`renewal of ${r.reference} was lost: it is due again`);
    }
    return rows.length;
  }

  /**
   * AUDIT B.102: unpaid first checkouts older than `BILLING_CHECKOUT_EXPIRY_HOURS` (24) are expired: the payment
   * `cancelled` (`checkout expired`), its subscription `abandoned`, the provider's own checkout stopped where it can be
   * (Cashfree's subscription cancelled). A payment of it that still arrives is refunded (`markPaid`); a new checkout
   * pays today's price. Run by the hourly renewals job; answers how many expired.
   */
  async expireCheckouts(now: Date = new Date(), opts: { only?: string[] } = {}): Promise<number> {
    const before = new Date(now.getTime() - this.config.BILLING_CHECKOUT_EXPIRY_HOURS * 3_600_000);
    const scope = opts.only
      ? Prisma.sql` and subscription_id = any(${opts.only}::uuid[])`
      : Prisma.empty;
    const expired = await this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<
        Array<{
          subscription_id: string;
          provider_id: string | null;
          provider_kind: ProviderKind;
          provider_order_id: string | null;
        }>
      >`
        update identity.billing_payment
           set status = 'cancelled', failure_reason = ${CHECKOUT_EXPIRED}, updated_at = now()
         where id in (select id from identity.billing_payment
                       where kind = 'first' and status = 'created' and created_at < ${before} ${scope}
                       order by created_at limit 200 for update skip locked)
        returning subscription_id::text as subscription_id, provider_id::text as provider_id, provider_kind,
                  provider_order_id`;
      if (rows.length > 0) {
        await itx.$executeRaw`
          update identity.plan_subscription set status = 'abandoned', ended_at = coalesce(ended_at, ${now}),
                 updated_at = now()
           where id = any(${rows.map((r) => r.subscription_id)}::uuid[]) and status = 'incomplete'`;
      }
      return rows;
    });
    for (const r of expired) {
      if (!r.provider_order_id) continue;
      try {
        const provider = await this.registry.byId(r.provider_id, r.provider_kind);
        await provider?.adapter.expireCheckout?.(r.provider_order_id);
      } catch (err) {
        this.logger.warn(
          `the expired checkout ${r.provider_order_id} could not be stopped at the provider: ${String(err)}`,
        );
      }
    }
    return expired.length;
  }

  /** The renewal payment of the next period: charged on the mandate, or an approval asked of the customer. */
  private async renew(sub: SubscriptionRow, now: Date): Promise<'charged' | 'approval' | 'none'> {
    if (!sub.current_period_end) return 'none';
    const provider = await this.registry.byId(sub.provider_id, sub.provider_kind);
    // the price list's price for this period (ED-88: a decrease applies from the next renewal, an increase only to the
    // periods that start 30 days or more after its notice); a price removed from the list: the price it was bought at
    const price = (await this.prices.renewalPrice(sub, sub.current_period_end)) ?? n(sub.price);
    const profile = sub.tenant_id ? await this.profile(sub.tenant_id) : null;
    const mandate = await this.mandate(sub.mandate_id);
    // GST rule of 2026-12-15: a renewal follows the card of its mandate (foreign: an export, no GST)
    const international = mandate?.international ?? null;
    const amounts = this.amounts(
      price,
      { country: profile?.country ?? null, stateCode: profile?.state_code ?? null },
      { currency: sub.currency, international },
    );
    const periodStart = sub.current_period_end;
    const periodEnd = addInterval(periodStart, sub.billing_interval);
    const limit = provider?.adapter.autoDebitLimit(sub.currency) ?? null;
    // 0.8.3: a saved card issued in India is never charged in another currency (the customer is in India: rupees and
    // GST); the customer approves with a card issued outside India, or switches to India and pays in rupees
    const indianCard = mandate?.international === false && sub.currency !== 'INR';
    const needsApproval =
      !provider ||
      !mandate ||
      indianCard ||
      mandate.status !== 'active' ||
      (limit !== null && amounts.total > limit) ||
      amounts.total > n(mandate.max_amount);
    // the open (or paid) payment of the period, else a new attempt
    const pay = await this.identity.tx(async (itx) => {
      const open = await itx.$queryRaw<PaymentRow[]>`
        select ${PAY_COLUMNS} from identity.billing_payment
         where subscription_id = ${sub.id}::uuid and period_start = ${periodStart}
           and status in ('created','pending','requires_approval','paid') limit 1`;
      if (open[0]) return { row: open[0], created: false };
      const attempts = await itx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.billing_payment
         where subscription_id = ${sub.id}::uuid and period_start = ${periodStart}`;
      const id = uuidv7();
      const rows = await itx.$queryRaw<PaymentRow[]>`
        insert into identity.billing_payment
          (id, subscription_id, tenant_id, provider_id, provider_kind, kind, attempt, period_start, period_end, currency,
           amount_taxable, amount_tax, amount_total, status, charge_at, payer_international, billing_country)
        values (${id}::uuid, ${sub.id}::uuid, ${sub.tenant_id}::uuid, ${sub.provider_id}::uuid, ${sub.provider_kind},
                'renewal', ${(attempts[0]?.n ?? 0) + 1}, ${periodStart}, ${periodEnd}, ${sub.currency},
                ${amounts.taxable}, ${amounts.tax}, ${amounts.total},
                ${needsApproval ? 'requires_approval' : 'created'}, ${periodStart}, ${international},
                ${profile?.country ?? null})
        on conflict do nothing
        returning ${PAY_COLUMNS}`;
      return rows[0] ? { row: rows[0], created: true } : null;
    });
    if (!pay) return 'none';
    if (pay.row.status === 'paid' || pay.row.status === 'pending') return 'none';
    if (pay.row.status === 'created' && pay.row.requested_at !== null) {
      // AUDIT B.159: its debit was asked for, and the answer never recorded (the process stopped right after the
      // provider was asked): never asked twice; it is polled as pending from here on (the provider's webhook settles it)
      this.logger.error(
        `renewal payment ${pay.row.id} of ${sub.reference}: its debit was asked for but the answer was not recorded; it is kept pending (check the provider's dashboard)`,
      );
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.billing_payment set status = 'pending', updated_at = now()
             where id = ${pay.row.id}::uuid and status = 'created'`,
      );
      return 'none';
    }
    if (
      (pay.row.provider_id ?? null) !== (sub.provider_id ?? null) ||
      pay.row.provider_kind !== sub.provider_kind
    ) {
      // ED-88: an approval started through another provider and left unpaid: the renewal is the subscription's again
      // (AUDIT B.102: the order opened there stays matchable in `earlier_orders`: paid late, it still counts)
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.billing_payment
               set ${KEEP_ORDER}, provider_id = ${sub.provider_id}::uuid, provider_kind = ${sub.provider_kind},
                   provider_order_id = null, updated_at = now()
             where id = ${pay.row.id}::uuid and status in ('created','requires_approval')`,
      );
      pay.row = {
        ...pay.row,
        provider_id: sub.provider_id,
        provider_kind: sub.provider_kind,
        provider_order_id: null,
      };
    }
    if (pay.row.status === 'requires_approval' || needsApproval) {
      await this.identity.tx(async (itx) => {
        await itx.$executeRaw`
          update identity.billing_payment set status = 'requires_approval', updated_at = now()
           where id = ${pay.row.id}::uuid and status in ('created','requires_approval')`;
        await itx.$executeRaw`
          update identity.plan_subscription set status = case when status = 'active' then 'pending_approval' else status end,
                 updated_at = now()
           where id = ${sub.id}::uuid`;
      });
      if (pay.created) {
        await this.mailPayer(sub, (t, f) => ({
          title: t('billing.approve.title'),
          body: t('billing.approve.body', {
            plan: PLANS[sub.plan_key].name,
            day: f.day(periodStart),
            amount: f.money(amounts.total, sub.currency),
            why: indianCard
              ? t('billing.approve.why.location')
              : limit !== null && amounts.total > limit
                ? t('billing.approve.why.limit')
                : t('billing.approve.why.cannot'),
          }),
          ctaLabel: t('billing.cta.approve'),
        }));
      }
      return 'approval';
    }
    // AUDIT B.159: the debit is about to be asked for: a renewal that stops after this never asks it again
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_payment set requested_at = ${now}, updated_at = now()
           where id = ${pay.row.id}::uuid and status = 'created'`,
    );
    // pre-debit information (ours; the provider sends the binding pre-debit notification itself)
    let result;
    try {
      result = await provider!.adapter.chargeMandate({
        paymentId: pay.row.id,
        subscriptionRef: sub.reference,
        amount: amounts.total,
        currency: sub.currency,
        description: `${PLANS[sub.plan_key].name} plan renewal`,
        payer: {
          name: sub.customer_name,
          email: profile?.email ?? sub.customer_email,
          contact: profile?.phone ?? sub.customer_phone,
        },
        customerId: mandate!.provider_customer_id,
        tokenId: mandate!.provider_token_id,
        notes: { subscription: sub.reference, payment: pay.row.id },
      });
    } catch (err) {
      // AUDIT B.102: the provider's own message goes to the log, never into the payer's mail
      this.logger.warn(`renewal charge of ${sub.reference} failed at the provider: ${String(err)}`);
      result = {
        status: 'failed' as const,
        providerOrderId: null,
        reason: 'The payment provider could not take the payment.',
      };
    }
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_payment
             set status = case when status = 'created' then 'pending' else status end, requested_at = ${now},
                 earlier_orders = case
                   when provider_order_id is null or ${result.providerOrderId}::text is null
                     or provider_order_id = ${result.providerOrderId}
                   then earlier_orders
                   else earlier_orders || jsonb_build_array(jsonb_build_object('provider_id', provider_id,
                     'provider_kind', provider_kind, 'order_id', provider_order_id, 'at', now())) end,
                 provider_order_id = coalesce(${result.providerOrderId}, provider_order_id),
                 provider_payment_id = coalesce(${'providerPaymentId' in result ? result.providerPaymentId : null}, provider_payment_id),
                 updated_at = now()
           where id = ${pay.row.id}::uuid`,
    );
    const fresh = (await this.payment(Prisma.sql`id = ${pay.row.id}::uuid`))!;
    if (result.status === 'paid') {
      await this.markPaid(
        fresh,
        {
          providerPaymentId: result.providerPaymentId,
          providerOrderId: result.providerOrderId,
          mandate: null,
        },
        { cause: 'renewal', now },
      );
    } else if (result.status === 'failed') {
      await this.markFailed(fresh, result.reason, now);
    } else {
      await this.mailPayer(sub, (t, f) => ({
        title: t('billing.renews.title', {
          plan: PLANS[sub.plan_key].name,
          day: f.day(periodStart),
        }),
        body: t('billing.renews.body', {
          amount: f.money(amounts.total, sub.currency),
          method: mandate!.label ?? t('billing.renews.method'),
          day: f.day(periodStart),
        }),
      }));
    }
    return 'charged';
  }

  /** A period ended without its renewal paid: the cancellation takes effect, or the grace starts. */
  private async endPeriod(sub: SubscriptionRow, now: Date): Promise<boolean> {
    const graceDays = this.config.BILLING_PAYMENT_GRACE_DAYS;
    const end = sub.current_period_end!;
    const cancelled = sub.cancel_at_period_end;
    const graceEnds = new Date(end.getTime() + graceDays * DAY_MS);
    const changed = await this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<Array<{ id: string }>>`
        update identity.plan_subscription
           set status = ${cancelled ? 'cancelled' : 'grace'},
               grace_ends_at = ${cancelled ? null : graceEnds}, ended_at = ${cancelled ? now : null},
               next_charge_at = case when ${cancelled} then null else next_charge_at end,
               payment_failed_at = case when ${cancelled} then payment_failed_at else coalesce(payment_failed_at, ${now}) end,
               updated_at = now()
         where id = ${sub.id}::uuid and status in ('active','pending_approval','past_due') and current_period_end <= ${now}
        returning id::text as id`;
      if (rows.length === 0) return false;
      if (cancelled) {
        await itx.$executeRaw`
          update identity.billing_payment set status = 'cancelled', updated_at = now()
           where subscription_id = ${sub.id}::uuid and status in ('created','requires_approval')`;
      }
      if (sub.tenant_id) {
        // ED-77's lapse rule (worked out on every read): the plan works until the end day plus the grace, then Free
        await itx.$executeRaw`
          update identity.tenant_plan
             set contract_end = greatest(${isoDay(end)}::date, coalesce(contract_start, ${isoDay(end)}::date)),
                 grace_days = ${graceDays}, updated_at = now(), updated_by = ${`${sub.provider_kind}:scheduler`}
           where tenant_id = ${sub.tenant_id}::uuid and provider_ref = ${sub.reference}`;
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.organisation.plan_payment', 'succeeded', null, 'scheduler',
                  ${sub.tenant_id}::uuid, null,
                  ${JSON.stringify({ provider: sub.provider_kind, subscription_id: sub.reference, change: cancelled ? 'cancelled' : 'grace', period_end: end.toISOString(), grace_ends_on: isoDay(graceEnds) })}::jsonb)`;
      }
      return true;
    });
    if (!changed) return false;
    if (sub.tenant_id) {
      this.source.invalidate(sub.tenant_id);
      await this.auditTenant(sub.tenant_id, undefined, {
        action: cancelled ? 'plan.subscription_ended' : 'plan.payment_failed',
        before: { plan: sub.plan_key, payment: 'card' },
        after: { plan: sub.plan_key, payment: 'card' },
        meta: {
          provider: sub.provider_kind,
          subscription_id: sub.reference,
          grace_ends_on: isoDay(graceEnds),
        },
        ...(!cancelled && sub.payment_failed_at === null
          ? { notify: { plan: PLANS[sub.plan_key].name, graceEndsOn: isoDay(graceEnds) } }
          : {}),
      });
    }
    if (cancelled) await this.stopMandate(sub.mandate_id, sub);
    else {
      await this.mailPayer(sub, (t, f) => ({
        title: t('billing.grace.title', { plan: PLANS[sub.plan_key].name }),
        body: t('billing.grace.body', { day: f.day(end), graceEnd: f.day(graceEnds) }),
        ctaLabel: t('billing.cta.pay'),
      }));
    }
    return true;
  }

  // ------------------------------------------------------------------------- the customer's actions

  /** Cancel at the end of the period: nothing more is charged; the plan stays until then, then the grace, then Free. */
  async cancel(tenantId: string, actorId: string): Promise<void> {
    const sub = await this.current(tenantId);
    if (!sub || !(['active', 'pending_approval', 'past_due'] as string[]).includes(sub.status)) {
      throw problem.conflict('There is no card subscription to cancel.');
    }
    if (sub.cancel_at_period_end) {
      throw problem.conflict('The subscription is already cancelled at the end of the period.');
    }
    await this.cancelAtPeriodEnd(sub, tenantId, actorId, sub.provider_kind);
  }

  /**
   * AUDIT B.159 (H1, ED-111): the operator cancelled the organisation (Cancel organisation in the console): its card
   * subscription is cancelled at the end of the period exactly as the customer's own Cancel does it (the Merchant of
   * Record's at the provider first, a debit under way stopped or refunded when it comes), also in the grace (no more
   * attempts). Nothing more is charged; the plan ends at the period end. Answers `none` when there is nothing to cancel.
   * Throws the provider's problem when a Merchant of Record refused or could not be reached (nothing changed here).
   */
  async cancelForOrganisation(tenantId: string): Promise<'cancelled' | 'none'> {
    const sub = await this.current(tenantId);
    if (!sub || !(LIVE as readonly string[]).includes(sub.status) || sub.cancel_at_period_end) {
      return 'none';
    }
    await this.cancelAtPeriodEnd(sub, tenantId, undefined, 'operator');
    return 'cancelled';
  }

  /**
   * AUDIT B.159 (H1, ED-111): before the purge of a cancelled organisation, everything of it that a provider could still
   * charge ends NOW: every live subscription becomes `cancelled` (its open payments cancelled), every mandate not yet
   * cancelled is cancelled at its provider (`stopMandate`, best effort for ours: only we ask for our debits), and a
   * Merchant of Record's subscription (it charges by itself) is cancelled there at once; that one must succeed, or this
   * throws and the purge waits for the next run (the provider's rows are never deleted while it can still charge).
   */
  async endForPurge(tenantId: string, now: Date = new Date()): Promise<void> {
    const subs = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription where tenant_id = ${tenantId}::uuid`,
    );
    for (const sub of subs) {
      if (sub.billed_externally && sub.mandate_id) {
        const mandate = await this.mandate(sub.mandate_id);
        if (mandate && mandate.status !== 'cancelled' && mandate.provider_token_id) {
          const provider = await this.registry.byId(mandate.provider_id, mandate.provider_kind);
          if (!provider?.adapter.externalBilling) {
            throw new Error(
              `${sub.reference} is run by ${sub.provider_kind}, which was removed: cancel it on its dashboard first`,
            );
          }
          await provider.adapter.externalBilling.cancelSubscription(
            mandate.provider_token_id,
            'now',
          );
        }
      }
      await this.identity.tx(async (itx) => {
        await itx.$executeRaw`
          update identity.plan_subscription
             set status = 'cancelled', cancel_at_period_end = true,
                 cancel_requested_at = coalesce(cancel_requested_at, ${now}), ended_at = coalesce(ended_at, ${now}),
                 next_charge_at = null, updated_at = now()
           where id = ${sub.id}::uuid and status in ('incomplete','active','pending_approval','past_due','grace')`;
        await itx.$executeRaw`
          update identity.billing_payment set status = 'cancelled', updated_at = now()
           where subscription_id = ${sub.id}::uuid and status in ('created','requires_approval')`;
      });
      const mandates = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<Array<{ id: string }>>`
            select id::text as id from identity.payment_mandate
             where subscription_id = ${sub.id}::uuid and status <> 'cancelled'`,
      );
      for (const m of mandates) await this.stopMandate(m.id, sub);
    }
  }

  /** The customer's Cancel, and the operator's Cancel organisation (`cancelForOrganisation`): see `cancel`. */
  private async cancelAtPeriodEnd(
    sub: SubscriptionRow,
    tenantId: string,
    actorId: string | undefined,
    subject: string,
  ): Promise<void> {
    if (sub.billed_externally) {
      // ED-89: the Merchant of Record runs the subscription: it is cancelled THERE first (at the period end; Paddle's
      // scheduled change), and only then here; a refusal or an outage changes nothing (502)
      const provider = await this.registry.byId(sub.provider_id, sub.provider_kind);
      const mandate = await this.mandate(sub.mandate_id);
      if (provider?.adapter.externalBilling && mandate?.provider_token_id) {
        try {
          await provider.adapter.externalBilling.cancelSubscription(
            mandate.provider_token_id,
            'period_end',
          );
        } catch (err) {
          throw providerProblem(err, this.logger);
        }
      }
    }
    const pendingDebits = await this.identity.tx(async (itx) => {
      await itx.$executeRaw`
        update identity.plan_subscription
           set cancel_at_period_end = true, cancel_requested_at = now(), next_charge_at = null, updated_at = now()
         where id = ${sub.id}::uuid`;
      await itx.$executeRaw`
        update identity.billing_payment set status = 'cancelled', updated_at = now()
         where subscription_id = ${sub.id}::uuid and status in ('created','requires_approval')`;
      // AUDIT B.102: a renewal debit already asked for (inside the debit window) is marked in the same transaction:
      // if it cannot be stopped below, it is refunded when it comes and never starts a new period
      const pending = await itx.$queryRaw<PaymentRow[]>`
        update identity.billing_payment set failure_reason = ${DEBIT_AFTER_CANCEL}, updated_at = now()
         where subscription_id = ${sub.id}::uuid and status = 'pending' and kind = 'renewal'
        returning ${PAY_COLUMNS}`;
      await itx.$executeRaw`
        insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
        values (${uuidv7()}::uuid, 'operator.organisation.plan_payment', 'succeeded', null, ${subject},
                ${tenantId}::uuid, null,
                ${JSON.stringify({ provider: sub.provider_kind, subscription_id: sub.reference, change: 'cancel_requested', at_period_end: true, pending_debits: pending.length, ...(subject === 'operator' ? { cause: 'organisation_cancelled' } : {}) })}::jsonb)`;
      return pending;
    });
    // stop each such debit at its provider where it still can be (Cashfree before the debit, PayU before our
    // si_transaction, the fake); where it cannot (Razorpay's recurring payment exists at once) it stays marked
    for (const p of pendingDebits) {
      const provider = await this.registry.byId(p.provider_id, p.provider_kind).catch(() => null);
      const stopped = provider?.adapter.cancelCharge
        ? await provider.adapter
            .cancelCharge({
              providerOrderId: p.provider_order_id,
              providerPaymentId: p.provider_payment_id,
            })
            .catch(() => 'not_cancellable' as const)
        : 'not_cancellable';
      if (stopped === 'cancelled') {
        await this.identity.tx(
          (itx) =>
            itx.$executeRaw`
              update identity.billing_payment
                 set status = 'cancelled', failure_reason = ${STOPPED_BY_CANCEL}, updated_at = now()
               where id = ${p.id}::uuid and status = 'pending'`,
        );
      }
    }
    await this.auditTenant(tenantId, actorId, {
      action: 'plan.subscription_cancelled',
      before: { cancel_at_period_end: false },
      after: { cancel_at_period_end: true },
      meta: {
        provider: sub.provider_kind,
        subscription_id: sub.reference,
        period_end: isoDay(sub.current_period_end),
        ...(subject === 'operator' ? { cause: 'organisation_cancelled' } : {}),
      },
    });
  }

  /**
   * "Approve your renewal" (and "Pay now" after a failed charge): a checkout for the open renewal payment of the next
   * period, with the customer's own authentication (and a new mandate for the following renewals). The fake provider
   * pays at once.
   */
  async approveRenewal(
    tenantId: string,
    payer: { name: string | null; email: string | null; contact?: string | null },
    actorId: string,
    method: MandateMethod | null = null,
    /** ED-88: another provider offered for the renewal (`subscription.payment_providers`); absent: the subscription's. */
    providerId: string | null = null,
    /** 0.8.3: the client address (its country is evidence of the customer's location). */
    clientIp: string | null = null,
  ): Promise<CheckoutOutcome> {
    const sub = await this.current(tenantId);
    if (
      !sub ||
      !(['pending_approval', 'past_due', 'grace'] as string[]).includes(sub.status) ||
      !sub.current_period_end
    ) {
      throw problem.conflict('There is no renewal waiting for your approval.');
    }
    if (sub.billed_externally) {
      // ED-89: the Merchant of Record retries the renewal itself; the customer updates the payment method there
      throw problem.conflict(
        `${PROVIDER_NAMES[sub.provider_kind]} retries this payment itself: update your payment method with ${PROVIDER_NAMES[sub.provider_kind]} (Settings > Plan and billing, "Update payment method").`,
      );
    }
    const offered = await this.renewalProviders(sub);
    const provider = providerId
      ? chooseProvider(offered, providerId)
      : await this.registry.byId(sub.provider_id, sub.provider_kind);
    if (!provider) throw checkoutUnavailable();
    // the number given at the first checkout when the billing details hold none (Cashfree and PayU require one)
    const contact = payer.contact ?? sub.customer_phone;
    // 0.8.2: UPI AutoPay only for a renewal in INR
    const used = checkMandateMethod(provider.adapter, method, contact, sub.currency);
    let pay = await this.payment(
      Prisma.sql`subscription_id = ${sub.id}::uuid and period_start = ${sub.current_period_end} and status in ('created','pending','requires_approval','paid')`,
    );
    if (pay?.status === 'paid') return { status: 'paid', subscription: sub };
    if (pay?.status === 'pending') {
      throw problem.conflict(
        'A payment of this renewal is already in progress. Wait for its result.',
      );
    }
    if (!pay) {
      // after a failed charge: a new attempt for the period
      await this.renewNow(sub);
      pay = await this.payment(
        Prisma.sql`subscription_id = ${sub.id}::uuid and period_start = ${sub.current_period_end} and status in ('created','requires_approval')`,
      );
      if (!pay) throw problem.conflict('There is no renewal waiting for your approval.');
    }
    // ED-88: the customer pays this renewal through another provider: the open payment goes through it (and, once
    // paid, the subscription and its new saved payment method are that provider's; the old mandate is cancelled)
    const open = pay;
    if (
      (open.provider_id ?? null) !== (provider.id ?? null) ||
      open.provider_kind !== provider.kind
    ) {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.billing_payment
               set ${KEEP_ORDER}, provider_id = ${provider.id}::uuid, provider_kind = ${provider.kind},
                   provider_order_id = null, updated_at = now()
             where id = ${open.id}::uuid and status in ('created','requires_approval')`,
      );
      pay = {
        ...open,
        provider_id: provider.id,
        provider_kind: provider.kind,
        provider_order_id: null,
      };
    }
    const sameProvider = (provider.id ?? null) === (sub.provider_id ?? null);
    const mandate = sameProvider ? await this.mandate(sub.mandate_id) : null;
    // 0.8.3: the approval is a checkout: the evidence of who pays now (billing and IP countries)
    const approvalProfile = await this.profile(tenantId);
    const approvalIp = this.ipCountry.countryOf(clientIp);
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_payment
             set billing_country = ${approvalProfile?.country ?? null}, ip_country = ${approvalIp},
                 payer_international = null, updated_at = now()
           where id = ${pay!.id}::uuid and status in ('created','requires_approval')`,
    );
    pay = {
      ...pay,
      billing_country: approvalProfile?.country ?? null,
      ip_country: approvalIp,
      payer_international: null,
    };
    let started;
    try {
      started = await provider.adapter.createCheckout({
        paymentId: pay.id,
        subscriptionRef: sub.reference,
        amount: n(pay.amount_total),
        currency: pay.currency,
        description: `${PLANS[sub.plan_key].name} plan renewal`,
        payer: { ...payer, contact },
        mandate: {
          maxAmount: n(pay.amount_total),
          frequency: sub.billing_interval,
          expireAt: Math.floor(addInterval(new Date(), 'yearly', 10).getTime() / 1000),
        },
        customerId: mandate?.provider_customer_id ?? null,
        notes: { subscription: sub.reference, payment: pay.id, approval: 'renewal' },
        method: used,
      });
    } catch (err) {
      throw providerProblem(err, this.logger);
    }
    if (started.kind === 'paid') {
      const done = await this.markPaid(
        pay,
        {
          providerPaymentId: started.providerPaymentId,
          providerOrderId: started.providerOrderId,
          mandate: started.mandate,
          international: started.international ?? null,
          cardCountry: started.cardCountry ?? null,
        },
        { cause: 'checkout', actorId },
      );
      if (done === 'location_refused') throw await this.locationProblem(pay.id);
      return { status: 'paid', subscription: (await this.subscription(sub.id))! };
    }
    // AUDIT B.102: an order opened before (the customer opened the page again) stays matchable in `earlier_orders`
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_payment
             set earlier_orders = case
                   when provider_order_id is null or provider_order_id = ${started.providerOrderId} then earlier_orders
                   else earlier_orders || jsonb_build_array(jsonb_build_object('provider_id', provider_id,
                     'provider_kind', provider_kind, 'order_id', provider_order_id, 'at', now())) end,
                 provider_order_id = ${started.providerOrderId}, status = 'created', updated_at = now()
           where id = ${pay.id}::uuid`,
    );
    return {
      status: 'pending',
      checkout: {
        provider: provider.kind,
        provider_id: provider.id,
        checkout_id: pay.id,
        key_id: started.checkout.keyId,
        order_id: started.checkout.orderId,
        customer_id: started.checkout.customerId,
        recurring: started.checkout.recurring,
        form: started.checkout.form ?? null,
        ...sessionOf(started.checkout),
        amount: n(pay.amount_total),
        currency: pay.currency,
        subscription_id: sub.reference,
        plan: sub.plan_key,
        interval: sub.billing_interval,
        name: CHECKOUT_NAME,
        description: `${PLANS[sub.plan_key].name} plan renewal`,
        prefill: payer,
        notes: { subscription: sub.reference, payment: pay.id },
      },
    };
  }

  /** A new renewal attempt of the current period as an approval (after the automatic attempts failed). */
  private async renewNow(sub: SubscriptionRow): Promise<void> {
    const profile = sub.tenant_id ? await this.profile(sub.tenant_id) : null;
    const price = (await this.prices.renewalPrice(sub, sub.current_period_end!)) ?? n(sub.price);
    // an approval is a new checkout: charged as domestic unless the saved card is known to be foreign (GST rule)
    const mandate = await this.mandate(sub.mandate_id);
    const amounts = this.amounts(
      price,
      { country: profile?.country ?? null, stateCode: profile?.state_code ?? null },
      { currency: sub.currency, international: mandate?.international ?? null },
    );
    const start = sub.current_period_end!;
    await this.identity.tx(async (itx) => {
      const attempts = await itx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.billing_payment where subscription_id = ${sub.id}::uuid and period_start = ${start}`;
      await itx.$executeRaw`
        insert into identity.billing_payment
          (id, subscription_id, tenant_id, provider_id, provider_kind, kind, attempt, period_start, period_end, currency,
           amount_taxable, amount_tax, amount_total, status, charge_at, billing_country)
        values (${uuidv7()}::uuid, ${sub.id}::uuid, ${sub.tenant_id}::uuid, ${sub.provider_id}::uuid, ${sub.provider_kind},
                'renewal', ${(attempts[0]?.n ?? 0) + 1}, ${start}, ${addInterval(start, sub.billing_interval)}, ${sub.currency},
                ${amounts.taxable}, ${amounts.tax}, ${amounts.total}, 'requires_approval', ${start}, ${profile?.country ?? null})
        on conflict do nothing`;
    });
  }

  // --------------------------------------------------------------------------------- the plan page

  /** The card subscription block of `GET /v1/plan` (Administrators), or null when the plan is not paid by card. */
  async view(tenantId: string) {
    const sub = await this.current(tenantId);
    if (!sub) return null;
    const mandate = await this.mandate(sub.mandate_id);
    const open = sub.current_period_end
      ? await this.payment(
          Prisma.sql`subscription_id = ${sub.id}::uuid and period_start = ${sub.current_period_end} and status in ('created','pending','requires_approval')`,
        )
      : null;
    const ended = ['cancelled', 'lapsed', 'replaced', 'abandoned'].includes(sub.status);
    const paymentState: 'paid' | 'payment_failed' | 'cancelled' | 'approval_required' | 'pending' =
      ended
        ? 'cancelled'
        : sub.status === 'pending_approval' || open?.status === 'requires_approval'
          ? 'approval_required'
          : sub.status === 'past_due' || sub.status === 'grace'
            ? 'payment_failed'
            : open?.status === 'pending'
              ? 'pending'
              : 'paid';
    const renews = !ended && !sub.cancel_at_period_end;
    // "Approve your renewal" pays through the subscription's own provider: its methods (0.7.1); ED-88: or another one
    // offered for its currency and country (`payment_providers`, the subscription's own first)
    const provider = ended
      ? null
      : await this.registry.byId(sub.provider_id, sub.provider_kind).catch(() => null);
    // ED-89: a Merchant of Record's subscription: renewed and retried by it (nothing to approve here); after a failed
    // renewal, its page where the customer updates the payment method (a temporary link, asked each time)
    const external = sub.billed_externally;
    const offered = ended || external ? [] : await this.renewalProviders(sub).catch(() => []);
    const updatePaymentUrl =
      external &&
      !ended &&
      (sub.status === 'past_due' || sub.status === 'grace') &&
      provider?.adapter.externalBilling &&
      mandate?.provider_token_id
        ? await provider.adapter.externalBilling
            .fetchSubscription(mandate.provider_token_id)
            .then((s) => s.updatePaymentUrl)
            .catch(() => null)
        : null;
    return {
      provider: sub.provider_kind,
      subscription_id: sub.reference,
      status: sub.status,
      plan: sub.plan_key,
      interval: sub.billing_interval,
      payment_state: paymentState === 'pending' ? ('paid' as const) : paymentState,
      current_period_start: sub.current_period_start?.toISOString() ?? null,
      current_period_end: isoDay(sub.current_period_end),
      renews_on: renews ? isoDay(sub.current_period_end) : null,
      cancel_at_period_end: sub.cancel_at_period_end,
      update_payment_url: updatePaymentUrl,
      // ED-89: who bills the subscription: `null` us (our GST invoice), else the Merchant of Record (its invoice)
      merchant_of_record: isMerchantOfRecord(sub.provider_kind) ? sub.provider_kind : null,
      // ED-99: who renews and retries it: `null` our renewal job, else the provider (Paddle, Stripe)
      renewed_by: external ? sub.provider_kind : null,
      approval_required:
        !external && (paymentState === 'approval_required' || paymentState === 'payment_failed'),
      renewal_in_progress: open?.status === 'pending',
      next_charge_on: renews && sub.next_charge_at ? isoDay(sub.next_charge_at) : null,
      grace_ends_on: isoDay(sub.grace_ends_at),
      renewal_amount: open ? n(open.amount_total) : null,
      currency: sub.currency,
      payment_method:
        mandate && mandate.status === 'active' ? (mandate.label ?? mandate.method) : null,
      payment_methods: external ? [] : mandateMethodsOf(provider?.adapter, sub.currency),
      payment_providers: offered.map((p) => providerOption(p, sub.currency)),
      renewal_debit: await this.renewalDebit(sub),
      // 0.8.3: the saved card was issued in India and the plan is not in INR: it is not renewed automatically
      location_action:
        !ended && mandate?.international === false && sub.currency !== 'INR'
          ? ('card_issued_in_india' as const)
          : null,
    };
  }

  /**
   * AUDIT B.102: what happened to the renewal debit that was under way when the customer cancelled (`renewal_debit`):
   * `stopped` at the provider (nothing is debited), `refund_when_debited` (it could no longer be stopped: it is refunded
   * in full when it comes, the plan still ends at the period end), `refunded` (it came and was refunded); null otherwise.
   */
  private async renewalDebit(
    sub: SubscriptionRow,
  ): Promise<'stopped' | 'refund_when_debited' | 'refunded' | null> {
    if (!sub.cancel_at_period_end || !sub.current_period_end) return null;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<{ status: string; failure_reason: string | null; refunded_amount: bigint }>
        >`
          select status, failure_reason, refunded_amount from identity.billing_payment
           where subscription_id = ${sub.id}::uuid and kind = 'renewal' and period_start = ${sub.current_period_end}
             and requested_at is not null
           order by created_at desc limit 1`,
    );
    const p = rows[0];
    if (!p) return null;
    if (p.status === 'pending' && p.failure_reason === DEBIT_AFTER_CANCEL)
      return 'refund_when_debited';
    if (p.status === 'cancelled' && p.failure_reason === STOPPED_BY_CANCEL) return 'stopped';
    if (p.status === 'paid' && n(p.refunded_amount) > 0) return 'refunded';
    return null;
  }

  /**
   * The providers "Approve your renewal" and "Pay now" offer (ED-88): the subscription's own provider first (it holds
   * the saved payment method; disabled or not, as in 0.7.x), then the others the availability list offers for its
   * currency and the organisation's paying country.
   */
  async renewalProviders(sub: SubscriptionRow): Promise<ResolvedProvider[]> {
    const own = await this.registry.byId(sub.provider_id, sub.provider_kind).catch(() => null);
    const profile = sub.tenant_id ? await this.profile(sub.tenant_id) : null;
    const country = profile?.country ?? this.config.BILLING_DEFAULT_COUNTRY;
    const others = await this.registry.eligible(sub.currency, country).catch(() => []);
    const out = own ? [own] : [];
    for (const p of others) {
      if (!out.some((o) => (o.id ?? null) === (p.id ?? null) && o.kind === p.kind)) out.push(p);
    }
    return out;
  }

  // ------------------------------------------------------------------------------- price changes

  /**
   * The 30-day notice of a price increase (ED-88, plan decision 37), called by the console after the change committed:
   * the notices of that plan, period and currency are written and mailed now (`syncPriceNotices`). Answers how many
   * live subscriptions have a notice of the change and how many were mailed by this call.
   */
  async noticePriceIncrease(change: {
    plan: CardPlanKey;
    interval: BillingInterval;
    currency: string;
    from: number;
    to: number;
    existingFrom: Date;
  }): Promise<{ subscriptions: number; mailed: number }> {
    return this.syncPriceNotices(new Date(), {
      price: { plan: change.plan, interval: change.interval, currency: change.currency },
    });
  }

  /**
   * AUDIT B.159 (H3): the notices of price increases, per subscription (`identity.price_notice`, migration 1121). The
   * Terms promise a higher price reaches an existing subscription only for renewals starting 30 days or more after we
   * e-mailed the customer; before, the notices were mailed once after the change (nothing recorded, nothing retried, at
   * most 10,000) and the higher price applied 30 days after the change regardless. Now:
   *  1. every live subscription (not cancelled at its period end) bought before an increase under way gets ONE notice
   *     row of it (idempotent);
   *  2. the unsent notices of the increase in force (not superseded by a newer change, still an increase) are mailed,
   *     page by page with no cap; each is marked tried first (`last_attempt_at`; tried again after an hour), and once
   *     mailed gets `sent_at` and `effective_from` = 30 days after the mail (never before the change's own
   *     `existing_from`), the day the mail names;
   *  3. a renewal pays at most the old price while its notice is unsent or younger (`PriceList.renewalPrice`).
   * Run by the hourly renewals job and by the console's price change (`price` limits it to that list entry; `only` to
   * these subscriptions, the tests). Answers the live subscriptions with a notice of the increases looked at and how
   * many were mailed now.
   */
  async syncPriceNotices(
    now: Date = new Date(),
    opts: {
      only?: string[];
      price?: { plan: CardPlanKey; interval: BillingInterval; currency: string };
    } = {},
  ): Promise<{ subscriptions: number; mailed: number }> {
    const scope = opts.only ? Prisma.sql` and s.id = any(${opts.only}::uuid[])` : Prisma.empty;
    const which = opts.price
      ? Prisma.sql` and p.plan_key = ${opts.price.plan} and p.billing_interval = ${opts.price.interval}
                    and p.currency = ${opts.price.currency}`
      : Prisma.empty;
    const live = Prisma.sql`s.status in ('active','pending_approval','past_due','grace') and s.cancel_at_period_end = false`;
    // 1. the missing notices
    await this.identity.tx(
      (itx) => itx.$executeRaw`
        insert into identity.price_notice
          (subscription_id, change_at, tenant_id, plan_key, billing_interval, currency, from_amount, to_amount,
           existing_from)
        select s.id, p.notice_at, s.tenant_id, p.plan_key, p.billing_interval, p.currency, p.previous_amount, p.amount,
               p.existing_from
          from identity.plan_price p
          join identity.plan_subscription s
            on s.plan_key = p.plan_key and s.billing_interval = p.billing_interval and s.currency = p.currency
         where p.previous_amount is not null and p.notice_at is not null and p.existing_from is not null
           and p.amount > p.previous_amount and s.created_at < p.notice_at and ${live} ${which} ${scope}
        on conflict (subscription_id, change_at) do nothing`,
    );
    // the notices of the increases in force: still an increase, not superseded by a newer change
    const inForce = Prisma.sql`
      from identity.price_notice n
      join identity.plan_price p
        on p.plan_key = n.plan_key and p.billing_interval = n.billing_interval and p.currency = n.currency
      join identity.plan_subscription s on s.id = n.subscription_id
     where p.notice_at = n.change_at and p.amount > n.from_amount and ${live} ${which} ${scope}`;
    // 2. the unsent ones, page by page (each marked tried first, so a page never comes back in this run)
    const retryBefore = new Date(now.getTime() - 3_600_000);
    const noticeMs = PRICE_NOTICE_DAYS * DAY_MS;
    let mailed = 0;
    for (;;) {
      const page = await this.identity.tx(
        (itx) => itx.$queryRaw<
          Array<{
            subscription_id: string;
            change_at: Date;
            from_amount: bigint;
            to_amount: bigint;
            existing_from: Date;
          }>
        >`
          update identity.price_notice t
             set last_attempt_at = ${now}, attempts = t.attempts + 1
           where (t.subscription_id, t.change_at) in (
                   select n.subscription_id, n.change_at ${inForce}
                      and n.sent_at is null and (n.last_attempt_at is null or n.last_attempt_at < ${retryBefore})
                    order by n.created_at limit 200 for update of n skip locked)
          returning t.subscription_id::text as subscription_id, t.change_at, t.from_amount, t.to_amount,
                    t.existing_from`,
      );
      if (page.length === 0) break;
      const subs = await this.identity.tx(
        (itx) => itx.$queryRaw<SubscriptionRow[]>`
          select ${SUB_COLUMNS} from identity.plan_subscription
           where id = any(${page.map((r) => r.subscription_id)}::uuid[])`,
      );
      for (const nt of page) {
        const sub = subs.find((x) => x.id === nt.subscription_id);
        if (!sub) continue;
        // the day the new price applies from: 30 days after this mail, never before the change's own day
        const effective = new Date(Math.max(nt.existing_from.getTime(), now.getTime() + noticeMs));
        const plan = PLANS[sub.plan_key].name;
        // ED-87: in the organisation's language, the amounts and the day in its regional format
        const sent = await this.mailPayer(sub, (t, f) => ({
          title: t('billing.price-increase.title', { plan, day: f.day(effective) }),
          body: t(
            sub.billing_interval === 'monthly'
              ? 'billing.price-increase.body.monthly'
              : 'billing.price-increase.body.yearly',
            {
              plan,
              from: f.money(Number(nt.from_amount), sub.currency),
              to: f.money(Number(nt.to_amount), sub.currency),
              day: f.day(effective),
            },
          ),
          ctaLabel: t('billing.cta.plan'),
        })).catch(() => false);
        if (!sent) continue;
        mailed++;
        await this.identity.tx(
          (itx) => itx.$executeRaw`
            update identity.price_notice set sent_at = ${now}, effective_from = ${effective}
             where subscription_id = ${nt.subscription_id}::uuid and change_at = ${nt.change_at}
               and sent_at is null`,
        );
      }
    }
    const counted = await this.identity.tx(
      (itx) => itx.$queryRaw<Array<{ n: number }>>`select count(*)::int as n ${inForce}`,
    );
    return { subscriptions: counted[0]?.n ?? 0, mailed };
  }
}

/** The plan row of a card plan paid through the engine (activation, renewal, recovery); on the sign-in pool. */
export async function writeEnginePlan(
  itx: IdentityTx,
  tenantId: string,
  plan: CardPlanKey,
  reference: string,
  provider: ProviderKind,
  by: string,
  now: Date = new Date(),
): Promise<void> {
  const today = now.toISOString().slice(0, 10);
  await itx.$executeRaw`
    insert into identity.tenant_plan
      (tenant_id, plan_key, payment, asset_limit, user_limit, addons, contract_start, contract_end, grace_days,
       provider, provider_ref, reminders_sent, lapse_recorded_at, updated_at, updated_by)
    values (${tenantId}::uuid, ${plan}, 'card', null, null, '{}', ${today}::date, null, null, ${provider}, ${reference},
            '{}', null, now(), ${by.slice(0, 320)})
    on conflict (tenant_id) do update
      set plan_key = excluded.plan_key, payment = 'card',
          asset_limit = case when identity.tenant_plan.provider_ref = excluded.provider_ref then identity.tenant_plan.asset_limit else null end,
          user_limit = case when identity.tenant_plan.provider_ref = excluded.provider_ref then identity.tenant_plan.user_limit else null end,
          addons = case when identity.tenant_plan.provider_ref = excluded.provider_ref then identity.tenant_plan.addons else '{}' end,
          contract_start = case when identity.tenant_plan.provider_ref = excluded.provider_ref then identity.tenant_plan.contract_start else excluded.contract_start end,
          contract_end = null, grace_days = null, provider = excluded.provider, provider_ref = excluded.provider_ref,
          reminders_sent = '{}', lapse_recorded_at = null, updated_at = now(), updated_by = excluded.updated_by`;
}
