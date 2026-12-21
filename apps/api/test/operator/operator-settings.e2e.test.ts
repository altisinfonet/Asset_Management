import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { ControlPlaneMailer, InvoiceService } from '../../src/billing/index.js';
import { type AppConfig, loadConfig } from '../../src/config/env.js';
import { IdentityDb } from '../../src/identity/index.js';
import type { IssuedOperatorCredentials } from '../../src/operator/index.js';
import {
  ServiceSettings,
  settingsReader,
  SettingsUnreadableError,
} from '../../src/service-settings/index.js';
import {
  awayFromStepEnd,
  Client,
  dbEnabled,
  env,
  freshIp,
  newTenancy,
  startApp,
  testPorts,
  uniq,
  withClient,
} from '../auth/support.js';
import { OperatorClient, signedInOperator } from '../billing/support.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { sqlState } from '../support/db.js';
import { FakeSmtp, trust } from '../support/fake-smtp.js';

/**
 * The operator console's Settings (ED-101) against the real database, direct and through PgBouncer: a mail account is
 * used only after its test passed, every process follows a change, secrets stay secret, issued documents never change,
 * and each database role reads only what it needs. The settings are one set of rows for the whole database: only this
 * file switches them on, and every other suite runs with them off (`SERVICE_SETTINGS_REFRESH_SECONDS` is 0 in tests).
 */
const owner = (sql: string, params: unknown[] = []) =>
  withClient(env.migratorUrl!, async (c) => (await c.query(sql, params)).rows);

const reset = () =>
  owner(`update identity.service_setting
            set active = false, settings = '{}', secret_ciphertext = null, secret_hints = '{}', draft_settings = null,
                draft_secret_ciphertext = null, draft_secret_hints = '{}', draft_tested_at = null,
                draft_test_ok = null, draft_test_error = null, updated_by = null, version = version + 1`);

const picture = (colour: string, width = 300, height = 100) =>
  sharp({ create: { width, height, channels: 4, background: colour } })
    .png()
    .toBuffer();

/** The Settings page of a signed-in operator. */
class SettingsPage {
  constructor(
    readonly op: OperatorClient,
    private readonly creds: IssuedOperatorCredentials,
  ) {}

  /** A code that works: each is accepted once, so the last one used is forgotten first. */
  async code(): Promise<string> {
    await awayFromStepEnd();
    await owner(
      'update identity.operator_account set totp_last_used_step = null where lower(email) = lower($1)',
      [this.creds.email],
    );
    return hotp(base32Decode(this.creds.totpSecret), totpStep(Date.now()));
  }

  async send(
    method: 'POST' | 'PUT',
    path: string,
    body: object | undefined,
    ifMatch: string | null,
  ) {
    const url = `/v1/operator/settings/${path}`;
    const res = await this.op.app.inject({
      method,
      url,
      headers: {
        'x-forwarded-for': this.op.ip,
        cookie: this.op.cookie!,
        'x-csrf-token': this.op.csrf!,
        ...(ifMatch ? { 'if-match': ifMatch } : {}),
      },
      ...(body ? { payload: body } : {}),
    });
    observe(method, url, res.statusCode);
    return { status: res.statusCode, body: res.json(), raw: res.body };
  }

  get = (tab: string) => this.op.get(`/v1/operator/settings/${tab}`);
  etag = async (tab: string) => String((await this.get(tab)).headers.etag);

  /** As the screen does it: read the tab, then change it with a fresh code. */
  async change(method: 'POST' | 'PUT', path: string, body: object = {}) {
    const etag = await this.etag(path.split('/')[0]!);
    return this.send(method, path, { ...body, code: await this.code() }, etag);
  }

  test = async () => this.send('POST', 'email/test', undefined, await this.etag('email'));
}

const GENERAL = {
  support_email: null,
  signup: 'server',
  company: null,
  google: null,
  microsoft: null,
};

