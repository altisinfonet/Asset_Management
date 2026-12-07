import { licenseData, newLicenseId, type MockLicense, type MockSeat } from './license-handlers';
import type { RegistryData } from './registry-fixtures';
import { registry } from './registry-state';
import { normKey } from './w3-import-parse';

/**
 * The licence and licence seat imports of the mock (M5-LIC-04, ED-66), mirroring
 * apps/api/src/importer/handlers/license.ts and license-seat.ts: licences matched by product name
 * (ignoring case), seats created only (a holder with a seat of the licence is skipped, a row past the
 * last free seat is refused, already in the dry run), and the licence key never shown in the row
 * report or the error report.
 */

/** The `localStorage` key of the licence mock state (license-handlers.ts). */
const LICENSE_STORE_KEY = 'at-mock-licenses-v1';

/** Writes the licence state through to storage after an import changed it in place. */
export function saveLicenses(): void {
  try {
    globalThis.localStorage?.setItem(LICENSE_STORE_KEY, JSON.stringify(licenseData()));
  } catch {
    // storage unavailable or full: memory only
  }
}

/** What a row report shows instead of the key cell. */
export const MASKED = '[hidden]';

const loose = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The words of the licence key field (its key, label and synonyms) and a few more, as the API has them. */
const KEY_HEADERS = new Set(
  [
    'key',
    'Licence key',
    'product key',
    'license key',
    'licence key',
    'serial',
    'serial number',
    'activation key',
    'serial key',
    'cd key',
    'activation code',
    'licence code',
    'license code',
  ].map(loose),
);

/** Does this header name a licence key (apps/api/src/importer/secrets.ts `isKeyHeader`)? */
export function isKeyHeader(header: string): boolean {
  if (KEY_HEADERS.has(loose(header))) return true;
  return header
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((w) => w === 'key' || w === 'keys');
}

/**
 * The columns of a licence import that hold a key, masked in every response (samples, column
 * examples, row reports, error report): the column mapped to the key and every key-named column.
 */
export function secretColumns(job: {
  entity_type: string;
  headers?: readonly string[] | null;
  mapping?: { columns?: Array<{ index: number; target: string | null }> } | null;
}): Set<number> {
  if (job.entity_type !== 'license') return new Set();
  const out = new Set(
    (job.mapping?.columns ?? []).filter((c) => c.target === 'key').map((c) => c.index),
  );
  (job.headers ?? []).forEach((h, i) => {
    if (isKeyHeader(h)) out.add(i);
  });
  return out;
}

/** The sample rows and column examples of a job with the secret cells masked. */
export function maskedSamples(
  job: Parameters<typeof secretColumns>[0],
  profile: unknown,
  samples: unknown,
): { profile: unknown; samples: unknown } {
  const secrets = secretColumns(job);
  if (secrets.size === 0) return { profile, samples };
  return {
    profile: Array.isArray(profile)
      ? (profile as Array<Record<string, unknown>>).map((c, i) =>
          secrets.has(typeof c.index === 'number' ? c.index : i) && Array.isArray(c.samples)
            ? { ...c, samples: (c.samples as string[]).map((v) => (v === '' ? '' : MASKED)) }
            : c,
        )
      : profile,
    samples: Array.isArray(samples)
      ? (samples as string[][]).map((r) => maskCells(r, secrets))
      : samples,
  };
}

/** The API's 409 `no-free-seat` sentence for a full licence (singular and plural as the API writes them). */
export const fullLicenceText = (seats: number): string =>
  seats === 0
    ? 'The licence has no seats.'
    : seats === 1
      ? 'The only seat of the licence is in use.'
      : `All ${seats} seats of the licence are in use.`;

export const maskCells = (raw: readonly string[], secrets: ReadonlySet<number>): string[] =>
  raw.map((v, i) => (secrets.has(i) && v !== '' ? MASKED : v));

/** The mapped record without the key. */
export function withoutKey<T>(mapped: T): T {
  const m = mapped as { f?: Record<string, unknown> } | null;
  if (!m?.f || !('key' in m.f)) return mapped;
  const { key: _key, ...f } = m.f;
  return { ...m, f } as T;
}

