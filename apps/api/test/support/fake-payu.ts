import { createHash, randomBytes, randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small fake PayU India for the payment tests (ED-85 phase 2: standing instructions). Its answers are the RECORDED
 * SHAPES of PayU's documentation (docs.payu.in: `verify_payment`, `pre_debit_SI`, `si_transaction`,
 * `cancel_refund_transaction`, `mandate_revoke`, `upi_mandate_revoke`; HTTP 200 with a JSON body, `{"status":0,
 * "msg":"Invalid Hash."}` for a wrong key or salt), ids and amounts made up. The hashes are computed here on their
 * own (PayU's side), not with the api's code. The merchant key and salt are generated at run time: nothing
 * realistic-looking is in the repository. Never calls PayU.
 *
 * The tests drive what PayU does: `pay(form)` (the customer paid on PayU's hosted page: the request hash is checked,
 * the transaction recorded, a standing instruction registered when asked, and the fields PayU posts back to surl/furl
 * answered with their reverse hash), `settle(txnid, status)` (a pending payment completed), `callback(txnid)` (the
 * same fields again, as PayU's payment webhook posts them).
 */

type Mode = 'CC' | 'DC' | 'UPI';

export interface FakePayuTxn {
  txnid: string;
  mihpayid: string;
  amount: string;
  status: 'success' | 'failure' | 'pending';
  mode: Mode;
  si: boolean;
  fields: Record<string, string>;
}

const sha512 = (s: string) => createHash('sha512').update(s, 'utf8').digest('hex');
const digits = (n: number) =>
  Array.from({ length: n }, (_, i) => String(randomInt(i === 0 ? 1 : 0, 10))).join('');

export class FakePayu {
  /** 6 alphanumerics, like PayU's merchant keys; generated per run. */
  readonly key = randomBytes(6)
    .toString('base64')
    .replace(/[^A-Za-z0-9]/g, 'x')
    .slice(0, 6);
  /** 32 characters, like PayU's salt (version 1); generated per run. */
  readonly salt = randomBytes(16).toString('hex');
  readonly txns = new Map<string, FakePayuTxn>();
  readonly mandates = new Map<string, { status: 'active' | 'revoked'; mode: Mode }>();
  readonly preDebits = new Map<string, Record<string, unknown>>();
  readonly refunds: Array<{ mihpayid: string; token: string; amount: string }> = [];
  /** Every server call (command and var1), for assertions. */
  readonly requests: Array<{ command: string; var1: string; vars: Record<string, string> }> = [];
  /** The next N calls answer this HTTP status (a 5xx: retried reads; PayU down). */
  failNext: { status: number; count: number } | null = null;
  /** What the next `si_transaction` does. */
  debitOutcome: 'captured' | 'failed' | 'in progress' = 'captured';
  /** `pre_debit_SI` answers this refusal (status 0) when set. */
  preDebitRefusal: string | null = null;
  private server: Server | null = null;
  port = 0;

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server!.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  /** PayU's request hash of a hosted checkout form (its own computation). */
  requestHash(f: Record<string, string>): string {
    const base = [
      f.key,
      f.txnid,
      f.amount,
      f.productinfo,
      f.firstname,
      f.email,
      f.udf1 ?? '',
      f.udf2 ?? '',
      f.udf3 ?? '',
      f.udf4 ?? '',
      f.udf5 ?? '',
    ].join('|');
    return sha512(
      f.si === '1' ? `${base}||||||${f.si_details}|${this.salt}` : `${base}||||||${this.salt}`,
    );
  }

  /** The reverse hash PayU sends back. */
  responseHash(f: Record<string, string>): string {
    const s = `${this.salt}|${f.status}||||||${f.udf5 ?? ''}|${f.udf4 ?? ''}|${f.udf3 ?? ''}|${f.udf2 ?? ''}|${f.udf1 ?? ''}|${f.email}|${f.firstname}|${f.productinfo}|${f.amount}|${f.txnid}|${f.key}`;
    return sha512(f.additional_charges ? `${f.additional_charges}|${s}` : s);
  }

  /**
   * The customer paid on PayU's hosted page: the posted form is checked like PayU does (key, request hash), the
   * transaction recorded (a standing instruction registered with `si=1`), and the fields PayU posts back answered.
   */
  pay(
    form: { action: string; fields: Record<string, string> },
    opts: { mode?: Mode; status?: 'success' | 'failure' | 'pending' } = {},
  ): Record<string, string> {
    const f = form.fields;
    if (!form.action.endsWith('/_payment')) throw new Error('fake PayU: not the _payment URL');
    if (f.key !== this.key) throw new Error('fake PayU: wrong key');
    if (f.hash !== this.requestHash(f)) throw new Error('fake PayU: request hash mismatch');
    if (!/^\d+\.\d{2}$/.test(f.amount ?? '')) throw new Error('fake PayU: amount format');
    const mode = opts.mode ?? 'CC';
    const status = opts.status ?? 'success';
    const mihpayid = digits(11);
    const si = f.si === '1';
    const out: Record<string, string> = {
      mihpayid,
      mode,
      status,
      unmappedstatus:
        status === 'success' ? 'captured' : status === 'pending' ? 'pending' : 'failed',
      key: f.key!,
      txnid: f.txnid!,
      amount: f.amount!,
      discount: '0.00',
      net_amount_debit: f.amount!,
      addedon: new Date().toISOString().slice(0, 19).replace('T', ' '),
      productinfo: f.productinfo!,
      firstname: f.firstname!,
      lastname: '',
      email: f.email!,
      phone: f.phone ?? '',
      udf1: f.udf1 ?? '',
      udf2: f.udf2 ?? '',
      udf3: '',
      udf4: '',
      udf5: '',
      field9: status === 'success' ? 'Transaction is Successful' : 'Transaction failed',
      payment_source: si && status === 'success' ? 'sist' : 'payu',
      PG_TYPE: mode === 'UPI' ? 'UPI-PG' : 'CC-PG',
      bank_ref_num: digits(12),
      bankcode: mode === 'UPI' ? 'UPI' : 'CC',
      error: status === 'success' ? 'E000' : 'E001',
      error_Message: status === 'success' ? 'No Error' : 'Bank was unable to authenticate.',
      ...(mode === 'UPI' ? {} : { cardnum: 'XXXXXXXXXXXX2346', card_token: digits(8) }),
    };
    out.hash = this.responseHash(out);
    this.txns.set(f.txnid!, {
      txnid: f.txnid!,
      mihpayid,
      amount: f.amount!,
      status,
      mode,
      si,
      fields: out,
    });
    if (si && status !== 'failure') this.mandates.set(mihpayid, { status: 'active', mode });
    return out;
  }

  /** A pending transaction completed (or failed) on PayU's side. */
  settle(txnid: string, status: 'success' | 'failure') {
    const t = this.txns.get(txnid);
    if (!t) throw new Error(`fake PayU: no transaction ${txnid}`);
    t.status = status;
    t.fields = {
      ...t.fields,
      status,
      unmappedstatus: status === 'success' ? 'captured' : 'failed',
    };
    if (status === 'success' && t.si) {
      t.fields.payment_source = 'sist';
      this.mandates.set(t.mihpayid, { status: 'active', mode: t.mode });
    }
    t.fields.hash = this.responseHash(t.fields);
  }

  /** The fields PayU's payment webhook posts for a transaction now (form-encoded). */
  callback(txnid: string): string {
    const t = this.txns.get(txnid);
    if (!t) throw new Error(`fake PayU: no transaction ${txnid}`);
    return new URLSearchParams(t.fields).toString();
  }

  private send(res: ServerResponse, status: number, body: unknown) {
    const text = JSON.stringify(body);
    // PayU labels its JSON answers text/html
    res.writeHead(status, { 'content-type': 'text/html; charset=UTF-8' });
    res.end(text);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url ?? '/', this.baseUrl);
    if (req.method !== 'POST' || url.pathname !== '/merchant/postservice.php') {
      return this.send(res, 404, { status: 0, msg: 'not found' });
    }
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      return this.send(res, this.failNext.status, { status: 0, msg: 'server error' });
    }
    const vars = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
    const { key, command = '', var1 = '', hash } = vars;
    this.requests.push({ command, var1, vars });
    if (key !== this.key || hash !== sha512(`${key}|${command}|${var1}|${this.salt}`)) {
      return this.send(res, 200, { status: 0, msg: 'Invalid Hash.' });
    }
    switch (command) {
      case 'verify_payment': {
        const ids = var1.split('|');
        const details: Record<string, unknown> = {};
        let found = 0;
        for (const id of ids) {
          const t = this.txns.get(id);
          if (!t) {
            details[id] = { mihpayid: 'Not Found', status: 'Not Found' };
            continue;
          }
          found++;
          details[id] = {
            mihpayid: t.mihpayid,
            request_id: '',
            bank_ref_num: t.fields.bank_ref_num ?? '',
            amt: t.amount,
            transaction_amount: t.amount,
            txnid: t.txnid,
            additional_charges: '0.00',
            productinfo: t.fields.productinfo ?? '',
            firstname: t.fields.firstname ?? '',
            bankcode: t.fields.bankcode ?? '',
            udf1: t.fields.udf1 ?? '',
            udf2: t.fields.udf2 ?? '',
            field9: t.fields.field9 ?? '',
            error_code: t.fields.error ?? 'E000',
            addedon: t.fields.addedon ?? '',
            payment_source: t.fields.payment_source ?? 'payu',
            card_type: t.mode === 'UPI' ? null : 'MAST',
            error_Message: t.fields.error_Message ?? 'NO ERROR',
            net_amount_debit: Number(t.amount),
            disc: '0.00',
            mode: t.mode,
            PG_TYPE: t.fields.PG_TYPE ?? 'CC-PG',
            card_no: t.mode === 'UPI' ? '' : '512345XXXXXX2346',
            status: t.status,
            unmappedstatus: t.fields.unmappedstatus ?? '',
            card_token: null,
          };
        }
        return this.send(res, 200, {
          status: found > 0 ? 1 : 0,
          msg: `${found} out of ${ids.length} Transactions Fetched Successfully`,
          transaction_details: details,
        });
      }
      case 'pre_debit_SI': {
        const v = JSON.parse(var1) as Record<string, string>;
        const m = this.mandates.get(v.authpayuid ?? '');
        if (!m || m.status !== 'active') {
          return this.send(res, 200, {
            status: 0,
            action: 'MANDATE_PRE_DEBIT',
            message: 'Mandate is not active',
          });
        }
        if (this.preDebitRefusal) {
          return this.send(res, 200, {
            status: 0,
            action: 'MANDATE_PRE_DEBIT',
            message: this.preDebitRefusal,
          });
        }
        this.preDebits.set(v.invoiceDisplayNumber ?? v.requestId ?? '', v);
        return this.send(
          res,
          200,
          m.mode === 'UPI'
            ? { status: 1, action: 'MANDATE_PRE_DEBIT', message: 'Request Processed Successfully' }
            : {
                invoiceid: digits(8),
                approvedStatus: 'na',
                invoiceStatus: 'unpaid',
                amount: v.amount,
                status: 1,
                message: 'Invoice Created Successfully',
                action: 'MANDATE_PRE_DEBIT',
              },
        );
      }
      case 'si_transaction': {
        const v = JSON.parse(var1) as Record<string, string>;
        const txnid = v.txnid ?? '';
        const pre = this.preDebits.get(v.invoiceDisplayNumber ?? '');
        const m = this.mandates.get(v.authpayuid ?? '');
        const ok =
          this.debitOutcome !== 'failed' &&
          m?.status === 'active' &&
          pre !== undefined &&
          pre.amount === v.amount &&
          !this.txns.has(txnid);
        const status = ok ? this.debitOutcome : 'failed';
        if (ok) {
          const mihpayid = digits(11);
          const fields: Record<string, string> = {
            mihpayid,
            mode: m!.mode,
            status: status === 'captured' ? 'success' : 'pending',
            unmappedstatus: status === 'captured' ? 'captured' : 'in progress',
            key: this.key,
            txnid,
            amount: v.amount!,
            productinfo: 'Recurring',
            firstname: '',
            email: v.email ?? '',
            udf1: '',
            udf2: '',
            payment_source: 'sist',
            field9: 'Transaction Completed Successfully',
          };
          fields.hash = this.responseHash(fields);
          this.txns.set(txnid, {
            txnid,
            mihpayid,
            amount: v.amount!,
            status: status === 'captured' ? 'success' : 'pending',
            mode: m!.mode,
            si: false,
            fields,
          });
        }
        return this.send(res, 200, {
          status: 1,
          message: 'Transaction Processed successfully',
          details: {
            [txnid]: {
              authpayuid: v.authpayuid,
              transactionid: txnid,
              amount: v.amount,
              user_credentials: '',
              card_token: '',
              payuid: '',
              status,
              field9: ok
                ? status === 'captured'
                  ? 'Transaction Completed Successfully'
                  : '92|Transaction Initiated'
                : 'Basic authentication check failed',
              phone: v.phone ?? '',
              email: v.email ?? '',
            },
          },
        });
      }
      case 'cancel_refund_transaction': {
        const t = [...this.txns.values()].find((x) => x.mihpayid === var1);
        if (!t) return this.send(res, 200, { status: 0, msg: 'transaction not exists' });
        if (!vars.var2)
          return this.send(res, 200, { status: 0, msg: 'token is empty', mihpayid: var1 });
        this.refunds.push({ mihpayid: var1, token: vars.var2, amount: vars.var3 ?? '' });
        return this.send(res, 200, {
          status: 1,
          msg: 'Refund Request Queued',
          request_id: digits(10),
          bank_ref_num: null,
          mihpayid: Number(var1),
          error_code: 102,
        });
      }
      case 'mandate_revoke':
      case 'upi_mandate_revoke': {
        const v = JSON.parse(var1) as Record<string, string>;
        const m = this.mandates.get(v.authPayuId ?? '');
        if (!m || m.status !== 'active') {
          return this.send(res, 200, {
            status: 0,
            action: 'MANDATE_REVOKE',
            message: 'Mandate is not active',
          });
        }
        m.status = 'revoked';
        return this.send(res, 200, {
          status: 1,
          action: 'MANDATE_REVOKE',
          message:
            command === 'upi_mandate_revoke'
              ? 'Mandate Revoke request processed successfully'
              : 'Mandate Revoked Successfully',
        });
      }
      default:
        return this.send(res, 200, { status: 0, msg: 'Invalid command name' });
    }
  }
}

/** The api's settings for a fake PayU. */
export function payuSettings(fake: FakePayu): Record<string, string> {
  return {
    PAYU_BASE_URL: fake.baseUrl,
    OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
  };
}
