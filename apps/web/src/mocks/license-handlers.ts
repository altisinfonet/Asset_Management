import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import {
  nowIso,
  paginate,
  readBody,
  strip,
  validation,
  type Body,
  type FieldError,
  type ListConfig,
} from './registry-handlers';
import type { Rec } from './registry-fixtures';
import { registry } from './registry-state';
import { onMockReset } from './state';
import {
  checkDate,
  checkInt,
  checkMoney,
  checkText,
  checkUuids,
  fail,
  isUuid,
  missing,
  notFound,
  rejectUnknown,
  trimmed,
} from './w2-common';

/**
 * Mock handlers of the software licences (M5-LIC, ED-66) of docs/engineering/openapi.yaml: licences
 * with a write-only key (never in a read; `reveal-key` needs `license:reveal`), seats held by a person
 * or an asset (never more than `seats`: 409 `no-free-seat`; one seat per holder: 409 `conflict`),
 * unassign / reassign with the history kept, the per-person and per-asset seat lists, and the expiry
 * alert settings. Held in memory and mirrored to `localStorage`, like the other mock states.
 */
type S = components['schemas'];

export type MockLicense = Rec<
  Omit<S['License'], 'seats_used' | 'seats_available' | 'over_assigned' | 'has_key' | 'expired'>
> & { key: string | null };
export type MockSeat = Rec<Omit<S['LicenseSeat'], 'holder_name' | 'license_name' | 'active'>>;

export interface LicenseData {
  licenses: MockLicense[];
  seats: MockSeat[];
  settings: { license_days: number[]; warranty_days: number[]; _v: number };
  idempotency: Record<string, { signature: string; status: number; body: JsonBodyType }>;
  /** Reveal calls, as the audit log would record them (who, which licence). */
  reveals: Array<{ license_id: string; user_id: string; at: string }>;
}

const KEY = 'at-mock-licenses-v1';
const DAY = 86_400_000;
const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

let counter = 0;
export function newLicenseId(kind: 'license' | 'seat'): string {
  counter += 1;
  const code = kind === 'license' ? '0031' : '0032';
  const n = 800_000_000_000 + (Date.now() % 100_000_000_000) + counter;
  return `0190a6b2-${code}-7000-8000-${String(n).padStart(12, '0')}`;
}
const seedId = (kind: 'license' | 'seat', n: number) =>
  `0190a6b2-${kind === 'license' ? '0031' : '0032'}-7000-8000-${String(n).padStart(12, '0')}`;

/** Fixed ids of the seeded licences (tests and e2e specs open them directly). */
export const MOCK_LICENSE_IDS = {
  office: seedId('license', 1),
  adobe: seedId('license', 2),
  antivirus: seedId('license', 3),
  zoom: seedId('license', 4),
} as const;

