import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Webhook signatures (M5-HOOK-02, ED-74). The secret is `whsec_` + 32 random bytes in base64url (43 characters); its
 * UTF-8 bytes are the HMAC key. The signature is HMAC-SHA256 over `<X-Timestamp>.<body>` (the exact bytes sent),
 * hex, sent as `X-Signature: v1=<hex>`; while a rotated-out secret still signs, `v1=<new>,v1=<old>`.
 */
export const SECRET_PATTERN = /^whsec_[A-Za-z0-9_-]{43}$/;

export const newWebhookSecret = (): string => `whsec_${randomBytes(32).toString('base64url')}`;

export const signPayload = (secret: string, timestamp: number | string, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex');

/** The `X-Signature` value: one `v1=` entry per secret, the current one first. */
export const signatureHeader = (
  secrets: readonly string[],
  timestamp: number | string,
  body: string,
): string => secrets.map((s) => `v1=${signPayload(s, timestamp, body)}`).join(',');

/**
 * What a receiver does (the user guide shows the same in Node and Python): any `v1=` entry matches the HMAC of
 * `<timestamp>.<body>` and the timestamp is within `toleranceSeconds` of now.
 */
export function verifySignature(
  secret: string,
  header: string,
  timestamp: string,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  const expected = Buffer.from(signPayload(secret, timestamp, body), 'hex');
  return header
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='))
    .some((part) => {
      const given = Buffer.from(part.slice(3), 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}

/**
 * Seconds to wait after the `attempt`-th failed attempt (1-based): `base` x 5^(attempt-1), at most 7 hours, then
 * +-20 % jitter. With base 60 s: 1 min, 5 min, 25 min, about 2 h, 7 h, 7 h, 7 h: 8 attempts over about 24 hours.
 */
export function retryDelaySeconds(
  attempt: number,
  baseSeconds: number,
  random = Math.random,
): number {
  const plain = Math.min(7 * 3600, baseSeconds * 5 ** Math.max(0, attempt - 1));
  return Math.max(0, Math.round(plain * (0.8 + 0.4 * random())));
}
