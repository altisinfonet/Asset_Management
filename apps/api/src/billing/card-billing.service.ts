import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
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
  type CheckoutInput,
  type CheckoutResult,
  PAYMENT_PROVIDER,
  type PaymentProvider,
} from './payment-provider.js';
import {
  providerProblem,
  type RazorpayInvoice,
  type RazorpaySubscription,
} from './razorpay/razorpay-api.js';
import { RazorpayPaymentProvider } from './razorpay/razorpay-provider.js';
import { verifyCheckoutSignature, verifyWebhookSignature } from './razorpay/signatures.js';
import {
  decideSubscription,
  fromUnix,
  graceEndsOn,
  isPaid,
  knownStatus,
  type PlanRowState,
  type SubscriptionDecision,
  type SubscriptionRow,
} from './razorpay/subscription-state.js';

/** The three values Razorpay Checkout hands the page after a successful payment. */
export interface CheckoutPayment {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}

/** Whose checkout a confirmation must belong to (the subscription row is looked up by its id, then compared). */
export type CheckoutOwner =
  | { kind: 'tenant'; tenantId: string }
  | { kind: 'signup'; signupId: string }
  | { kind: 'in_app'; email: string };

/** What applying a subscription's state did. */
export interface AppliedState {
  decision: SubscriptionDecision;
  before: { plan: string; payment: string } | null;
  after: { plan: string; payment: string } | null;
  graceEndsOn: string | null;
  /** The subscription this one replaced, to cancel at Razorpay now that this one is paid. */
  cancelReplaced: string | null;
}

const ROW_COLUMNS = Prisma.sql`id::text as id, subscription_id, tenant_id::text as tenant_id, signup_id::text as signup_id,
  plan_key, billing_interval, provider_plan_id, status, short_url, verified_at, payment_id, current_start, current_end,
  cancel_at_period_end, payment_failed_at, replaces_id::text as replaces_id, last_event_at, created_by, created_at`;

const EVENTS = new Set([
  'subscription.authenticated',
  'subscription.activated',
  'subscription.charged',
  'subscription.pending',
  'subscription.halted',
  'subscription.cancelled',
  'subscription.completed',
  'subscription.paused',
  'subscription.resumed',
  'subscription.updated',
  'payment.failed',
]);

const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Card plans through Razorpay (M6-BILL-01, M6-BILL-03; plan decision 33, ED-79): the checkouts of the plan page, of
 * sign-up and of "Create an organisation" start here; a payment is accepted only from Razorpay's checkout signature
 * (HMAC-SHA256 under the key secret, over OUR subscription id) or from a signed webhook, always checked against the
 * subscription as Razorpay reports it (plan id = the configured one, the notes = our record); then the plan row changes
 * (`identity.tenant_plan`, the entitlement source of ED-77) on the sign-in pool, with the operator audit entry in the
 * same transaction and the organisation's audit entry (and, for a failed payment, the Administrators' notification) in
 * the organisation's own transaction right after. The fake provider keeps its instant path (development and tests).
 */
@Injectable()
export class CardBillingService {
  private readonly logger = new Logger(CardBillingService.name);

