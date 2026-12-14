import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Cashfree's webhook signature (ED-85; cashfree.com/docs/api-reference/payments/latest/subscription/webhook-signature),
 * checked in constant time. Pure, for the unit tests.
 *
 * `x-webhook-signature` = base64 of HMAC-SHA256 over `x-webhook-timestamp` + the RAW request body (no separator),
 * under the account's secret key. The timestamp is checked for freshness by the adapter (replays of an old delivery
 * are refused; Cashfree recommends a 5-minute window).
 */
export function webhookSignature(secretKey: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secretKey)
    .update(timestamp + rawBody)
    .digest('base64');
}

export function verifyWebhookSignature(
  secretKey: string,
  timestamp: unknown,
  rawBody: string,
  signature: unknown,
): boolean {
  if (typeof timestamp !== 'string' || !/^\d{9,16}$/.test(timestamp)) return false;
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const a = Buffer.from(webhookSignature(secretKey, timestamp, rawBody), 'base64');
  const b = Buffer.from(signature, 'base64');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The time a timestamp header says, in ms (Cashfree sends milliseconds; seconds are accepted too). */
export function timestampMs(timestamp: string): number {
  const n = Number(timestamp);
  return n > 1e12 ? n : n * 1000;
}
