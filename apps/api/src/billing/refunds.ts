import { Injectable, Logger } from '@nestjs/common';
import { type CardPlanKey } from '../control-plane/index.js';
import { IdentityDb, type IdentityTx } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { Prisma } from '../tenancy/index.js';
import {
  ProviderError,
  type ProviderKind,
  type RefundResult,
  VerificationError,
  type WebhookFact,
} from './adapters/adapter.js';
import { money } from './gst.js';
import { InvoiceService } from './invoices.js';
import { ProviderRegistry } from './providers.service.js';

/**
 * AUDIT B.159: `owed` is a refund the engine owes, recorded in the transaction that found it owed (the money taken),
 * not yet sent to the provider; the console shows it as `requested`.
 */
export type RefundStatus = 'owed' | 'requested' | 'pending' | 'processed' | 'failed';

/** One refund as the operator console shows it (`OperatorRefund` of the contract). */
export interface RefundDto {
  id: string;
  amount: number;
  currency: string;
  status: Exclude<RefundStatus, 'owed'>;
  reason: string;
  requested_by: string;
  created_at: string;
  processed_at: string | null;
  failure_reason: string | null;
  credit_note_number: string | null;
}

/** One paid payment of an organisation with what was given back (`OperatorPayment` of the contract). */
export interface PaymentDto {
  id: string;
  kind: 'first' | 'renewal';
  subscription_id: string;
  plan: CardPlanKey;
  interval: 'monthly' | 'yearly';
  provider: ProviderKind;
  provider_label: string;
  currency: string;
  amount: number;
  refunded_amount: number;
  refundable_amount: number;
  paid_at: string | null;
  invoice_number: string | null;
  refunds: RefundDto[];
  /** 0.8.3: `paid`, or `refused` (refused for the customer's location and refunded in full). */
  status: 'paid' | 'refused';
  /** 0.8.3: the location evidence of the payment (null before 0.8.3). */
  location: PaymentLocationDto | null;
}

/** 0.8.3: the evidence of where the customer is, as the operator console shows it with a payment. */
export interface PaymentLocationDto {
  billing_country: string | null;
  ip_country: string | null;
  card_country: string | null;
  /** The provider reported the card as issued outside India (true), in India (false), or said nothing (null). */
  card_international: boolean | null;
  decided: 'india' | 'abroad';
  basis: string;
  mismatch: boolean;
}

interface PaymentRow {
  id: string;
  kind: 'first' | 'renewal';
  status: string;
  tenant_id: string | null;
  subscription_id: string;
  reference: string;
  plan_key: CardPlanKey;
  billing_interval: 'monthly' | 'yearly';
  provider_id: string | null;
  provider_kind: ProviderKind;
  provider_label: string | null;
  currency: string;
  amount_total: bigint | number;
  refunded_amount: bigint | number;
  provider_payment_id: string | null;
  paid_at: Date | null;
  invoice_id: string | null;
  invoice_number: string | null;
  billing_country: string | null;
  ip_country: string | null;
  card_country: string | null;
  payer_international: boolean | null;
  location: 'india' | 'abroad' | null;
  location_basis: string | null;
  location_mismatch: boolean;
}

interface RefundRow {
  id: string;
  payment_id: string;
  tenant_id: string | null;
  provider_id: string | null;
  amount: bigint | number;
  currency: string;
  status: RefundStatus;
  reason: string;
  requested_by: string;
  provider_refund_id: string | null;
  failure_reason: string | null;
  credit_note_id: string | null;
  credit_note_number: string | null;
  created_at: Date;
  processed_at: Date | null;
}

const n = (v: bigint | number) => Number(v);

/** The cause of an automatic refund in its key (`auto-<cause>-<payment id>`), as the operator audit names it. */
const OWED_CAUSES: Record<string, string> = {
  gst: 'export_gst',
  location: 'location_mismatch',
  unfinished: 'unfinished_signup',
};

/**
 * OUR reference of a refund, sent to the provider (`notes.refund`): `atr` + the last 20 hex digits of its id (23
 * characters: PayU's token takes at most 23; Cashfree's `refund_id` and idempotency key; Razorpay's notes).
 */