  constructor(
    private readonly identity: IdentityDb,
    private readonly tenancy: TenancyService,
    private readonly securityLog: SecurityLogService,
    @Inject(PAYMENT_PROVIDER) readonly provider: PaymentProvider,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The Razorpay provider, or null (fake / none). */
  get razorpay(): RazorpayPaymentProvider | null {
    return this.provider instanceof RazorpayPaymentProvider ? this.provider : null;
  }

  private rzp(): RazorpayPaymentProvider {
    const r = this.razorpay;
    if (!r) throw problem.notFound('Razorpay is not the payment provider of this server.');
    return r;
  }

  start(input: CheckoutInput): Promise<CheckoutResult> {
    return this.provider.checkout(input);
  }

  // ------------------------------------------------------------------------------------------ rows

  async findRow(subscriptionId: string): Promise<SubscriptionRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${ROW_COLUMNS} from identity.billing_subscription where subscription_id = ${subscriptionId}`,
    );
    return rows[0] ?? null;
  }

  /** The subscription the organisation's plan row points at (its current card plan), if Razorpay's. */
  async currentRow(tenantId: string): Promise<SubscriptionRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<SubscriptionRow[]>`
          select ${ROW_COLUMNS} from identity.billing_subscription s
           where s.tenant_id = ${tenantId}::uuid
             and s.subscription_id = (select provider_ref from identity.tenant_plan p
                                       where p.tenant_id = ${tenantId}::uuid and p.provider = 'razorpay')`,
    );
    return rows[0] ?? null;
  }

  /**
   * A subscription that was paid (verified) for a sign-up or an in-app creation whose organisation was never created
   * (the browser closed after paying, or the creation failed): the next attempt uses it instead of charging again.
   */
  async unclaimed(
    owner: Exclude<CheckoutOwner, { kind: 'tenant' }>,
  ): Promise<SubscriptionRow | null> {
    if (!this.razorpay) return null;
    const rows = await this.identity.tx((itx) =>
      owner.kind === 'signup'
        ? itx.$queryRaw<SubscriptionRow[]>`
            select ${ROW_COLUMNS} from identity.billing_subscription
             where signup_id = ${owner.signupId}::uuid and tenant_id is null and created_by = 'signup'
               and verified_at is not null and abandoned_at is null
             order by created_at desc limit 1`
        : itx.$queryRaw<SubscriptionRow[]>`
            select ${ROW_COLUMNS} from identity.billing_subscription
             where tenant_id is null and created_by = ${`in_app:${owner.email}`} and verified_at is not null
               and abandoned_at is null
             order by created_at desc limit 1`,
    );
    return rows[0] ?? null;
  }

  // ------------------------------------------------------------------------------- verification

  private refused(reason: string): ApiProblem {
    void this.securityLog.record({
      eventType: 'other',
      detail: { kind: 'payment_verification_failed', reason },
    });
    return new ApiProblem({
      code: 'payment-verification-failed',
      detail:
        'The payment could not be verified, so nothing was changed. If money was taken, it is refunded by Razorpay or we will sort it out: contact us.',
    });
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
   * Razorpay Checkout's answer, checked on the server (ED-79): the subscription must be one this server created for
   * exactly this owner (looked up by its id in `identity.billing_subscription`; another organisation's id, or one sent
   * by a different sign-up, is refused like a bad signature: no enumeration), the signature must be Razorpay's HMAC of
   * `payment_id|subscription_id` under the key secret (constant time), and Razorpay must report the subscription on
   * the configured plan, `authenticated` or `active`, with our checkout id in its notes. Only then is it marked
   * verified. Every refusal goes to the security log; nothing secret is echoed.
   */
  async verifyCheckout(
    owner: CheckoutOwner,
    payment: CheckoutPayment,
  ): Promise<{ row: SubscriptionRow; sub: RazorpaySubscription }> {
    const r = this.rzp();
    const row = await this.findRow(payment.razorpay_subscription_id);
    if (!row || !this.ownedBy(row, owner)) throw this.refused('unknown_subscription');
    if (
      !verifyCheckoutSignature(
        r.keySecret,
        payment.razorpay_payment_id,
        row.subscription_id,
        payment.razorpay_signature,
      )
    ) {
      throw this.refused('signature');
    }
    let sub: RazorpaySubscription;
    try {
      sub = await r.api.fetchSubscription(row.subscription_id);
    } catch (err) {
      throw providerProblem(err);
    }
    const problemOf = this.subscriptionMismatch(row, sub);
    if (problemOf) throw this.refused(problemOf);
    const status = knownStatus(sub.status);
    if (status !== 'authenticated' && status !== 'active') throw this.refused(`status_${status}`);
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          update identity.billing_subscription
             set verified_at = coalesce(verified_at, now()), payment_id = coalesce(payment_id, ${payment.razorpay_payment_id}),
                 status = ${status}, current_start = ${fromUnix(sub.current_start)}, current_end = ${fromUnix(sub.current_end)},
                 short_url = coalesce(${sub.short_url ?? null}, short_url), updated_at = now()
           where id = ${row.id}::uuid`,
    );
    return {
      row: {
        ...row,
        status,
        verified_at: row.verified_at ?? new Date(),
        payment_id: row.payment_id ?? payment.razorpay_payment_id,
        current_start: fromUnix(sub.current_start),
        current_end: fromUnix(sub.current_end),
      },
      sub,
    };
  }

  /** Why Razorpay's subscription is not the one we recorded (plan id, notes), or null. */
  private subscriptionMismatch(row: SubscriptionRow, sub: RazorpaySubscription): string | null {
    if (sub.id !== row.subscription_id) return 'subscription_id';
    if (sub.plan_id !== row.provider_plan_id) return 'plan_mismatch';
    const notes = sub.notes && !Array.isArray(sub.notes) ? sub.notes : {};
    if (typeof notes.checkout_id === 'string' && notes.checkout_id !== row.id)
      return 'notes_mismatch';
    if (row.tenant_id && typeof notes.tenant_id === 'string' && notes.tenant_id !== row.tenant_id)
      return 'notes_mismatch';
    return null;
  }

  // ------------------------------------------------------------------------------------ applying

  /**
   * Applies a subscription's state (as fetched from Razorpay) to the organisation's plan row, on the sign-in pool, with
   * the operator audit entry in the same transaction. `eventId`: a webhook's (recorded here, once: a duplicate changes
   * nothing and answers `null`). Then the organisation's own audit entry (as `actorId` or the system) and, for a first
   * payment failure, the Administrators' notification.
   */
  async apply(
    row: SubscriptionRow,
    sub: RazorpaySubscription,
    ctx: {
      cause: 'checkout' | 'webhook' | 'signup';
      event?: string;
      eventId?: string;
      actorId?: string;
    },
  ): Promise<AppliedState | null> {
    const status = knownStatus(sub.status);
    const now = new Date();
    const result = await this.identity.tx(async (itx) => {
      if (ctx.eventId) {
        const inserted = await itx.$queryRaw<Array<{ event_id: string }>>`
          insert into identity.billing_event (event_id, provider, event, subscription_id, tenant_id, outcome, event_created_at)
          values (${ctx.eventId}, 'razorpay', ${ctx.event ?? 'unknown'}, ${row.subscription_id}, ${row.tenant_id}::uuid, 'received', null)
          on conflict (event_id) do nothing
          returning event_id`;
        if (inserted.length === 0) return null;
      }
      // serialise the events of one subscription (a second delivery waits here, then sees the first's result)
      await itx.$queryRaw`select id from identity.billing_subscription where id = ${row.id}::uuid for update`;
      const verified = row.verified_at !== null || status === 'active';
      await itx.$executeRaw`
        update identity.billing_subscription
           set status = ${status}, current_start = ${fromUnix(sub.current_start)}, current_end = ${fromUnix(sub.current_end)},
               verified_at = case when ${verified} then coalesce(verified_at, now()) else verified_at end,
               payment_failed_at = case when ${status === 'pending' || status === 'halted' || ctx.event === 'payment.failed'}
                                        then coalesce(payment_failed_at, now())
                                        when ${status === 'active'} then null else payment_failed_at end,
               short_url = coalesce(${sub.short_url ?? null}, short_url),
               last_event_at = case when ${ctx.cause === 'webhook'} then now() else last_event_at end,
               updated_at = now()
         where id = ${row.id}::uuid`;
      if (!row.tenant_id) {
        await this.recordOutcome(itx, ctx.eventId, 'no_organisation_yet');
        return {
          decision: { kind: 'none', reason: 'no_organisation_yet' },
          before: null,
          after: null,
          graceEndsOn: null,
          cancelReplaced: null,
        } satisfies AppliedState;
      }
      const tenantId = row.tenant_id;
      const plans = await itx.$queryRaw<PlanRowState[]>`
        select plan_key, payment, provider, provider_ref, contract_end, grace_days
          from identity.tenant_plan where tenant_id = ${tenantId}::uuid for update`;
      const plan = plans[0] ?? null;
      const newer = await itx.$queryRaw<Array<{ n: number }>>`
        select count(*)::int as n from identity.billing_subscription
         where tenant_id = ${tenantId}::uuid and verified_at is not null and created_at > ${row.created_at}
           and id <> ${row.id}::uuid`;
      const decision = decideSubscription({
        row,
        status,
        verified,
        currentEnd: fromUnix(sub.current_end),
        plan,
        newerVerified: (newer[0]?.n ?? 0) > 0,
        now,
      });
      const before = plan
        ? { plan: plan.plan_key, payment: plan.payment }
        : { plan: 'free', payment: 'none' };
      let after: AppliedState['after'] = null;
      let grace: string | null = null;
      let cancelReplaced: string | null = null;
      const by = `razorpay:${ctx.event ?? ctx.cause}`.slice(0, 320);
      if (decision.kind === 'activate') {
        await writeRazorpayPlan(
          itx,
          tenantId,
          row.plan_key,
          row.subscription_id,
          by,
          decision.recovered,
        );
        after = { plan: row.plan_key, payment: 'card' };
        if (
          plan?.provider === 'razorpay' &&
          plan.provider_ref &&
          plan.provider_ref !== row.subscription_id
        ) {
          cancelReplaced = plan.provider_ref;
        }
      } else if (decision.kind === 'grace') {
        const graceDays = this.config.BILLING_PAYMENT_GRACE_DAYS;
        await itx.$executeRaw`
          update identity.tenant_plan
             set contract_end = greatest(${isoDay(decision.contractEnd)}::date, coalesce(contract_start, ${isoDay(decision.contractEnd)}::date)),
                 grace_days = ${graceDays},
                 updated_at = now(), updated_by = ${by}
           where tenant_id = ${tenantId}::uuid`;
        grace = graceEndsOn(decision.contractEnd, graceDays);
        after = { plan: row.plan_key, payment: 'card' };
      }
      if (decision.kind !== 'none') {
        await itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid,
                  ${decision.kind === 'activate' && !decision.recovered ? 'operator.organisation.plan_checkout' : 'operator.organisation.plan_payment'},
                  'succeeded', null, 'razorpay', ${tenantId}::uuid, null,
                  ${JSON.stringify({
                    provider: 'razorpay',
                    subscription_id: row.subscription_id,
                    cause: ctx.cause,
                    event: ctx.event ?? null,
                    status,
                    change:
                      decision.kind === 'activate'
                        ? decision.recovered
                          ? 'recovered'
                          : 'activated'
                        : 'grace',
                    before,
                    after,
                    contract_end: decision.kind === 'grace' ? isoDay(decision.contractEnd) : null,
                    grace_ends_on: grace,
                  })}::jsonb)`;
      }
      await this.recordOutcome(
        itx,
        ctx.eventId,
        decision.kind === 'none'
          ? decision.reason
          : decision.kind === 'grace'
            ? 'grace'
            : 'activated',
      );
      return { decision, before, after, graceEndsOn: grace, cancelReplaced } satisfies AppliedState;
    });
    if (!result || !row.tenant_id) return result;
    if (result.decision.kind !== 'none') {
      this.source.invalidate(row.tenant_id);
      await this.auditOrganisation(row, result, status, ctx);
    }
    if (result.cancelReplaced)
      await this.cancelReplaced(result.cancelReplaced, row.subscription_id);
    return result;
  }

  private async recordOutcome(itx: IdentityTx, eventId: string | undefined, outcome: string) {
    if (!eventId) return;
    await itx.$executeRaw`
      update identity.billing_event set outcome = ${outcome.slice(0, 60)} where event_id = ${eventId}`;
  }

  /** The organisation's own audit entry of a plan change by Razorpay, and the notification of a failed payment. */
  private async auditOrganisation(
    row: SubscriptionRow,
    result: AppliedState,
    status: string,
    ctx: { cause: string; event?: string; actorId?: string },
  ): Promise<void> {
    const d = result.decision;
    try {
      await this.tenancy.withTenantTx(
        { tenantId: row.tenant_id!, ...(ctx.actorId ? { actorId: ctx.actorId } : {}) },
        async (trx) => {
          await this.audit.write(trx, {
            action:
              d.kind === 'grace'
                ? d.paymentFailed
                  ? 'plan.payment_failed'
                  : 'plan.subscription_ended'
                : 'plan.changed',
            entityType: 'tenant',
            entityId: row.tenant_id,
            before: result.before,
            after: result.after,
            meta: {
              provider: 'razorpay',
              subscription_id: row.subscription_id,
              cause: ctx.cause,
              event: ctx.event ?? null,
              status,
              ...(d.kind === 'activate' ? { recovered: d.recovered } : {}),
              ...(result.graceEndsOn ? { grace_ends_on: result.graceEndsOn } : {}),
            },
          });
          if (d.kind === 'grace' && d.paymentFailed && d.firstFailure) {
            await this.outbox.publish(trx, {
              type: 'plan.payment_failed',
              aggregateType: 'tenant',
              aggregateId: row.tenant_id!,
              payload: { plan: PLANS[row.plan_key].name, graceEndsOn: result.graceEndsOn },
            });
          }
        },
      );
    } catch (err) {
      // the plan row and the operator audit are written; the organisation's entry is best effort (a purged one)
      this.logger.error(`audit of a Razorpay plan change failed: ${String(err)}`);
    }
  }

  /** Change plan: the replaced subscription is cancelled at Razorpay at once (no proration, ED-79). */
  private async cancelReplaced(oldId: string, newId: string): Promise<void> {
    const r = this.razorpay;
    if (!r) return;
    try {
      await r.api.cancelSubscription(oldId, false);
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            update identity.billing_subscription set status = 'cancelled', updated_at = now()
             where subscription_id = ${oldId}`,
      );
    } catch (err) {
      // the plan row already points at the new subscription: a late event of the old one changes nothing
      this.logger.error(
        `subscription ${oldId} (replaced by ${newId}) could not be cancelled at Razorpay: cancel it on the dashboard (${String(err)})`,
      );
    }
  }

  /** After a sign-up's or an in-app creation's organisation exists: the paid subscription is its. */
  async attach(itx: IdentityTx, rowId: string, tenantId: string): Promise<void> {
    await itx.$executeRaw`
      update identity.billing_subscription set tenant_id = ${tenantId}::uuid, updated_at = now()
       where id = ${rowId}::uuid and tenant_id is null`;
    await itx.$executeRaw`
      insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
      select ${uuidv7()}::uuid, 'operator.organisation.plan_checkout', 'succeeded', null, 'razorpay', ${tenantId}::uuid, null,
             jsonb_build_object('provider', 'razorpay', 'subscription_id', s.subscription_id, 'cause', 'signup',
                                'change', 'activated', 'after', jsonb_build_object('plan', s.plan_key, 'payment', 'card'))
        from identity.billing_subscription s where s.id = ${rowId}::uuid`;
  }

  // ------------------------------------------------------------------------------------- webhooks

  /**
   * `POST /v1/billing/razorpay/webhook` (public; ED-79). The signature (`X-Razorpay-Signature`, HMAC-SHA256 of the raw
   * body under the webhook secret) is checked first, in constant time; a bad one is `400` and goes to the security
   * log. Then: the event id (`X-Razorpay-Event-Id`, else the body's hash) is recorded once (a replay or a second
   * delivery answers `200` and changes nothing); a subscription that is not ours is acknowledged and ignored; ours is
   * FETCHED from Razorpay and its current state applied (so late and out-of-order events are harmless). A failure to
   * reach Razorpay answers `502` and records nothing, so Razorpay delivers the event again.
   */
  async webhook(
    rawBody: string | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ status: string }> {
    const r = this.rzp();
    const signature = headers['x-razorpay-signature'];
    if (rawBody === undefined || !verifyWebhookSignature(r.webhookSecret, rawBody, signature)) {
      throw this.refused('webhook_signature');
    }
    let body: {
      event?: unknown;
      created_at?: unknown;
      payload?: {
        subscription?: { entity?: { id?: unknown } };
        payment?: { entity?: { subscription_id?: unknown; invoice_id?: unknown } };
      };
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw problem.badRequest('The body is not JSON.');
    }
    const header = headers['x-razorpay-event-id'];
    const eventId =
      typeof header === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(header)
        ? header
        : `sha256:${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`;
    const event = typeof body.event === 'string' ? body.event.slice(0, 100) : 'unknown';
    const seen = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ outcome: string }>>`
          select outcome from identity.billing_event where event_id = ${eventId}`,
    );
    if (seen.length > 0) return { status: 'duplicate' };

    let subscriptionId: string | null = null;
    const fromSubscription = body.payload?.subscription?.entity?.id;
    const payment = body.payload?.payment?.entity;
    if (typeof fromSubscription === 'string') subscriptionId = fromSubscription;
    else if (typeof payment?.subscription_id === 'string') subscriptionId = payment.subscription_id;
    else if (typeof payment?.invoice_id === 'string' && event === 'payment.failed') {
      try {
        subscriptionId = (await r.api.fetchInvoice(payment.invoice_id)).subscription_id ?? null;
      } catch (err) {
        throw providerProblem(err);
      }
    }
    const ignore = async (outcome: string, tenantId: string | null = null) => {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`
            insert into identity.billing_event (event_id, provider, event, subscription_id, tenant_id, outcome, event_created_at)
            values (${eventId}, 'razorpay', ${event}, ${subscriptionId}, ${tenantId}::uuid, ${outcome},
                    ${typeof body.created_at === 'number' ? fromUnix(body.created_at) : null})
            on conflict (event_id) do nothing`,
      );
      return { status: outcome };
    };
    if (!EVENTS.has(event) || !subscriptionId || !/^sub_[A-Za-z0-9]{1,60}$/.test(subscriptionId)) {
      return ignore('ignored');
    }
    const row = await this.findRow(subscriptionId);
    if (!row) return ignore('unknown_subscription');
    let sub: RazorpaySubscription;
    try {
      sub = await r.api.fetchSubscription(subscriptionId);
    } catch (err) {
      throw providerProblem(err);
    }
    const mismatch = this.subscriptionMismatch(row, sub);
    if (mismatch) {
      this.logger.error(
        `Razorpay subscription ${subscriptionId} does not match our record: ${mismatch}`,
      );
      void this.securityLog.record({
        eventType: 'other',
        detail: { kind: 'payment_webhook_mismatch', reason: mismatch },
      });
      return ignore(mismatch, row.tenant_id);
    }
    const applied = await this.apply(row, sub, { cause: 'webhook', event, eventId });
    if (!applied) return { status: 'duplicate' };
    return {
      status:
        applied.decision.kind === 'none'
          ? applied.decision.reason
          : applied.decision.kind === 'grace'
            ? 'grace'
            : 'activated',
    };
  }

  // --------------------------------------------------------------------------- billing page parts

  /** The card subscription block of `GET /v1/plan` (Administrators), or null when the plan is not Razorpay's. */
  async view(tenantId: string) {
    if (!this.razorpay) return null;
    const row = await this.currentRow(tenantId);
    if (!row) return null;
    const failed =
      row.status === 'pending' || row.status === 'halted' || row.payment_failed_at !== null;
    const ended = ['cancelled', 'completed', 'expired'].includes(row.status);
    const paymentState = ended
      ? 'cancelled'
      : failed && row.status !== 'active'
        ? 'payment_failed'
        : isPaid(row.status, row.verified_at !== null)
          ? 'paid'
          : failed
            ? 'payment_failed'
            : 'paid';
    return {
      provider: 'razorpay' as const,
      subscription_id: row.subscription_id,
      status: row.status,
      plan: row.plan_key,
      interval: row.billing_interval,
      payment_state: paymentState as 'paid' | 'payment_failed' | 'cancelled',
      current_period_end: isoDay(row.current_end),
      renews_on: !ended && !row.cancel_at_period_end ? isoDay(row.current_end) : null,
      cancel_at_period_end: row.cancel_at_period_end,
      update_payment_url: paymentState === 'payment_failed' ? row.short_url : null,
    };
  }

  /**
   * Cancel subscription: at the end of the current period (Razorpay `cancel_at_cycle_end`); the plan stays until then,
   * and the `subscription.cancelled` webhook at that end starts the grace (then Free).
   */
  async cancel(tenantId: string, actorId: string): Promise<void> {
    const r = this.rzp();
    const row = await this.currentRow(tenantId);
    if (!row || ['cancelled', 'completed', 'expired'].includes(row.status)) {
      throw problem.conflict('There is no card subscription to cancel.');
    }
    if (row.cancel_at_period_end) {
      throw problem.conflict('The subscription is already cancelled at the end of the period.');
    }
    let sub: RazorpaySubscription;
    try {
      sub = await r.api.cancelSubscription(row.subscription_id, true);
    } catch (err) {
      throw providerProblem(err);
    }
    await this.identity.tx(async (itx) => {
      await itx.$executeRaw`
        update identity.billing_subscription
           set cancel_at_period_end = true, status = ${knownStatus(sub.status)},
               current_end = coalesce(${fromUnix(sub.current_end)}, current_end), updated_at = now()
         where id = ${row.id}::uuid`;
      await itx.$executeRaw`
        insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
        values (${uuidv7()}::uuid, 'operator.organisation.plan_payment', 'succeeded', null, 'razorpay',
                ${tenantId}::uuid, null,
                ${JSON.stringify({ provider: 'razorpay', subscription_id: row.subscription_id, change: 'cancel_requested', at_period_end: true })}::jsonb)`;
    });
    await this.tenancy.withTenantTx({ tenantId, actorId }, (trx) =>
      this.audit.write(trx, {
        action: 'plan.subscription_cancelled',
        entityType: 'tenant',
        entityId: tenantId,
        before: { cancel_at_period_end: false },
        after: { cancel_at_period_end: true },
        meta: {
          provider: 'razorpay',
          subscription_id: row.subscription_id,
          period_end: isoDay(fromUnix(sub.current_end) ?? row.current_end),
        },
      }),
    );
  }

  /** The organisation's Razorpay invoices (receipts), newest first; links are Razorpay's hosted invoice pages. */
  async invoices(tenantId: string) {
    const r = this.razorpay;
    if (!r) return { data: [] };
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ subscription_id: string }>>`
          select subscription_id from identity.billing_subscription
           where tenant_id = ${tenantId}::uuid and verified_at is not null
           order by created_at desc limit 10`,
    );
    const out: Array<ReturnType<typeof invoiceDto>> = [];
    for (const row of rows) {
      let list: RazorpayInvoice[];
      try {
        list = await r.api.listInvoices(row.subscription_id);
      } catch (err) {
        throw providerProblem(err);
      }
      // a listing filtered by OUR subscription id; anything else Razorpay might add is dropped
      for (const inv of list)
        if (inv.subscription_id === row.subscription_id) out.push(invoiceDto(inv));
    }
    out.sort((a, b) => (b.issued_at ?? '').localeCompare(a.issued_at ?? ''));
    return { data: out };
  }

  /** The plans a tenant could be asked to pay for, checked before a checkout starts. */
  planName(plan: CardPlanKey): string {
    return PLANS[plan].name;
  }
}

