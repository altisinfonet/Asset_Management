import { checkServer } from './server';

const CAPS = {
  product: 'assettracker',
  api_version: 'v1',
  server_version: '0.3.1',
  mobile: {
    min_app_version: '0.3.1',
    client_id: 'assettracker-mobile',
    redirect_uris: ['assettracker://auth/callback'],
    pkce_methods: ['S256'],
    grant_types: ['authorization_code', 'refresh_token'],
    sign_in_methods: ['password'],
    mfa_methods: ['totp', 'recovery_code'],
    access_token_ttl_seconds: 900,
  },
};
const HEALTHY = { status: 'ok', checks: { db: { status: 'ok', latencyMs: 1 } }, uptimeSeconds: 5 };

function fakeFetch(routes: Record<string, { status?: number; body: unknown } | 'down'>) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route || route === 'down') throw new TypeError('Network request failed');
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
  }) as typeof fetch;
  return { fn, calls };
}

describe('checkServer', () => {
  const base = 'http://192.168.1.101:3000';

  it('normalises, checks health and capabilities, and accepts a LAN server in development', async () => {
    const { fn, calls } = fakeFetch({
      [`${base}/v1/health`]: { body: HEALTHY },
      [`${base}/v1/capabilities`]: { body: CAPS },
    });
    const result = await checkServer('192.168.1.101:3000/'.replace(/^/, 'http://'), {
      allowHttp: true,
      appVersion: '0.3.1',
      fetch: fn,
    });
    expect(result).toMatchObject({ ok: true, url: base });
    expect(calls).toEqual([`${base}/v1/health`, `${base}/v1/capabilities`]);
  });

  it('requires HTTPS outside development, without contacting the server', async () => {
    const { fn, calls } = fakeFetch({});
    expect(await checkServer(base, { allowHttp: false, appVersion: '0.3.1', fetch: fn })).toEqual({
      ok: false,
      reason: 'https-required',
    });
    expect(calls).toEqual([]);
  });

  it('adds https:// when the scheme is missing', async () => {
    const { fn } = fakeFetch({
      'https://assets.example.org/v1/health': { body: HEALTHY },
      'https://assets.example.org/v1/capabilities': { body: CAPS },
    });
    const result = await checkServer('assets.example.org', {
      allowHttp: false,
      appVersion: '0.3.1',
      fetch: fn,
    });
    expect(result).toMatchObject({ ok: true, url: 'https://assets.example.org' });
  });

  it('tells apart an unreachable server, another product, an unhealthy server and an old app', async () => {
    const opts = { allowHttp: true, appVersion: '0.3.1' };
    expect(
      (await checkServer(base, { ...opts, fetch: fakeFetch({ [`${base}/v1/health`]: 'down' }).fn }))
        .ok,
    ).toBe(false);
    expect(
      await checkServer(base, {
        ...opts,
        fetch: fakeFetch({ [`${base}/v1/health`]: 'down' }).fn,
      }),
    ).toMatchObject({ reason: 'unreachable' });
    expect(
      await checkServer(base, {
        ...opts,
        fetch: fakeFetch({ [`${base}/v1/health`]: { body: '<html>' } }).fn,
      }),
    ).toMatchObject({ reason: 'not-assettracker' });
    expect(
      await checkServer(base, {
        ...opts,
        fetch: fakeFetch({
          [`${base}/v1/health`]: {
            status: 503,
            body: { ...HEALTHY, status: 'degraded', checks: { db: { status: 'error' } } },
          },
        }).fn,
      }),
    ).toMatchObject({ reason: 'unhealthy' });
    expect(
      await checkServer(base, {
        ...opts,
        fetch: fakeFetch({
          [`${base}/v1/health`]: { body: HEALTHY },
          [`${base}/v1/capabilities`]: { status: 404, body: { code: 'not-found' } },
        }).fn,
      }),
    ).toMatchObject({ reason: 'not-assettracker' });
    expect(
      await checkServer(base, {
        ...opts,
        fetch: fakeFetch({
          [`${base}/v1/health`]: { body: HEALTHY },
          [`${base}/v1/capabilities`]: {
            body: { ...CAPS, mobile: { ...CAPS.mobile, min_app_version: '0.4.0' } },
          },
        }).fn,
      }),
    ).toMatchObject({ reason: 'app-too-old', minAppVersion: '0.4.0' });
  });
});