export function refundReference(id: string): string {
  return `atr${id.replace(/-/g, '').slice(-20)}`;
}

/**
 * How much of a payment may still be refunded, and the amount of a request (0.7.2): `requested` (minor units) or, when
 * absent, all that is left. Pure, for the unit tests. Throws the API's problems.
 */
export function refundAmount(
  payment: { status: string; amount_total: number; refunded_amount: number; currency: string },
  requested: number | null | undefined,
): number {
  if (payment.status !== 'paid') {
    throw problem.conflict('Only a paid payment can be refunded.');
  }
  const left = payment.amount_total - payment.refunded_amount;
  if (left <= 0) throw problem.conflict('This payment was already refunded in full.');
  const amount = requested ?? left;
  if (!Number.isInteger(amount) || amount < 1 || amount > left) {
    throw problem.validation(
      [
        {
          pointer: '/amount',
          code: 'too-large',
          message: `At most ${money(left, payment.currency)} of this payment can still be refunded.`,
        },
      ],
      'The refund is larger than what is left of the payment.',
    );
  }
  return amount;
}

/** The column list and joins of a payment and of a refund (fixed SQL fragments; every value is bound). */
const PAYMENT_SELECT = `p.id::text as id, p.kind, p.status, p.tenant_id::text as tenant_id,
  p.subscription_id::text as subscription_id, s.reference, s.plan_key, s.billing_interval, p.provider_id::text as provider_id,
  p.provider_kind, pp.label as provider_label, p.currency, p.amount_total, p.refunded_amount, p.provider_payment_id,
  p.paid_at, i.id::text as invoice_id, i.number as invoice_number, p.billing_country, p.ip_country, p.card_country,
  p.payer_international, p.location, p.location_basis, p.location_mismatch`;
const PAYMENT_FROM = `identity.billing_payment p
  join identity.plan_subscription s on s.id = p.subscription_id
  left join identity.payment_provider pp on pp.id = p.provider_id
  left join identity.billing_invoice i on i.payment_id = p.id and i.kind = 'invoice'`;
const REFUND_SELECT = `r.id::text as id, r.payment_id::text as payment_id, r.tenant_id::text as tenant_id,
  r.provider_id::text as provider_id, r.amount, r.currency, r.status, r.reason, r.requested_by, r.provider_refund_id,
  r.failure_reason, r.credit_note_id::text as credit_note_id, c.number as credit_note_number, r.created_at,
  r.processed_at`;
const PAYMENTS = Prisma.raw(`${PAYMENT_SELECT} from ${PAYMENT_FROM}`);
const REFUNDS = Prisma.raw(`${REFUND_SELECT} from identity.billing_refund r
  left join identity.billing_invoice c on c.id = r.credit_note_id`);

/**
 * Refunds an operator makes from the console (0.7.2, ED-85 phase 2), on the sign-in pool like the rest of the payments
 * engine. A refund goes through THE PROVIDER THAT TOOK THE PAYMENT (`adapter.refund`), in full or in part, never above
 * what is left of the payment; it is idempotent: the console's `idempotency_key` (one per dialog) names the refund,
 * so a repeated request answers the first refund and never refunds twice, and the provider gets OUR reference too
 * (`refundReference`). The amount is reserved on the payment (`refunded_amount`) before the provider is asked, so two
 * operators cannot refund the same money; a refusal releases it.
 *
 * Accepted by the provider (pending or processed): the GST credit note is issued in the same transaction (its own
 * series, CN/...; the GST of a partial refund in proportion), then rendered, stored and mailed to the customer; it is
 * in the customer's Plan and billing invoice list. A refund the provider later reports failed keeps its credit note
 * (a GST document is never deleted): the operator refunds by hand on the provider's dashboard. Unreachable provider:
 * the refund stays `requested` with the amount reserved (nothing is known; it is never sent again by us), and the
 * provider's webhook settles it. The subscription is NOT changed by a refund (the plan stays until its period ends;
 * cancelling is a separate action).
 */
@Injectable()
export class RefundService {
  private readonly logger = new Logger(RefundService.name);

  constructor(
    private readonly identity: IdentityDb,
    private readonly registry: ProviderRegistry,
    private readonly invoices: InvoiceService,
  ) {}