function buildSeed(): LicenseData {
  const reg = registry();
  const people = reg.people.filter((p) => !p.archived_at && p.status === 'active');
  const assets = reg.assets.filter((a) => !a.archived_at);
  const mfr = (name: string) => reg.manufacturers.find((m) => m.name === name)?.id ?? null;
  const vendor = (name: string) => reg.vendors.find((v) => v.name === name)?.id ?? null;
  const stamp = new Date(Date.now() - 90 * DAY).toISOString();
  const license = (
    n: number,
    fields: Partial<MockLicense> & Pick<MockLicense, 'name' | 'seats'>,
  ): MockLicense => ({
    id: seedId('license', n),
    created_at: stamp,
    updated_at: stamp,
    archived_at: null,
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
  });
  const licenses: MockLicense[] = [
    license(1, {
      name: 'Microsoft 365 Business',
      seats: 25,
      manufacturer_id: mfr('Dell'),
      vendor_id: vendor('CDW'),
      order_number: 'PO-2026-0141',
      purchase_date: dateIn(-200),
      purchase_cost: { amount_minor: 312500, currency: 'USD' },
      expiration_date: dateIn(165),
      licensed_to: 'it@acme.example',
      key: 'M365-ACME-7Q4K-PL2X-99ZT',
    }),
    license(2, {
      name: 'Adobe Creative Cloud',
      seats: 3,
      vendor_id: vendor('Insight'),
      expiration_date: dateIn(12),
      key: 'ADOBE-CC-1234-5678-9012',
      notes: 'Design team seats.',
    }),
    // renewed with fewer seats than are in use: over-assigned
    license(3, {
      name: 'Endpoint antivirus',
      seats: 1,
      vendor_id: vendor('Amazon Business'),
      expiration_date: dateIn(300),
    }),
    license(4, { name: 'Zoom Pro', seats: 5, expiration_date: dateIn(-20) }),
  ];
  const seat = (
    n: number,
    licenseId: string,
    holder: { person_id?: string; asset_id?: string },
  ) => ({
    id: seedId('seat', n),
    license_id: licenseId,
    person_id: holder.person_id ?? null,
    asset_id: holder.asset_id ?? null,
    assigned_at: stamp,
    assigned_by: null,
    note: null,
    unassigned_at: null,
    unassigned_by: null,
    unassign_note: null,
    _v: 1,
  });
  const seats: MockSeat[] = [];
  const [p1, p2, p3] = people;
  const [a1, a2] = assets;
  if (p1) seats.push(seat(1, MOCK_LICENSE_IDS.office, { person_id: p1.id }));
  if (p2) seats.push(seat(2, MOCK_LICENSE_IDS.office, { person_id: p2.id }));
  if (a1) seats.push(seat(3, MOCK_LICENSE_IDS.office, { asset_id: a1.id }));
  if (p1) seats.push(seat(4, MOCK_LICENSE_IDS.adobe, { person_id: p1.id }));
  if (a1) seats.push(seat(5, MOCK_LICENSE_IDS.antivirus, { asset_id: a1.id }));
  if (a2) seats.push(seat(6, MOCK_LICENSE_IDS.antivirus, { asset_id: a2.id }));
  if (p3) {
    seats.push({
      ...seat(7, MOCK_LICENSE_IDS.adobe, { person_id: p3.id }),
      unassigned_at: new Date(Date.now() - 30 * DAY).toISOString(),
      unassign_note: 'Left the design team.',
    });
  }
  return {
    licenses,
    seats,
    settings: { license_days: [60, 30, 7], warranty_days: [30], _v: 1 },
    idempotency: {},
    reveals: [],
  };
}

let memory: LicenseData | undefined;

export function licenseData(): LicenseData {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as LicenseData;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: fall back to the seed
  }
  memory = buildSeed();
  persist();
  return memory;
}

function persist() {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // storage unavailable or full: memory only
  }
}

function mutate<T>(change: (data: LicenseData) => T): T {
  const result = change(licenseData());
  persist();
  return result;
}

export function resetLicenses(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetLicenses);

// ---- views ---------------------------------------------------------------------------------------

const activeSeats = (licenseId: string) =>
  licenseData().seats.filter((s) => s.license_id === licenseId && !s.unassigned_at);

function licenseView(l: MockLicense) {
  const { key, ...rest } = strip(l);
  const used = activeSeats(l.id).length;
  return {
    ...rest,
    seats_used: used,
    seats_available: Math.max(0, l.seats - used),
    over_assigned: used > l.seats,
    has_key: !!key,
    expired: !!l.expiration_date && l.expiration_date < today(),
  };
}

function holderName(s: MockSeat): string {
  const reg = registry();
  if (s.person_id) return reg.people.find((p) => p.id === s.person_id)?.display_name ?? '';
  const asset = reg.assets.find((a) => a.id === s.asset_id);
  return asset ? (asset.name ? `${asset.asset_tag} ${asset.name}` : asset.asset_tag) : '';
}

function seatView(s: MockSeat) {
  const { _v: _ignored, ...rest } = s;
  return {
    ...rest,
    holder_name: holderName(s),
    license_name: licenseData().licenses.find((l) => l.id === s.license_id)?.name ?? '',
    active: !s.unassigned_at,
  };
}

