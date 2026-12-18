import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, paymentMode } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import {
  acceptedCurrencies,
  isAbroadOnly,
  isMerchantOfRecord,
  methodsForCurrency,
  type PaymentProviderAdapter,
  type ProviderKind,
} from './adapters/adapter.js';
import { CashfreeAdapter } from './adapters/cashfree.js';
import { FakeAdapter } from './adapters/fake.js';
import { PaddleAdapter } from './adapters/paddle.js';
import { PayuAdapter } from './adapters/payu.js';
import { RazorpayAdapter } from './adapters/razorpay.js';
import { StripeAdapter } from './adapters/stripe.js';

/** The EnvelopeSecretBox context of a provider's secrets: bound to the provider's id (ED-85). */
export const providerSecretContext = (providerId: string) => `payment-provider:${providerId}`;

export async function sealSecrets(
  box: SecretBox,
  providerId: string,
  secrets: Record<string, string>,
): Promise<Uint8Array> {
  return box.encrypt(
    new Uint8Array(Buffer.from(JSON.stringify(secrets), 'utf8')),
    providerSecretContext(providerId),
  );
}

export async function openSecrets(
  box: SecretBox,
  providerId: string,
  ciphertext: Uint8Array,
): Promise<Record<string, string>> {
  const plain = await box.decrypt(ciphertext, providerSecretContext(providerId));
  return JSON.parse(Buffer.from(plain).toString('utf8')) as Record<string, string>;
}

/** A provider row as the runtime reads it. */
export interface ProviderRow {
  id: string;
  kind: ProviderKind;
  label: string;
  mode: 'test' | 'live';
  status: 'enabled' | 'disabled';
  key_id: string | null;
  secret_ciphertext: Uint8Array | null;
  settings: Record<string, unknown>;
  updated_at: Date;
  removed_at: Date | null;
}

/** The provider a payment goes through: a row of the console, or the built-in fake (`id` null). */
export interface ResolvedProvider {
  id: string | null;
  kind: ProviderKind;
  label: string;
  adapter: PaymentProviderAdapter;
  /**
   * 0.8.2: the currencies a NEW checkout may go through it in (the operator's "Currencies accepted" the kind can
   * take, `acceptedCurrencies`); `any`: the built-in fake. Renewals of a subscription already on it never ask.
   */
  currencies: readonly string[] | 'any';
}

/**
 * Whether a new checkout in `currency` may go through this provider (0.8.2): the currency is one it accepts, and
 * outside INR one of its first-payment methods is left (UPI AutoPay is INR only: a provider restricted to UPI takes
 * no other currency). Pure, for the unit tests.
 */
export function takesCurrency(
  p: Pick<ResolvedProvider, 'currencies' | 'adapter'>,
  currency: string,
): boolean {
  if (p.currencies !== 'any' && !p.currencies.includes(currency)) return false;
  const methods = p.adapter.mandateMethods ? p.adapter.mandateMethods() : [];
  return methods.length === 0 || methodsForCurrency(methods, currency).length > 0;
}

const BUILTIN_FAKE_LABEL = 'Built-in test provider';

/**
 * The payment providers at run time (ED-85): reads the operator's providers and routing rules on the sign-in pool
 * (`app_identity` may only SELECT them), decrypts a provider's secrets with the secret box when an adapter is needed
 * (kept per provider and version in memory, never logged), and lists the providers a new checkout may go through
 * (`eligible`, ED-88: the customer chooses among them, the first preselected); nothing = the built-in fake outside
 * production (`PAYMENT_PROVIDER=fake` or unset), else no checkout.
 * Existing subscriptions are charged by THEIR provider, enabled or disabled (a disabled provider takes no new
 * checkout); only a removed provider cannot charge (removal is refused while anything uses it).
 */
@Injectable()
export class ProviderRegistry {
  private readonly logger = new Logger(ProviderRegistry.name);
  private readonly adapters = new Map<
    string,
    { version: number; adapter: PaymentProviderAdapter }
  >();
  private fake: FakeAdapter | null = null;

