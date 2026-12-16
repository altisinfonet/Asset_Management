import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { PLANS } from '../control-plane/index.js';
import { IdentityDb } from '../identity/index.js';
import { Prisma } from '../tenancy/index.js';
import { mailDate, mailText } from '../mail/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ProviderError, type ProviderKind } from './adapters/adapter.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { BillingEngine } from './engine.service.js';

export const UNFINISHED_SIGNUPS_JOB = 'billing.unfinished-signups';

/** One paid but unfinished sign-up as the sweep reads it. */
interface Candidate {
  id: string;
  reference: string;
  signup_id: string | null;
  plan_key: 'starter' | 'pro';
  provider_id: string | null;
  provider_kind: ProviderKind;
  mandate_id: string | null;
  activated_at: Date;
  created_by: string;
  customer_email: string | null;
}

export interface SweepOutcome {
  subscriptionId: string;
  refund: 'refunded' | 'manual';
  refundId: string | null;
  creditNoteId: string | null;
  mailed: boolean;
}

/**
 * The sweep of paid but unfinished sign-ups (M6-BILL-03, ED-81, reworked for the payments engine in ED-85): a
 * subscription paid for a sign-up or an in-app "Create an organisation" whose organisation was never created is, after
 * `BILLING_UNFINISHED_SIGNUP_DAYS` (7), ended: its mandate cancelled at the provider, its first payment refunded in
 * full THROUGH THE PROVIDER THAT TOOK IT (`BILLING_UNFINISHED_REFUND=auto`), a credit note issued against its invoice;
 * when the refund fails or is set to `manual`, it is left to the operators as a task (the console's Sign-ups page).
 * The payer gets a mail; the operator audit log gets `operator.billing.unfinished_signup_swept`.
 *
 * Replay-safe: a row is CLAIMED first (`abandoned_at`, only while unset and still without an organisation), so a second
 * run or a second scheduler skips it, and a sign-up can no longer reuse it. A refund never runs twice: after a failure
 * the row waits for an operator. AUDIT B.102: a row a creation has claimed (`claimed_at`, `BillingEngine.claimForCreation`,
 * within the last hour) is skipped, and a creation can never claim a swept row: the two exclude each other.
 */
@Injectable()
export class UnfinishedSignupsSweep {
  private readonly logger = new Logger(UnfinishedSignupsSweep.name);

