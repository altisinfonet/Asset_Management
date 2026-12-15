import { OutboundError, type OutboundPolicy, outboundRequest } from '../../outbound/index.js';
import { ProviderError } from '../adapters/adapter.js';
import { commandHash } from './hashes.js';

/**
 * PayU India's server API (ED-85, payments phase 2): every call is a form POST to `merchant/postservice.php?form=2`
 * with `key`, `command`, `var1` (and more `varN`) and `hash` = sha512(key|command|var1|SALT). No client id or
 * OAuth: the merchant key and salt authenticate (docs.payu.in, "API authentication and security"). PayU answers HTTP
 * 200 with a JSON body (labelled text/html) even for a refusal (`{"status":0,"msg":"Invalid Hash."}`), so the
 * body's own status decides.
 *
 * Hosts: test `https://test.payu.in/merchant/postservice.php?form=2` (and `https://test.payu.in/_payment` for the
 * hosted checkout), production `https://info.payu.in/merchant/postservice.php?form=2` (`https://secure.payu.in/
 * _payment`). Every call goes through the outbound client of ED-71 under the SSRF policy, with a time limit and a
 * size limit on the answer.
 *
 * Retries: only reads (`verify_payment`, the mandate status) are retried, twice, after a network failure, a time-out
 * or a 5xx/429. A pre-debit notification, a debit, a refund or a revoke is never retried blindly: the caller sees a
 * provider error and our own records decide (a debit is keyed by its unique txnid: PayU refuses a second one).
 *
 * Errors never carry the salt, a hash or PayU's raw answer: PayU's own `msg`/`message` (cut to 300 characters) or a
 * fixed sentence.
 */

export interface PayuApiOptions {
  /** `https://test.payu.in/merchant/postservice.php?form=2` or `https://info.payu.in/...`. */
  postserviceUrl: string;
  key: string;
  salt: string;
  policy: OutboundPolicy;
  timeoutMs: number;
  readRetries?: number;
  retryDelayMs?: number;
}

/** A transaction as `verify_payment` reports it (`transaction_details[txnid]`). */
export interface PayuTransaction {
  mihpayid?: string | null;
  txnid?: string | null;
  status?: string | null;
  unmappedstatus?: string | null;
  amt?: string | number | null;
  transaction_amount?: string | number | null;
  additional_charges?: string | number | null;
  mode?: string | null;
  payment_source?: string | null;
  card_no?: string | null;
  cardnum?: string | null;
  card_token?: string | null;
  /** `domestic` or `international` (the card's issuing country; GST rule of 2026-12-15). */
  cardCategory?: string | null;
  card_category?: string | null;
  error_code?: string | null;
  error_Message?: string | null;
  field9?: string | null;
  udf1?: string | null;
  udf2?: string | null;
}

export interface PayuSiDebit {
  authpayuid?: string | null;
  transactionid?: string | null;
  amount?: string | null;
  status?: string | null;
  field9?: string | null;
  payuid?: string | null;
}

/** PayU failed: `status` 0 = no answer, 502 = an answer we could not read, 400 = PayU refused (its message). */
export class PayuError extends ProviderError {}

const MAX_BYTES = 1_000_000;
const READS = new Set(['verify_payment', 'check_mandate_status', 'upi_mandate_status']);

export class PayuApi {
  constructor(private readonly opts: PayuApiOptions) {}

  /** `verify_payment`: the transaction of OUR txnid as PayU reports it now (null: PayU has none). */
  async verifyPayment(txnid: string): Promise<PayuTransaction | null> {
    const res = await this.call<{
      status?: unknown;
      msg?: unknown;
      transaction_details?: Record<string, PayuTransaction>;
    }>('verify_payment', txnid);
    if (!res.transaction_details || typeof res.transaction_details !== 'object') {
      throw new PayuError(400, messageOf(res) ?? 'verify_payment answered no transaction');
    }
    const t = res.transaction_details[txnid];
    if (!t || t.status === 'Not Found' || t.mihpayid === 'Not Found') return null;
    return t;
  }

  /**
   * `pre_debit_SI`: the RBI pre-debit notification of a renewal debit, which PayU sends to the customer (cards: an
   * invoice; UPI: through the UPI app). Required before `si_transaction` for cards and UPI: at least 48 hours before
   * the debit (UPI daily and ad hoc mandates: 24), at most 30 days.
   */
  async preDebit(input: {
    authpayuid: string;
    requestId: string;
    debitDate: string;
    amount: string;
    invoiceDisplayNumber: string;
  }): Promise<{ ok: true } | { ok: false; message: string }> {
    const res = await this.call<Record<string, unknown>>('pre_debit_SI', JSON.stringify(input));
    if (res.status === 1 || res.status === '1') return { ok: true };
    return { ok: false, message: messageOf(res) ?? `pre-debit refused (${String(res.status)})` };
  }