  constructor(
    private readonly identity: IdentityDb,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  get mode() {
    return paymentMode(this.config);
  }

  private builtinFake(): ResolvedProvider {
    this.fake ??= new FakeAdapter(null, this.config.BILLING_AFA_LIMIT_MINOR);
    return {
      id: null,
      kind: 'fake',
      label: BUILTIN_FAKE_LABEL,
      adapter: this.fake,
      currencies: 'any',
    };
  }

  private async rows(): Promise<ProviderRow[]> {
    return this.identity.tx(
      (itx) =>
        itx.$queryRaw<ProviderRow[]>`
          select id::text as id, kind, label, mode, status, key_id, secret_ciphertext, settings, updated_at, removed_at
            from identity.payment_provider where removed_at is null order by created_at`,
    );
  }

  /**
   * The providers a new checkout in `currency` (and the customer's `country`) may go through, in the order offered
   * (ED-88, the availability list): every enabled provider of a rule whose currency and country match, in the rules'
   * order, each once, that can take the currency (0.8.2, `takesCurrency`: its "Currencies accepted", and outside INR a
   * card); no rule at all = every enabled provider, oldest first; nothing = the built-in fake outside
   * production (`PAYMENT_PROVIDER=fake` or unset), else none. The first is the one preselected (0.7.x's "first
   * match", so the operator's preferred provider stays the default).
   */
  async eligible(currency: string, country: string): Promise<ResolvedProvider[]> {
    if (this.mode === 'none') return [];
    const rows = await this.rows();
    const enabled = new Map(
      rows.filter((r) => r.status === 'enabled' && this.allowedKind(r.kind)).map((r) => [r.id, r]),
    );
    const rules = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<{ provider_id: string; currency: string | null; country: string | null }>
        >`
          select provider_id::text as provider_id, currency, country from identity.payment_route order by position`,
    );
    const ordered: ProviderRow[] = [];
    if (rules.length > 0) {
      for (const r of rules) {
        if (r.currency && r.currency !== currency) continue;
        if (r.country && r.country !== country) continue;
        const p = enabled.get(r.provider_id);
        if (p && !ordered.includes(p)) ordered.push(p);
      }
    } else {
      ordered.push(...enabled.values());
    }
    const out: ResolvedProvider[] = [];
    for (const row of ordered) {
      // 0.8.2: a provider that cannot take the currency (its "Currencies accepted", or only UPI outside INR) is skipped
      if (!acceptedCurrencies(row.kind, row.settings).includes(currency)) continue;
      const resolved = await this.resolve(row);
      if (resolved && takesCurrency(resolved, currency)) out.push(resolved);
    }
    if (out.length === 0 && this.mode === 'console+fake') return [this.builtinFake()];
    return preferMerchantOfRecord(out, country);
  }

  /** The provider preselected for a new checkout in `currency` and `country` (the first offered), or null: none. */
  async route(currency: string, country: string): Promise<ResolvedProvider | null> {
    return (await this.eligible(currency, country))[0] ?? null;
  }

  /** Whether a checkout could start at all (some provider routes INR, or the fake). */
  async available(): Promise<boolean> {
    if (this.mode === 'none') return false;
    if (this.mode === 'console+fake') return true;
    return (await this.route('INR', this.config.BILLING_DEFAULT_COUNTRY)) !== null;
  }

