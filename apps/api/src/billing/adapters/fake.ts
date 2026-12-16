import { createHash, randomUUID } from 'node:crypto';
import { hmacHex, signatureMatches } from '../razorpay/signatures.js';
import {
  type ChargeRequest,
  type ChargeResult,
  type CheckoutRequest,
  type CheckoutStart,
  MANDATE_METHODS,
  type MandateMethod,
  type PaymentProviderAdapter,
  ProviderError,
  type ProviderPayment,
  type RefundResult,
  VerificationError,
  type WebhookFact,
  PROVIDER_CURRENCY_SUPPORT,
} from './adapter.js';

/**
 * What the fake provider does next (development, tests and the e2e suites; never in production). A test sets it and
 * puts it back: `charge` decides a renewal charge (`paid` at once, `pending` until the test settles it with
 * {@link settleFakePayment} or a signed fake webhook, `failed`).
 */
export const fakeProviderControl: {
  charge: 'paid' | 'pending' | 'failed';
  /** A refund: processed at once, pending (a webhook settles it), refused, or the provider unreachable. */
  refund: 'processed' | 'pending' | 'failed' | 'unreachable';
  connection: 'ok' | 'failed';
  /** 0.7.2: which checkouts need the payer's mobile number: a card only (Razorpay), or always (Cashfree, PayU). */
  phone: 'card' | 'always';
  /** Payments the fake knows (pending ones until settled). */
  payments: Map<string, ProviderPayment>;
  /** Every charge asked for, in order (the tests check amounts and timing). */
  charges: Array<{ amount: number; currency: string; at: Date; subscriptionRef: string }>;
  /** Every refund asked for (with our refund reference when one was sent). */
  refunds: Array<{ providerPaymentId: string; amount: number; reference?: string }>;
  cancelledMandates: string[];
  /**
   * AUDIT B.102: a first checkout is paid at once (`paid`, the default) or waits for the browser like a real provider
   * (`browser`: an order; the test pays it with {@link payByOrder} and sends the signed webhook).
   */
  checkout: 'paid' | 'browser';
  /** AUDIT B.102: whether a pending renewal charge can still be stopped (`cancelCharge`). */
  chargeCancel: 'cancelled' | 'not_cancellable';
  /**
   * GST rule of 2026-12-15: the payer's card is reported as issued outside India (true), in India (false), or not
   * reported (null, the default since 0.8.3). UPI AutoPay is always reported Indian.
   */
  international: boolean | null;
  /** 0.8.3: the card's issuing country the fake names (null: none, the default). */
  cardCountry: string | null;
  /** Test helper: the payer pays the order of a `browser` checkout; answers the payment id. */
  payByOrder(orderId: string, opts?: { amount?: number | null }): string;
} = {
  charge: 'paid',
  refund: 'processed',
  connection: 'ok',
  phone: 'card',
  payments: new Map(),
  charges: [],
  refunds: [],
  cancelledMandates: [],
  checkout: 'paid',
  chargeCancel: 'cancelled',
  international: null,
  cardCountry: null,
  payByOrder(orderId, opts = {}) {
    const found = [...fakeProviderControl.payments.values()].find(
      (p) => p.providerOrderId === orderId,
    );
    if (!found?.providerPaymentId) throw new Error(`no fake order ${orderId}`);
    fakeProviderControl.payments.set(found.providerPaymentId, {
      ...found,
      status: 'paid',
      ...(opts.amount !== undefined ? { amount: opts.amount } : {}),
    });
    return found.providerPaymentId;
  },
};

/** Test helper: a pending fake payment is now paid or failed (as the provider would report it). */
export function settleFakePayment(providerPaymentId: string, status: 'paid' | 'failed'): void {
  const p = fakeProviderControl.payments.get(providerPaymentId);
  if (!p) throw new Error(`no fake payment ${providerPaymentId}`);
  fakeProviderControl.payments.set(providerPaymentId, {
    ...p,
    status,
    failureReason: status === 'failed' ? 'The bank declined the debit (fake).' : null,
  });
}

/**
 * The fake provider (ED-77, ED-85): takes no money. A checkout is "paid" at once with a mandate, so the whole engine
 * (subscription, renewals, invoices, credit notes) runs in development, tests and the mock. Its webhooks are signed
 * with the provider's `webhook_secret` (HMAC-SHA256 of the raw body, header `x-fake-signature`), so the webhook
 * route, its signature check and its per-provider de-duplication are tested exactly like Razorpay's. The built-in
 * fake (no provider row, `PAYMENT_PROVIDER=fake` outside production) has no webhook.
 */
