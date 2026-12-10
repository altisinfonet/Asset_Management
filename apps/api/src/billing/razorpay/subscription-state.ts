import type { CardPlanKey } from '../../control-plane/index.js';
import type { BillingInterval } from '../payment-provider.js';
import type { RazorpaySubscriptionStatus } from './razorpay-api.js';

/** A row of `identity.billing_subscription` (migration 0560). */
export interface SubscriptionRow {
  id: string;
  subscription_id: string;
  tenant_id: string | null;
  signup_id: string | null;
  plan_key: CardPlanKey;
  billing_interval: BillingInterval;
  provider_plan_id: string;
  status: RazorpaySubscriptionStatus;
  short_url: string | null;
  verified_at: Date | null;
  payment_id: string | null;
  current_start: Date | null;
  current_end: Date | null;
  cancel_at_period_end: boolean;
  payment_failed_at: Date | null;
  replaces_id: string | null;
  last_event_at: Date | null;
  created_by: string | null;
  created_at: Date;
}

/** What the plan row says now (the columns the decision needs). */
export interface PlanRowState {
  plan_key: string;
  payment: string;
  provider: string | null;
  provider_ref: string | null;
  contract_end: Date | null;
  grace_days: number | null;
}

/**
 * What a subscription's state (as Razorpay reports it NOW) does to the organisation's plan row (ED-79):
 *  - `activate`: the plan of the subscription, paid by card, no contract end (a verified payment: the checkout's
 *    signature, or the subscription is `active`); also a recovery after a failed payment (the card was updated and
 *    Razorpay charged it), which clears the grace;
 *  - `grace`: the plan keeps working until `contractEnd` (inclusive) and then for `graceDays`, after which ED-77's
 *    lapse rule gives the Free limits (a renewal payment failed: `pending`; Razorpay gave up: `halted`; the
 *    subscription ended: `cancelled`, `completed`, `expired`);
 *  - `none`: nothing to change, with the reason (for the event log).
 * Only the subscription the plan row points at (`provider_ref`) can move it into grace; an activation by a NEWER
 * verified subscription (Change plan) takes over the row, an older one never does (a late event of a replaced
 * subscription changes nothing). An invoiced plan (set by an operator) is never touched by a card payment. The state
 * applied is the one fetched from Razorpay, not the event's copy, so events that arrive late or out of order apply the
 * current state again (idempotent). Pure, for the unit tests.
 */
export type SubscriptionDecision =
  | { kind: 'activate'; recovered: boolean }
  | { kind: 'grace'; contractEnd: Date; paymentFailed: boolean; firstFailure: boolean }
  | { kind: 'none'; reason: string };

const DAY_MS = 86_400_000;
const utcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export function isPaid(status: RazorpaySubscriptionStatus, verified: boolean): boolean {
  return status === 'active' || (status === 'authenticated' && verified);
}

export function decideSubscription(input: {
  row: Pick<SubscriptionRow, 'subscription_id' | 'tenant_id' | 'plan_key'>;
  status: RazorpaySubscriptionStatus;
  verified: boolean;
  currentEnd: Date | null;
  plan: PlanRowState | null;
  /** A verified subscription of the same organisation created after this one exists. */
  newerVerified: boolean;
  now: Date;
}): SubscriptionDecision {
  const { row, status, plan, now } = input;
  if (!row.tenant_id) return { kind: 'none', reason: 'no_organisation_yet' };
  if (plan?.payment === 'invoiced') return { kind: 'none', reason: 'invoiced_plan' };
  const owns = plan?.provider === 'razorpay' && plan.provider_ref === row.subscription_id;
  if (isPaid(status, input.verified)) {
    if (owns) {
      if (plan.contract_end !== null) return { kind: 'activate', recovered: true };
      if (plan.plan_key !== row.plan_key || plan.payment !== 'card')
        return { kind: 'activate', recovered: false };
      return { kind: 'none', reason: 'unchanged' };
    }
    if (input.newerVerified) return { kind: 'none', reason: 'superseded' };
    return { kind: 'activate', recovered: false };
  }
  if (!owns) return { kind: 'none', reason: 'not_current' };
  const today = utcDay(now);
  if (status === 'pending' || status === 'halted') {
    // already in its grace (a second failure event, a halt after the retries): nothing changes
    if (plan.contract_end !== null) return { kind: 'none', reason: 'in_grace' };
    return { kind: 'grace', contractEnd: today, paymentFailed: true, firstFailure: true };
  }
  if (status === 'cancelled' || status === 'completed' || status === 'expired') {
    // paid until the end of the current period (a cancellation at the period end arrives at that end)
    const paidUntil =
      input.currentEnd && input.currentEnd.getTime() > now.getTime()
        ? utcDay(new Date(input.currentEnd.getTime() - 1))
        : today;
    const end =
      plan.contract_end && plan.contract_end.getTime() < paidUntil.getTime()
        ? plan.contract_end
        : paidUntil;
    if (plan.contract_end && plan.contract_end.getTime() === end.getTime()) {
      return { kind: 'none', reason: 'in_grace' };
    }
    return { kind: 'grace', contractEnd: end, paymentFailed: false, firstFailure: false };
  }
  return { kind: 'none', reason: `status_${status}` };
}

/** The day the grace of a contract end ends (inclusive), as `GET /v1/plan` shows it. */
export function graceEndsOn(contractEnd: Date, graceDays: number): string {
  return new Date(contractEnd.getTime() + graceDays * DAY_MS).toISOString().slice(0, 10);
}

/** Razorpay's status, kept to the values the table accepts. */
export function knownStatus(status: unknown): RazorpaySubscriptionStatus {
  const all: RazorpaySubscriptionStatus[] = [
    'created',
    'authenticated',
    'active',
    'pending',
    'halted',
    'cancelled',
    'completed',
    'expired',
    'paused',
  ];
  return all.includes(status as RazorpaySubscriptionStatus)
    ? (status as RazorpaySubscriptionStatus)
    : 'created';
}

/** Razorpay's unix seconds as a Date (null for none). */
export const fromUnix = (s: number | null | undefined): Date | null =>
  typeof s === 'number' && s > 0 ? new Date(s * 1000) : null;