  /** The provider of an existing subscription, mandate or payment (enabled or disabled; null when removed). */
  async byId(id: string | null, kind: ProviderKind): Promise<ResolvedProvider | null> {
    if (id === null)
      return kind === 'fake' && this.mode !== 'none' && this.config.NODE_ENV !== 'production'
        ? this.builtinFake()
        : null;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<ProviderRow[]>`
          select id::text as id, kind, label, mode, status, key_id, secret_ciphertext, settings, updated_at, removed_at
            from identity.payment_provider where id = ${id}::uuid`,
    );
    const row = rows[0];
    if (!row || row.removed_at) return null;
    return this.resolve(row);
  }

  private allowedKind(kind: ProviderKind): boolean {
    if (kind === 'fake') return this.config.NODE_ENV !== 'production';
    return (
      kind === 'razorpay' ||
      kind === 'cashfree' ||
      kind === 'payu' ||
      kind === 'paddle' ||
      kind === 'stripe'
    );
  }

  private async resolve(row: ProviderRow): Promise<ResolvedProvider | null> {
    if (!this.allowedKind(row.kind) || !row.secret_ciphertext) return null;
    const version = row.updated_at.getTime();
    const cached = this.adapters.get(row.id);
    const currencies = acceptedCurrencies(row.kind, row.settings);
    if (cached && cached.version === version) {
      return { id: row.id, kind: row.kind, label: row.label, adapter: cached.adapter, currencies };
    }
    const secrets = await openSecrets(this.box, row.id, row.secret_ciphertext);
    const adapter = buildAdapter(
      row.kind,
      row.key_id,
      secrets,
      row.settings,
      this.config,
      row.mode,
    );
    if (!adapter) return null;
    this.adapters.set(row.id, { version, adapter });
    return { id: row.id, kind: row.kind, label: row.label, adapter, currencies };
  }
}

/**
 * ED-89: for a paying country outside India, the Merchant of Record (Paddle) is offered FIRST (preselected): outside
 * India it sells, charges the local tax and invoices (INTERNATIONAL-PLAN 2.4); the others keep the operator's order.
 * In India it is never offered (its currencies exclude INR, and a customer in India is refused at its checkout).
 * ED-99 (founder decision 2026-12-18): Stripe neither: it is for customers outside India only (whatever the rules).
 * Pure, for the unit tests.
 */
export function preferMerchantOfRecord<T extends { kind: ProviderKind }>(
  offered: T[],
  country: string,
): T[] {
  if (country === 'IN') return offered.filter((p) => !isAbroadOnly(p.kind));
  const mor = offered.filter((p) => isMerchantOfRecord(p.kind));
  return mor.length === 0
    ? offered
    : [...mor, ...offered.filter((p) => !isMerchantOfRecord(p.kind))];
}

