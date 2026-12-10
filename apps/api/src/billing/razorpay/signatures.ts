import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Razorpay's signatures (ED-79), checked in constant time. Pure, for the unit tests.
 *
 *  - Checkout of a subscription (razorpay.com/docs/payments/subscriptions/integration-guide, "verify payment
 *    signature"): `razorpay_signature` = hex HMAC-SHA256 of `razorpay_payment_id + "|" + subscription_id` under the
 *    KEY SECRET. The subscription id is OURS (the one this server created for the organisation), never the one the
 *    browser sent back.
 *  - Webhooks (razorpay.com/docs/webhooks/validate-test): `X-Razorpay-Signature` = hex HMAC-SHA256 of the raw request
 *    body under the WEBHOOK SECRET (a different secret, set on the dashboard's webhook).
 */
export function hmacHex(secret: string, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/** Constant-time comparison of a received hex signature with the expected one (false for any malformed input). */
export function signatureMatches(expectedHex: string, received: unknown): boolean {
  if (typeof received !== 'string' || !/^[0-9a-f]{64}$/i.test(received)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(received.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyCheckoutSignature(
  keySecret: string,
  paymentId: string,
  subscriptionId: string,
  signature: unknown,
): boolean {
  return signatureMatches(hmacHex(keySecret, `${paymentId}|${subscriptionId}`), signature);
}

export function verifyWebhookSignature(
  webhookSecret: string,
  rawBody: string | Buffer,
  signature: unknown,
): boolean {
  return signatureMatches(hmacHex(webhookSecret, rawBody), signature);
}