describe.skipIf(!dbEnabled)('the Settings of the operator console', () => {
  const username = `mailer-${uniq()}`;
  const password = `pw-${randomBytes(15).toString('hex')}`;
  let app: NestFastifyApplication;
  let config: AppConfig;
  let page: SettingsPage;
  let smtp: FakeSmtp;
  let account: Record<string, unknown>;
  let untrust: () => void;
  const logs: string[] = [];

  beforeAll(async () => {
    smtp = await new FakeSmtp({
      security: 'starttls',
      username,
      password,
      echoCredentials: true,
    }).start();
    untrust = trust(smtp.certificate);
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => {
        logs.push(String(chunk));
        return true;
      }) as typeof stream.write);
    }
    await reset();
    ({ app, config } = await startApp({
      OPERATOR_DATABASE_URL: env.operatorUrl!,
      SERVICE_SETTINGS_REFRESH_SECONDS: '1',
      OUTBOUND_PRIVATE_ALLOWLIST: 'localhost',
      SUPPORT_EMAIL: 'server@support.example',
      SIGNUP_ENABLED: 'true',
      LOG_LEVEL: 'info',
    }));
    const { op, creds } = await signedInOperator(app, 'settings');
    page = new SettingsPage(op, creds);
    account = {
      host: 'localhost',
      port: smtp.port,
      security: 'starttls',
      username,
      from_name: 'Acme Assets',
      from_email: 'assets@acme.example',
    };
  });

  beforeEach(async () => {
    await reset();
    await settings().refresh();
    smtp.messages.length = 0;
  });

  afterAll(async () => {
    await reset();
    await app?.close();
    await smtp?.stop();
    untrust?.();
    vi.restoreAllMocks();
  });

  const settings = () => app.get(ServiceSettings, { strict: false });
  const mailer = () => app.get(ControlPlaneMailer, { strict: false });

  async function switchOn() {
    expect((await page.change('PUT', 'email', { ...account, password })).status).toBe(200);
    expect((await page.test()).body.draft.last_test).toMatchObject({ ok: true, error: null });
    const on = await page.change('POST', 'email/switch-on');
    expect(on.status, on.raw).toBe(200);
  }

  const upload = (kind: string, bytes: Buffer, type = 'image/png') =>
    page.change('PUT', `branding/${kind}`, {
      content_type: type,
      data_base64: bytes.toString('base64'),
    });

  describe('email', () => {
    it('is saved, tested, switched on, used, and given back to the server', async () => {
      const start = await page.get('email');
      expect(start.body).toMatchObject({
        source: 'server',
        in_force: null,
        draft: null,
        can_switch_on: false,
        updated_by: null,
      });
      expect(start.headers['cache-control']).toBe('no-store');

      const saved = await page.change('PUT', 'email', { ...account, password });
      expect(saved.status, saved.raw).toBe(200);
      const hint = { set: true, last4: password.slice(-4) };
      expect(saved.body.draft).toEqual({ ...account, password: hint, last_test: null });
      expect(saved.body.source).toBe('server');

      const early = await page.change('POST', 'email/switch-on');
      expect(early).toMatchObject({ status: 409, body: { code: 'settings-not-ready' } });

      const tested = await page.test();
      expect(tested.body).toMatchObject({
        can_switch_on: true,
        draft: { last_test: { ok: true, error: null } },
      });
      expect(smtp.messages.map((m) => m.to)).toEqual([[saved.body.test_recipient]]);

      const on = await page.change('POST', 'email/switch-on');
      expect(on.body).toMatchObject({
        source: 'console',
        draft: null,
        can_switch_on: false,
        in_force: { ...account, password: hint },
      });
      expect(await mailer().send('customer@example.com', { title: 'Hello' })).toBe(true);
      expect(smtp.messages).toHaveLength(2);
      expect(smtp.messages[1]).toMatchObject({
        from: 'assets@acme.example',
        to: ['customer@example.com'],
      });

      const back = await page.change('POST', 'email/use-server');
      expect(back.body).toMatchObject({
        source: 'server',
        in_force: null,
        can_switch_on: false,
        draft: { ...account, password: { set: true }, last_test: null },
      });
      // this server has no account of its own
      expect(await mailer().send('customer@example.com', { title: 'Hello' })).toBe(false);
      expect(smtp.messages).toHaveLength(2);
      // the account that was kept still has its password: it can be tested and switched on again
      expect((await page.test()).body.can_switch_on).toBe(true);
    });

    it('a change after the test needs a new test', async () => {
      await page.change('PUT', 'email', { ...account, password });
      expect((await page.test()).body.can_switch_on).toBe(true);
      const renamed = await page.change('PUT', 'email', { ...account, from_name: 'Other' });
      expect(renamed.body).toMatchObject({ can_switch_on: false, draft: { last_test: null } });
      expect((await page.change('POST', 'email/switch-on')).status).toBe(409);
    });

    it('a failed test says why, without the password, and does not allow switching on', async () => {
      const wrong = randomBytes(15).toString('hex');
      await page.change('PUT', 'email', { ...account, password: wrong });
      const tested = await page.test();
      expect(tested.status).toBe(200);
      expect(tested.body.can_switch_on).toBe(false);
      expect(tested.body.draft.last_test.ok).toBe(false);
      expect(tested.body.draft.last_test.error).toContain('did not accept the user name');
      expect(tested.raw).not.toContain(wrong);
    });

    it('asks for the password again before it goes to another server or user', async () => {
      await switchOn();
      for (const other of [{ host: 'mail.example.com' }, { username: 'somebody-else' }]) {
        const res = await page.change('PUT', 'email', { ...account, ...other });
        expect(res).toMatchObject({ status: 422, body: { errors: [{ pointer: '/password' }] } });
      }
      const same = await page.change('PUT', 'email', { ...account, from_name: 'Renamed' });
      expect(same.status).toBe(200);
      expect((await page.test()).body.can_switch_on).toBe(true);
    });

    it('refuses a host on a private network', async () => {
      for (const host of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1']) {
        const res = await page.change('PUT', 'email', { ...account, host, password });
        expect(res, host).toMatchObject({
          status: 422,
          body: { errors: [{ pointer: '/host', code: 'blocked-address' }] },
        });
      }
    });
  });

  describe('every change', () => {
    it('needs If-Match, the version seen, and the code', async () => {
      const code = await page.code();
      const body = { ...GENERAL, signup: 'off', code };
      expect((await page.send('PUT', 'general', body, null)).status).toBe(428);
      expect((await page.send('PUT', 'general', body, 'W/"0"')).status).toBe(412);
      const etag = await page.etag('general');
      const wrong = await page.send('PUT', 'general', { ...body, code: '000000' }, etag);
      expect(wrong).toMatchObject({ status: 422, body: { code: 'mfa-invalid-code' } });
      expect(settings().signupEnabled).toBe(true);
      // the refusals above did not use the code up
      expect((await page.send('PUT', 'general', body, etag)).status).toBe(200);
    });

    it('counts wrong codes like failed sign-ins', async () => {
      const { op, creds } = await signedInOperator(app, 'settings-guess');
      const other = new SettingsPage(op, creds);
      const etag = await other.etag('branding');
      const statuses: number[] = [];
      for (let i = 0; i <= config.LOGIN_MAX_FAILURES_PER_ACCOUNT; i++) {
        const path = i % 2 ? 'branding/logo/use-default' : 'branding/favicon/use-default';
        statuses.push((await other.send('POST', path, { code: '000000' }, etag)).status);
      }
      expect(statuses.pop()).toBe(429);
      expect(new Set(statuses)).toEqual(new Set([422]));
    });

    it('is refused to anybody but an operator', async () => {
      const stranger = new Client(app);
      for (const tab of ['email', 'branding', 'general']) {
        expect((await stranger.get(`/v1/operator/settings/${tab}`)).status).toBe(401);
      }
    });

    it('is in the audit log by the names of its fields; no secret is anywhere', async () => {
      const clientSecret = `gs-${randomBytes(15).toString('hex')}`;
      await switchOn();
      const saved = await page.change('PUT', 'general', {
        ...GENERAL,
        signup: 'off',
        google: { client_id: 'console-google-client', client_secret: clientSecret },
      });
      expect(saved.body.google).toEqual({
        client_id: 'console-google-client',
        client_secret: { set: true, last4: clientSecret.slice(-4) },
      });
      const audit = await page.op.get('/v1/operator/audit-events?limit=50');
      const of = (action: string) =>
        audit.body.data.find((e: { action: string }) => e.action === action)?.detail;
      expect(of('operator.settings.email_saved').changed).toContain('password');
      expect(of('operator.settings.email_switched_on')).toEqual({ host: 'localhost' });
      expect(of('operator.settings.general_updated')).toEqual({
        changed: ['signup', 'google.client_id', 'google.client_secret'],
        signup: 'off',
      });

      const stored = await owner(
        `select row_to_json(s)::text as t, encode(secret_ciphertext, 'escape') as c from identity.service_setting s`,
      );
      const answers = await Promise.all(['email', 'general', 'branding'].map(page.get));
      expect(logs.length).toBeGreaterThan(0);
      const everywhere = [
        audit.raw,
        logs.join(''),
        ...answers.map((a) => a.raw),
        // the ciphertext too, whatever the test's secret box does
        ...stored.map((r) => String(r.t)),
        JSON.stringify(testPorts.jobs),
      ].join('\n');
      expect(everywhere).not.toContain(password);
      expect(everywhere).not.toContain(clientSecret);
    });
  });

  describe('general', () => {
    it('sets the support address, sign-up, the company and the sign-in keys, each on its own', async () => {
      const visitor = new Client(app);
      expect((await visitor.get('/v1/public/settings')).body).toEqual({
        support_email: 'server@support.example',
        logo: null,
        favicon: null,
      });
      const signupOpen = async () => (await visitor.get('/v1/signup')).body.enabled;
      const providers = async () => (await visitor.get('/v1/auth/federated/providers')).body.data;
      expect(await signupOpen()).toBe(true);
      expect(await providers()).toEqual([]);

      const company = {
        legal_name: 'Console Company Ltd',
        address: '2 Console Road\nPune',
        gstin: null,
        state_code: '27',
      };
      const res = await page.change('PUT', 'general', {
        support_email: 'help@acme.example',
        signup: 'off',
        company,
        google: {
          client_id: 'console-google-client',
          client_secret: randomBytes(12).toString('hex'),
        },
        microsoft: null,
      });
      expect(res.status, res.raw).toBe(200);
      const seen = await visitor.get('/v1/public/settings');
      expect(seen.body.support_email).toBe('help@acme.example');
      expect(await signupOpen()).toBe(false);
      expect(await providers()).toEqual([{ id: 'google', name: 'Google' }]);
      expect(app.get(InvoiceService, { strict: false }).supplier()).toEqual(company);

      // the secret is kept with its client id, and asked again with another
      const kept = await page.change('PUT', 'general', {
        ...GENERAL,
        google: { client_id: 'console-google-client' },
      });
      expect(kept.body.google.client_secret.set).toBe(true);
      const moved = await page.change('PUT', 'general', {
        ...GENERAL,
        google: { client_id: 'another-google-client' },
      });
      expect(moved).toMatchObject({
        status: 422,
        body: { errors: [{ pointer: '/google/client_secret' }] },
      });

      const cleared = await page.change('PUT', 'general', GENERAL);
      expect(cleared.body).toMatchObject({ ...GENERAL, server: { signup: true, google: false } });
      expect(await signupOpen()).toBe(true);
      expect(await providers()).toEqual([]);
      const secrets = `select 1 from identity.service_setting where secret_ciphertext is not null`;
      expect(await owner(secrets)).toEqual([]);
    });
  });

  describe('branding', () => {
    it('shows the logo and favicon to everybody, at an address that changes with the image', async () => {
      const visitor = new Client(app);
      const first = await upload('logo', await picture('#205493'));
      expect(first.status, first.raw).toBe(200);
      expect(first.body.logo).toMatchObject({ width: 300, height: 100 });
      const icon = await upload('favicon', await picture('#ff0000'));
      expect(icon.body).toMatchObject({
        logo: first.body.logo,
        favicon: { width: 96, height: 96 },
      });
      const seen = await visitor.get('/v1/public/settings');
      expect(seen.body).toMatchObject({ logo: first.body.logo, favicon: icon.body.favicon });
      expect(seen.headers['cache-control']).toBe('public, max-age=60');

      const image = await visitor.get(first.body.logo.url);
      expect(image.status).toBe(200);
      expect(image.headers).toMatchObject({
        'content-type': 'image/png',
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
      const again = await visitor.get(first.body.logo.url, {
        headers: { 'if-none-match': String(image.headers.etag) },
      });
      expect(again.status).toBe(304);

      const second = await upload('logo', await picture('#00aa00'));
      expect(second.body.logo.url).not.toBe(first.body.logo.url);
      // an open page or an old document still finds the image it had
      expect((await visitor.get(first.body.logo.url)).status).toBe(200);

      const none = await page.change('POST', 'branding/logo/use-default');
      expect(none.body).toMatchObject({ logo: null, favicon: icon.body.favicon });
      expect((await visitor.get('/v1/public/settings')).body.logo).toBeNull();
    });

    it('refuses what is not a picture of the declared type', async () => {
      const bad: Array<[Buffer, string, string]> = [
        [await picture('#fff'), 'image/webp', 'type-mismatch'],
        [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/png', 'unsupported-type'],
        [await picture('#fff', 5000, 4000), 'image/png', 'too-large'],
      ];
      for (const [bytes, type, code] of bad) {
        const res = await upload('logo', bytes, type);
        expect(res).toMatchObject({ status: 422, body: { errors: [{ code }] } });
      }
      const svg = await upload('logo', Buffer.from('<svg/>'), 'image/svg+xml');
      expect(svg.status).toBe(422);
    });

    it('answers 404 for an image that does not exist, 400 for another path', async () => {
      const visitor = new Client(app, freshIp());
      expect((await visitor.get(`/v1/public/images/${'0'.repeat(64)}.png`)).status).toBe(404);
      expect((await visitor.get('/v1/public/images/logo.png')).status).toBe(400);
    });

    it('puts the logo into mails', async () => {
      await upload('logo', await picture('#205493'));
      await switchOn();
      await mailer().send('customer@example.com', { title: 'Hello', body: 'Body text' });
      const { data } = smtp.messages.at(-1)!;
      expect(data).toMatch(/Content-Id: <logo@axemtra>/i);
      expect(data).toMatch(/Content-Disposition: inline/i);
      expect(data).toContain('cid:logo@axemtra');
      const plain = /Content-Type: text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/.exec(data)![1]!;
      expect(plain).toContain('Body text');
      expect(plain).not.toMatch(/logo|cid/i);
    });

    it('prints the logo and company in force on new documents; an issued one never changes', async () => {
      const invoices = app.get(InvoiceService, { strict: false });
      const identity = app.get(IdentityDb, { strict: false });
      const issue = () =>
        identity.tx((itx) =>
          invoices.issueInTx(itx, {
            paymentId: randomUUID(),
            tenantId: null,
            signupId: null,
            subscriptionId: randomUUID(),
            plan: 'starter',
            interval: 'monthly',
            periodStart: null,
            periodEnd: null,
            currency: 'INR',
            amountTaxable: 10000,
            amountTax: 1800,
            fallbackCustomer: { name: 'Customer', email: null },
            issuedAt: new Date(),
          }),
        );
      const rowOf = async (id: string) =>
        (
          await owner(
            `select logo_image_id, supplier->>'legal_name' as company, pdf_key from identity.billing_invoice where id = $1`,
            [id],
          )
        )[0]!;
      const pdfOf = async (id: string) => {
        await invoices.finish(id);
        const chunks: Buffer[] = [];
        for await (const c of await testPorts.storage.read(String((await rowOf(id)).pdf_key))) {
          chunks.push(Buffer.from(c as Uint8Array));
        }
        return Buffer.concat(chunks);
      };
      const images = (pdf: Buffer) =>
        pdf.toString('latin1').match(/\/Subtype \/Image/g)?.length ?? 0;

      expect(images(await pdfOf(await issue()))).toBe(0);

      const logo = (await upload('logo', await picture('#205493'))).body.logo.url as string;
      const companyOf = (legal_name: string, state_code: string) =>
        page.change('PUT', 'general', {
          ...GENERAL,
          company: { legal_name, address: 'Here', gstin: null, state_code },
        });
      await companyOf('First Ltd', '27');
      const first = await issue();
      expect(await rowOf(first)).toMatchObject({ company: 'First Ltd' });
      expect(logo).toContain((await rowOf(first)).logo_image_id);

      // changed before the first document's PDF was made: it still shows what it was issued with
      await page.change('POST', 'branding/logo/use-default');
      await companyOf('Second Ltd', '29');
      expect(images(await pdfOf(first))).toBeGreaterThan(0);
      expect(await rowOf(first)).toMatchObject({ company: 'First Ltd' });
      expect(await rowOf(await issue())).toMatchObject({
        company: 'Second Ltd',
        logo_image_id: null,
      });

      // a credit note is a new document (the logo in force) of the same company as its invoice
      const credit = await identity.tx((itx) =>
        invoices.creditNoteInTx(itx, first, 11800, 'test', new Date()),
      );
      expect(await rowOf(credit)).toMatchObject({ company: 'First Ltd', logo_image_id: null });
    });
  });

  describe('the other processes', () => {
    /** The settings as the worker reads them: its own connection, its own timer. */
    async function worker(operatorConnection = true) {
      const own = loadConfig({
        NODE_ENV: 'test',
        APP_ROLE: 'worker',
        DATABASE_URL: env.databaseUrl!,
        SERVICE_SETTINGS_REFRESH_SECONDS: '1',
        ...(operatorConnection ? { OPERATOR_DATABASE_URL: env.operatorUrl! } : {}),
      });
      const tenancy = newTenancy();
      const service = new ServiceSettings(own, testPorts.secretBox, tenancy, settingsReader(own));
      await service.onModuleInit();
      return {
        service,
        stop: async () => {
          await service.onModuleDestroy();
          await tenancy.onModuleDestroy();
        },
      };
    }

    it('follow a change without a restart', async () => {
      const other = await worker();
      try {
        expect(await other.service.emailAccount()).toBe('server');
        await switchOn();
        await page.change('PUT', 'general', { ...GENERAL, support_email: 'new@acme.example' });
        await vi.waitFor(
          async () => {
            const now = await other.service.emailAccount();
            expect(now).toMatchObject({ host: 'localhost', password });
            expect(other.service.supportEmail).toBe('new@acme.example');
          },
          { timeout: 5_000, interval: 100 },
        );
      } finally {
        await other.stop();
      }
    });

    it('without the operator connection refuse to mail through the wrong account', async () => {
      await switchOn();
      const other = await worker(false);
      try {
        await expect(other.service.emailAccount()).rejects.toThrow(SettingsUnreadableError);
      } finally {
        await other.stop();
      }
    });
  });

  it('each database role reaches only its part', async () => {
    const as = (url: string | undefined, sql: string) =>
      withClient(url!, (c) => sqlState(c.query(sql)));
    const DENIED = '42501';
    const granted = 'select section, active, version from identity.service_setting';
    expect(await as(env.databaseUrl, granted)).toBeUndefined();
    for (const column of ['settings', 'secret_ciphertext', 'secret_hints', 'draft_settings']) {
      const sql = `select ${column} from identity.service_setting`;
      expect(await as(env.databaseUrl, sql), column).toBe(DENIED);
    }
    const write = 'update identity.service_setting set version = version';
    expect(await as(env.databaseUrl, write)).toBe(DENIED);
    for (const role of [env.identityUrl, env.retentionUrl]) {
      expect(await as(role, 'select section from identity.service_setting')).toBe(DENIED);
    }
    for (const role of [env.databaseUrl, env.identityUrl, env.retentionUrl]) {
      expect(await as(role, 'select id from identity.service_image')).toBe(DENIED);
    }
    for (const sql of [
      'delete from identity.service_setting',
      'delete from identity.service_image',
      `update identity.service_image set kind = 'logo'`,
    ]) {
      expect(await as(env.operatorUrl, sql), sql).toBe(DENIED);
    }
  });

  it('answers as the contract says', () => {
    expect(contractViolations()).toEqual([]);
  });
});
