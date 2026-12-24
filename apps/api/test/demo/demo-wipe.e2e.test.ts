import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findTenantBySlug, tenantSettings, wipeDemoTenant } from '../../src/demo/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { dbEnabled, ownerSql } from '../auth/support.js';
import { env, mode, newTenancy as newPool } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  basics,
  createTenant,
  createUser,
  newAsset,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
} from '../lifecycle/support.js';

/**
 * ED-110: the shared wipe of the demo organisations. With a user to keep it deletes every other login (app and
 * sign-in rows) and, on request, the roles that are not built in, in one statement, and never another organisation.
 */
describe.skipIf(!dbEnabled)(`Demo organisation wipe (${mode})`, () => {
  const tenancy = newTenancy();
  const retention = newPool(env.retentionUrl!, 2);
  let app: App;
  let demo: TenantFixture;
  let other: TenantFixture;
  let ownerId: string;
  let secondId: string;

  /** Rows of one organisation, in `app` and in the sign-in tables. */
  const counts = async (id: string) => {
    const inApp = await ownerTenantSql(
      id,
      `select (select count(*) from app.asset)::int as assets,
              (select count(*) from app.user_account)::int as users,
              (select count(*) from app.role)::int as roles,
              (select count(*) from app.role_assignment)::int as role_assignments,
              (select count(*) from app.notification_preference)::int as preferences,
              (select count(*) from app.status_label)::int as status_labels`,
    );
    const inIdentity = await ownerSql(
      `select (select count(*) from identity.login_identity where tenant_id = $1)::int as logins,
              (select count(*) from identity.credential where tenant_id = $1)::int as credentials,
              (select count(*) from identity.session where tenant_id = $1)::int as sessions`,
      [id],
    );
    return { ...inApp.rows[0], ...inIdentity.rows[0] } as Record<string, number>;
  };

  /** An asset, a second login with a notification choice, and a role of its own given to both users. */
  async function fill(t: TenantFixture): Promise<{ adminId: string; userId: string }> {
    const { categoryId } = await basics(t);
    await newAsset(t.admin, categoryId);
    const user = await createUser(app, t, 'asset_manager');
    const adminId = (
      await ownerTenantSql(t.tenantId, `select id from app.user_account where email = $1`, [
        t.adminEmail,
      ])
    ).rows[0].id as string;
    await ownerTenantSql(
      t.tenantId,
      `insert into app.notification_preference (id, tenant_id, user_id, type, in_app, email)
       values ($1, $2, $3, 'custody.overdue', false, 'off')`,
      [uuidv7(), t.tenantId, user.id],
    );
    const roleId = uuidv7();
    await ownerTenantSql(
      t.tenantId,
      `insert into app.role (id, tenant_id, key, name) values ($1, $2, 'demo_custom', 'Demo custom')`,
      [roleId, t.tenantId],
    );
    for (const id of [adminId, user.id]) {
      await ownerTenantSql(
        t.tenantId,
        `insert into app.role_assignment (id, tenant_id, user_id, role_id) values ($1, $2, $3, $4)`,
        [uuidv7(), t.tenantId, id, roleId],
      );
    }
    return { adminId, userId: user.id };
  }

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    demo = await createTenant(app, tenancy, 'dwdemo');
    other = await createTenant(app, tenancy, 'dwother');
    ({ adminId: ownerId, userId: secondId } = await fill(demo));
    await fill(other);
  }, 180_000);
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await retention.onModuleDestroy();
  });

  it('finds an organisation by its slug and reads its settings', async () => {
    expect(await findTenantBySlug(tenancy as TenancyService, demo.slug)).toEqual({
      tenantId: demo.tenantId,
      status: 'active',
    });
    expect(await findTenantBySlug(tenancy as TenancyService, 'no-such-org-xyz')).toBeNull();
    expect(await tenantSettings(tenancy as TenancyService, demo.tenantId)).toBeTypeOf('object');
  });

  it('keeps one login and the built-in roles, and leaves another organisation alone', async () => {
    const before = await counts(other.tenantId);
    const mine = await counts(demo.tenantId);
    expect(mine).toMatchObject({ assets: 1, users: 2, logins: 2 });
    expect(mine.sessions).toBeGreaterThanOrEqual(2);

    const deleted = await wipeDemoTenant(retention, demo.tenantId, {
      keepTables: new Set([
        'tenant',
        'company',
        'role',
        'role_assignment',
        'user_account',
        'notification_preference',
      ]),
      identityTables: [],
      keepUserId: ownerId,
      userScopedApp: [
        ['role_assignment', 'user_id'],
        ['notification_preference', 'user_id'],
      ],
      userScopedIdentity: ['login_identity', 'credential', 'session'],
      dropNonBuiltinRoles: true,
    });

    expect(deleted['app.asset']).toBeGreaterThanOrEqual(1);
    expect(deleted['app.user_account']).toBe(1);
    expect(deleted['app.role']).toBe(1);
    // the second user's two assignments and the owner's assignment of the dropped role, each counted once
    expect(deleted['app.role_assignment']).toBe(3);
    expect(deleted['identity.login_identity']).toBe(1);

    const after = await counts(demo.tenantId);
    expect(after).toMatchObject({
      assets: 0,
      users: 1,
      role_assignments: 1,
      preferences: 0,
      logins: 1,
      credentials: 1,
    });
    expect(after.sessions).toBeGreaterThanOrEqual(1);
    const users = await ownerTenantSql(demo.tenantId, `select id from app.user_account`);
    expect(users.rows).toEqual([{ id: ownerId }]);
    for (const table of ['login_identity', 'credential', 'session']) {
      const rows = await ownerSql(
        `select 1 from identity.${table} where tenant_id = $1 and user_id = $2`,
        [demo.tenantId, secondId],
      );
      expect(rows.rowCount, table).toBe(0);
    }
    const custom = await ownerTenantSql(
      demo.tenantId,
      `select key from app.role where is_builtin is not true`,
    );
    expect(custom.rows).toEqual([]);
    expect(after.roles).toBe(mine.roles! - 1);

    expect(await counts(other.tenantId)).toEqual(before);
  });
});
