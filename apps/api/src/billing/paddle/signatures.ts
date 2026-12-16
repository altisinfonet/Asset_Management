import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Paddle Billing's webhook signature (ED-89; https://developer.paddle.com/webhooks/signature-verification), checked in
 * constant time. Pure, for the unit tests.
 *
 * The `Paddle-Signature` header is `ts=<unix seconds>;h1=<hex>`: `h1` is the hex HMAC-SHA256 of `<ts>:<raw body>` (the
 * timestamp, a colon, the request body exactly as received) under the notification destination's secret key
 * (`pdl_ntfset_...`). "During secret rotation, more than one `h1` is returned": any of them may match. The timestamp's
 * freshness is checked by the adapter (a replay of an old delivery is refused); the event id is recorded once per
 * provider by the engine (a replay inside the window changes nothing).
 */
export function paddleSignature(secret: string, ts: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
}

/** The header's parts: the timestamp and every `h1` (null when the header is malformed). */
export function parseSignatureHeader(header: unknown): { ts: string; h1: string[] } | null {
  if (typeof header !== 'string' || header.length > 1000) return null;
  let ts: string | null = null;
  const h1: string[] = [];
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 'ts' && /^\d{9,11}$/.test(value)) ts = value;
    if (key === 'h1' && /^[0-9a-f]{64}$/i.test(value)) h1.push(value.toLowerCase());
  }
  return ts && h1.length > 0 ? { ts, h1 } : null;
}

/** Whether one of the header's `h1` is the signature of this body (constant time each). */
export function verifyPaddleSignature(secret: string, header: unknown, rawBody: string): boolean {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const expected = Buffer.from(paddleSignature(secret, parsed.ts, rawBody), 'hex');
  let ok = false;
  for (const h of parsed.h1) {
    const given = Buffer.from(h, 'hex');
    if (given.length === expected.length && timingSafeEqual(given, expected)) ok = true;
  }
  return ok;
}

/** The header Paddle would send for this body at `atMs` (ms; the tests and the fake Paddle server sign with it). */
export function signatureHeader(secret: string, rawBody: string, atMs: number): string {
  const t = String(Math.floor(atMs / 1000));
  return `ts=${t};h1=${paddleSignature(secret, t, rawBody)}`;
}