/** An adapter for a provider kind and its decrypted credentials (also used by the operator's connection test). */
export function buildAdapter(
  kind: ProviderKind,
  keyId: string | null,
  secrets: Record<string, string>,
  settings: Record<string, unknown>,
  config: AppConfig,
  /** The provider account's mode (Cashfree: sandbox or production; PayU: test.payu.in or secure.payu.in). */
  mode: 'test' | 'live' = 'test',
): PaymentProviderAdapter | null {
  switch (kind) {
    case 'razorpay':
      if (!keyId || !secrets.key_secret || !secrets.webhook_secret) return null;
      return new RazorpayAdapter({
        keyId,
        keySecret: secrets.key_secret,
        webhookSecret: secrets.webhook_secret,
        baseUrl: config.RAZORPAY_API_BASE_URL,
        timeoutMs: config.OUTBOUND_TIMEOUT_MS,
        outboundAllowlist: config.OUTBOUND_PRIVATE_ALLOWLIST,
        inrAutoDebitLimit: config.BILLING_AFA_LIMIT_MINOR,
        method: settings.method === 'card' || settings.method === 'upi' ? settings.method : null,
        ...(config.NODE_ENV === 'test' ? { retryDelayMs: 0 } : {}),
      });
    case 'cashfree':
      if (!keyId || !secrets.secret_key) return null;
      return new CashfreeAdapter({
        appId: keyId,
        secretKey: secrets.secret_key,
        mode,
        baseUrl: config.CASHFREE_API_BASE_URL,
        timeoutMs: config.OUTBOUND_TIMEOUT_MS,
        outboundAllowlist: config.OUTBOUND_PRIVATE_ALLOWLIST,
        inrAutoDebitLimit: config.BILLING_AFA_LIMIT_MINOR,
        method: settings.method === 'card' || settings.method === 'upi' ? settings.method : null,
        ...(config.NODE_ENV === 'test' ? { retryDelayMs: 0 } : {}),
      });
    case 'payu':
      if (!keyId || !secrets.salt) return null;
      return new PayuAdapter({
        merchantKey: keyId,
        salt: secrets.salt,
        mode,
        baseUrl: config.PAYU_BASE_URL,
        returnUrl: (paymentId) =>
          `${(config.API_PUBLIC_URL ?? config.WEB_BASE_URL).replace(/\/+$/, '')}/v1/billing/checkout-return/${paymentId}`,
        timeoutMs: config.OUTBOUND_TIMEOUT_MS,
        outboundAllowlist: config.OUTBOUND_PRIVATE_ALLOWLIST,
        inrAutoDebitLimit: config.BILLING_AFA_LIMIT_MINOR,
        method: settings.method === 'card' || settings.method === 'upi' ? settings.method : null,
        ...(config.NODE_ENV === 'test' ? { retryDelayMs: 0 } : {}),
      });
    case 'paddle': {
      // ED-89: the client-side token is the public key id; the API key and the notification secret are the secrets
      if (!keyId || !secrets.api_key || !secrets.webhook_secret) return null;
      const ids = (settings.product_ids ?? null) as Record<string, unknown> | null;
      return new PaddleAdapter({
        apiKey: secrets.api_key,
        clientToken: keyId,
        webhookSecret: secrets.webhook_secret,
        mode,
        baseUrl: config.PADDLE_API_BASE_URL,
        timeoutMs: config.OUTBOUND_TIMEOUT_MS,
        outboundAllowlist: config.OUTBOUND_PRIVATE_ALLOWLIST,
        productIds: {
          ...(typeof ids?.starter === 'string' ? { starter: ids.starter } : {}),
          ...(typeof ids?.pro === 'string' ? { pro: ids.pro } : {}),
        },
        taxCategory: typeof settings.tax_category === 'string' ? settings.tax_category : null,
        ...(config.NODE_ENV === 'test' ? { retryDelayMs: 0 } : {}),
      });
    }
    case 'stripe': {
      // ED-99: the publishable key is the public key id; the secret key and the webhook signing secret are the secrets
      if (!keyId || !secrets.secret_key || !secrets.webhook_secret) return null;
      const ids = (settings.product_ids ?? null) as Record<string, unknown> | null;
      const web = config.WEB_BASE_URL.replace(/\/+$/, '');
      return new StripeAdapter({
        secretKey: secrets.secret_key,
        publishableKey: keyId,
        webhookSecret: secrets.webhook_secret,
        mode,
        baseUrl: config.STRIPE_API_BASE_URL,
        timeoutMs: config.OUTBOUND_TIMEOUT_MS,
        outboundAllowlist: config.OUTBOUND_PRIVATE_ALLOWLIST,
        productIds: {
          ...(typeof ids?.starter === 'string' ? { starter: ids.starter } : {}),
          ...(typeof ids?.pro === 'string' ? { pro: ids.pro } : {}),
        },
        stripeTax: settings.stripe_tax === true,
        // back to the page that confirms the payment with the session (the plan page, or the sign-up's return page)
        returnUrl: (paymentId, owner, result) =>
          `${web}${owner === 'tenant' ? '/settings/plan/' : '/signup/payment-return/'}?checkout=${encodeURIComponent(paymentId)}&provider=stripe&result=${result}`,
        ...(config.NODE_ENV === 'test' ? { retryDelayMs: 0 } : {}),
      });
    }
    case 'fake':
      return config.NODE_ENV === 'production'
        ? null
        : new FakeAdapter(secrets.webhook_secret ?? null, config.BILLING_AFA_LIMIT_MINOR);
    default:
      return null;
  }
}