  /** `si_transaction`: debits the mandate with a NEW unique txnid; the outer status only acknowledges the call. */
  async siTransaction(input: {
    authpayuid: string;
    invoiceDisplayNumber: string;
    amount: string;
    txnid: string;
    phone: string;
    email: string;
    udf1?: string;
    udf2?: string;
  }): Promise<PayuSiDebit> {
    const res = await this.call<{
      status?: unknown;
      details?: Record<string, PayuSiDebit>;
    }>('si_transaction', JSON.stringify({ udf3: '', udf4: '', udf5: '', ...input }));
    const d = res.details?.[input.txnid];
    if (!d) throw new PayuError(400, messageOf(res) ?? 'the debit was not accepted');
    return d;
  }

  /** `cancel_refund_transaction`: a full or partial refund of a payment (`mihpayid`); `token` is ours, unique. */
  async refund(
    mihpayid: string,
    token: string,
    amount: string,
  ): Promise<{ requestId: string | null }> {
    const res = await this.call<Record<string, unknown>>('cancel_refund_transaction', mihpayid, {
      var2: token,
      var3: amount,
    });
    if (res.status === 1 || res.status === '1') {
      const id = res.request_id;
      return {
        requestId:
          typeof id === 'string' || typeof id === 'number' ? String(id).slice(0, 100) : null,
      };
    }
    throw new PayuError(400, messageOf(res) ?? 'the refund was refused');
  }

  /** `mandate_revoke` (cards, net banking) or `upi_mandate_revoke` (UPI AutoPay); a revoked mandate cannot return. */
  async revokeMandate(
    authpayuid: string,
    requestId: string,
    upi: boolean,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    const res = await this.call<Record<string, unknown>>(
      upi ? 'upi_mandate_revoke' : 'mandate_revoke',
      JSON.stringify({ authPayuId: authpayuid, requestId }),
    );
    if (res.status === 1 || res.status === '1') return { ok: true };
    return { ok: false, message: messageOf(res) ?? 'the mandate was not revoked' };
  }

  /** A harmless authenticated read (the connection test): `verify_payment` of a txnid nobody used. */
  async ping(txnid: string): Promise<void> {
    await this.verifyPayment(txnid);
  }

  private async call<T>(
    command: string,
    var1: string,
    more: Record<string, string> = {},
  ): Promise<T> {
    const retries = READS.has(command) ? (this.opts.readRetries ?? 2) : 0;
    let delay = this.opts.retryDelayMs ?? 300;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once<T>(command, var1, more);
      } catch (err) {
        const transient = !(err instanceof PayuError) || err.status === 0 || err.status >= 500;
        if (!transient || attempt >= retries) throw err;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        delay *= 2;
      }
    }
  }

  private async once<T>(command: string, var1: string, more: Record<string, string>): Promise<T> {
    const form = new URLSearchParams({
      key: this.opts.key,
      command,
      var1,
      ...more,
      hash: commandHash(this.opts.key, command, var1, this.opts.salt),
    }).toString();
    let res;
    try {
      res = await outboundRequest(this.opts.policy, this.opts.postserviceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(form)),
        },
        body: form,
        timeoutMs: this.opts.timeoutMs,
        maxBytes: MAX_BYTES,
      });
    } catch (err) {
      throw new PayuError(0, err instanceof OutboundError ? err.kind : 'network');
    }
    if (res.status === 429 || res.status >= 500)
      throw new PayuError(res.status, `HTTP ${res.status}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8'));
    } catch {
      parsed = undefined;
    }
    if (res.status < 200 || res.status >= 300) {
      throw new PayuError(res.status, messageOf(parsed) ?? `HTTP ${res.status}`);
    }
    if (parsed === undefined || parsed === null || typeof parsed !== 'object') {
      throw new PayuError(502, 'the answer was not JSON');
    }
    // a wrong key or salt: PayU answers the same for both (it cannot tell them apart)
    if (/invalid hash/i.test(messageOf(parsed) ?? '')) throw new PayuError(401, 'Invalid Hash.');
    return parsed as T;
  }
}

/** PayU's own message of an answer (`msg`, `message` or `errorMessage`), cut to 300 characters. */
export function messageOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  for (const k of ['msg', 'message', 'errorMessage', 'error_Message']) {
    const v = b[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 300);
  }
  return null;
}
