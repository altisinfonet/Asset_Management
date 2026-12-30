import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mode } from '../support/db.js';
import { type App, startRegistryApp } from '../lifecycle/support.js';
import { Client, dbEnabled, freshIp, ownerSql } from './support.js';

/**
 * AUDIT B.160: a browser sends an HTML form (or `text/plain`) to another site without a preflight, so only the two
 * payment URLs that a provider posts forms to may accept one; every other route answers 415 for anything but JSON
 * (login CSRF). And the account-deletion links are throttled per address like every other mailed link.
 */
describe.skipIf(!dbEnabled)(`request body types (${mode})`, () => {
  let app: App;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
  });
  afterAll(async () => {
    await app.close();
  });

  const send = (url: string, contentType: string, payload: string) =>
    app.inject({
      method: 'POST',
      url,
      payload,
      headers: { 'content-type': contentType, 'x-forwarded-for': freshIp() },
    });

  const FORM = 'application/x-www-form-urlencoded';
  const routes = [
    '/v1/auth/login',
    '/v1/auth/mfa/verify',
    '/v1/auth/password/forgot',
    '/v1/billing/razorpay/webhook',
  ];
  const types: Array<[string, string]> = [
    [FORM, 'email=a%40example.org&password=x&mfa_token=x&method=totp&code=000000'],
    [`${FORM}; charset=UTF-8`, 'email=a%40example.org&password=x'],
    ['Application/X-WWW-Form-Urlencoded', 'email=a%40example.org&password=x'],
    ['multipart/form-data; boundary=x', '--x\r\n\r\n\r\n--x--\r\n'],
    ['text/plain', '{"email":"a@example.org","password":"x"}'],
  ];

  for (const url of routes) {
    it.each(types)(`${url} answers 415 to %s`, async (contentType, payload) => {
      const res = await send(url, contentType, payload);
      expect(res.statusCode, res.body).toBe(415);
      expect(JSON.parse(res.body).code).toBe('unsupported-media-type');
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  }

  it('a form is still read on the two URLs a payment provider posts to', async () => {
    // unknown ids: the body is parsed and the handler runs (303 back to the web app, 404), never 415
    const back = await send(`/v1/billing/checkout-return/${randomUUID()}`, FORM, 'status=failure');
    expect(back.statusCode, back.body).toBe(303);
    const hook = await send(`/v1/billing/webhooks/${randomUUID()}`, FORM, 'status=failure');
    expect(hook.statusCode, hook.body).toBe(404);
  });

  it.each(['/v1/auth/account-deletion/confirm', '/v1/auth/account-deletion/cancel'])(
    '%s: wrong tokens are counted per address, logged and then refused',
    async (url) => {
      const anon = new Client(app);
      const token = () => `${randomUUID()}${randomUUID()}`.replace(/-/g, '');
      for (let i = 0; i < 60; i += 1) {
        const res = await anon.post(url, { token: token() });
        expect([res.status, res.body.code]).toEqual([404, 'token-invalid']);
      }
      const blocked = await anon.post(url, { token: token() });
      expect([blocked.status, blocked.body.code]).toEqual([429, 'too-many-requests']);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // another address is not affected
      expect((await new Client(app).post(url, { token: token() })).status).toBe(404);

      const logged = await ownerSql(
        `select count(*)::int as n from identity.security_event
          where detail->>'event' = 'account_deletion_token_invalid' and ip = $1`,
        [anon.ip],
      );
      expect(logged.rows[0].n).toBeGreaterThan(0);
    },
  );
});
