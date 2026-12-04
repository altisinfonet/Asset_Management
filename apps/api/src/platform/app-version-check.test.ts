import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { versionAtLeast } from '../config/app-version.js';
import { loadConfig } from '../config/env.js';
import { announcedAppVersion, registerAppVersionCheck } from './app-version-check.js';

const dbUrl = 'postgres://app:dev@localhost:6432/app';

async function server(latest?: string) {
  const fastify = Fastify();
  registerAppVersionCheck(fastify, {
    min: '0.4.0',
    ...(latest ? { latest } : {}),
    problemTypeBase: 'https://x.test/problems',
  });
  fastify.get('/v1/things', async () => ({ ok: true }));
  fastify.get('/v1/capabilities', async () => ({ caps: true }));
  await fastify.ready();
  return fastify;
}

describe('minimum app version (ED-56)', () => {
  it('compares versions numerically', () => {
    expect(versionAtLeast('0.4.0', '0.4.0')).toBe(true);
    expect(versionAtLeast('0.10.0', '0.9.9')).toBe(true);
    expect(versionAtLeast('0.3.6', '0.4.0')).toBe(false);
    expect(versionAtLeast('1.0.0', '0.99.99')).toBe(true);
  });

  it('reads only a well-formed X-App-Version', () => {
    expect(announcedAppVersion('0.3.6')).toBe('0.3.6');
    expect(announcedAppVersion(' 0.3.6 ')).toBe('0.3.6');
    expect(announcedAppVersion(['1.2.3', '9.9.9'])).toBe('1.2.3');
    expect(announcedAppVersion(undefined)).toBeUndefined();
    expect(announcedAppVersion('0.3')).toBeUndefined();
    expect(announcedAppVersion('0.3.6-beta')).toBeUndefined();
  });

  it('refuses an older app with 426 app-update-required, before the route runs', async () => {
    const f = await server('0.5.0');
    const res = await f.inject({ url: '/v1/things', headers: { 'x-app-version': '0.3.9' } });
    expect(res.statusCode).toBe(426);
    expect(res.headers['content-type']).toMatch(/problem\+json/);
    expect(res.headers['x-app-min-version']).toBe('0.4.0');
    expect(res.headers['x-app-latest-version']).toBe('0.5.0');
    expect(res.json()).toMatchObject({
      type: 'https://x.test/problems/app-update-required',
      status: 426,
      code: 'app-update-required',
      min_app_version: '0.4.0',
      latest_app_version: '0.5.0',
      instance: '/v1/things',
    });
  });

  it('serves the capabilities to any version, and announces the versions to a current app', async () => {
    const f = await server();
    const caps = await f.inject({
      url: '/v1/capabilities?x=1',
      headers: { 'x-app-version': '0.1.0' },
    });
    expect(caps.statusCode).toBe(200);
    const ok = await f.inject({ url: '/v1/things', headers: { 'x-app-version': '0.4.0' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['x-app-min-version']).toBe('0.4.0');
    expect(ok.headers['x-app-latest-version']).toBeUndefined();
  });

  it('leaves requests without the header alone (web, scripts)', async () => {
    const f = await server('0.5.0');
    const res = await f.inject({ url: '/v1/things' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-app-min-version']).toBeUndefined();
  });

  it('configures the latest version, never older than the minimum', () => {
    const c = loadConfig({ DATABASE_URL: dbUrl, IDENTITY_DATABASE_URL: dbUrl });
    expect(c.MOBILE_MIN_APP_VERSION).toBe('0.3.1');
    expect(c.MOBILE_LATEST_APP_VERSION).toBeUndefined();
    expect(
      loadConfig({
        DATABASE_URL: dbUrl,
        IDENTITY_DATABASE_URL: dbUrl,
        MOBILE_LATEST_APP_VERSION: '0.3.6',
      }).MOBILE_LATEST_APP_VERSION,
    ).toBe('0.3.6');
    expect(() =>
      loadConfig({
        DATABASE_URL: dbUrl,
        IDENTITY_DATABASE_URL: dbUrl,
        MOBILE_MIN_APP_VERSION: '0.4.0',
        MOBILE_LATEST_APP_VERSION: '0.3.9',
      }),
    ).toThrow(/MOBILE_LATEST_APP_VERSION/);
  });
});
