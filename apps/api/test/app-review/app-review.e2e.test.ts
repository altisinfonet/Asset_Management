import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ensureReviewTenant,
  renderReviewSheet,
  resetReviewTenant,
  reviewLabelCode,
  reviewSheetLabels,
  ReviewTenantRefusedError,
  SHEET_LABELS,
} from '../../src/app-review/index.js';
import { PasswordService } from '../../src/auth/index.js';
import { IdentityDb } from '../../src/identity/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import { Client, dbEnabled, ownerSql, setMfaPolicy } from '../auth/support.js';
import { env, mode, newTenancy as newPool } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  newAsset,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
} from '../lifecycle/support.js';

/**
 * M6-MOBL-01 (ED-95): the App Review demo organisation. `cli demo:review-tenant` creates it with fake data and one
 * reviewer login (Asset manager, no second factor, a generated password shown once); the reset puts the demo data
 * back and is idempotent; the reviewer cannot leave the organisation, change the plan or billing, manage users, turn
 * on two-step verification or create another organisation, and the organisation's MFA policy never applies; a slug
 * that is not the App Review organisation is refused. Runs directly and through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled)(`App Review demo organisation (${mode})`, () => {
  const tenancy = newTenancy();
  const retention = newPool(env.retentionUrl!, 2);
  const storage = new FakeStorageAdapter();
  const slug = `rv-${randomBytes(4).toString('hex')}`;
  const email = `app-review@${slug}.example`;
  let app: App;
  let other: TenantFixture;
  let password: string;
  let tenantId: string;
  let deps: Parameters<typeof ensureReviewTenant>[0];

  const counts = (id: string) =>
    ownerTenantSql(
      id,
      `select (select count(*) from app.asset)::int as assets,
              (select count(*) from app.person)::int as people,
              (select count(*) from app.location)::int as locations,
              (select count(*) from app.assignment)::int as loans,
              (select count(*) from app.license)::int as licences,
              (select count(*) from app.stocktake)::int as stocktakes,
              (select count(*) from app.stocktake_item)::int as stocktake_items,
              (select count(*) from app.user_account)::int as users,
              (select count(*) from app.role_assignment)::int as role_assignments`,
    ).then((r) => r.rows[0] as Record<string, number>);

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    other = await createTenant(app, tenancy, 'rvother');
    const passwords = app.get(PasswordService, { strict: false });
    deps = {
      tenancy: tenancy as TenancyService,
      retention,
      identity: app.get(IdentityDb, { strict: false }),
      storage,
      secretBox: testPorts.secretBox,
      hashPassword: (p) => passwords.hash(p),
    };
    const created = await ensureReviewTenant(deps, { slug, email });
    expect(created.created).toBe(true);
    expect(created.password).toMatch(/^Review-[A-Za-z0-9_-]{20}$/);
    password = created.password!;
    tenantId = created.tenantId;
  }, 180_000);
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await retention.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('is created with fake demo data, marked, on Pro, with one Asset manager login and no second factor', async () => {
    const c = await counts(tenantId);
    expect(c.assets).toBeGreaterThanOrEqual(100);
    expect(c.people).toBeGreaterThan(5);
    expect(c.loans).toBeGreaterThan(0);
    expect(c.licences).toBeGreaterThan(0);
    expect(c.stocktakes).toBe(1);
    expect(c.stocktake_items).toBeGreaterThan(0);
    expect(c.users).toBe(1);

    const tenant = await ownerTenantSql(tenantId, `select settings from app.tenant`);
    expect(tenant.rows[0].settings).toMatchObject({ app_review: true, mfa_required: 'off' });
    const roles = await ownerTenantSql(
      tenantId,
      `select r.key, ra.scope_type, u.status, u.mfa_enabled from app.role_assignment ra
         join app.role r on r.id = ra.role_id join app.user_account u on u.id = ra.user_id`,
    );
    expect(roles.rows).toEqual([
      { key: 'asset_manager', scope_type: 'tenant', status: 'active', mfa_enabled: false },
    ]);
    const plan = await ownerSql(`select plan_key from identity.tenant_plan where tenant_id = $1`, [
      tenantId,
    ]);
    expect(plan.rows[0].plan_key).toBe('pro');
    // no real addresses: every email of the organisation is under .example
    const emails = await ownerTenantSql(
      tenantId,
      `select email from app.person where email is not null union select email from app.user_account`,
    );
    for (const r of emails.rows) expect(r.email).toMatch(/\.example$/);
  });

  it('the reviewer signs in on the web and the phone with the password, without a second step, whatever the MFA policy', async () => {
    await setMfaPolicy(tenantId, 'all');
    try {
      const web = new Client(app);
      const login = await web.login(email, password);
      expect(login.status, login.raw).toBe(200);
      expect((await web.get('/v1/assets?limit=1')).status).toBe(200);
      const phone = await mobileSignIn(app, email, password);
      expect((await phone.client.get('/v1/assets?limit=1')).status).toBe(200);
    } finally {
      await setMfaPolicy(tenantId, 'off');
    }
  });

  it('the reviewer cannot change the plan or billing, manage users, turn on two-step verification or leave the organisation', async () => {
    const web = new Client(app);
    expect((await web.login(email, password)).status).toBe(200);
    const refused = {
      checkout: (await web.post('/v1/plan/checkout', {})).status,
      billing: (await web.put('/v1/plan/billing-details', {})).status,
      users: (await web.post('/v1/users', { email: 'someone@rv.example', display_name: 'Someone' }))
        .status,
      apiKeys: (await web.post('/v1/api-keys', { name: 'x' })).status,
      settings: (await web.put('/v1/settings/organisation', { name: 'Renamed' })).status,
    };
    expect(refused).toEqual({
      checkout: 403,
      billing: 403,
      users: 403,
      apiKeys: 403,
      settings: 403,
    });
    const enrol = await web.post('/v1/auth/mfa/enrol', {});
    expect(enrol.status).toBe(403);
    expect(enrol.body.detail).toMatch(/App Review/);
    const newOrg = await web.post('/v1/auth/new-organisation', { organisation_name: 'Escape Inc' });
    expect(newOrg.status).toBe(403);
    expect((await web.get('/v1/auth/new-organisation')).status).toBe(403);
    // another organisation's records do not exist for it
    const b = await basics(other);
    const foreign = await newAsset(other.admin, b.categoryId);
    expect((await web.get(`/v1/assets/${foreign.id}`)).status).toBe(404);
  });

  it('a reset is idempotent and undoes what the reviewer changed; the label codes on the sheet stay the same', async () => {
    const web = new Client(app);
    expect((await web.login(email, password)).status).toBe(200);
    const categories = await web.get('/v1/categories?kind=asset');
    const category = categories.body.data.find(
      (c: { kind?: string }) => !c.kind || c.kind === 'asset',
    );
    const added = await newAsset(web, category.id);
    expect(added.id).toBeTruthy();

    const first = await resetReviewTenant(deps, { slug });
    expect(first.loginRestored).toBe(true);
    const afterFirst = await counts(tenantId);
    const second = await resetReviewTenant(deps, { slug });
    const afterSecond = await counts(tenantId);
    expect(afterSecond).toEqual(afterFirst);
    expect(second.assets).toBe(first.assets);
    expect((await web.get(`/v1/assets/${added.id}`)).status).toBe(404);

    const labels = await reviewSheetLabels(tenancy, tenantId, slug);
    expect(labels).toHaveLength(SHEET_LABELS);
    expect(labels.map((l) => l.labelCode)).toEqual(
      Array.from({ length: SHEET_LABELS }, (_, i) => reviewLabelCode(slug, i)),
    );
    const pdf = await renderReviewSheet({
      webBaseUrl: 'http://web.test',
      reviewerEmail: email,
      slug,
      labels,
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).not.toContain(password);

    // the password is kept by a reset: the reviewer still signs in
    expect((await new Client(app).login(email, password)).status).toBe(200);
  }, 180_000);

  it('running the command again keeps the password unless a new one is asked for, which ends the old sign-ins', async () => {
    const again = await ensureReviewTenant(deps, { slug, email });
    expect(again.created).toBe(false);
    expect(again.password).toBeNull();
    const web = new Client(app);
    expect((await web.login(email, password)).status).toBe(200);

    const renewed = await ensureReviewTenant(deps, { slug, email, newPassword: true });
    expect(renewed.password).toBeTruthy();
    expect(renewed.password).not.toBe(password);
    expect((await web.get('/v1/assets?limit=1')).status).toBe(401);
    expect((await new Client(app).login(email, password)).status).not.toBe(200);
    password = renewed.password!;
    expect((await new Client(app).login(email, password)).status).toBe(200);
  });

  it('a slug that is not the App Review organisation is refused and left untouched', async () => {
    const before = await counts(other.tenantId);
    await expect(resetReviewTenant(deps, { slug: other.slug })).rejects.toBeInstanceOf(
      ReviewTenantRefusedError,
    );
    await expect(
      ensureReviewTenant(deps, { slug: other.slug, email: `x@${other.slug}.example`, reset: true }),
    ).rejects.toBeInstanceOf(ReviewTenantRefusedError);
    await expect(resetReviewTenant(deps, { slug: 'no-such-org-xyz' })).rejects.toBeInstanceOf(
      ReviewTenantRefusedError,
    );
    expect(await counts(other.tenantId)).toEqual(before);
  });
});
