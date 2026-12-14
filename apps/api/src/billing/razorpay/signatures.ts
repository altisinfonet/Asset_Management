import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Razorpay's signatures (ED-79, ED-85), checked in constant time. Pure, for the unit tests.
 *
 *  - Checkout of an ORDER (razorpay.com/docs/payments/payment-gateway/web-integration/standard, "verify payment
 *    signature"; recurring payments use the same Checkout): `razorpay_signature` = hex HMAC-SHA256 of
 *    `order_id + "|" + razorpay_payment_id` under the KEY SECRET. The order id is OURS (the one this server created
 *    for the payment), never the one the browser sent back.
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

export function verifyOrderSignature(
  keySecret: string,
  orderId: string,
  paymentId: string,
  signature: unknown,
): boolean {
  return signatureMatches(hmacHex(keySecret, `${orderId}|${paymentId}`), signature);
}

export function verifyWebhookSignature(
  webhookSecret: string,
  rawBody: string | Buffer,
  signature: unknown,
): boolean {
  return signatureMatches(hmacHex(webhookSecret, rawBody), signature);
}