  constructor(
    private readonly identity: IdentityDb,
    private readonly engine: BillingEngine,
    private readonly mailer: ControlPlaneMailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * `only` limits the run to these subscriptions (row ids), like `runRenewals` and `expireCheckouts`: a run with a
   * clock moved days ahead otherwise takes EVERY paid creation of the database that is not claimed yet, including one
   * paid a moment ago whose creation is about to claim it (AUDIT B.114).
   */
  async run(now: Date = new Date(), opts: { only?: string[] } = {}): Promise<SweepOutcome[]> {
    const before = new Date(
      now.getTime() - this.config.BILLING_UNFINISHED_SIGNUP_DAYS * 86_400_000,
    );
    const scope = opts.only ? Prisma.sql` and id = any(${opts.only}::uuid[])` : Prisma.empty;
    const candidates = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Candidate[]>`
          select id::text as id, reference, signup_id::text as signup_id, plan_key, provider_id::text as provider_id,
                 provider_kind, mandate_id::text as mandate_id, activated_at, created_by, customer_email
            from identity.plan_subscription
           where tenant_id is null and activated_at is not null and abandoned_at is null and activated_at < ${before}
             and (claimed_at is null or claimed_at < now() - interval '1 hour') ${scope}
           order by activated_at
           limit 100`,
    );
    const out: SweepOutcome[] = [];
    for (const c of candidates) {
      const claimed = await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.plan_subscription
               set abandoned_at = ${now}, status = 'abandoned', next_charge_at = null, ended_at = ${now}, updated_at = now()
             where id = ${c.id}::uuid and abandoned_at is null and tenant_id is null
               and (claimed_at is null or claimed_at < now() - interval '1 hour')`,
      );
      if (claimed === 0) continue;
      const provider = await this.engine.registry.byId(c.provider_id, c.provider_kind);
      const mandates = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<
            Array<{ id: string; customer: string | null; token: string | null; method: string }>
          >`
            update identity.payment_mandate set status = 'cancelled', cancelled_at = ${now}, updated_at = now()
             where subscription_id = ${c.id}::uuid and status <> 'cancelled'
            returning id::text as id, provider_customer_id as customer, provider_token_id as token, method`,
      );
      for (const m of mandates) {
        try {
          await provider?.adapter.cancelMandate({
            customerId: m.customer,
            tokenId: m.token,
            method: m.method,
          });
        } catch (err) {
          this.logger.error(
            `unfinished sign-up ${c.reference}: mandate not cancelled at the provider (${String(err)})`,
          );
        }
      }
      const payments = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<
            Array<{ id: string; provider_payment_id: string | null; amount_total: bigint }>
          >`
            select id::text as id, provider_payment_id, amount_total from identity.billing_payment
             where subscription_id = ${c.id}::uuid and status = 'paid' and refunded_amount = 0 order by paid_at`,
      );
      let refund: 'refunded' | 'manual' = 'manual';
      let refundId: string | null = null;
      let creditNoteId: string | null = null;
      let note: string;
      const pay = payments[0];
      if (this.config.BILLING_UNFINISHED_REFUND === 'manual') {
        note = "Refund by hand from the provider's dashboard (BILLING_UNFINISHED_REFUND=manual).";
      } else if (!pay?.provider_payment_id || !provider) {
        note =
          "No payment or provider was found: find the payment on the provider's dashboard and refund it.";
      } else {
        try {
          const r = await provider.adapter.refund(
            pay.provider_payment_id,
            Number(pay.amount_total),
            {
              reason: 'organisation never created',
              subscription: c.reference,
            },
          );
          refund = 'refunded';
          refundId = r.refundId;
          note = `Refunded in full through ${provider.label}.`;
        } catch (err) {
          note = `The refund failed (${err instanceof ProviderError ? err.providerMessage : 'the provider could not be reached'}): refund it from the provider's dashboard.`;
        }
      }
      await this.identity.tx(async (itx) => {
        if (refund === 'refunded' && pay) {
          await itx.$executeRaw`
            update identity.billing_payment
               set refunded_amount = amount_total, refund_id = ${refundId}, refunded_at = ${now}, updated_at = now()
             where id = ${pay.id}::uuid`;
          const inv = await itx.$queryRaw<Array<{ id: string }>>`
            select id::text as id from identity.billing_invoice where payment_id = ${pay.id}::uuid and kind = 'invoice'`;
          if (inv[0]) {
            creditNoteId = await this.engine.invoices.creditNoteInTx(
              itx,
              inv[0].id,
              Number(pay.amount_total),
              'refund, the organisation was never created',
              now,
            );
          }
        }
        await itx.$executeRaw`
          update identity.plan_subscription
             set refund_status = ${refund}, refund_id = ${refundId}, refund_note = ${note.slice(0, 500)}, updated_at = now()
           where id = ${c.id}::uuid`;
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.billing.unfinished_signup_swept', 'succeeded', null, 'scheduler', null,
                  null, ${JSON.stringify({
                    provider: c.provider_kind,
                    provider_id: c.provider_id,
                    subscription_id: c.reference,
                    plan_key: c.plan_key,
                    paid_at: c.activated_at.toISOString(),
                    source: c.created_by === 'signup' ? 'signup' : 'in_app',
                    refund_status: refund,
                    refund_id: refundId,
                    credit_note_id: creditNoteId,
                  })}::jsonb)`;
      });
      if (creditNoteId) await this.engine.invoices.finish(creditNoteId);
      const mailed = await this.mail(c, refund);
      out.push({ subscriptionId: c.reference, refund, refundId, creditNoteId, mailed });
    }
    if (out.length > 0) {
      this.logger.log(
        `unfinished sign-ups: ${out.length} ended, ${out.filter((o) => o.refund === 'refunded').length} refunded`,
      );
    }
    return out;
  }

  /** The payer's address: the sign-up's verified email, or the signed-in person's of an in-app creation. */
  private async mail(c: Candidate, refund: 'refunded' | 'manual'): Promise<boolean> {
    let email: string | null = c.customer_email;
    if (!email && c.signup_id) {
      const rows = await this.identity.tx(
        (itx) =>
          itx.$queryRaw<Array<{ email: string }>>`
            select email from identity.signup_request where id = ${c.signup_id}::uuid`,
      );
      email = rows[0]?.email ?? null;
    }
    if (!email && c.created_by.startsWith('in_app:')) email = c.created_by.slice('in_app:'.length);
    if (!email) return false;
    const plan = PLANS[c.plan_key]?.name ?? c.plan_key;
    // ED-87: no organisation exists: English and en-IN (the catalogue's fallback) until a sign-up keeps its language
    const regional = await this.mailer.regionalFor(null);
    const t = mailText(regional.language);
    const vars = { plan, day: mailDate(c.activated_at, regional.locale) };
    return this.mailer.send(email, {
      title: t('billing.unfinished.title'),
      body: t(
        refund === 'refunded'
          ? 'billing.unfinished.body.refunded'
          : 'billing.unfinished.body.manual',
        vars,
      ),
      url: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/signup`,
      ctaLabel: t('billing.cta.signup'),
      language: regional.language,
    });
  }
}
