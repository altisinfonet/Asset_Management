import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * PayU India's SHA-512 hashes (ED-85, payments phase 2; docs.payu.in "Generate Hash for Request and Response",
 * "Recurring Payments"), lowercase hex, checked in constant time. Pure, for the unit tests. The SALT never leaves
 * the server: every hash is computed here, the browser only carries the request hash PayU checks.
 *
 *  - Hosted checkout request (`_payment`): sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|
 *    udf5||||||SALT); with a standing instruction (`api_version=7`, `si=1`) the exact `si_details` string posted
 *    sits after the five empty udf6-udf10 slots: ...|udf5||||||si_details|SALT.
 *  - The answer PayU posts back (surl/furl, and the payment webhook: "the same hash formula as the browser callback"):
 *    sha512(SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key), prefixed with
 *    `additional_charges|` when PayU sent that field. Recomputed from the values PayU posted.
 *  - Every server call (`merchant/postservice.php?form=2`): sha512(key|command|var1|SALT).
 *  - Card mandate webhooks: sha512(status|authpayuId|notificationType|billingAmount|paymentStartDate|paymentEndDate|
 *    message|eventDate|key|udf1|udf2|udf3|udf4|udf5|SALT); UPI mandate webhooks:
 *    sha512(status|action|authpayuid|dateTime|amount|endDate|SALT).
 */
export const sha512Hex = (data: string): string =>
  createHash('sha512').update(data, 'utf8').digest('hex');

export interface PayuRequestFields {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  si_details?: string;
}

export function requestHash(salt: string, f: PayuRequestFields): string {
  const parts = [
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
    '',
    '',
    '',
    '',
    '',
  ];
  if (f.si_details !== undefined) parts.push(f.si_details);
  parts.push(salt);
  return sha512Hex(parts.join('|'));
}

/** The reverse hash PayU sends with its answer (callback or webhook) for these posted values. */
export function responseHash(salt: string, f: Record<string, string | undefined>): string {
  const parts = [
    salt,
    f.status ?? '',
    '',
    '',
    '',
    '',
    '',
    f.udf5 ?? '',
    f.udf4 ?? '',
    f.udf3 ?? '',
    f.udf2 ?? '',
    f.udf1 ?? '',
    f.email ?? '',
    f.firstname ?? '',
    f.productinfo ?? '',
    f.amount ?? '',
    f.txnid ?? '',
    f.key ?? '',
  ];
  if (f.additional_charges !== undefined && f.additional_charges !== '') {
    parts.unshift(f.additional_charges);
  }
  return sha512Hex(parts.join('|'));
}

export function commandHash(key: string, command: string, var1: string, salt: string): string {
  return sha512Hex(`${key}|${command}|${var1}|${salt}`);
}

/** Constant-time comparison of a received hex SHA-512 with the expected one (false for anything malformed). */
export function hashMatches(expectedHex: string, received: unknown): boolean {
  if (typeof received !== 'string' || !/^[0-9a-f]{128}$/i.test(received)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(received.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The answer PayU posted (surl/furl or the payment webhook) carries a hash only PayU (with our salt) could make. */
export function verifyResponseHash(
  salt: string,
  fields: Record<string, string | undefined>,
): boolean {
  return hashMatches(responseHash(salt, fields), fields.hash);
}

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** A card mandate webhook (modification, cancellation, token deletion). */
export function cardMandateWebhookHash(salt: string, b: Record<string, unknown>): string {
  const si = (b.si_details ?? {}) as Record<string, unknown>;
  return sha512Hex(
    [
      str(b.status),
      str(b.authPayuId ?? b.authpayuid),
      str(b.notificationType),
      str(si.billingAmount),
      str(si.paymentStartDate),
      str(si.paymentEndDate),
      str(b.message),
      str(b.eventDate),
      str(b.key),
      str(b.udf1),
      str(b.udf2),
      str(b.udf3),
      str(b.udf4),
      str(b.udf5),
      salt,
    ].join('|'),
  );
}

/** A UPI mandate webhook (pause, unpause, revoke). */
export function upiMandateWebhookHash(salt: string, b: Record<string, unknown>): string {
  return sha512Hex(
    [
      str(b.status),
      str(b.action),
      str(b.authpayuid ?? b.authPayuId),
      str(b.dateTime),
      str(b.amount),
      str(b.endDate),
      salt,
    ].join('|'),
  );
}

/** Minor units (paise) as PayU's rupee string with two decimals (`349900` -> `"3499.00"`). */
export function rupees(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new Error('amount must be whole paise');
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

/** PayU's rupee amount (`"3499"`, `"3499.5"`, `"3499.00"`, or a number) in paise; null when it is not one. */
export function paiseOf(value: unknown): number | null {
  const s = typeof value === 'number' ? value.toFixed(2) : typeof value === 'string' ? value : '';
  const m = /^\s*(\d{1,12})(?:\.(\d{1,2})\d*)?\s*$/.exec(s);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}
