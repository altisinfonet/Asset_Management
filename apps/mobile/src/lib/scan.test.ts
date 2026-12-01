import { createTypedClient } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import {
  BARCODE_TYPES,
  cardActions,
  problemText,
  REPEAT_WINDOW_MS,
  resolveCode,
  ScanGate,
  type ScanOutcome,
} from './scan';

const ASSET = {
  id: '0190a000-0000-7000-8000-000000000001',
  asset_tag: 'AT-00124',
  label_code: 'AB12CD34',
  name: 'Chromebook 3100',
  category_id: 'c',
  status_id: 's',
  custom_data: {},
};

/** The typed client of the app over a fetch that answers `respond(url)`. */
function apiAnswering(respond: (url: URL) => Response | Promise<Response>) {
  const urls: URL[] = [];
  const api = createTypedClient({
    baseUrl: 'http://192.168.1.101:3000',
    fetch: (async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      urls.push(url);
      return respond(url);
    }) as typeof fetch,
  });
  return { api, urls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...headers,
    },
  });

describe('BARCODE_TYPES', () => {
  it('reads the label symbologies: QR, Code128, DataMatrix (+ Code39, EAN-13)', () => {
    expect(BARCODE_TYPES).toEqual(['qr', 'code128', 'datamatrix', 'code39', 'ean13']);
  });
});

describe('ScanGate', () => {
  it('takes the first read, ignores the same code within 2 s, takes it again after', () => {
    const gate = new ScanGate();
    expect(gate.accept('AB12', 0)).toBe(true);
    gate.release(100);
    expect(gate.accept('AB12', 500)).toBe(false);
    expect(gate.accept('AB12', 1500)).toBe(false);
    // the window runs from the latest sighting: a label held in view stays ignored
    expect(gate.accept('AB12', 1500 + REPEAT_WINDOW_MS - 1)).toBe(false);
    expect(gate.accept('AB12', 1500 + 2 * REPEAT_WINDOW_MS)).toBe(true);
  });

  it('takes another code at once', () => {
    const gate = new ScanGate();
    expect(gate.accept('AB12', 0)).toBe(true);
    gate.release(10);
    expect(gate.accept('CD34', 20)).toBe(true);
  });

  it('drops every read while a lookup runs', () => {
    const gate = new ScanGate();
    expect(gate.accept('AB12', 0)).toBe(true);
    expect(gate.isBusy).toBe(true);
    expect(gate.accept('CD34', 5000)).toBe(false);
    expect(gate.accept('AB12', 5000, true)).toBe(false);
    gate.release();
    expect(gate.accept('CD34', 5001)).toBe(true);
  });

  it('a typed code counts even when it repeats the last read', () => {
    const gate = new ScanGate();
    gate.accept('AB12', 0);
    gate.release(0);
    expect(gate.accept('AB12', 10)).toBe(false);
    expect(gate.accept('AB12', 20, true)).toBe(true);
  });

  it('back on the scanner: ready, but the label just looked up waits one more window', () => {
    const gate = new ScanGate();
    gate.accept('AB12', 0);
    // the card was open for 30 s; the gate is still busy from the lookup
    gate.resume(30_000);
    expect(gate.isBusy).toBe(false);
    expect(gate.accept('AB12', 30_500)).toBe(false);
    expect(gate.accept('CD34', 30_600)).toBe(true);
  });
});

