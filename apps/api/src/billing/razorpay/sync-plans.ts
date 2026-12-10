import type { CardPlanKey } from '../../control-plane/index.js';
import { PLANS } from '../../control-plane/index.js';
import type { BillingInterval } from '../payment-provider.js';
import type { RazorpayApi } from './razorpay-api.js';

/** One price to create: a card plan and interval, in paise. */
export interface PlanAmount {
  plan: CardPlanKey;
  interval: BillingInterval;
  amount: number;
}

export interface SyncedPlan extends PlanAmount {
  id: string;
  created: boolean;
  setting: string;
}

/** `RAZORPAY_PLAN_STARTER_MONTHLY` etc. */
export const planSetting = (plan: CardPlanKey, interval: BillingInterval) =>
  `RAZORPAY_PLAN_${plan.toUpperCase()}_${interval.toUpperCase()}`;

/**
 * The amounts of `cli billing:razorpay-sync-plans` (ED-79): `--starter-monthly`, `--starter-yearly`, `--pro-monthly`,
 * `--pro-yearly`, each a whole number of PAISE (INR). Prices are a founder decision (F-23): nothing is built in, so at
 * least one amount must be given and every one given must be a positive whole number (no rupee decimals, no
 * currency signs). Pure, for the unit tests; throws with a sentence for the person at the terminal.
 */
export function parsePlanAmounts(values: Record<string, string | undefined>): PlanAmount[] {
  const out: PlanAmount[] = [];
  for (const plan of ['starter', 'pro'] as const) {
    for (const interval of ['monthly', 'yearly'] as const) {
      const raw = values[`${plan}-${interval}`];
      if (raw === undefined) continue;
      if (!/^[1-9][0-9]{0,9}$/.test(raw.trim())) {
        throw new Error(
          `--${plan}-${interval} must be a whole number of paise (for example 49900 for 499.00 INR), got "${raw}"`,
        );
      }
      out.push({ plan, interval, amount: Number(raw.trim()) });
    }
  }
  if (out.length === 0) {
    throw new Error(
      'no amounts given: prices are not decided in the code (F-23). Pass the amounts in paise, e.g. --starter-monthly <paise> --pro-monthly <paise>',
    );
  }
  return out;
}

/**
 * Creates the Razorpay plan of each amount (INR, every one month or one year). A slot whose CONFIGURED plan already
 * has exactly this amount, period and currency is kept (running the command again creates nothing new); otherwise a
 * new plan is created (Razorpay plans cannot be edited: a new price is a new plan, and subscriptions keep the plan
 * they were made on). Returns each plan id with the setting to put it in.
 */
export async function syncRazorpayPlans(
  api: RazorpayApi,
  amounts: PlanAmount[],
  configured: (plan: CardPlanKey, interval: BillingInterval) => string | null,
  opts: { dryRun?: boolean } = {},
): Promise<SyncedPlan[]> {
  const out: SyncedPlan[] = [];
  for (const a of amounts) {
    const setting = planSetting(a.plan, a.interval);
    const existing = configured(a.plan, a.interval);
    if (existing) {
      const p = await api.fetchPlan(existing);
      if (
        p.item?.amount === a.amount &&
        p.item?.currency === 'INR' &&
        p.period === a.interval &&
        p.interval === 1
      ) {
        out.push({ ...a, id: p.id, created: false, setting });
        continue;
      }
    }
    if (opts.dryRun) {
      out.push({ ...a, id: '(would be created)', created: false, setting });
      continue;
    }
    const name = `${PLANS[a.plan].name} (${a.interval})`;
    const created = await api.createPlan({
      period: a.interval,
      amount: a.amount,
      currency: 'INR',
      name,
      description: `Asset Tracker ${name}`,
      notes: { plan: a.plan, interval: a.interval, source: 'billing:razorpay-sync-plans' },
    });
    out.push({ ...a, id: created.id, created: true, setting });
  }
  return out;
}
