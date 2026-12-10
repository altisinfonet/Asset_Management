import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../config/env.js';
import { PLANS, type CardPlanKey } from '../../control-plane/index.js';
import { readSecret } from '../../crypto/index.js';
import type { IdentityDb } from '../../identity/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import { OutboundPolicy } from '../../outbound/index.js';
import {
  type BillingInterval,
  type CheckoutInput,
  type CheckoutResult,
  NO_PRICES,
  type PaymentProvider,
  type PlanPrice,
  type PlanPrices,
  pricesNotSet,
} from '../payment-provider.js';
import { providerProblem, RazorpayApi, type RazorpayPlan, RazorpayError } from './razorpay-api.js';

/** The product name Razorpay Checkout shows. */
export const CHECKOUT_NAME = 'Asset Tracker';

/** Billing cycles a subscription runs for (Razorpay needs a count): 10 years either way; then it completes. */
export const TOTAL_COUNT: Record<BillingInterval, number> = { monthly: 120, yearly: 10 };

const PRICE_CACHE_MS = 10 * 60_000;

/** The configured Razorpay plan id of a card plan and interval (`RAZORPAY_PLAN_<PLAN>_<INTERVAL>`), or null. */
export function configuredPlanId(
  config: AppConfig,
  plan: CardPlanKey,
  interval: BillingInterval,
): string | null {
  const key = `RAZORPAY_PLAN_${plan.toUpperCase()}_${interval.toUpperCase()}` as
    | 'RAZORPAY_PLAN_STARTER_MONTHLY'
    | 'RAZORPAY_PLAN_STARTER_YEARLY'
    | 'RAZORPAY_PLAN_PRO_MONTHLY'
    | 'RAZORPAY_PLAN_PRO_YEARLY';
  return config[key] ?? null;
}

/** Which card plan and interval a Razorpay plan id is configured for (null: not one of ours). */
export function planOfProviderPlan(
  config: AppConfig,
  providerPlanId: string,
): { plan: CardPlanKey; interval: BillingInterval } | null {
  for (const plan of ['starter', 'pro'] as const)
    for (const interval of ['monthly', 'yearly'] as const)
      if (configuredPlanId(config, plan, interval) === providerPlanId) return { plan, interval };
  return null;
}

/**
 * Whether a Razorpay plan is what the configuration says it is (ED-79 "amount and plan verification"): billed every
 * one month or one year as configured, in INR, with a positive amount. A plan id pasted into the wrong setting (a
 * yearly plan as the monthly one, a plan in another currency) is refused rather than sold.
 */
export function planMatches(p: RazorpayPlan, interval: BillingInterval): boolean {
  return (
    p.period === interval &&
    p.interval === 1 &&
    p.item?.currency === 'INR' &&
    Number.isInteger(p.item?.amount) &&
    p.item.amount > 0
  );
}

/** The key secret and webhook secret of the configuration (`NAME` or `NAME_FILE`); never logged. */
export function razorpaySecrets(config: AppConfig): { keySecret: string; webhookSecret: string } {
  const env = {
    RAZORPAY_KEY_SECRET: config.RAZORPAY_KEY_SECRET,
    RAZORPAY_KEY_SECRET_FILE: config.RAZORPAY_KEY_SECRET_FILE,
    RAZORPAY_WEBHOOK_SECRET: config.RAZORPAY_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET_FILE: config.RAZORPAY_WEBHOOK_SECRET_FILE,
  };
  const keySecret = readSecret('RAZORPAY_KEY_SECRET', env);
  const webhookSecret = readSecret('RAZORPAY_WEBHOOK_SECRET', env);
  if (!keySecret || !webhookSecret) {
    // names only, never a value
    throw new Error(
      'RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET (or their _FILE forms) are required',
    );
  }
  return { keySecret, webhookSecret };
}

/**
 * Razorpay behind the payment provider seam (M6-BILL-01, plan decision 33, ED-79). A checkout creates a Razorpay
 * SUBSCRIPTION on the configured plan of the card plan and interval (prices come only from Razorpay plans made from the
 * founder's amounts, F-23; none configured = "Prices are not set yet") and records it in
 * `identity.billing_subscription` with the organisation or sign-up it is for, BEFORE the browser sees its id: every
 * later verification looks the subscription up in that table, so the browser's word (or a payment's notes) never
 * decides whose plan it is. The answer is what Razorpay Checkout needs (the public key id only).
 */
