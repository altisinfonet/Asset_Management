import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { PLANS } from '../control-plane/index.js';
import { IdentityDb, type IdentityTx } from '../identity/index.js';
import { Prisma } from '../tenancy/index.js';
import { mailDate, mailText } from '../mail/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { type ProviderKind } from './adapters/adapter.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { BillingEngine } from './engine.service.js';

export const UNFINISHED_SIGNUPS_JOB = 'billing.unfinished-signups';

const CANDIDATE_COLUMNS =
  Prisma.raw(`id::text as id, reference, signup_id::text as signup_id, plan_key,
  provider_id::text as provider_id, provider_kind, mandate_id::text as mandate_id, activated_at, created_by,
  customer_email`);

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
 * run or a second scheduler skips it, and a sign-up can no longer reuse it. AUDIT B.159 (M1): its refund is owed in the
 * claim's transaction (`RefundService.owe`, a `billing_refund` row) and sent once; a row claimed but never finished
 * (`refund_status` still empty an hour later: the process stopped, a step threw) is finished by the next run. A refund
 * never runs twice: after a failure the row waits for an operator. AUDIT B.102: a row a creation has claimed (`claimed_at`, `BillingEngine.claimForCreation`,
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
   * paid a moment ago whose creation is about to claim it (AUDIT B.115).
   */
  async run(now: Date = new Date(), opts: { only?: string[] } = {}): Promise<SweepOutcome[]> {
    const before = new Date(
      now.getTime() - this.config.BILLING_UNFINISHED_SIGNUP_DAYS * 86_400_000,
    );
    const scope = opts.only ? Prisma.sql` and id = any(${opts.only}::uuid[])` : Prisma.empty;
    const candidates = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Candidate[]>`
          select ${CANDIDATE_COLUMNS}
            from identity.plan_subscription
           where tenant_id is null and activated_at is not null and abandoned_at is null and activated_at < ${before}
             and (claimed_at is null or claimed_at < now() - interval '1 hour') ${scope}
           order by activated_at
           limit 100`,
    );
    const out: SweepOutcome[] = [];
    for (const c of candidates) {
      // the claim and (AUDIT B.159, M1) the refund owed, in one transaction: a stop after it never loses the refund
      const claimed = await this.identity.tx(async (itx) => {
        const n = await itx.$executeRaw`
          update identity.plan_subscription
             set abandoned_at = ${now}, status = 'abandoned', next_charge_at = null, ended_at = ${now}, updated_at = now()
           where id = ${c.id}::uuid and abandoned_at is null and tenant_id is null
             and (claimed_at is null or claimed_at < now() - interval '1 hour')`;
        if (n === 0) return false;
        if (this.config.BILLING_UNFINISHED_REFUND !== 'manual') await this.oweRefund(itx, c.id);
        return true;
      });
      if (!claimed) continue;
      out.push(await this.finish(c, now));
    }
    // AUDIT B.159 (M1): a row claimed but never finished (the process stopped, or a step threw): finished now
    const stuck = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Candidate[]>`
          select ${CANDIDATE_COLUMNS}
            from identity.plan_subscription
           where tenant_id is null and activated_at is not null and abandoned_at is not null
             and abandoned_at < ${new Date(now.getTime() - 3_600_000)} and refund_status is null ${scope}
           order by abandoned_at
           limit 100`,
    );
    for (const c of stuck) {
      this.logger.warn(
        `unfinished sign-up ${c.reference}: finishing a sweep that stopped half way`,
      );
      out.push(await this.finish(c, now));
    }
    if (out.length > 0) {
      this.logger.log(
        `unfinished sign-ups: ${out.length} ended, ${out.filter((o) => o.refund === 'refunded').length} refunded`,
      );
    }
    return out;
  }

  /**
   * The rest of a claimed row, safe to run again: its mandates cancelled at the provider, its owed refund sent
   * (`RefundService.executeOwed`: through the provider that took it, our reference, the credit note; a provider's later
   * "refund failed" finds it), the outcome recorded (`refund_status`), audited, the payer mailed.
   */
  private async finish(c: Candidate, now: Date): Promise<SweepOutcome> {
    const provider = await this.engine.registry
      .byId(c.provider_id, c.provider_kind)
      .catch(() => null);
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
    const refundRow = async () =>
      (
        await this.identity.tx(
          (itx) =>
            itx.$queryRaw<
              Array<{
                id: string;
                status: string;
                provider_refund_id: string | null;
                failure_reason: string | null;
                credit_note_id: string | null;
              }>
            >`
              select r.id::text as id, r.status, r.provider_refund_id, r.failure_reason,
                     r.credit_note_id::text as credit_note_id
                from identity.billing_refund r join identity.billing_payment p on p.id = r.payment_id
               where p.subscription_id = ${c.id}::uuid and r.idempotency_key like 'auto-unfinished-%'
               order by r.created_at desc limit 1`,
        )
      )[0] ?? null;
    let owed = await refundRow();
    if (!owed && this.config.BILLING_UNFINISHED_REFUND !== 'manual') {
      // a row claimed before its refund was owed in the claim (a sweep that stopped before 0.8.14): owed now
      await this.identity.tx((itx) => this.oweRefund(itx, c.id));
      owed = await refundRow();
    }
    if (owed?.status === 'owed') {
      await this.engine.refunds.executeOwed(owed.id, now, { subscription_id: c.reference });
      owed = await refundRow();
    }
    let refund: 'refunded' | 'manual' = 'manual';
    let note: string;
    if (this.config.BILLING_UNFINISHED_REFUND === 'manual') {
      note = "Refund by hand from the provider's dashboard (BILLING_UNFINISHED_REFUND=manual).";
    } else if (!owed) {
      note =
        "No payment or provider was found: find the payment on the provider's dashboard and refund it.";
    } else if (owed.status === 'failed') {
      note = `The refund failed (${owed.failure_reason ?? 'refused'}): refund it from the provider's dashboard.`;
    } else if (owed.status === 'requested') {
      note =
        "The provider did not answer: check the provider's dashboard; its webhook settles the refund.";
    } else {
      refund = 'refunded';
      note = `Refunded in full through ${provider?.label ?? c.provider_kind}.`;
    }
    const refundId = owed?.provider_refund_id ?? null;
    const creditNoteId = owed?.credit_note_id ?? null;
    await this.identity.tx(async (itx) => {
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
    const mailed = await this.mail(c, refund);
    return { subscriptionId: c.reference, refund, refundId, creditNoteId, mailed };
  }

  /** The full refund of the row's first paid payment, owed (`RefundService.owe`, idempotent per payment). */
  private async oweRefund(itx: IdentityTx, subscriptionId: string): Promise<void> {
    const pays = await itx.$queryRaw<Array<{ id: string; amount_total: bigint }>>`
      select id::text as id, amount_total from identity.billing_payment
       where subscription_id = ${subscriptionId}::uuid and status = 'paid' and refunded_amount = 0
         and provider_payment_id is not null
       order by paid_at limit 1`;
    if (!pays[0]) return;
    await this.engine.refunds.owe(itx, {
      paymentId: pays[0].id,
      amount: Number(pays[0].amount_total),
      reason: 'the organisation was never created',
      key: `auto-unfinished-${pays[0].id}`,
    });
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
