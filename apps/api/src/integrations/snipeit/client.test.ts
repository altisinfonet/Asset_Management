import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FAKE_TOKEN,
  type FakeSnipeIt,
  seedDataset,
  startFakeSnipeIt,
} from '../../../test/support/fake-snipeit.js';
import { OutboundPolicy } from '../../outbound/index.js';
import { SnipeItClient, SnipeItError, normaliseBaseUrl, sourceKeyOf } from './client.js';
import { customKeyFrom, customTypeOf } from './runner.js';
import { costText, estimate, fetchPlan, instant, minorUnits, withDependencies } from './objects.js';

/** M5-SNIPE-01 (ED-71): the client against the recorded fixture set (a fake Snipe-IT built from the public API docs). */
describe('Snipe-IT client (contract against the recorded fixtures)', () => {
  let fake: FakeSnipeIt;
  let policy: OutboundPolicy;
  const make = (over: Partial<ConstructorParameters<typeof SnipeItClient>[0]> = {}) =>
    new SnipeItClient({
      baseUrl: fake.url,
      token: FAKE_TOKEN,
      ratePerMinute: 6000,
      pageSize: 500,
      policy,
      timeoutMs: 5000,
      ...over,
    });

  beforeAll(async () => {
    fake = await startFakeSnipeIt(seedDataset({ assets: 1203 }));
    policy = new OutboundPolicy(`127.0.0.1:${fake.port}`);
  });
  afterAll(() => fake.close());

  it('pages a list with limit/offset (500 a page) and sends the Bearer token', async () => {
    const c = make();
    const first = await c.page('/hardware', 0, 'assets');
    expect(first.total).toBe(1203);
    expect(first.rows).toHaveLength(500);
    const last = await c.page('/hardware', 1000, 'assets');
    expect(last.rows).toHaveLength(203);
    expect(fake.log.some((l) => l.startsWith('/api/v1/hardware?limit=500&offset=1000'))).toBe(true);
    expect(c.requests).toBe(2);
  });

  it('a source answering more rows than asked for is cut to the page size (security review 2026-12-16)', async () => {
    fake.flood = { path: '/users', pad: 0 };
    try {
      const page = await make({ pageSize: 50 }).page('/users', 0, 'users');
      expect(page.rows).toHaveLength(50);
    } finally {
      fake.flood = null;
    }
  });

  it('an answer larger than 8 MiB of JSON is refused (too-large), not parsed', async () => {
    fake.flood = { path: '/users', pad: 6000 };
    try {
      await expect(make().page('/users', 0, 'users')).rejects.toMatchObject({ kind: 'too-large' });
    } finally {
      fake.flood = null;
    }
  });

  it('turns answers into plain errors: bad token, not Snipe-IT, missing, 429 with Retry-After, 500', async () => {
    const kind = async (p: Promise<unknown>) => {
      try {
        await p;
        return 'ok';
      } catch (e) {
        return e instanceof SnipeItError ? `${e.kind}:${e.retryAfterSeconds ?? ''}` : String(e);
      }
    };
    expect(await kind(make({ token: 'WRONG' }).test())).toBe('unauthorized:');
    expect(await kind(make({ baseUrl: `${fake.url}/notsnipe` }).test())).toBe('not-snipeit:');
    expect(await kind(make({ baseUrl: `${fake.url}/nothing/here` }).page('/x', 0, 'x'))).toBe(
      'not-found:',
    );
    expect(await kind(make().page('/licenses/999/seats', 0, 'seats'))).toBe('not-found:');
    fake.throttleEvery = 1;
    expect(await kind(make().test())).toBe('throttled:1');
    fake.throttleEvery = 0;
    fake.failing.add('/users');
    expect(await kind(make().page('/users', 0, 'users'))).toBe('server:');
    fake.failing.clear();
    expect(await kind(make({ policy: new OutboundPolicy() }).test())).toBe('blocked-address:');
  });

  it('spaces requests at the connection rate', async () => {
    let now = 0;
    const slept: number[] = [];
    const c = make({
      ratePerMinute: 120,
      now: () => now,
      sleep: async (ms) => {
        slept.push(ms);
        now += ms;
      },
    });
    await c.test();
    await c.test();
    await c.test();
    expect(slept).toEqual([500, 500]);
  });

  it('normalises the address and keys the source instance', () => {
    expect(normaliseBaseUrl('https://Snipe.example.com/api/v1/')).toBe('https://snipe.example.com');
    expect(normaliseBaseUrl('https://snipe.example.com/it/')).toBe('https://snipe.example.com/it');
    expect(sourceKeyOf('https://Snipe.example.com:8443/it')).toBe('snipe.example.com:8443/it');
    expect(() => normaliseBaseUrl('ftp://x')).toThrow(SnipeItError);
  });
});

describe('Snipe-IT values', () => {
  it('reads locale-formatted costs and dates', () => {
    expect(minorUnits({ c: '2.297,10' }, 'c')).toBe(229710);
    expect(minorUnits({ c: '1,249.00' }, 'c')).toBe(124900);
    expect(minorUnits({ c: '1249' }, 'c')).toBe(124900);
    expect(minorUnits({ c: '-5' }, 'c')).toBeUndefined();
    expect(costText({ c: '2.297,10' }, 'c')).toBe('2297.10');
    expect(instant({ d: { datetime: '2024-02-01 09:00:00' } }, 'd')).toBe('2024-02-01T09:00:00Z');
    expect(instant({ d: { date: '2024-02-01', formatted: 'x' } }, 'd')).toBe('2024-02-01');
  });

  it('derives custom field keys and types', () => {
    expect(customKeyFrom('_snipeit_mac_address_1', 'MAC Address')).toBe('mac_address');
    expect(customKeyFrom('_snipeit_2nd_disk_12', undefined)).toBe('f_2nd_disk');
    expect(customTypeOf({ format: 'NUMERIC' }).data_type).toBe('number');
    expect(customTypeOf({ element: 'listbox', field_values: 'a\nb\n' })).toEqual({
      data_type: 'select',
      options: ['a', 'b'],
    });
    expect(customTypeOf({ type: 'textarea' }).data_type).toBe('long_text');
  });

  it('adds dependencies and orders the fetch', () => {
    expect(withDependencies(['assets'])).toEqual([
      'custom_fields',
      'status_labels',
      'suppliers',
      'categories',
      'manufacturers',
      'models',
      'departments',
      'locations',
      'users',
      'assets',
    ]);
    expect(fetchPlan(['licenses', 'maintenances'], true)).toEqual([
      'licenses',
      'license_seats',
      'maintenances',
      'history',
    ]);
  });

  it('estimates about 42 minutes of per-asset history for 5,000 assets at 120 a minute', () => {
    const e = estimate({ assets: 5000 }, 120, 500, false);
    expect(e.per_asset_history_minutes).toBe(42);
    expect(e.history_minutes).toBeLessThan(e.per_asset_history_minutes);
    expect(e.files_requests).toBe(6000);
  });
});