export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;
  readonly available = true;
  readonly placeholder = false;
  readonly api: RazorpayApi;
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
  private readonly logger = new Logger('RazorpayPaymentProvider');
  private priceCache: { at: number; prices: PlanPrices } | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly identity: IdentityDb,
    api?: RazorpayApi,
  ) {
    const { keySecret, webhookSecret } = razorpaySecrets(config);
    this.keyId = config.RAZORPAY_KEY_ID!;
    this.keySecret = keySecret;
    this.webhookSecret = webhookSecret;
    this.api =
      api ??
      new RazorpayApi({
        baseUrl: config.RAZORPAY_API_BASE_URL,
        keyId: this.keyId,
        keySecret,
        policy: new OutboundPolicy(config.OUTBOUND_PRIVATE_ALLOWLIST),
        timeoutMs: Math.min(config.OUTBOUND_TIMEOUT_MS, 15_000),
      });
  }

  planId(plan: CardPlanKey, interval: BillingInterval): string | null {
    return configuredPlanId(this.config, plan, interval);
  }

  /**
   * The price of each configured plan, read from Razorpay (kept 10 minutes per instance). A plan whose Razorpay plan
   * does not match its setting (period, INR) or cannot be read has no price (`null`).
   */
  async prices(): Promise<PlanPrices> {
    if (this.priceCache && Date.now() - this.priceCache.at < PRICE_CACHE_MS) {
      return this.priceCache.prices;
    }
    const prices: PlanPrices = structuredClone(NO_PRICES);
    let complete = true;
    for (const plan of ['starter', 'pro'] as const) {
      for (const interval of ['monthly', 'yearly'] as const) {
        const id = this.planId(plan, interval);
        if (!id) continue;
        try {
          prices[plan][interval] = await this.verifiedPrice(id, interval);
        } catch (err) {
          complete = false;
          this.logger.warn(
            `price of ${plan} ${interval} not read: ${err instanceof RazorpayError ? err.status : 'error'}`,
          );
        }
      }
    }
    // a failed read is tried again on the next request instead of being kept for 10 minutes
    if (complete) this.priceCache = { at: Date.now(), prices };
    return prices;
  }

  private async verifiedPrice(
    providerPlanId: string,
    interval: BillingInterval,
  ): Promise<PlanPrice | null> {
    const p = await this.api.fetchPlan(providerPlanId);
    if (!planMatches(p, interval)) {
      this.logger.error(
        `Razorpay plan ${providerPlanId} does not match its setting (${interval}, INR): not sold`,
      );
      return null;
    }
    return { amount: p.item.amount, currency: p.item.currency };
  }

  async checkout(input: CheckoutInput): Promise<CheckoutResult> {
    const providerPlanId = this.planId(input.plan, input.interval);
    if (!providerPlanId) throw pricesNotSet();
    let price: PlanPrice | null;
    try {
      price = await this.verifiedPrice(providerPlanId, input.interval);
    } catch (err) {
      throw providerProblem(err);
    }
    if (!price) throw pricesNotSet();
    const id = uuidv7();
    const notes: Record<string, string> = {
      checkout_id: id,
      plan: input.plan,
      interval: input.interval,
      ...(input.tenantId ? { tenant_id: input.tenantId } : {}),
      ...(input.signupId ? { signup_id: input.signupId } : {}),
    };
    let sub;
    try {
      sub = await this.api.createSubscription({
        planId: providerPlanId,
        totalCount: TOTAL_COUNT[input.interval],
        notes,
      });
    } catch (err) {
      throw providerProblem(err);
    }
    if (sub.plan_id !== providerPlanId) {
      throw providerProblem(new RazorpayError(502, 'the subscription is on another plan'));
    }
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
        insert into identity.billing_subscription
          (id, provider, subscription_id, tenant_id, signup_id, plan_key, billing_interval, provider_plan_id, status,
           short_url, replaces_id, created_by)
        values (${id}::uuid, 'razorpay', ${sub.id}, ${input.tenantId ?? null}::uuid,
                ${input.signupId ?? null}::uuid, ${input.plan}, ${input.interval}, ${providerPlanId},
                ${sub.status === 'created' ? 'created' : sub.status}, ${sub.short_url ?? null},
                ${input.replaces ?? null}::uuid, ${input.createdBy.slice(0, 320)})`,
    );
    return {
      status: 'pending',
      provider: 'razorpay',
      reference: sub.id,
      checkout: {
        provider: 'razorpay',
        key_id: this.keyId,
        subscription_id: sub.id,
        plan: input.plan,
        interval: input.interval,
        name: CHECKOUT_NAME,
        description: `${PLANS[input.plan].name} plan, ${input.interval === 'monthly' ? 'monthly' : 'yearly'}`,
        prefill: { name: input.name ?? null, email: input.email ?? null },
        notes,
      },
    };
  }
}