export function liveLicenseByName(name: string): MockLicense[] {
  const key = normKey(name);
  return licenseData().licenses.filter((l) => !l.archived_at && normKey(l.name) === key);
}

export function assetByCode(code: string): { id: string; label: string } | 'ambiguous' | null {
  const reg = registry();
  const text = normKey(code);
  const live = reg.assets.filter((a) => !a.archived_at);
  const byTag = live.filter((a) => normKey(a.asset_tag) === text);
  const rows = byTag.length > 0 ? byTag : live.filter((a) => normKey(a.serial) === text);
  if (rows.length === 0) return null;
  if (rows.length > 1) return 'ambiguous';
  const a = rows[0]!;
  return { id: a.id, label: a.name ? `${a.asset_tag} ${a.name}` : a.asset_tag };
}

const activeSeats = (licenseId: string): MockSeat[] =>
  licenseData().seats.filter((s) => s.license_id === licenseId && !s.unassigned_at);

export function holdsSeat(licenseId: string, holder: { person_id?: string; asset_id?: string }) {
  return activeSeats(licenseId).some(
    (s) =>
      (holder.person_id && s.person_id === holder.person_id) ||
      (holder.asset_id && s.asset_id === holder.asset_id),
  );
}

export const freeSeats = (lic: MockLicense, plannedHere = 0): number =>
  lic.seats - activeSeats(lic.id).length - plannedHere;

/** Creates or updates a licence from the typed record of a row (the key stays in the mock licence only). */
export function writeLicense(
  f: Record<string, unknown>,
  refs: { category_id: string | null; manufacturer_id: string | null; vendor_id: string | null },
  existingId: string | null,
): { id: string; before: Record<string, unknown> | null } {
  const data = licenseData();
  const stamp = new Date().toISOString();
  const pick = <K extends string>(k: K) => (f[k] === undefined ? undefined : f[k]);
  const fields: Partial<MockLicense> = {};
  for (const k of [
    'seats',
    'order_number',
    'purchase_date',
    'purchase_cost',
    'expiration_date',
    'licensed_to',
    'notes',
  ] as const) {
    const v = pick(k);
    if (v !== undefined) (fields as Record<string, unknown>)[k] = v;
  }
  if (typeof f.key === 'string' && f.key.trim()) fields.key = f.key.trim();
  if (refs.category_id) fields.category_id = refs.category_id;
  if (refs.manufacturer_id) fields.manufacturer_id = refs.manufacturer_id;
  if (refs.vendor_id) fields.vendor_id = refs.vendor_id;
  const existing = existingId ? data.licenses.find((l) => l.id === existingId) : undefined;
  if (existing) {
    const before = { seats: existing.seats, expiration_date: existing.expiration_date };
    Object.assign(existing, fields, { updated_at: stamp });
    existing._v += 1;
    saveLicenses();
    return { id: existing.id, before };
  }
  const id = newLicenseId('license');
  data.licenses.push({
    id,
    created_at: stamp,
    updated_at: stamp,
    archived_at: null,
    name: String(f.name),
    seats: Number(f.seats ?? 0),
    category_id: null,
    manufacturer_id: null,
    vendor_id: null,
    order_number: null,
    purchase_date: null,
    purchase_cost: null,
    expiration_date: null,
    licensed_to: null,
    notes: null,
    key: null,
    _v: 1,
    ...fields,
  } as MockLicense);
  saveLicenses();
  return { id, before: null };
}

/** Gives one seat (the checks were made by the caller). */
export function writeSeat(
  licenseId: string,
  holder: { person_id?: string; asset_id?: string },
  note: string | null,
): string {
  const id = newLicenseId('seat');
  licenseData().seats.push({
    id,
    license_id: licenseId,
    person_id: holder.person_id ?? null,
    asset_id: holder.asset_id ?? null,
    assigned_at: new Date().toISOString(),
    assigned_by: null,
    note,
    unassigned_at: null,
    unassigned_by: null,
    unassign_note: null,
    _v: 1,
  } as MockSeat);
  saveLicenses();
  return id;
}

/** The category kind a reference cell of this entity names (licence imports: licence categories). */
export const categoryKindOf = (entity: string): 'asset' | 'license' =>
  entity === 'license' ? 'license' : 'asset';

export type { RegistryData };
