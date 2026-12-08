/**
 * The before / after view of an audit entry (M5-AUD-01, ED-73). The API redacts every diff when it
 * writes it and again when it reads it; the screen does the same once more, so a secret never
 * reaches the page even if an old entry or a new key slipped past: a value that says `[REDACTED]`,
 * or any value under a key that names a secret, is shown as "Hidden" and its text is dropped here.
 */

/** What the API writes in place of a secret (apps/api/src/audit/redact.ts). */
export const REDACTED = '[REDACTED]';

/** The API's key fragments (apps/api/src/audit/redact.ts) plus the licence key and encrypted forms. */
export const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'totp',
  'otp',
  'recovery',
  'apikey',
  'privatekey',
  'credential',
  'authorization',
  'cookie',
  'masterkey',
  'datakey',
  'csrf',
  'signature',
  'bearer',
  'licensekey',
  'licencekey',
  'ciphertext',
  'envelope',
] as const;

/** True when a field name marks a secret (case and punctuation ignored, like the API). */
export function isSensitiveKey(key: string): boolean {
  const normalised = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalised.includes(fragment));
}

/** A shown value: text, or hidden (never the secret itself), or absent on that side. */
export type DiffValue = { kind: 'text'; text: string } | { kind: 'hidden' } | { kind: 'none' };

export interface DiffRow {
  field: string;
  before: DiffValue;
  after: DiffValue;
}

const NONE: DiffValue = { kind: 'none' };
const HIDDEN: DiffValue = { kind: 'hidden' };

/** Removes secrets anywhere inside a value (nested objects and arrays included). */
function scrub(value: unknown, depth = 0): unknown {
  if (value === REDACTED) return REDACTED;
  if (value === null || typeof value !== 'object' || depth > 8) return value;
  if (Array.isArray(value)) return value.map((item) => scrub(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [
      k,
      isSensitiveKey(k) ? REDACTED : scrub(v, depth + 1),
    ]),
  );
}

/** One side of a field: a secret is hidden; objects become compact JSON. */
export function diffValue(key: string, present: boolean, value: unknown): DiffValue {
  if (!present) return NONE;
  if (isSensitiveKey(key) || value === REDACTED) return HIDDEN;
  if (value === null || value === undefined) return { kind: 'text', text: '' };
  if (typeof value === 'object') return { kind: 'text', text: JSON.stringify(scrub(value)) };
  return { kind: 'text', text: String(value) };
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/**
 * The rows of the change table: one per field that is on either side, in the order the fields
 * first appear (before, then the ones only in after).
 */
export function diffRows(diff: unknown): DiffRow[] {
  const body = record(diff);
  const before = record(body?.before);
  const after = record(body?.after);
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return keys.map((field) => ({
    field,
    before: diffValue(field, !!before && field in before, before?.[field]),
    after: diffValue(field, !!after && field in after, after?.[field]),
  }));
}

/** The extra details of an entry (`diff.meta`), one value per key, secrets hidden. */
export function detailRows(diff: unknown): Array<{ field: string; value: DiffValue }> {
  const meta = record(record(diff)?.meta);
  if (!meta) return [];
  return Object.entries(meta).map(([field, value]) => ({
    field,
    value: diffValue(field, true, value),
  }));
}
