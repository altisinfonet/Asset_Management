import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { dbEnabled, mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  createUser,
  ifMatch,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from './support.js';

/**
 * V1.1-6, ED-109: the organisation setting "Ask the receiver to confirm", a member of the custody settings
 * (`GET/PUT /v1/settings/custody`).
 */
describe.skipIf(!dbEnabled)(`the setting Ask the receiver to confirm (${mode})`, () => {
  const URL = '/v1/settings/custody';
  const off = { mode: 'off', category_ids: [] };
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'rcptset');
    other = await createTenant(app, tenancy, 'rcptother');
  });

  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const newCategory = async (tenant: TenantFixture = t) => {
    const res = await tenant.admin.post('/v1/categories', { name: unique('Cat') });
    if (res.status !== 201) throw new Error(`create category: ${res.status} ${res.raw}`);
    return { id: res.body.id as string, etag: String(res.headers.etag) };
  };
  const put = async (body: Record<string, unknown>) =>
    t.admin.put(URL, body, ifMatch((await t.admin.get(URL)).headers.etag));

  it('is off by default', async () => {
    const got = await t.admin.get(URL);
    expect(got.status).toBe(200);
    expect(got.body.receiver_confirmation).toEqual(off);
  });

  it('round-trips, is audited, and stays when a later PUT omits it', async () => {
    const c = await newCategory();
    const setting = { mode: 'categories', category_ids: [c.id] };
    const saved = await put({ receiver_confirmation: setting });
    expect(saved.status).toBe(200);
    expect(saved.body.receiver_confirmation).toEqual(setting);
    expect((await t.admin.get(URL)).body).toEqual(saved.body);
    const audit = await auditRows(t.tenantId, `action = 'tenant_settings.custody_updated'`);
    expect(audit.at(-1)!.diff).toMatchObject({
      before: { receiver_confirmation: off },
      after: { receiver_confirmation: setting },
    });

    // the two older members keep their replace semantics, this one is kept
    const later = await put({ default_expected_return_days: 14, loan_reminder_days: 3 });
    expect(later.body).toEqual({
      default_expected_return_days: 14,
      loan_reminder_days: 3,
      receiver_confirmation: setting,
    });
    expect((await t.admin.get(URL)).body).toEqual(later.body);

    const back = await put({ receiver_confirmation: { mode: 'off', category_ids: [] } });
    expect(back.body).toEqual({
      default_expected_return_days: null,
      loan_reminder_days: 2,
      receiver_confirmation: off,
    });
  });

  it('stores each category once, in lower case', async () => {
    const c = await newCategory();
    const saved = await put({
      receiver_confirmation: { mode: 'categories', category_ids: [c.id, c.id.toUpperCase()] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.receiver_confirmation.category_ids).toEqual([c.id]);
  });

  it('refuses "categories" without a category', async () => {
    for (const body of [
      { mode: 'categories', category_ids: [] },
      { mode: 'categories' },
    ] as const) {
      const res = await put({ receiver_confirmation: body });
      expect(res.status).toBe(422);
      expect(res.body.errors).toEqual([
        expect.objectContaining({
          pointer: '/receiver_confirmation/category_ids',
          code: 'required',
        }),
      ]);
    }
  });

  it('refuses an archived, unknown or foreign category, pointing at it', async () => {
    const live = await newCategory();
    const archived = await newCategory();
    expect(
      (await t.admin.del(`/v1/categories/${archived.id}`, undefined, ifMatch(archived.etag)))
        .status,
    ).toBe(204);
    const foreign = await newCategory(other);
    const before = (await t.admin.get(URL)).body;

    const first = await put({
      receiver_confirmation: { mode: 'categories', category_ids: [archived.id] },
    });
    expect(first.status).toBe(422);
    expect(first.body.errors[0].pointer).toBe('/receiver_confirmation/category_ids/0');

    const res = await put({
      receiver_confirmation: {
        mode: 'always',
        category_ids: [live.id, archived.id, uuidv7(), foreign.id],
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e: { pointer: string }) => e.pointer)).toEqual(
      [1, 2, 3].map((i) => `/receiver_confirmation/category_ids/${i}`),
    );
    expect((await t.admin.get(URL)).body).toEqual(before);
  });

  it('refuses a malformed value', async () => {
    for (const bad of [
      { mode: 'nope' },
      { category_ids: [] },
      { mode: 'off', category_ids: ['x'] },
      { mode: 'off', category_ids: Array.from({ length: 201 }, () => uuidv7()) },
      { mode: 'off', category_ids: [], colour: 'red' },
      null,
    ]) {
      expect((await put({ receiver_confirmation: bad })).status, JSON.stringify(bad)).toBe(422);
    }
  });

  it('can be changed by catalogue managers only', async () => {
    const technician = await createUser(app, t, 'technician');
    expect((await technician.client.get(URL)).status).toBe(200);
    const res = await technician.client.put(
      URL,
      { receiver_confirmation: { mode: 'always' } },
      ifMatch('*'),
    );
    expect(res.status).toBe(403);
  });

  it('a role with asset:checkout but not catalog:read reads it and cannot change it', async () => {
    // custom roles have no route yet: the row a custom role will be
    t.roles.handout = uuidv7();
    await ownerTenantSql(
      t.tenantId,
      'insert into app.role (id, tenant_id, key, name, permissions) values ($1, $2, $3, $4, $5)',
      [t.roles.handout, t.tenantId, 'handout', unique('Hand out only'), ['asset:checkout']],
    );
    const user = await createUser(app, t, 'handout');
    const got = await user.client.get(URL);
    expect(got.status).toBe(200);
    expect(got.body.receiver_confirmation).toBeDefined();
    const res = await user.client.put(
      URL,
      { receiver_confirmation: { mode: 'always' } },
      ifMatch('*'),
    );
    expect(res.status).toBe(403);
  });
});