function invoiceDto(inv: RazorpayInvoice) {
  const at = (s: number | null | undefined) => fromUnix(s)?.toISOString() ?? null;
  return {
    id: inv.id,
    subscription_id: inv.subscription_id ?? null,
    status: inv.status,
    amount: inv.amount,
    amount_paid: inv.amount_paid ?? null,
    currency: inv.currency,
    issued_at: at(inv.issued_at ?? inv.date),
    paid_at: at(inv.paid_at),
    period_start: isoDay(fromUnix(inv.billing_start)),
    period_end: isoDay(fromUnix(inv.billing_end)),
    url:
      typeof inv.short_url === 'string' && inv.short_url.startsWith('https://')
        ? inv.short_url
        : null,
  };
}

/** The plan row of a card plan paid through Razorpay (activation or recovery); on the sign-in pool. */
export async function writeRazorpayPlan(
  itx: IdentityTx,
  tenantId: string,
  plan: CardPlanKey,
  subscriptionId: string,
  by: string,
  recovered: boolean,
): Promise<void> {
  // the UTC day, as every other writer of the plan row (never the database session's time zone)
  const today = new Date().toISOString().slice(0, 10);
  if (recovered) {
    await itx.$executeRaw`
      update identity.tenant_plan
         set plan_key = ${plan}, payment = 'card', contract_end = null, grace_days = null, lapse_recorded_at = null,
             reminders_sent = '{}', provider = 'razorpay', provider_ref = ${subscriptionId}, updated_at = now(),
             updated_by = ${by}
       where tenant_id = ${tenantId}::uuid`;
    return;
  }
  await itx.$executeRaw`
    insert into identity.tenant_plan
      (tenant_id, plan_key, payment, asset_limit, user_limit, addons, contract_start, contract_end, grace_days,
       provider, provider_ref, reminders_sent, lapse_recorded_at, updated_at, updated_by)
    values (${tenantId}::uuid, ${plan}, 'card', null, null, '{}', ${today}::date, null, null, 'razorpay', ${subscriptionId},
            '{}', null, now(), ${by})
    on conflict (tenant_id) do update
      set plan_key = excluded.plan_key, payment = 'card', asset_limit = null, user_limit = null, addons = '{}',
          contract_start = excluded.contract_start, contract_end = null, grace_days = null, provider = 'razorpay',
          provider_ref = excluded.provider_ref, reminders_sent = '{}', lapse_recorded_at = null, updated_at = now(),
          updated_by = excluded.updated_by`;
}
