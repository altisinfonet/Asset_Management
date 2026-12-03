import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';
import { authorizeBody, mobileSignIn, newDeviceId, pkcePair } from './mobile-support.js';
import { Client, dbEnabled, freshIp } from './support.js';

/**
 * M3-QA-03 (ED-56): the minimum app version. The app sends `X-App-Version` on every request; the
 * server answers `X-App-Min-Version` / `X-App-Latest-Version` on those responses and refuses an app
 * below the minimum with `426 app-update-required` before anything runs (capabilities, health and
 * version stay served); requests without the header (web, scripts) are never checked.
 */
describe.skipIf(!dbEnabled)(`minimum app version (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp({
      MOBILE_MIN_APP_VERSION: '0.4.0',
      MOBILE_LATEST_APP_VERSION: '0.5.0',
    }));
    t = await createTenant(app, tenancy, 'appver');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const OLD = { 'x-app-version': '0.3.6' };
  const OK = { 'x-app-version': '0.4.0' };

  it('announces the minimum and the latest version in the capabilities, to any app version', async () => {
    const res = await new Client(app, freshIp()).get('/v1/capabilities', { headers: OLD });
    expect(res.status, res.raw).toBe(200);
    expect(res.body.mobile).toMatchObject({
      min_app_version: '0.4.0',
      latest_app_version: '0.5.0',
    });
    expect(res.headers['x-app-min-version']).toBe('0.4.0');
    expect(res.headers['x-app-latest-version']).toBe('0.5.0');
    for (const path of ['/v1/health', '/v1/version']) {
      const probe = await new Client(app, freshIp()).get(path, { headers: OLD });
      expect(probe.status, path).toBe(200);
    }
  });

  it('refuses the sign-in of an app below the minimum, before the password is checked', async () => {
    const u = await createUser(app, t, 'technician');
    const pkce = pkcePair();
    const res = await new Client(app, freshIp()).post(
      '/v1/auth/mobile/authorize',
      authorizeBody(u.email, u.password, pkce.challenge, newDeviceId()),
      { headers: OLD },
    );
    expect(res.status, res.raw).toBe(426);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      status: 426,
      code: 'app-update-required',
      min_app_version: '0.4.0',
      latest_app_version: '0.5.0',
    });
    expect(res.body.request_id).toBe(res.headers['x-request-id']);
    expect(res.headers['x-app-min-version']).toBe('0.4.0');
  });

  it('tells a signed-in app on its next request, and refuses its writes without applying them', async () => {
    const u = await createUser(app, t, 'asset_manager');
    const m = await mobileSignIn(app, u.email, u.password, { ip: freshIp() });
    const phone = m.client;

    const fine = await phone.get('/v1/auth/me', { headers: OK });
    expect(fine.status, fine.raw).toBe(200);
    expect(fine.headers['x-app-min-version']).toBe('0.4.0');
    expect(fine.headers['x-app-latest-version']).toBe('0.5.0');

    const old = await phone.get('/v1/auth/me', { headers: OLD });
    expect(old.status, old.raw).toBe(426);
    expect(old.body.code).toBe('app-update-required');

    const name = unique('AppVer');
    const write = await phone.post('/v1/categories', { name, tag_prefix: 'AV-' }, { headers: OLD });
    expect(write.status, write.raw).toBe(426);
    const list = await t.admin.get(`/v1/categories?q=${encodeURIComponent(name)}`);
    expect(list.status, list.raw).toBe(200);
    expect(list.body.data).toEqual([]);

    // The same request from an up-to-date app goes through.
    const again = await phone.post('/v1/categories', { name, tag_prefix: 'AV-' }, { headers: OK });
    expect(again.status, again.raw).toBe(201);
  });

  it('never checks a request without the header (the web app, scripts) or with a malformed one', async () => {
    const web = await t.admin.get('/v1/auth/me');
    expect(web.status, web.raw).toBe(200);
    expect(web.headers['x-app-min-version']).toBeUndefined();
    const odd = await t.admin.get('/v1/auth/me', { headers: { 'x-app-version': 'old' } });
    expect(odd.status, odd.raw).toBe(200);
    expect(odd.headers['x-app-min-version']).toBeUndefined();
  });

  it('compares numerically: 0.10.0 is newer than 0.4.0', async () => {
    const res = await t.admin.get('/v1/auth/me', { headers: { 'x-app-version': '0.10.0' } });
    expect(res.status, res.raw).toBe(200);
  });
});