function seatPage(request: Request, rows: MockSeat[]) {
  const params = new URL(request.url).searchParams;
  const state = params.get('state') ?? 'active';
  if (!['active', 'released', 'all'].includes(state)) {
    return problem(400, 'bad-request', 'Invalid state');
  }
  const selected = rows
    .filter((s) =>
      state === 'active' ? !s.unassigned_at : state === 'released' ? !!s.unassigned_at : true,
    )
    .sort((a, b) =>
      a.assigned_at === b.assigned_at
        ? b.id.localeCompare(a.id)
        : b.assigned_at.localeCompare(a.assigned_at),
    );
  return HttpResponse.json({
    data: selected.map(seatView),
    page: { next_cursor: null, has_more: false, total: selected.length },
  });
}

// ---- validation ----------------------------------------------------------------------------------

const LICENSE_KEYS = [
  'name',
  'category_id',
  'manufacturer_id',
  'vendor_id',
  'company_id',
  'seats',
  'order_number',
  'purchase_date',
  'purchase_cost',
  'expiration_date',
  'licensed_to',
  'notes',
  'key',
] as const;

function validateLicense(body: Body, creating: boolean): FieldError[] {
  const reg = registry();
  const errors: FieldError[] = [
    ...rejectUnknown(body, LICENSE_KEYS),
    ...checkText(body, 'name', { min: 1, max: 200, required: creating }),
    ...checkInt(body, 'seats', { min: 0, max: 1_000_000, required: creating }),
    ...checkText(body, 'order_number', { max: 100, nullable: true }),
    ...checkText(body, 'licensed_to', { max: 200, nullable: true }),
    ...checkText(body, 'notes', { max: 10000, nullable: true }),
    ...checkText(body, 'key', { min: 1, max: 4000, nullable: true }),
    ...checkDate(body, 'purchase_date'),
    ...checkDate(body, 'expiration_date'),
    ...checkMoney(body, 'purchase_cost'),
    ...checkUuids(
      body,
      ['category_id', 'manufacturer_id', 'vendor_id'],
      ['category_id', 'manufacturer_id', 'vendor_id'],
    ),
  ];
  if (errors.length > 0) return errors;
  if (body.category_id) {
    const category = reg.categories.find((c) => c.id === body.category_id);
    if (!category) errors.push(missing('/category_id', 'No such category.'));
    else if (category.kind !== 'license') {
      errors.push({
        pointer: '/category_id',
        message: 'Choose a category of kind "license".',
        code: 'wrong-kind',
      });
    }
  }
  if (body.manufacturer_id && !reg.manufacturers.some((m) => m.id === body.manufacturer_id)) {
    errors.push(missing('/manufacturer_id', 'No such manufacturer.'));
  }
  if (body.vendor_id && !reg.vendors.some((v) => v.id === body.vendor_id)) {
    errors.push(missing('/vendor_id', 'No such vendor.'));
  }
  return errors;
}

/** The holder of a seat request: exactly one live person (active) or live asset. */
function validateHolder(body: Body): FieldError[] {
  const errors: FieldError[] = [
    ...rejectUnknown(body, ['person_id', 'asset_id', 'note']),
    ...checkUuids(body, ['person_id', 'asset_id']),
    ...checkText(body, 'note', { max: 2000 }),
  ];
  const holders = ['person_id', 'asset_id'].filter((k) => body[k] !== undefined);
  if (holders.length !== 1) {
    errors.push({
      pointer: '/',
      message: 'Choose exactly one of person_id or asset_id.',
      code: 'one-holder',
    });
  }
  const reg = registry();
  if (
    isUuid(body.person_id) &&
    !reg.people.some((p) => p.id === body.person_id && !p.archived_at && p.status === 'active')
  ) {
    errors.push(missing('/person_id', 'No such active person.'));
  }
  if (isUuid(body.asset_id) && !reg.assets.some((a) => a.id === body.asset_id && !a.archived_at)) {
    errors.push(missing('/asset_id', 'No such asset.'));
  }
  return errors;
}

const noFreeSeat = (l: MockLicense, used: number) =>
  problem(409, 'no-free-seat', 'No free seat', {
    detail:
      l.seats === 1
        ? `The only seat of ${l.name} is in use (${used} held).`
        : `All ${l.seats} seats of ${l.name} are in use (${used} held).`,
  });