export class FakeAdapter implements PaymentProviderAdapter {
  readonly kind = 'fake' as const;

  constructor(
    private readonly webhookSecret: string | null,
    private readonly inrAutoDebitLimit: number,
  ) {}

  /** The currencies of its recurring payments (0.8.2, `PROVIDER_CURRENCY_SUPPORT`). */
  supportedCurrencies(): readonly string[] | 'any' {
    return PROVIDER_CURRENCY_SUPPORT.fake;
  }

  autoDebitLimit(currency: string): number | null {
    return currency === 'INR' ? this.inrAutoDebitLimit : null;
  }

  async testConnection(): Promise<{ ok: true } | { ok: false; error: string }> {
    return fakeProviderControl.connection === 'ok'
      ? { ok: true }
      : { ok: false, error: 'The fake provider refused the keys (test setting).' };
  }

  /** Both, like Razorpay without a restriction: the page asks card or UPI AutoPay. */
  mandateMethods(): readonly MandateMethod[] {
    return MANDATE_METHODS;
  }

  /** Like Razorpay (a card needs the mobile number), or like Cashfree and PayU (always) when a test says so. */
  requiresPhone(method: MandateMethod | null): boolean {
    return fakeProviderControl.phone === 'always' || method === 'card';
  }

  async createCheckout(req: CheckoutRequest): Promise<CheckoutStart> {
    // UPI AutoPay is Indian; a card is what the test set
    const upi = req.method === 'upi';
    const international = upi ? false : fakeProviderControl.international;
    const cardCountry = upi ? 'IN' : fakeProviderControl.cardCountry;
    const providerPaymentId = `fakepay_${randomUUID().replace(/-/g, '')}`;
    const providerOrderId = `fakeorder_${randomUUID().replace(/-/g, '')}`;
    const mandate = req.mandate
      ? {
          customerId: req.customerId ?? `fakecust_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
          tokenId: `faketoken_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
          method: req.method === 'upi' ? ('upi' as const) : ('card' as const),
          label: req.method === 'upi' ? 'Test UPI AutoPay (fake)' : 'Test card ending 4242',
          status: 'active' as const,
          international,
          cardCountry,
        }
      : null;
    const browser = fakeProviderControl.checkout === 'browser';
    fakeProviderControl.payments.set(providerPaymentId, {
      providerPaymentId,
      providerOrderId,
      status: browser ? 'pending' : 'paid',
      amount: req.amount,
      currency: req.currency,
      failureReason: null,
      mandate,
      international,
      cardCountry,
    });
    if (browser) {
      return {
        kind: 'browser',
        providerOrderId,
        customerId: mandate?.customerId ?? null,
        checkout: {
          keyId: null,
          orderId: providerOrderId,
          customerId: mandate?.customerId ?? null,
          recurring: mandate !== null,
        },
      };
    }
    return {
      kind: 'paid',
      providerOrderId,
      providerPaymentId,
      mandate,
      international,
      cardCountry,
    };
  }

  async verifyCheckout(expected: {
    providerOrderId: string;
    amount: number;
    currency: string;
  }): Promise<ProviderPayment> {
    // the fake's checkouts are paid at once: there is never a browser answer to verify
    throw new VerificationError(
      `no_browser_checkout_${expected.providerOrderId ? 'order' : 'none'}`,
    );
  }

  async chargeMandate(req: ChargeRequest): Promise<ChargeResult> {
    fakeProviderControl.charges.push({
      amount: req.amount,
      currency: req.currency,
      at: new Date(),
      subscriptionRef: req.subscriptionRef,
    });
    if (!req.tokenId)
      return { status: 'failed', providerOrderId: null, reason: 'No saved payment method.' };
    const providerOrderId = `fakeorder_${randomUUID().replace(/-/g, '')}`;
    if (fakeProviderControl.charge === 'failed') {
      return { status: 'failed', providerOrderId, reason: 'The bank declined the debit (fake).' };
    }
    const providerPaymentId = `fakepay_${randomUUID().replace(/-/g, '')}`;
    fakeProviderControl.payments.set(providerPaymentId, {
      providerPaymentId,
      providerOrderId,
      status: fakeProviderControl.charge === 'paid' ? 'paid' : 'pending',
      amount: req.amount,
      currency: req.currency,
      failureReason: null,
      mandate: null,
    });
    return fakeProviderControl.charge === 'paid'
      ? { status: 'paid', providerOrderId, providerPaymentId }
      : { status: 'pending', providerOrderId, providerPaymentId };
  }