describe('resolveCode', () => {
  it('sends the code of a label URL on any host and returns the asset with its actions', async () => {
    const { api, urls } = apiAnswering(() =>
      json(200, {
        match_type: 'label_code',
        entity_type: 'asset',
        asset: ASSET,
        allowed_actions: ['checkout'],
      }),
    );
    const outcome = await resolveCode(api, ' http://10.0.0.5:3001/s/AB12CD34 ');
    expect(urls[0]!.pathname).toBe('/v1/scan/resolve');
    expect(urls[0]!.searchParams.get('code')).toBe('AB12CD34');
    expect(outcome).toEqual({
      kind: 'asset',
      code: 'AB12CD34',
      result: expect.objectContaining({ asset: ASSET, allowed_actions: ['checkout'] }),
    });
  });

  it('sends a Code128 tag as it is', async () => {
    const { api, urls } = apiAnswering(() =>
      json(200, {
        match_type: 'asset_tag',
        entity_type: 'asset',
        asset: ASSET,
        allowed_actions: [],
      }),
    );
    expect((await resolveCode(api, 'AT-00124')).kind).toBe('asset');
    expect(urls[0]!.searchParams.get('code')).toBe('AT-00124');
  });

  it.each([404, 403])(
    '%s is "not found" (unknown, foreign and out-of-scope look the same)',
    async (status) => {
      const { api } = apiAnswering(() => json(status, { code: 'not-found', status }));
      expect(await resolveCode(api, 'ZZ99')).toEqual({ kind: 'not-found', code: 'ZZ99' });
    },
  );

  it('409 is a serial shared by several assets', async () => {
    const { api } = apiAnswering(() => json(409, { code: 'conflict' }));
    expect(await resolveCode(api, '5CG123')).toEqual({ kind: 'ambiguous', code: '5CG123' });
  });

  it('429 carries Retry-After', async () => {
    const { api } = apiAnswering(() =>
      json(429, { code: 'too-many-requests' }, { 'retry-after': '120' }),
    );
    expect(await resolveCode(api, 'X1')).toEqual({
      kind: 'throttled',
      code: 'X1',
      retryAfterSeconds: 120,
    });
  });

  it('no answer at all is offline', async () => {
    const { api } = apiAnswering(() => {
      throw new NetworkError();
    });
    expect(await resolveCode(api, 'X1')).toEqual({ kind: 'offline', code: 'X1' });
  });

  it('an accessory or consumable label says what it is', async () => {
    const { api } = apiAnswering(() =>
      json(200, {
        match_type: 'label_code',
        entity_type: 'accessory',
        accessory: { id: 'x', name: 'USB-C charger' },
        allowed_actions: [],
      }),
    );
    expect(await resolveCode(api, 'ACC1')).toEqual({
      kind: 'other',
      code: 'ACC1',
      entity: 'accessory',
      name: 'USB-C charger',
    });
  });

  it('nothing worth sending is not found without a request', async () => {
    const { api, urls } = apiAnswering(() => json(500, {}));
    expect(await resolveCode(api, '   ')).toEqual({ kind: 'not-found', code: '' });
    expect(await resolveCode(api, 'x'.repeat(201))).toMatchObject({ kind: 'not-found' });
    expect(urls).toHaveLength(0);
  });

  it('a server error is a failed lookup', async () => {
    const { api } = apiAnswering(() => json(500, { code: 'internal' }));
    expect((await resolveCode(api, 'X1')).kind).toBe('error');
  });
});

describe('problemText', () => {
  it('reads "No asset with that label" for every miss', () => {
    expect(problemText({ kind: 'not-found', code: 'ZZ99' }).title).toBe('No asset with that label');
  });

  it.each<Exclude<ScanOutcome, { kind: 'asset' }>>([
    { kind: 'ambiguous', code: 'a' },
    { kind: 'throttled', code: 'a', retryAfterSeconds: 90 },
    { kind: 'offline', code: 'a' },
    { kind: 'other', code: 'a', entity: 'consumable', name: 'Toner' },
    { kind: 'error', code: 'a', message: 'x' },
  ])('$kind has a title and a sentence', (outcome) => {
    const text = problemText(outcome);
    expect(text.title.length).toBeGreaterThan(5);
    expect(text.body.length).toBeGreaterThan(0);
  });
});

describe('cardActions', () => {
  it('lists the allowed custody and repair actions in the wireframe order with their release', () => {
    expect(cardActions(['transfer', 'checkin', 'open_repair', 'update'])).toEqual([
      { key: 'checkin', title: 'Check in', arrives: '0.3.3' },
      { key: 'transfer', title: 'Transfer', arrives: '0.3.3' },
      { key: 'open_repair', title: 'Log a repair', arrives: '0.3.4' },
    ]);
  });

  it('a viewer (nothing allowed) has none', () => {
    expect(cardActions([])).toEqual([]);
  });
});