/** `Idempotency-Key` replay of the seat-taking POSTs (same key, same request: the first answer). */
function idempotent(
  request: Request,
  signature: string,
  run: () => { status: number; body: JsonBodyType; headers?: Record<string, string> } | Response,
): Response {
  const key = request.headers.get('idempotency-key');
  if (!key) return fail('idempotency-key-required');
  const scoped = `${new URL(request.url).pathname}:${key}`;
  const known = licenseData().idempotency[scoped];
  if (known) {
    if (known.signature !== signature) return fail('idempotency-key-reuse');
    return HttpResponse.json(known.body, {
      status: known.status,
      headers: { 'Idempotent-Replayed': 'true' },
    });
  }
  const result = run();
  if (result instanceof Response) return result;
  mutate((data) => {
    data.idempotency[scoped] = { signature, status: result.status, body: result.body };
  });
  return HttpResponse.json(result.body, { status: result.status, headers: result.headers });
}

/** Takes a seat for the holder of `body` (checks: archived, one seat per holder, free seats). */
function takeSeat(
  l: MockLicense,
  body: Body,
  userId: string,
): { status: number; body: JsonBodyType; headers?: Record<string, string> } | Response {
  if (l.archived_at) return fail('conflict', { detail: 'The licence is archived.' });
  const active = activeSeats(l.id);
  const duplicate = active.find(
    (s) =>
      (body.person_id && s.person_id === body.person_id) ||
      (body.asset_id && s.asset_id === body.asset_id),
  );
  if (duplicate) {
    return fail('conflict', {
      detail: `${holderName(duplicate)} already holds a seat of ${l.name}.`,
    });
  }
  if (active.length + 1 > l.seats) return noFreeSeat(l, active.length);
  const seat = mutate((data) => {
    const row: MockSeat = {
      id: newLicenseId('seat'),
      license_id: l.id,
      person_id: (body.person_id as string | undefined) ?? null,
      asset_id: (body.asset_id as string | undefined) ?? null,
      assigned_at: nowIso(),
      assigned_by: userId,
      note: trimmed(body.note),
      unassigned_at: null,
      unassigned_by: null,
      unassign_note: null,
      _v: 1,
    };
    data.seats.push(row);
    return row;
  });
  return {
    status: 201,
    body: seatView(seat),
    headers: { Location: `/v1/licenses/${l.id}/seats` },
  };
}

const SORTS: ListConfig<MockLicense>['sorts'] = {
  name: (l) => l.name,
  expiration_date: (l) => l.expiration_date,
  seats: (l) => l.seats,
  created_at: (l) => l.created_at,
};

const findLive = (id: unknown) => licenseData().licenses.find((l) => l.id === id && !l.archived_at);

// ---- handlers ------------------------------------------------------------------------------------

