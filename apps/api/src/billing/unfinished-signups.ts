import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { PLANS } from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { CardBillingService } from './card-billing.service.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { RazorpayError, type RazorpaySubscription } from './razorpay/razorpay-api.js';

export const UNFINISHED_SIGNUPS_JOB = 'billing.unfinished-signups';

/** One paid but unfinished sign-up as the sweep reads it. */
interface Candidate {
  id: string;
  subscription_id: string;
  signup_id: string | null;
  plan_key: 'starter' | 'pro';
  payment_id: string | null;
  verified_at: Date;
  created_by: string | null;
}

export interface SweepOutcome {
  subscriptionId: string;
  refund: 'refunded' | 'manual';
  refundId: string | null;
  mailed: boolean;
}

const ENDED = new Set(['cancelled', 'completed', 'expired']);

/**
 * The sweep of paid but unfinished sign-ups (M6-BILL-03, ED-79 founder question 5, built in ED-81): a Razorpay
 * subscription that was paid (verified) for a sign-up or an in-app "Create an organisation" whose organisation was
 * never created is, after `BILLING_UNFINISHED_SIGNUP_DAYS` (7, the life of a sign-up link), cancelled at Razorpay at
 * once and its payment refunded in full (`BILLING_UNFINISHED_REFUND=auto`); when the refund fails or is set to
 * `manual`, it is left to the operators as a task (`refund_status = manual`, the operator console's Sign-ups page,
 * marked done there). The payer gets a mail; the operator audit log gets `operator.billing.unfinished_signup_swept`.
 *
 * Replay-safe: a row is CLAIMED first (`abandoned_at`, only while unset and still without an organisation), so a second
 * run or a second scheduler skips it, and a sign-up can no longer reuse it (`CardBillingService.unclaimed`). A failure
 * to cancel gives the claim back (the next day tries again); a refund that fails after the cancel never runs twice: the
 * row then waits for an operator. On the sign-in pool (`app_identity`), in the scheduler role. Uses only the fake
 * Razorpay in the tests.
 */
@Injectable()
export class UnfinishedSignupsSweep {
  private readonly logger = new Logger(UnfinishedSignupsSweep.name);

  constructor(
    private readonly identity: IdentityDb,
    private readonly cards: CardBillingService,
    private readonly mailer: ControlPlaneMailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run(now: Date = new Date()): Promise<SweepOutcome[]> {
    const r = this.cards.razorpay;
    if (!r) return [];
    const before = new Date(
      now.getTime() - this.config.BILLING_UNFINISHED_SIGNUP_DAYS * 86_400_000,
    );
    const candidates = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Candidate[]>`
          select id::text as id, subscription_id, signup_id::text as signup_id, plan_key, payment_id, verified_at,
                 created_by
            from identity.billing_subscription
           where tenant_id is null and verified_at is not null and abandoned_at is null
             and verified_at < ${before}
           order by verified_at
           limit 100`,
    );
    const out: SweepOutcome[] = [];
    for (const c of candidates) {
      const claimed = await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.billing_subscription set abandoned_at = ${now}, updated_at = now()
             where id = ${c.id}::uuid and abandoned_at is null and tenant_id is null`,
      );
      if (claimed === 0) continue;
      try {
        await this.cancel(c.subscription_id);
      } catch (err) {
        this.logger.error(
          `unfinished sign-up ${c.subscription_id}: cancel failed, tried again tomorrow (${String(err)})`,
        );
        await this.identity.tx(
          (itx) =>
            itx.$executeRaw`
              update identity.billing_subscription set abandoned_at = null, updated_at = now()
               where id = ${c.id}::uuid and refund_status is null`,
        );
        continue;
      }
      let refund: 'refunded' | 'manual' = 'manual';
      let refundId: string | null = null;
      let note: string;
      if (this.config.BILLING_UNFINISHED_REFUND === 'manual') {
        note = 'Refund by hand from the Razorpay dashboard (BILLING_UNFINISHED_REFUND=manual).';
      } else if (!c.payment_id) {
        note =
          'No payment id was recorded: find the payment in the Razorpay dashboard and refund it.';
      } else {
        try {
          const refunded = await r.api.refundPayment(c.payment_id, {
            reason: 'organisation never created',
            subscription_id: c.subscription_id,
          });
          refund = 'refunded';
          refundId = refunded.id.slice(0, 100);
          note = 'Refunded in full through Razorpay.';
        } catch (err) {
          note = `The refund failed (${err instanceof RazorpayError ? err.providerMessage : 'Razorpay could not be reached'}): refund it from the Razorpay dashboard.`;
        }
      }
      await this.identity.tx(async (itx) => {
        await itx.$executeRaw`
          update identity.billing_subscription
             set status = 'cancelled', refund_status = ${refund}, refund_id = ${refundId},
                 refund_note = ${note.slice(0, 500)}, updated_at = now()
           where id = ${c.id}::uuid`;
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.billing.unfinished_signup_swept', 'succeeded', null, 'scheduler', null,
                  null, ${JSON.stringify({
                    provider: 'razorpay',
                    subscription_id: c.subscription_id,
                    plan_key: c.plan_key,
                    paid_at: c.verified_at.toISOString(),
                    source: c.signup_id ? 'signup' : 'in_app',
                    refund_status: refund,
                    refund_id: refundId,
                  })}::jsonb)`;
      });
      const mailed = await this.mail(c, refund);
      out.push({ subscriptionId: c.subscription_id, refund, refundId, mailed });
    }
    if (out.length > 0) {
      this.logger.log(
        `unfinished sign-ups: ${out.length} cancelled, ${out.filter((o) => o.refund === 'refunded').length} refunded`,
      );
    }
    return out;
  }

  /** Cancels at once; a subscription Razorpay already ended counts as cancelled. */
  private async cancel(subscriptionId: string): Promise<void> {
    const r = this.cards.razorpay!;
    try {
      await r.api.cancelSubscription(subscriptionId, false);
    } catch (err) {
      if (!(err instanceof RazorpayError) || err.status < 400 || err.status >= 500) throw err;
      const sub: RazorpaySubscription = await r.api.fetchSubscription(subscriptionId);
      if (!ENDED.has(sub.status)) throw err;
    }
  }

  /** The payer's address: the sign-up's verified email, or the signed-in person's of an in-app creation. */
  private async mail(c: Candidate, refund: 'refunded' | 'manual'): Promise<boolean> {
    let email: string | null = null;
    if (c.signup_id) {
      const rows = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<Array<{ email: string }>>`
            select email from identity.signup_request where id = ${c.signup_id}::uuid`,
      );
      email = rows[0]?.email ?? null;
    } else if (c.created_by?.startsWith('in_app:')) {
      email = c.created_by.slice('in_app:'.length);
    }
    if (!email) return false;
    const plan = PLANS[c.plan_key]?.name ?? c.plan_key;
    const paid = c.verified_at.toISOString().slice(0, 10);
    return this.mailer.send(email, {
      title: 'We cancelled your Asset Tracker subscription',
      body:
        refund === 'refunded'
          ? `You paid for the ${plan} plan on ${paid}, but the organisation was never created. We have cancelled the subscription and refunded the payment in full; your bank shows it within 5-7 working days. To start again, sign up once more.`
          : `You paid for the ${plan} plan on ${paid}, but the organisation was never created. We have cancelled the subscription and will refund the payment in full within a few working days. To start again, sign up once more.`,
      url: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/signup`,
      ctaLabel: 'Sign up again',
    });
  }
}
