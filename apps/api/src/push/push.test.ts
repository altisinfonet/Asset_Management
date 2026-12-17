import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { NOTIFICATION_TYPE_KEYS, NOTIFICATION_TYPES, renderPush } from '../notifications/index.js';
import {
  chunk,
  EXPO_TOKEN,
  type ExpoMessage,
  ExpoPushClient,
  ExpoRefusedError,
  ExpoUnavailableError,
  SEND_BATCH,
} from './expo-client.js';

// M6-MOBL-03 (ED-95): the client of Expo's push service and the generic push texts.

const token = () => `ExponentPushToken[${randomBytes(16).toString('base64url')}]`;
const msg = (to = token()): ExpoMessage => ({
  to,
  title: 'An asset was checked out to you',
  body: 'Open Asset Tracker to see it.',
  data: { notification_id: 'n', type: 'asset.checked_out' },
  sound: 'default',
  priority: 'high',
});

function fakeFetch(answers: Array<{ status: number; body: unknown } | Error>) {
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    const next = answers.shift() ?? { status: 500, body: {} };
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('ExpoPushClient', () => {
  const base = 'http://expo.test/--/api/v2/push/';

  it('posts the messages with the access token and returns one ticket per message', async () => {
    const access = randomBytes(12).toString('hex');
    const f = fakeFetch([
      {
        status: 200,
        body: {
          data: [
            { status: 'ok', id: 'a' },
            { status: 'ok', id: 'b' },
          ],
        },
      },
    ]);
    const client = new ExpoPushClient({
      baseUrl: base,
      accessToken: access,
      fetch: f.fn,
      backoffMs: 1,
    });
    const tickets = await client.send([msg(), msg()]);
    expect(tickets.map((t) => t.status)).toEqual(['ok', 'ok']);
    expect(f.calls[0]!.url).toBe('http://expo.test/--/api/v2/push/send');
    expect(f.calls[0]!.headers.authorization).toBe(`Bearer ${access}`);
  });

  it('never sends more than 100 messages in one request', async () => {
    const client = new ExpoPushClient({ baseUrl: base, fetch: fakeFetch([]).fn });
    const many = Array.from({ length: SEND_BATCH + 1 }, () => msg());
    await expect(client.send(many)).rejects.toThrow(/at most 100/);
    expect(chunk(many, SEND_BATCH).map((c) => c.length)).toEqual([100, 1]);
  });

  it('retries a network error, 429 and 5xx with a pause, then gives up as unavailable', async () => {
    const ok = { status: 200, body: { data: [{ status: 'ok', id: 'x' }] } };
    const f = fakeFetch([new TypeError('fetch failed'), { status: 429, body: {} }, ok]);
    const client = new ExpoPushClient({ baseUrl: base, fetch: f.fn, backoffMs: 1 });
    expect(await client.send([msg()])).toEqual([{ status: 'ok', id: 'x' }]);
    expect(f.calls).toHaveLength(3);

    const down = fakeFetch([
      { status: 503, body: {} },
      { status: 502, body: {} },
      { status: 500, body: {} },
    ]);
    const failing = new ExpoPushClient({ baseUrl: base, fetch: down.fn, backoffMs: 1 });
    await expect(failing.send([msg()])).rejects.toBeInstanceOf(ExpoUnavailableError);
    expect(down.calls).toHaveLength(3);
  });

  it('a 4xx is refused at once, naming only the code', async () => {
    const sent = token();
    const f = fakeFetch([
      { status: 401, body: { errors: [{ code: 'UNAUTHORIZED', message: sent }] } },
    ]);
    const client = new ExpoPushClient({ baseUrl: base, fetch: f.fn, backoffMs: 1 });
    const err = await client.send([msg(sent)]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExpoRefusedError);
    expect((err as Error).message).toContain('UNAUTHORIZED');
    expect((err as Error).message).not.toContain(sent);
    expect(f.calls).toHaveLength(1);
  });

  it('reads receipts by ticket id', async () => {
    const f = fakeFetch([
      {
        status: 200,
        body: {
          data: {
            a: { status: 'ok' },
            b: { status: 'error', details: { error: 'DeviceNotRegistered' } },
          },
        },
      },
    ]);
    const client = new ExpoPushClient({ baseUrl: base, fetch: f.fn });
    const receipts = await client.receipts(['a', 'b', 'c']);
    const b = receipts.b;
    expect(b?.status === 'error' ? b.details?.error : null).toBe('DeviceNotRegistered');
    expect(receipts.c).toBeUndefined();
    expect(f.calls[0]!.url).toMatch(/\/getReceipts$/);
    expect(f.calls[0]!.body).toEqual({ ids: ['a', 'b', 'c'] });
  });

  it('accepts only Expo push tokens', () => {
    expect(EXPO_TOKEN.test(token())).toBe(true);
    expect(EXPO_TOKEN.test(`ExpoPushToken[${randomBytes(12).toString('hex')}]`)).toBe(true);
    for (const bad of [
      '',
      'ExponentPushToken[]',
      'ExponentPushToken[a b]',
      'apns:abc',
      `${token()}x`,
    ]) {
      expect(EXPO_TOKEN.test(bad)).toBe(false);
    }
  });
});

describe('push texts', () => {
  it('every type has a generic title in every language, with no placeholder (no record data on a lock screen)', () => {
    for (const type of NOTIFICATION_TYPE_KEYS) {
      for (const language of ['en', 'es', 'fr', 'de', 'hi', 'ar']) {
        const text = renderPush(type, language);
        expect(text.title.length, `${type} ${language}`).toBeGreaterThan(3);
        expect(text.title).not.toMatch(/[{}]/);
        expect(text.body).not.toMatch(/[{}]/);
      }
      expect(renderPush(type, 'fr').title, type).not.toBe(renderPush(type, 'en').title);
    }
  });

  it('every type has a phone default (on for what needs attention soon, off for reports)', () => {
    for (const type of NOTIFICATION_TYPE_KEYS) {
      expect(typeof NOTIFICATION_TYPES[type].defaults.push, type).toBe('boolean');
    }
    expect(NOTIFICATION_TYPES['asset.checked_out'].defaults.push).toBe(true);
    expect(NOTIFICATION_TYPES['loan.overdue'].defaults.push).toBe(true);
    expect(NOTIFICATION_TYPES['export.completed'].defaults.push).toBe(false);
    expect(NOTIFICATION_TYPES['consumable.low_stock'].defaults.push).toBe(false);
  });
});
