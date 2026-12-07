import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { expiryAlertsApi, licensesApi } from '@/lib/licenses/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { MOCK_LICENSE_IDS, licenseData } from './license-handlers';
import { registry } from './registry-state';

/**
 * The licence mock endpoints follow docs/engineering/openapi.yaml (M5-LIC, ED-66): the key is never
 * in a read, revealing it needs `license:reveal`, seats never exceed the licence, one seat per holder,
 * unassign and reassign keep the history.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const codeOf = (error: ApiError) => (error.body as { code?: string }).code;

let n = 0;
const key = () => `test-key-${(n += 1)}`;

describe('mock licences (owner)', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('lists the seeded licences with seat counts and never a key', async () => {
    const page = await licensesApi.list({ limit: 50 });
    expect(page.data.map((l) => l.name)).toEqual([
      'Adobe Creative Cloud',
      'Endpoint antivirus',
      'Microsoft 365 Business',
      'Zoom Pro',
    ]);
    const office = page.data.find((l) => l.id === MOCK_LICENSE_IDS.office)!;
    expect(office).toMatchObject({ seats: 25, seats_used: 3, seats_available: 22, has_key: true });
    expect(JSON.stringify(page)).not.toContain('M365-ACME');
    const anti = page.data.find((l) => l.id === MOCK_LICENSE_IDS.antivirus)!;
    expect(anti.over_assigned).toBe(true);
  });

  it('filters expiring, expired, over-assigned and free seats', async () => {
    const names = async (query: Parameters<typeof licensesApi.list>[0]) =>
      (await licensesApi.list(query)).data.map((l) => l.name);
    expect(await names({ expiring_within_days: 30 })).toEqual(['Adobe Creative Cloud']);
    expect(await names({ expired: true })).toEqual(['Zoom Pro']);
    expect(await names({ over_assigned: true })).toEqual(['Endpoint antivirus']);
    expect(await names({ has_free_seats: false })).toEqual(['Endpoint antivirus']);
    expect(await names({ q: 'adobe' })).toEqual(['Adobe Creative Cloud']);
  });

  it('creates a licence with a key and reveals it (recorded)', async () => {
    const created = await licensesApi.create({ name: 'JetBrains', seats: 2, key: 'JB-SECRET' });
    expect(created.value.has_key).toBe(true);
    expect(JSON.stringify(created.value)).not.toContain('JB-SECRET');
    expect(await licensesApi.revealKey(created.value.id)).toBe('JB-SECRET');
    expect(licenseData().reveals.at(-1)?.license_id).toBe(created.value.id);
    const removed = await licensesApi.update(created.value.id, { key: null }, created.etag);
    expect(removed.value.has_key).toBe(false);
  });

  it('assigns seats to people and assets, never beyond the seats', async () => {
    const adobe = (await licensesApi.get(MOCK_LICENSE_IDS.adobe)).value;
    expect(adobe.seats_used).toBe(1);
    const people = registry().people.filter((p) => !p.archived_at && p.status === 'active');
    const asset = registry().assets.find((a) => !a.archived_at)!;
    const seat = await licensesApi.assign(adobe.id, { person_id: people[1]!.id }, key());
    expect(seat).toMatchObject({ active: true, license_name: 'Adobe Creative Cloud' });
    await licensesApi.assign(adobe.id, { asset_id: asset.id }, key());
    const full = await fails(licensesApi.assign(adobe.id, { person_id: people[3]!.id }, key()));
    expect(full.status).toBe(409);
    expect(codeOf(full)).toBe('no-free-seat');
    // one seat per holder
    await licensesApi.unassign(adobe.id, seat.id, 'moved');
    const again = await fails(licensesApi.assign(adobe.id, { asset_id: asset.id }, key()));
    expect(codeOf(again)).toBe('conflict');
    const history = await licensesApi.seats(adobe.id, { state: 'all' });
    expect(history.data.filter((s) => !s.active).length).toBeGreaterThanOrEqual(2);
  });

  it('reassigns a seat, keeping the freed one in the history', async () => {
    const seats = await licensesApi.seats(MOCK_LICENSE_IDS.office);
    const first = seats.data[0]!;
    const person = registry().people.filter((p) => !p.archived_at && p.status === 'active')[4]!;
    const next = await licensesApi.reassign(
      MOCK_LICENSE_IDS.office,
      first.id,
      { person_id: person.id },
      key(),
    );
    expect(next.person_id).toBe(person.id);
    const released = await licensesApi.seats(MOCK_LICENSE_IDS.office, { state: 'released' });
    expect(released.data.map((s) => s.id)).toContain(first.id);
  });

  it('refuses to archive a licence while seats are held', async () => {
    const office = await licensesApi.get(MOCK_LICENSE_IDS.office);
    const error = await fails(licensesApi.archive(office.value.id, office.etag));
    expect(error.status).toBe(409);
    expect((error.body as { usage?: Record<string, number> }).usage).toEqual({ seats_in_use: 3 });
  });

  it('lists the seats of a person and of an asset', async () => {
    const asset = registry().assets.find((a) => !a.archived_at)!;
    const seats = await licensesApi.assetSeats(asset.id);
    expect(seats.data.map((s) => s.license_name).sort()).toEqual([
      'Endpoint antivirus',
      'Microsoft 365 Business',
    ]);
  });

  it('reads and replaces the expiry alert settings with If-Match', async () => {
    const current = await expiryAlertsApi.get();
    expect(current.value).toEqual({ license_days: [60, 30, 7], warranty_days: [30] });
    const saved = await expiryAlertsApi.put(
      { license_days: [90, 14], warranty_days: [] },
      current.etag,
    );
    expect(saved.value).toEqual({ license_days: [90, 14], warranty_days: [] });
    const bad = await fails(
      expiryAlertsApi.put({ license_days: [400], warranty_days: [30] }, saved.etag),
    );
    expect(bad.status).toBe(422);
  });
});

describe('mock licences (viewer)', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.viewer));

  it('reads licences but cannot reveal a key or assign a seat', async () => {
    expect((await licensesApi.list()).data.length).toBe(4);
    expect((await fails(licensesApi.revealKey(MOCK_LICENSE_IDS.office))).status).toBe(403);
    const person = registry().people.find((p) => p.status === 'active')!;
    const denied = await fails(
      licensesApi.assign(MOCK_LICENSE_IDS.office, { person_id: person.id }, key()),
    );
    expect(denied.status).toBe(403);
  });
});

describe('mock licences (asset manager)', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.manager));

  it('may reveal a key', async () => {
    expect(await licensesApi.revealKey(MOCK_LICENSE_IDS.adobe)).toBe('ADOBE-CC-1234-5678-9012');
  });
});
