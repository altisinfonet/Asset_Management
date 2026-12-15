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
} = {
  charge: 'paid',
  refund: 'processed',
  connection: 'ok',
  phone: 'card',
  payments: new Map(),
  charges: [],
  refunds: [],
  cancelledMandates: [],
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
    const providerPaymentId = `fakepay_${randomUUID().replace(/-/g, '')}`;
    const providerOrderId = `fakeorder_${randomUUID().replace(/-/g, '')}`;
    const mandate = req.mandate
      ? {
          customerId: req.customerId ?? `fakecust_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
          tokenId: `faketoken_${randomUUID().replace(/-/g, '').slice(0, 20)}`,
          method: req.method === 'upi' ? ('upi' as const) : ('card' as const),
          label: req.method === 'upi' ? 'Test UPI AutoPay (fake)' : 'Test card ending 4242',
          status: 'active' as const,
        }
      : null;
    fakeProviderControl.payments.set(providerPaymentId, {
      providerPaymentId,
      providerOrderId,
      status: 'paid',
      amount: req.amount,
      currency: req.currency,
      failureReason: null,
      mandate,
    });
    return { kind: 'paid', providerOrderId, providerPaymentId, mandate };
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
      providerOrderId: null,
      tokenId: str(body.token_id),
      mandateStatus: event === 'mandate.cancelled' ? 'cancelled' : null,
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

  async cancelMandate(m: { tokenId: string | null }): Promise<void> {
    if (m.tokenId) fakeProviderControl.cancelledMandates.push(m.tokenId);
  }
}
