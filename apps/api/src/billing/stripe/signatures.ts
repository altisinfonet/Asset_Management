import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Stripe's webhook signature (ED-99; https://docs.stripe.com/webhooks#verify-manually), checked in constant time.
 * Pure, for the unit tests.
 *
 * The `Stripe-Signature` header is `t=<unix seconds>,v1=<hex>[,v1=<hex>...][,v0=<hex>]`: each `v1` is the hex
 * HMAC-SHA256 of `<t>.<raw body>` (the timestamp, a dot, the request body exactly as received) under the endpoint's
 * signing secret (`whsec_...`, the whole string is the key). "Stripe generates signatures using a hash-based message
 * authentication code (HMAC) with SHA-256 ... the v1 scheme"; while a secret is rolled, several `v1` are sent and any
 * may match. `v0` (test signatures of an old scheme) is never accepted. The timestamp's freshness is checked by the
 * adapter (Stripe's libraries use a tolerance of 300 seconds); the event id is recorded once per provider by the
 * engine (a replay inside the window changes nothing).
 */
export function stripeSignature(secret: string, t: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
}

/** The header's parts: the timestamp and every `v1` (null when the header is malformed or has no `v1`). */
export function parseStripeSignatureHeader(header: unknown): { t: string; v1: string[] } | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || value.length > 2000) return null;
  let t: string | null = null;
  const v1: string[] = [];
  for (const part of value.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (key === 't' && /^\d{9,11}$/.test(v)) t = v;
    if (key === 'v1' && /^[0-9a-f]{64}$/i.test(v)) v1.push(v.toLowerCase());
  }
  return t && v1.length > 0 ? { t, v1 } : null;
}

/** Whether one of the header's `v1` is the signature of this body (constant time each). */
export function verifyStripeSignature(secret: string, header: unknown, rawBody: string): boolean {
  const parsed = parseStripeSignatureHeader(header);
  if (!parsed) return false;
  const expected = Buffer.from(stripeSignature(secret, parsed.t, rawBody), 'hex');
  let ok = false;
  for (const h of parsed.v1) {
    const given = Buffer.from(h, 'hex');
    if (given.length === expected.length && timingSafeEqual(given, expected)) ok = true;
  }
  return ok;
}

/** The header Stripe would send for this body at `atMs` (ms; the tests and the fake Stripe server sign with it). */
export function stripeSignatureHeader(
  secret: string | string[],
  rawBody: string,
  atMs: number,
): string {
  const t = String(Math.floor(atMs / 1000));
  const secrets = Array.isArray(secret) ? secret : [secret];
  return [`t=${t}`, ...secrets.map((s) => `v1=${stripeSignature(s, t, rawBody)}`)].join(',');
}
