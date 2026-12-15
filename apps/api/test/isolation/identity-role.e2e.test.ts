import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditRoles } from '../../src/db/maintenance.js';
import { hashToken } from '../../src/identity/index.js';
import { Client, createTenant, newTenancy, startApp, type TenantFixture } from '../auth/support.js';
import { dbEnabled, env, mode, sqlState, withClient } from '../support/db.js';

/**
 * M4-DB-01 (ED-61, closing ED-05): the sign-in tables belong to their own narrow role. Runs direct and through
 * PgBouncer (DATABASE_URL and IDENTITY_DATABASE_URL point at the same place):
 *  - `app_user` (every tenant query) is refused on every identity table but the directory, which it may read and
 *    insert into; it can neither change an organisation's status nor read a password hash, session or token;
 *  - `app_identity` reads and writes exactly the sign-in tables and cannot even name a tenant table;
 *  - the role audit is clean and catches a widened as well as a narrowed grant;
 *  - the sign-in, a session request and sign-out still work end to end through the new pool.
 */

/** Every identity table `app_user` lost in migration 0240 (it keeps only the directory). */
const SIGN_IN_TABLES = [
  'login_identity',
  'credential',
  'mfa_factor',
  'mfa_recovery_code',
  'session',
  'api_key_lookup',
  'invitation_token',
  'external_identity',
  'security_event',
  'password_reset_token',
  'mfa_challenge',
  'auth_throttle',
  'mobile_auth_code',
  'mobile_token',
];
const OPERATOR_TABLES = [
  'operator_account',
  'operator_session',
  'operator_audit',
  'tenant_overview',
];

describe.skipIf(!dbEnabled || !env.identityUrl)(`the sign-in role app_identity (${mode})`, () => {
  const tenancy = newTenancy();
  let app: NestFastifyApplication;
  let A: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startApp());
    A = await createTenant(app, tenancy, 'idrole');
  });
  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
  });

  it('app_user is refused (42501) on every sign-in table, SELECT on identity.credential first of all', async () => {
    await withClient(env.databaseUrl!, async (c) => {
      expect(await sqlState(c.query('select password_hash from identity.credential limit 1'))).toBe(
        '42501',
      );
      for (const table of [...SIGN_IN_TABLES, ...OPERATOR_TABLES]) {
        expect(await sqlState(c.query(`select count(*) from identity.${table}`)), table).toBe(
          '42501',
        );
      }
      // no write either: a forged session, a new password, a deleted throttle bucket
      expect(
        await sqlState(
          c.query(
            `insert into identity.session (id, token_hash, tenant_id, user_id, auth_method, idle_expires_at, expires_at)
             values ($1, $2, $3, $4, 'password', now() + interval '1 hour', now() + interval '1 hour')`,
            [randomUUID(), hashToken('forged'), A.tenantId, randomUUID()],
          ),
        ),
      ).toBe('42501');
      expect(await sqlState(c.query(`update identity.credential set password_hash = 'x'`))).toBe(
        '42501',
      );
      expect(await sqlState(c.query('delete from identity.auth_throttle'))).toBe('42501');
    });
  });

  it('app_user still reads the directory, but cannot change an organisation or delete it', async () => {
    await withClient(env.databaseUrl!, async (c) => {
      const { rows } = await c.query<{ status: string }>(
        'select status from identity.tenant_directory where tenant_id = $1',
        [A.tenantId],
      );
      expect(rows).toEqual([{ status: 'active' }]);
      expect(
        await sqlState(
          c.query(`update identity.tenant_directory set status = 'active' where tenant_id = $1`, [
            A.tenantId,
          ]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(
          c.query('delete from identity.tenant_directory where tenant_id = $1', [A.tenantId]),
        ),
      ).toBe('42501');
    });
  });

  it('app_identity reads the sign-in tables and nothing of a tenant (no USAGE on schema app)', async () => {
    await withClient(env.identityUrl!, async (c) => {
      const { rows } = await c.query<{ n: number }>(
        'select count(*)::int as n from identity.credential where tenant_id = $1',
        [A.tenantId],
      );
      expect(rows[0]!.n).toBe(1); // the admin accepted the invitation: one password
      for (const table of [
        'asset',
        'person',
        'user_account',
        'audit_log',
        'tenant',
        'invitation',
      ]) {
        expect(await sqlState(c.query(`select count(*) from app.${table}`)), table).toBe('42501');
      }
      for (const table of OPERATOR_TABLES.filter((t) => t !== 'operator_account')) {
        expect(await sqlState(c.query(`select count(*) from identity.${table}`)), table).toBe(
          '42501',
        );
      }
      // an operator account: its id and status only (a support session needs an active operator, AUDIT B.109),
      // never a credential, an email or a name; never written
      await c.query('select id, status from identity.operator_account limit 1');
      for (const column of ['password_hash', 'totp_secret_encrypted', 'email', 'display_name']) {
        expect(
          await sqlState(c.query(`select ${column} from identity.operator_account limit 1`)),
          column,
        ).toBe('42501');
      }
      expect(
        await sqlState(c.query(`update identity.operator_account set status = 'active'`)),
      ).toBe('42501');
      // the security log is written blind
      expect(await sqlState(c.query('select count(*) from identity.security_event'))).toBe('42501');
      // the directory: status only (suspend / reactivate), never the slug, never a new row
      await c.query('begin');
      try {
        const updated = await c.query(
          `update identity.tenant_directory set status = status where tenant_id = $1`,
          [A.tenantId],
        );
        expect(updated.rowCount).toBe(1);
      } finally {
        await c.query('rollback');
      }
      expect(
        await sqlState(
          c.query(`update identity.tenant_directory set slug = 'taken-over' where tenant_id = $1`, [
            A.tenantId,
          ]),
        ),
      ).toBe('42501');
      // a password is deleted when an administrator changes the login's email (ED-65, migration 0280); never
      // truncated. Checked by privilege, not by deleting every password of the database.
      const { rows: priv } = await c.query<{ del: boolean; trunc: boolean }>(
        `select has_table_privilege('identity.credential', 'delete') as del,
                has_table_privilege('identity.credential', 'truncate') as trunc`,
      );
      expect(priv[0]).toEqual({ del: true, trunc: false });
    });
  });

  it('signs in, serves a session request and signs out through the sign-in pool', async () => {
    const client = new Client(app);
    const login = await client.login(A.adminEmail, A.adminPassword);
    expect(login.body.status).toBe('authenticated');
    expect((await client.get('/v1/auth/me')).status).toBe(200);
    expect((await client.post('/v1/auth/logout', {})).status).toBe(204);
    expect((await client.get('/v1/auth/me')).status).toBe(401);
  });

  it('the role audit is clean, and catches a widened grant and a lost one', async () => {
    await withClient(env.migratorUrl!, async (c) => {
      expect(await auditRoles(c)).toEqual([]);
      await c.query('begin');
      try {
        await c.query('grant select on identity.credential to app_user');
        await c.query('grant select on app.asset to app_identity');
        await c.query('revoke select on identity.session from app_identity');
        await c.query('grant update (slug) on identity.tenant_directory to app_identity');
        const v = (await auditRoles(c)).join('\n');
        expect(v).toMatch(/app_user has SELECT on identity\.credential/);
        expect(v).toMatch(/app_identity has SELECT on app\.asset/);
        expect(v).toMatch(/app_identity lacks SELECT on identity\.session/);
        expect(v).toMatch(/app_identity may UPDATE identity\.tenant_directory\.slug/);
      } finally {
        await c.query('rollback');
      }
    });
  });
});
