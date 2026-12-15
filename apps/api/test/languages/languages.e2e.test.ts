import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGE_CODES, REGIONAL_FORMATS } from '@assettracker/schemas';
import { bootstrapTenant } from '../../src/bootstrap/bootstrap-tenant.js';
import { IdentityDb } from '../../src/identity/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { check } from '../support/schema-check.js';
import {
  Client,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  ownerTenantSql,
  startApp,
  testPorts,
  uniq,
  type TenantFixture,
} from '../auth/support.js';
import { OperatorClient, signedInOperator } from '../billing/support.js';

/**
 * ED-86 (0.8.0, plan decision 37): the languages of the product and the operator's switches, the organisation's and a
 * person's own language and regional format (settings, `Me`, audit), a new organisation's defaults, and the mails in
 * the recipient's language and regional format. Direct and through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`languages and regional formats (${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let op: OperatorClient;
  let t: TenantFixture;
  const a = () => t.admin;

  const tenantRow = async (tenantId: string) =>
    (await ownerTenantSql(tenantId, `select language, locale from app.tenant`)).rows[0] as {
      language: string;
      locale: string;
    };
  /** The newest audit entry of an action in the organisation (written through its tenant transaction). */
  const lastAudit = (action: string) =>
    testPorts.audit.entries.filter((e) => e.tenantId === t.tenantId && e.action === action).at(-1);
  const switches = (code: string, available: boolean, beta = true) =>
    ownerSql(`update identity.platform_language set available = $2, beta = $3 where code = $1`, [
      code,
      available,
      beta,
    ]);

  beforeAll(async () => {
    ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
    tenancy = newTenancy();
    op = (await signedInOperator(app, 'lang')).op;
    t = await createTenant(app, tenancy, 'Lang');
    for (const code of LANGUAGE_CODES) if (code !== 'en') await switches(code, false);
  });
  afterAll(async () => {
    for (const code of LANGUAGE_CODES) if (code !== 'en') await switches(code, false);
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('GET /v1/languages is public: the six languages, English the only one switched on', async () => {
    const anon = new Client(app);
    const res = await anon.get('/v1/languages');
    expect(res.status, res.raw).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(check({ $ref: '#/components/schemas/LanguageList' }, res.body)).toEqual([]);
    expect(res.body.data.map((l: { code: string }) => l.code)).toEqual([...LANGUAGE_CODES]);
    expect(res.body.data[0]).toMatchObject({
      code: 'en',
      available: true,
      beta: false,
      dir: 'ltr',
    });
    expect(res.body.data.find((l: { code: string }) => l.code === 'ar')).toMatchObject({
      available: false,
      beta: true,
      dir: 'rtl',
      name: 'العربية',
    });
  });

  it('an existing organisation is on English and en-IN; Me carries them and the effective values', async () => {
    expect(await tenantRow(t.tenantId)).toEqual({ language: 'en', locale: 'en-IN' });
    const me = await a().get('/v1/auth/me');
    expect(me.status, me.raw).toBe(200);
    expect(me.body.tenant).toMatchObject({ language: 'en', locale: 'en-IN' });
    expect(me.body.user).toMatchObject({ language: null, locale: null });
    expect(me.body).toMatchObject({ effective_language: 'en', effective_locale: 'en-IN' });
  });

  it('Settings > Organisation: language and regional format, audited; a language not switched on is 422', async () => {
    const got = await a().get('/v1/settings/organisation');
    expect(got.body).toMatchObject({ language: 'en', locale: 'en-IN' });
    const body = { name: got.body.name, base_currency: got.body.base_currency };
    const put = await a().put(
      '/v1/settings/organisation',
      { ...body, locale: 'de_de' },
      { headers: { 'if-match': String(got.headers.etag) } },
    );
    expect(put.status, put.raw).toBe(200);
    expect(put.body).toMatchObject({ language: 'en', locale: 'de-DE' });
    expect(lastAudit('tenant.updated')).toMatchObject({
      before: { locale: 'en-IN' },
      after: { locale: 'de-DE' },
    });

    const again = await a().get('/v1/settings/organisation');
    const off = await a().put(
      '/v1/settings/organisation',
      { ...body, language: 'de' },
      { headers: { 'if-match': String(again.headers.etag) } },
    );
    expect(off.status).toBe(422);
    expect(off.body.errors[0]).toMatchObject({
      pointer: '/language',
      code: 'language-not-available',
    });
    const unknown = await a().put(
      '/v1/settings/organisation',
      { ...body, locale: 'Klingon' },
      { headers: { 'if-match': String(again.headers.etag) } },
    );
    expect(unknown.status).toBe(422);
    expect(unknown.body.errors[0].pointer).toBe('/locale');
    expect((await a().get('/v1/auth/me')).body.effective_locale).toBe('de-DE');
  });

  it('a person chooses their own language and format (PATCH /v1/auth/me), audited; null = the organisation', async () => {
    const set = await a().patch('/v1/auth/me', { locale: 'en-GB' });
    expect(set.status, set.raw).toBe(200);
    expect(set.body.user.locale).toBe('en-GB');
    expect(set.body.effective_locale).toBe('en-GB');
    expect(lastAudit('user.updated')).toMatchObject({
      before: { locale: null },
      after: { locale: 'en-GB' },
      meta: { self: true },
    });

    const off = await a().patch('/v1/auth/me', { language: 'fr' });
    expect(off.status).toBe(422);
    expect(off.body.errors[0]).toMatchObject({
      pointer: '/language',
      code: 'language-not-available',
    });
    const bad = await a().patch('/v1/auth/me', { language: 'xx' });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].pointer).toBe('/language');

    const cleared = await a().patch('/v1/auth/me', { locale: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.effective_locale).toBe('de-DE');
  });

  it('the operator switches a language on: offered and used at once; switched off, people fall back', async () => {
    const list = await op.get('/v1/operator/languages');
    expect(list.status, list.raw).toBe(200);
    expect(check({ $ref: '#/components/schemas/OperatorLanguageList' }, list.body)).toEqual([]);

    const on = await op.patch('/v1/operator/languages/fr', { available: true });
    expect(on.status, on.raw).toBe(200);
    expect(on.body).toMatchObject({ code: 'fr', available: true, beta: true });
    expect(on.body.updated_by).toMatch(/@operators\.example$/);
    const audit = await ownerSql(
      `select detail from identity.operator_audit where action = 'operator.language.updated' order by at desc limit 1`,
    );
    expect(audit.rows[0].detail).toMatchObject({
      code: 'fr',
      before: { available: false },
      after: { available: true },
    });
    const anon = await new Client(app).get('/v1/languages');
    expect(anon.body.data.find((l: { code: string }) => l.code === 'fr').available).toBe(true);

    const chose = await a().patch('/v1/auth/me', { language: 'fr' });
    expect(chose.status, chose.raw).toBe(200);
    expect(chose.body).toMatchObject({ effective_language: 'fr' });
    expect(chose.body.user.language).toBe('fr');

    // English can never be switched off or marked beta
    expect((await op.patch('/v1/operator/languages/en', { available: false })).status).toBe(422);
    expect((await op.patch('/v1/operator/languages/en', { beta: true })).status).toBe(422);
    expect((await op.patch('/v1/operator/languages/it', { available: true })).status).toBe(404);
    // a tenant session is never an operator
    expect((await a().patch('/v1/operator/languages/fr', { available: false })).status).toBe(401);

    const offAgain = await op.patch('/v1/operator/languages/fr', { available: false });
    expect(offAgain.status).toBe(200);
    const me = await a().get('/v1/auth/me');
    // the choice is kept for when it comes back, but nobody reads a language that is off
    expect(me.body.user.language).toBe('fr');
    expect(me.body.effective_language).toBe('en');
    await a().patch('/v1/auth/me', { language: null });
  });

  it("a new organisation takes the browser's language (when switched on) and regional format", async () => {
    const boot = (language: string | null, locale: string | null) =>
      bootstrapTenant(
        { tenancy, identity: app.get(IdentityDb) },
        {
          name: `Lang new ${uniq()}`,
          adminEmail: `boot-${uniq()}@lang.example`,
          slug: `l-${uniq()}`,
          language,
          locale,
        },
      );
    expect(await tenantRow((await boot('de', 'de-AT')).tenantId)).toEqual({
      language: 'en',
      locale: 'de-AT',
    });
    expect(await tenantRow((await boot(null, 'nonsense')).tenantId)).toEqual({
      language: 'en',
      locale: 'en-IN',
    });
    await switches('de', true);
    expect(await tenantRow((await boot('de', 'de-DE')).tenantId)).toEqual({
      language: 'de',
      locale: 'de-DE',
    });
    await switches('de', false);
    // every format of the list is one Postgres' check accepts
    for (const tag of REGIONAL_FORMATS) expect(tag).toMatch(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
  });

  it("an operator-created organisation follows the operator's Accept-Language when the body says nothing", async () => {
    const res = await op.request('POST', '/v1/operator/organisations', {
      name: `Lang op ${uniq()}`,
      owner_email: `owner-${uniq()}@lang.example`,
      locale: 'fr-CA',
    });
    expect(res.status, res.raw).toBe(201);
    expect(await tenantRow(res.body.id)).toEqual({ language: 'en', locale: 'fr-CA' });
  });

  it("mails are in the recipient's language and write times in their regional format", async () => {
    // the organisation is on de-DE since the settings test
    const before = testPorts.mail.sent.length;
    const email = `inv-${uniq()}@lang.example`;
    const created = await a().post('/v1/users', {
      email,
      display_name: 'Invited',
      role_assignments: [{ role_id: t.roles.viewer }],
    });
    expect(created.status, created.raw).toBe(201);
    const mail = testPorts.mail.sent.slice(before).find((m) => m.to === email)!;
    expect(mail.template).toBe('auth.invitation');
    // the catalogue's language (English: the only one switched on)
    expect(mail.locale).toBe('en');
    // the organisation's regional format, de-DE: 15.12.2026, 23:30 (UTC)
    expect(String(mail.data.expiresAt)).toMatch(/^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} \(UTC\)$/);

    // a person with a format of their own gets theirs (a new login invited with locale en-US)
    const own = `own-${uniq()}@lang.example`;
    await a().post('/v1/users', {
      email: own,
      display_name: 'Own format',
      locale: 'en-US',
      role_assignments: [{ role_id: t.roles.viewer }],
    });
    const mail2 = testPorts.mail.sent.find((m) => m.to === own)!;
    expect(String(mail2.data.expiresAt)).toMatch(
      /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{2}:\d{2} \(UTC\)$/,
    );
  });
});