export const licenseHandlers: HttpHandler[] = [
  http.get('/v1/licenses', ({ request }) => {
    const guard = requireSession(request, { permission: 'license:read' });
    if (!guard.ok) return guard.response;
    const day = today();
    return paginate(
      request,
      licenseData().licenses,
      {
        sorts: SORTS,
        defaultSort: 'name',
        haystack: (l) => [l.name, l.order_number, l.licensed_to],
        filter: (l, p) => {
          const view = licenseView(l);
          for (const key of ['category_id', 'manufacturer_id', 'vendor_id'] as const) {
            if (p.get(key) && l[key] !== p.get(key)) return false;
          }
          const within = p.get('expiring_within_days');
          if (within !== null) {
            const last = new Date(Date.parse(`${day}T00:00:00Z`) + Number(within) * DAY)
              .toISOString()
              .slice(0, 10);
            if (!l.expiration_date || l.expiration_date < day || l.expiration_date > last) {
              return false;
            }
          }
          if (p.get('expired') !== null && String(view.expired) !== p.get('expired')) return false;
          if (
            p.get('over_assigned') !== null &&
            String(view.over_assigned) !== p.get('over_assigned')
          )
            return false;
          if (
            p.get('has_free_seats') !== null &&
            String(view.seats_available > 0) !== p.get('has_free_seats')
          )
            return false;
          return true;
        },
      },
      (l) => licenseView(l),
    );
  }),

  http.post('/v1/licenses', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = validateLicense(body, true);
    if (errors.length > 0) return validation(errors);
    const created = mutate((data) => {
      const stamp = nowIso();
      const row: MockLicense = {
        id: newLicenseId('license'),
        created_at: stamp,
        updated_at: stamp,
        archived_at: null,
        name: String(body.name).trim(),
        category_id: (body.category_id as string | null | undefined) ?? null,
        manufacturer_id: (body.manufacturer_id as string | null | undefined) ?? null,
        vendor_id: (body.vendor_id as string | null | undefined) ?? null,
        seats: body.seats as number,
        order_number: trimmed(body.order_number),
        purchase_date: (body.purchase_date as string | null | undefined) ?? null,
        purchase_cost: (body.purchase_cost as MockLicense['purchase_cost']) ?? null,
        expiration_date: (body.expiration_date as string | null | undefined) ?? null,
        licensed_to: trimmed(body.licensed_to),
        notes: trimmed(body.notes),
        key: typeof body.key === 'string' ? body.key : null,
        _v: 1,
      };
      data.licenses.push(row);
      return row;
    });
    return HttpResponse.json(licenseView(created), {
      status: 201,
      headers: { ETag: etagOf(created._v), Location: `/v1/licenses/${created.id}` },
    });
  }),

  http.get('/v1/licenses/:id', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'license:read' });
    if (!guard.ok) return guard.response;
    const found = licenseData().licenses.find((l) => l.id === params.id);
    if (!found) return notFound('Licence');
    return HttpResponse.json(licenseView(found), { headers: { ETag: etagOf(found._v) } });
  }),

  http.patch('/v1/licenses/:id', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const found = findLive(params.id);
    if (!found) return notFound('Licence');
    const stale = checkIfMatch(request, found._v);
    if (stale) return stale;
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = validateLicense(body, false);
    if (errors.length > 0) return validation(errors);
    mutate(() => {
      for (const key of LICENSE_KEYS) {
        if (body[key] === undefined || key === 'company_id') continue;
        const value =
          key === 'key'
            ? body.key
            : typeof body[key] === 'string'
              ? (body[key] as string).trim() || null
              : body[key];
        (found as Record<string, unknown>)[key] = value;
      }
      found.updated_at = nowIso();
      found._v += 1;
    });
    return HttpResponse.json(licenseView(found), { headers: { ETag: etagOf(found._v) } });
  }),

  http.delete('/v1/licenses/:id', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const found = findLive(params.id);
    if (!found) return notFound('Licence');
    const stale = checkIfMatch(request, found._v);
    if (stale) return stale;
    const held = activeSeats(found.id).length;
    if (held > 0) {
      return fail('conflict', {
        detail: `${found.name} is in use (seats_in_use: ${held}) and cannot be deleted.`,
        usage: { seats_in_use: held },
      });
    }
    mutate(() => {
      found.archived_at = nowIso();
      found._v += 1;
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/licenses/:id/reveal-key', ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:reveal' });
    if (!guard.ok) return guard.response;
    const found = licenseData().licenses.find((l) => l.id === params.id);
    if (!found) return notFound('Licence');
    mutate((data) => {
      data.reveals.push({ license_id: found.id, user_id: guard.user.id, at: nowIso() });
    });
    return HttpResponse.json({ key: found.key }, { headers: { 'Cache-Control': 'no-store' } });
  }),

  http.get('/v1/licenses/:id/seats', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'license:read' });
    if (!guard.ok) return guard.response;
    const found = licenseData().licenses.find((l) => l.id === params.id);
    if (!found) return notFound('Licence');
    return seatPage(
      request,
      licenseData().seats.filter((s) => s.license_id === found.id),
    );
  }),

  http.post('/v1/licenses/:id/seats', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const found = licenseData().licenses.find((l) => l.id === params.id);
    if (!found) return notFound('Licence');
    const text = await request.clone().text();
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = validateHolder(body);
    if (errors.length > 0) return validation(errors);
    return idempotent(request, `POST ${text}`, () => takeSeat(found, body, guard.user.id));
  }),

  http.post('/v1/licenses/:id/seats/:seatId/unassign', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const seat = licenseData().seats.find(
      (s) => s.id === params.seatId && s.license_id === params.id,
    );
    if (!seat) return notFound('Seat');
    const body = (await readBody(request)) ?? {};
    const errors = [...rejectUnknown(body, ['note']), ...checkText(body, 'note', { max: 2000 })];
    if (errors.length > 0) return validation(errors);
    if (seat.unassigned_at) return fail('conflict', { detail: 'The seat was already freed.' });
    mutate(() => {
      seat.unassigned_at = nowIso();
      seat.unassigned_by = guard.user.id;
      seat.unassign_note = trimmed(body.note);
      seat._v += 1;
    });
    return HttpResponse.json(seatView(seat));
  }),

  http.post('/v1/licenses/:id/seats/:seatId/reassign', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'license:manage' });
    if (!guard.ok) return guard.response;
    const found = licenseData().licenses.find((l) => l.id === params.id);
    const seat = licenseData().seats.find(
      (s) => s.id === params.seatId && s.license_id === params.id,
    );
    if (!found || !seat) return notFound('Seat');
    const text = await request.clone().text();
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = validateHolder(body);
    if (errors.length > 0) return validation(errors);
    return idempotent(request, `POST ${text}`, () => {
      if (seat.unassigned_at) return fail('conflict', { detail: 'The seat was already freed.' });
      const before = { ...seat };
      mutate(() => {
        seat.unassigned_at = nowIso();
        seat.unassigned_by = guard.user.id;
        seat._v += 1;
      });
      const result = takeSeat(found, body, guard.user.id);
      if (result instanceof Response) {
        // one transaction in the API: nothing changes when the new seat is refused
        mutate(() => Object.assign(seat, before));
      }
      return result;
    });
  }),

  http.get('/v1/people/:id/license-seats', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'license:read' });
    if (!guard.ok) return guard.response;
    if (!registry().people.some((p) => p.id === params.id)) return notFound('Person');
    return seatPage(
      request,
      licenseData().seats.filter((s) => s.person_id === params.id),
    );
  }),

  http.get('/v1/assets/:id/license-seats', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'license:read' });
    if (!guard.ok) return guard.response;
    if (!registry().assets.some((a) => a.id === params.id)) return notFound('Asset');
    return seatPage(
      request,
      licenseData().seats.filter((s) => s.asset_id === params.id),
    );
  }),

  http.get('/v1/settings/expiry-alerts', ({ request }) => {
    const guard = requireSession(request, { permission: 'catalog:read' });
    if (!guard.ok) return guard.response;
    const { _v, ...settings } = licenseData().settings;
    return HttpResponse.json(settings, { headers: { ETag: etagOf(_v) } });
  }),

  http.put('/v1/settings/expiry-alerts', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'catalog:manage' });
    if (!guard.ok) return guard.response;
    const current = licenseData().settings;
    const stale = checkIfMatch(request, current._v);
    if (stale) return stale;
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors: FieldError[] = rejectUnknown(body, ['license_days', 'warranty_days']);
    for (const key of ['license_days', 'warranty_days'] as const) {
      const value = body[key];
      if (value === undefined) continue;
      const ok =
        Array.isArray(value) &&
        value.length <= 5 &&
        new Set(value).size === value.length &&
        value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 365);
      if (!ok) {
        errors.push({
          pointer: `/${key}`,
          message: 'At most 5 different whole numbers of days between 0 and 365.',
          code: 'invalid',
        });
      }
    }
    if (errors.length > 0) return validation(errors);
    mutate((data) => {
      data.settings = {
        license_days: (body.license_days as number[] | undefined) ?? [60, 30, 7],
        warranty_days: (body.warranty_days as number[] | undefined) ?? [30],
        _v: current._v + 1,
      };
    });
    const { _v, ...settings } = licenseData().settings;
    return HttpResponse.json(settings, { headers: { ETag: etagOf(_v) } });
  }),
];