  private async refundsOf(itx: IdentityTx, paymentIds: string[]): Promise<RefundRow[]> {
    if (paymentIds.length === 0) return [];
    return itx.$queryRaw<RefundRow[]>`
      select ${REFUNDS} where r.payment_id = any(${paymentIds}::uuid[]) order by r.created_at`;
  }

  private refundDto(r: RefundRow): RefundDto {
    return {
      id: r.id,
      amount: n(r.amount),
      currency: r.currency,
      status: r.status === 'owed' ? 'requested' : r.status,
      reason: r.reason,
      requested_by: r.requested_by,
      created_at: r.created_at.toISOString(),
      processed_at: r.processed_at?.toISOString() ?? null,
      failure_reason: r.failure_reason,
      credit_note_number: r.credit_note_number,
    };
  }

  private paymentDto(p: PaymentRow, refunds: RefundRow[]): PaymentDto {
    const refunded = n(p.refunded_amount);
    return {
      id: p.id,
      kind: p.kind,
      subscription_id: p.reference,
      plan: p.plan_key,
      interval: p.billing_interval,
      provider: p.provider_kind,
      provider_label:
        p.provider_label ??
        (p.provider_kind === 'fake' ? 'Built-in test provider' : p.provider_kind),
      currency: p.currency,
      amount: n(p.amount_total),
      refunded_amount: refunded,
      refundable_amount: p.status === 'paid' ? Math.max(0, n(p.amount_total) - refunded) : 0,
      paid_at: p.paid_at?.toISOString() ?? null,
      invoice_number: p.invoice_number,
      refunds: refunds.filter((r) => r.payment_id === p.id).map((r) => this.refundDto(r)),
      status: p.status === 'paid' ? 'paid' : 'refused',
      location:
        p.location && p.location_basis
          ? {
              billing_country: p.billing_country,
              ip_country: p.ip_country,
              card_country: p.card_country,
              card_international: p.payer_international,
              decided: p.location,
              basis: p.location_basis,
              mismatch: p.location_mismatch,
            }
          : null,
    };
  }