  async fetchPayment(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<ProviderPayment> {
    const byId = ref.providerPaymentId
      ? fakeProviderControl.payments.get(ref.providerPaymentId)
      : [...fakeProviderControl.payments.values()].find(
          (p) => p.providerOrderId === ref.providerOrderId,
        );
    return (
      byId ?? {
        providerPaymentId: ref.providerPaymentId,
        providerOrderId: ref.providerOrderId,
        status: 'pending',
        amount: null,
        currency: null,
        failureReason: null,
        mandate: null,
      }
    );
  }

  parseWebhook(
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): WebhookFact {
    if (
      !this.webhookSecret ||
      !signatureMatches(hmacHex(this.webhookSecret, rawBody), headers['x-fake-signature'])
    ) {
      throw new VerificationError('webhook_signature');
    }
    let body: {
      id?: unknown;
      event?: unknown;
      payment_id?: unknown;
      order_id?: unknown;
      token_id?: unknown;
      refund_id?: unknown;
    };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new VerificationError('not_json');
    }
    const event = typeof body.event === 'string' ? body.event.slice(0, 100) : 'unknown';
    const eventId =
      typeof body.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(body.id)
        ? body.id
        : `sha256:${createHash('sha256').update(rawBody).digest('hex').slice(0, 64)}`;
    const str = (v: unknown) => (typeof v === 'string' && v.length <= 100 ? v : null);
    return {
      eventId,
      event,
      kind: event.startsWith('payment.')
        ? 'payment'
        : event.startsWith('mandate.')
          ? 'mandate'
          : event.startsWith('refund.')
            ? 'refund'
            : 'ignored',
      providerPaymentId: str(body.payment_id),
      providerOrderId: str(body.order_id),
      tokenId: str(body.token_id),
      mandateStatus:
        event === 'mandate.cancelled'
          ? 'cancelled'
          : event === 'mandate.confirmed'
            ? 'active'
            : event === 'mandate.paused'
              ? 'paused'
              : null,
      // 0.7.2: `refund.processed` / `refund.failed` with the refund's id (ours or the fake's)
      ...(event.startsWith('refund.')
        ? {
            refundId: str(body.refund_id),
            refundStatus:
              event === 'refund.processed'
                ? ('processed' as const)
                : event === 'refund.failed'
                  ? ('failed' as const)
                  : ('pending' as const),
          }
        : {}),
    };
  }

  async refund(
    providerPaymentId: string,
    amount: number,
    notes: Record<string, string> = {},
  ): Promise<RefundResult> {
    if (fakeProviderControl.refund === 'failed') throw new VerificationError('refund_failed');
    if (fakeProviderControl.refund === 'unreachable') throw new ProviderError(0, 'unreachable');
    fakeProviderControl.refunds.push({
      providerPaymentId,
      amount,
      ...(notes.refund ? { reference: notes.refund } : {}),
    });
    return {
      refundId: `fakerfnd_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
      status: fakeProviderControl.refund === 'pending' ? 'pending' : 'processed',
    };
  }

  /** AUDIT B.102: a pending charge stops (it reports failed) unless a test says the debit can no longer be stopped. */
  async cancelCharge(ref: {
    providerOrderId: string | null;
    providerPaymentId: string | null;
  }): Promise<'cancelled' | 'not_cancellable'> {
    if (fakeProviderControl.chargeCancel === 'not_cancellable') return 'not_cancellable';
    const p = ref.providerPaymentId
      ? fakeProviderControl.payments.get(ref.providerPaymentId)
      : null;
    if (p && p.status === 'pending' && p.providerPaymentId) {
      fakeProviderControl.payments.set(p.providerPaymentId, {
        ...p,
        status: 'failed',
        failureReason: 'Cancelled before the debit (fake).',
      });
    }
    return 'cancelled';
  }

  async cancelMandate(m: { tokenId: string | null }): Promise<void> {
    if (m.tokenId) fakeProviderControl.cancelledMandates.push(m.tokenId);
  }
}