  /**
   * The organisation's paid payments (newest 20) with their refunds, as the console shows them; since 0.8.3 also the
   * payments refused for the customer's location (refunded in full), with the evidence.
   */
  async paymentsOf(tenantId: string): Promise<PaymentDto[]> {
    return this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<PaymentRow[]>`
        select ${PAYMENTS} where p.tenant_id = ${tenantId}::uuid
           and (p.status = 'paid' or (p.status = 'failed' and p.location_mismatch and p.paid_at is not null))
         order by p.paid_at desc nulls last, p.created_at desc limit 20`;
      const refunds = await this.refundsOf(
        itx,
        rows.map((r) => r.id),
      );
      return rows.map((r) => this.paymentDto(r, refunds));
    });
  }

  private async paymentOf(itx: IdentityTx, paymentId: string): Promise<PaymentDto> {
    const rows = await itx.$queryRaw<PaymentRow[]>`
      select ${PAYMENTS} where p.id = ${paymentId}::uuid`;
    return this.paymentDto(rows[0]!, await this.refundsOf(itx, [paymentId]));
  }

  private async byKey(key: string): Promise<RefundRow | null> {
    const rows = await this.identity.tx(
      (itx) => itx.$queryRaw<RefundRow[]>`select ${REFUNDS} where r.idempotency_key = ${key}`,
    );
    return rows[0] ?? null;
  }

  /** Whether this key already names a refund of this payment (a repeated request: answered, nothing sent again). */
  async peek(key: string, tenantId: string, paymentId: string): Promise<boolean> {
    const r = await this.byKey(key);
    return r !== null && r.payment_id === paymentId && r.tenant_id === tenantId;
  }

  /**
   * Refunds `amount` (minor units; absent: all that is left) of one of the organisation's paid payments through the
   * provider that took it. `replayed`: the same `idempotencyKey` was already used for this payment; the first refund is
   * answered as it is now and nothing is sent again. Problems: 404 (not the organisation's payment), 409 (not paid,
   * already refunded in full, the key used for another payment, the provider removed), 422 at `/amount`, 502 (the
   * provider refused or could not be reached; a refusal is recorded as `failed`).
   */
  async refund(input: {
    /** The organisation (null: a payment of a creation without one, refunded by the engine itself). */
    tenantId: string | null;
    paymentId: string;
    amount?: number | null;
    reason: string;
    idempotencyKey: string;
    requestedBy: string;
    now?: Date;
  }): Promise<{ refund: RefundDto; payment: PaymentDto; replayed: boolean }> {
    const now = input.now ?? new Date();
    const earlier = await this.byKey(input.idempotencyKey);
    if (earlier) {
      if (earlier.payment_id !== input.paymentId || earlier.tenant_id !== input.tenantId) {
        throw problem.conflict(
          'This idempotency key was already used for another refund: open the dialog again.',
        );
      }
      const payment = await this.identity.tx((itx) => this.paymentOf(itx, input.paymentId));
      return { refund: this.refundDto(earlier), payment, replayed: true };
    }
    const head = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<PaymentRow[]>`
        select ${PAYMENTS} where p.id = ${input.paymentId}::uuid and p.tenant_id is not distinct from ${input.tenantId}::uuid`,
    );
    if (!head[0]) throw problem.notFound('No payment with this id in this organisation.');
    const provider = await this.registry.byId(head[0].provider_id, head[0].provider_kind);
    if (!provider || !head[0].provider_payment_id) {
      throw problem.conflict(
        "The provider that took this payment was removed, so it cannot refund it from here: refund it on the provider's dashboard.",
      );
    }
    // reserve the amount on the locked payment: two refunds can never give back more than was paid
    const reserved = await this.identity.tx(async (itx) => {
      const locked = await itx.$queryRaw<
        Array<{ status: string; amount_total: bigint; refunded_amount: bigint; currency: string }>
      >`
        select status, amount_total, refunded_amount, currency from identity.billing_payment
         where id = ${input.paymentId}::uuid for update`;
      const p = locked[0]!;
      const amount = refundAmount(
        {
          status: p.status,
          amount_total: n(p.amount_total),
          refunded_amount: n(p.refunded_amount),
          currency: p.currency,
        },
        input.amount,
      );
      const id = uuidv7();
      const inserted = await itx.$executeRaw`
        insert into identity.billing_refund
          (id, payment_id, tenant_id, provider_id, provider_kind, currency, amount, reason, status, idempotency_key,
           requested_by)
        values (${id}::uuid, ${input.paymentId}::uuid, ${input.tenantId}::uuid, ${head[0]!.provider_id}::uuid,
                ${head[0]!.provider_kind}, ${p.currency}, ${amount}, ${input.reason.slice(0, 500)}, 'requested',
                ${input.idempotencyKey}, ${input.requestedBy.slice(0, 320)})
        on conflict (idempotency_key) do nothing`;
      if (inserted === 0) return null;
      await itx.$executeRaw`
        update identity.billing_payment set refunded_amount = refunded_amount + ${amount}, updated_at = now()
         where id = ${input.paymentId}::uuid`;
      return { id, amount, currency: p.currency };
    });
    if (!reserved) {
      // the same key, sent twice at the same moment: the first one is answered
      return this.refund(input);
    }
    const sent = await this.send(
      reserved.id,
      reserved.amount,
      input.reason,
      { ...head[0], provider_payment_id: head[0].provider_payment_id! },
      provider,
      now,
    );
    if (!sent.ok) {
      throw new ApiProblem({
        code: 'payment-provider-error',
        detail: sent.refused
          ? `The payment provider refused the refund: ${sent.message}. Nothing was refunded.`
          : "The payment provider could not be reached, so the refund's result is not known. Do not refund again: check the provider's dashboard (its webhook settles the refund here).",
      });
    }
    const [refund, payment] = await this.identity.tx(async (itx) => {
      const r = await itx.$queryRaw<RefundRow[]>`
        select ${REFUNDS} where r.id = ${reserved.id}::uuid`;
      return [r[0]!, await this.paymentOf(itx, input.paymentId)] as const;
    });
    return { refund: this.refundDto(refund), payment, replayed: false };
  }

  /**
   * The provider part of a refund already recorded and reserved (`requested`): `adapter.refund` through the provider
   * that took the payment with OUR reference, then the accepted state and the credit note (rendered and mailed). A
   * refusal fails the refund (the amount released); no answer leaves it `requested` with the reason (the provider's
   * webhook settles it; it is never sent again by us).
   */
  private async send(
    id: string,
    amount: number,
    reason: string,
    head: { provider_payment_id: string; id: string; reference: string },
    provider: NonNullable<Awaited<ReturnType<ProviderRegistry['byId']>>>,
    now: Date,
  ): Promise<{ ok: true } | { ok: false; refused: boolean; message: string }> {
    let result: RefundResult;
    try {
      result = await provider.adapter.refund(head.provider_payment_id, amount, {
        reason: reason.slice(0, 100),
        refund: refundReference(id),
        payment: head.id,
        subscription: head.reference,
      });
    } catch (err) {
      const refused =
        err instanceof VerificationError ||
        (err instanceof ProviderError && err.status >= 400 && err.status < 500);
      const message = err instanceof ProviderError ? err.providerMessage : 'refused';
      if (refused) {
        await this.fail(id, `The provider refused the refund: ${message}`.slice(0, 300), now);
      } else {
        await this.identity.tx(
          (itx) =>
            itx.$executeRaw`
              update identity.billing_refund
                 set failure_reason = ${"The provider did not answer: the refund's result is not known. Check the provider's dashboard; its webhook settles it."},
                     updated_at = now()
               where id = ${id}::uuid`,
        );
      }
      return { ok: false, refused, message };
    }
    const creditNoteId = await this.accept(id, result.status, result.refundId, now);
    if (creditNoteId) await this.invoices.finish(creditNoteId);
    return { ok: true };
  }

  /**
   * AUDIT B.159 (H4): a refund the engine owes (a payment that must not count, the GST of an export, a payment refused
   * for its location, an unfinished sign-up), recorded INSIDE the caller's transaction, the one that took the money
   * in: `owed`, its amount reserved on the payment, idempotent per `key` (a second call answers the same refund). The
   * caller sends it after its commit (`executeOwed`); when that never happens (the process stopped, the call threw),
   * the hourly renewals job does (`runOwed`). Answers the refund's id, or null when nothing is left to refund.
   */
  async owe(
    itx: IdentityTx,
    input: { paymentId: string; amount: number; reason: string; key: string },
  ): Promise<string | null> {
    const id = uuidv7();
    const inserted = await itx.$queryRaw<Array<{ id: string }>>`
      insert into identity.billing_refund
        (id, payment_id, tenant_id, provider_id, provider_kind, currency, amount, reason, status, idempotency_key,
         requested_by)
      select ${id}::uuid, p.id, p.tenant_id, p.provider_id, p.provider_kind, p.currency, ${input.amount},
             ${input.reason.slice(0, 500)}, 'owed', ${input.key}, 'system'
        from identity.billing_payment p
       where p.id = ${input.paymentId}::uuid and ${input.amount} > 0
         and p.amount_total - p.refunded_amount >= ${input.amount}
      on conflict (idempotency_key) do nothing
      returning id::text as id`;
    if (inserted[0]) {
      await itx.$executeRaw`
        update identity.billing_payment set refunded_amount = refunded_amount + ${input.amount}, updated_at = now()
         where id = ${input.paymentId}::uuid`;
      return inserted[0].id;
    }
    const earlier = await itx.$queryRaw<Array<{ id: string }>>`
      select id::text as id from identity.billing_refund
       where idempotency_key = ${input.key} and payment_id = ${input.paymentId}::uuid`;
    return earlier[0]?.id ?? null;
  }

  /**
   * AUDIT B.159 (H4): sends an owed refund (`owe`) through the provider that took the payment, once: it is claimed
   * (`owed` -> `requested`) first, so the caller after its commit and the hourly job never both send it. Audited for
   * the operators (`operator.billing.payment_refunded`, `automatic: true`, the cause from the key, `detail` added).
   * Never throws for the provider: a refund it refused or could not be asked is logged (refund it on the provider's
   * dashboard) and answered `manual`. Null: not owed any more (already sent).
   */
  async executeOwed(
    id: string,
    now: Date = new Date(),
    detail: Record<string, unknown> = {},
  ): Promise<'refunded' | 'manual' | null> {
    const claimed = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<
          Array<{ payment_id: string; amount: bigint; reason: string; idempotency_key: string }>
        >`
          update identity.billing_refund set status = 'requested', updated_at = now()
           where id = ${id}::uuid and status = 'owed'
          returning payment_id::text as payment_id, amount, reason, idempotency_key`,
    );
    const r = claimed[0];
    if (!r) return null;
    const head = (
      await this.identity.tx(
        (itx) => itx.$queryRaw<PaymentRow[]>`select ${PAYMENTS} where p.id = ${r.payment_id}::uuid`,
      )
    )[0];
    const provider = head
      ? await this.registry.byId(head.provider_id, head.provider_kind).catch(() => null)
      : null;
    let outcome: 'refunded' | 'manual' = 'manual';
    if (!head || !provider || !head.provider_payment_id) {
      await this.fail(
        id,
        "The provider that took this payment was removed, so it cannot refund it from here: refund it on the provider's dashboard.",
        now,
      );
    } else {
      const sent = await this.send(
        id,
        n(r.amount),
        r.reason,
        { ...head, provider_payment_id: head.provider_payment_id },
        provider,
        now,
      );
      if (sent.ok) outcome = 'refunded';
    }
    if (outcome === 'manual') {
      this.logger.error(
        `automatic refund ${id} of payment ${r.payment_id} (${r.reason}) did not go through: refund it on the provider's dashboard`,
      );
    }
    const cause = /^auto-([a-z]+)-/.exec(r.idempotency_key)?.[1] ?? 'automatic';
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`
          insert into identity.operator_audit (id, action, outcome, operator_id, subject, tenant_id, request_id, detail)
          values (${uuidv7()}::uuid, 'operator.billing.payment_refunded',
                  ${outcome === 'refunded' ? 'succeeded' : 'failed'}, null, 'scheduler', ${head?.tenant_id ?? null}::uuid,
                  null, ${JSON.stringify({
                    automatic: true,
                    cause: OWED_CAUSES[cause] ?? cause,
                    payment_id: r.payment_id,
                    subscription_id: head?.reference ?? null,
                    provider: head?.provider_kind ?? null,
                    amount: n(r.amount),
                    currency: head?.currency ?? null,
                    full: head ? n(r.amount) === n(head.amount_total) : null,
                    ...detail,
                  })}::jsonb)`,
    );
    return outcome;
  }

  /**
   * AUDIT B.159 (H4): the owed refunds nobody sent (older than 10 minutes: the caller sends its own at once), for the
   * hourly renewals job. `only` limits it to the payments of these subscriptions (the tests). Answers how many were
   * sent.
   */
  async runOwed(now: Date = new Date(), opts: { only?: string[] } = {}): Promise<number> {
    const scope = opts.only
      ? Prisma.sql` and p.subscription_id = any(${opts.only}::uuid[])`
      : Prisma.empty;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ id: string }>>`
          select r.id::text as id from identity.billing_refund r
            join identity.billing_payment p on p.id = r.payment_id
           where r.status = 'owed' and r.created_at < ${new Date(now.getTime() - 10 * 60_000)} ${scope}
           order by r.created_at limit 100`,
    );
    let done = 0;
    for (const row of rows) {
      try {
        if ((await this.executeOwed(row.id, now)) !== null) done++;
      } catch (err) {
        this.logger.error(`owed refund ${row.id} not sent: ${String(err)}`);
      }
    }
    if (done > 0) this.logger.warn(`${done} owed refund(s) sent by the renewals job`);
    return done;
  }

  /**
   * The provider accepted a refund (its answer, or a webhook for one whose answer was lost): its state, the
   * provider's id, and the credit note (once). Returns the credit note to render and mail.
   */
  private async accept(
    id: string,
    status: 'pending' | 'processed',
    providerRefundId: string | null,
    now: Date,
  ): Promise<string | null> {
    return this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<
        Array<{
          payment_id: string;
          amount: bigint;
          reason: string;
          status: RefundStatus;
          credit_note_id: string | null;
        }>
      >`
        select payment_id::text as payment_id, amount, reason, status, credit_note_id::text as credit_note_id
          from identity.billing_refund where id = ${id}::uuid for update`;
      const r = rows[0];
      if (!r || r.status === 'failed' || r.status === 'processed') return null;
      let creditNoteId = r.credit_note_id;
      if (!creditNoteId) {
        const inv = await itx.$queryRaw<Array<{ id: string }>>`
          select id::text as id from identity.billing_invoice where payment_id = ${r.payment_id}::uuid and kind = 'invoice'`;
        if (inv[0]) {
          creditNoteId = await this.invoices.creditNoteInTx(
            itx,
            inv[0].id,
            n(r.amount),
            `refund, ${r.reason}`,
            now,
          );
        }
      }
      await itx.$executeRaw`
        update identity.billing_refund
           set status = ${status}, provider_refund_id = coalesce(${providerRefundId?.slice(0, 100) ?? null}, provider_refund_id),
               credit_note_id = ${creditNoteId}::uuid, failure_reason = null,
               processed_at = case when ${status === 'processed'} then ${now} else processed_at end, updated_at = now()
         where id = ${id}::uuid`;
      await itx.$executeRaw`
        update identity.billing_payment
           set refund_id = coalesce(${providerRefundId?.slice(0, 100) ?? null}, refund_id), refunded_at = ${now},
               updated_at = now()
         where id = ${r.payment_id}::uuid`;
      return r.credit_note_id ? null : creditNoteId;
    });
  }

  /** A refund that will not happen: failed, and its amount released on the payment (its credit note, if any, stays). */
  private async fail(id: string, reason: string, now: Date): Promise<boolean> {
    return this.identity.tx(async (itx) => {
      const rows = await itx.$queryRaw<Array<{ payment_id: string; amount: bigint }>>`
        update identity.billing_refund
           set status = 'failed', failure_reason = ${reason.slice(0, 300)}, failed_at = ${now}, updated_at = now()
         where id = ${id}::uuid and status in ('requested','pending')
        returning payment_id::text as payment_id, amount`;
      const r = rows[0];
      if (!r) return false;
      await itx.$executeRaw`
        update identity.billing_payment
           set refunded_amount = greatest(0, refunded_amount - ${n(r.amount)}), updated_at = now()
         where id = ${r.payment_id}::uuid`;
      return true;
    });
  }

  /**
   * A provider's signed refund event (0.7.2): the refund it names (by the provider's refund id or OUR reference) moves
   * to the state the event says. Returns the webhook's outcome, or null when it names no refund of ours.
   */
  async applyWebhook(
    providerId: string,
    fact: WebhookFact,
    now = new Date(),
  ): Promise<string | null> {
    const refs = [fact.refundId, fact.refundReference].filter((r): r is string => Boolean(r));
    if (refs.length === 0 || !fact.refundStatus) return null;
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ id: string; status: RefundStatus; credit_note_id: string | null }>>`
          select id::text as id, status, credit_note_id::text as credit_note_id from identity.billing_refund
           where provider_id = ${providerId}::uuid
             and (provider_refund_id = any(${refs}::text[])
                  or ('atr' || right(replace(id::text, '-', ''), 20)) = any(${refs}::text[]))
           limit 1`,
    );
    const r = rows[0];
    if (!r) return null;
    if (fact.refundStatus === 'failed') {
      const changed = await this.fail(
        r.id,
        r.credit_note_id
          ? "The provider reported the refund failed after it was accepted: the credit note stays issued, so refund the amount by hand on the provider's dashboard."
          : 'The provider reported the refund failed.',
        now,
      );
      if (changed) this.logger.warn(`refund ${r.id} failed at the provider`);
      return changed ? 'refund_failed' : 'unchanged';
    }
    if (r.status === 'processed' || r.status === 'failed') return 'unchanged';
    if (fact.refundStatus === 'pending' && r.status === 'pending') return 'unchanged';
    // the provider's own id is kept; OUR reference (Cashfree's refund_id) is not one
    const theirs = fact.refundId && !/^atr[0-9a-f]{20}$/.test(fact.refundId) ? fact.refundId : null;
    const creditNoteId = await this.accept(r.id, fact.refundStatus, theirs, now);
    if (creditNoteId) await this.invoices.finish(creditNoteId);
    return `refund_${fact.refundStatus}`;
  }
}
