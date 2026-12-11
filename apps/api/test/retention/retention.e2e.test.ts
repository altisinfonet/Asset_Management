import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ControlPlaneService } from '../../src/control-plane/index.js';
import { auditRoles, ensurePartitions, withOwnerClient } from '../../src/db/maintenance.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import {
  dropExpiredPartitions,
  ERASED_NAME,
  erasePerson,
  erasedEmail,
  purgeTenant,
  RetentionRefusedError,
} from '../../src/retention/index.js';
import { newObjectKey } from '../../src/storage/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import {
  Client,
  createTenant,
  createUser,
  enrolMfa,
  newTenancy,
  ownerTenantSql,
  startApp,
  type TenantFixture,
} from '../auth/support.js';
import { dbEnabled, env, mode, sqlState, withClient } from '../support/db.js';

/**
 * M4-DB-02 (ED-62): the retention role `app_retention`, direct and through PgBouncer, with two organisations:
 *  - `app_user` still cannot delete from or drop the audit log or the asset history; the retention role cannot
 *    update the audit log nor insert into another organisation's (ED-73), and sees nothing without a tenant context;
 *  - the offboarding purge of a SUSPENDED organisation removes every row of every tenant table, its sign-in rows,
 *    its directory row and its stored files, audited in the control plane; the other organisation is untouched;
 *  - erasing one person deletes their sign-in and personal rows and anonymises the person and the login, keeps the
 *    audit trail, and leaves every other person as they were; the last administrator is refused;
 *  - monthly partitions past retention are dropped by the retention role (it owns them); the role audit checks it.
 */

const SIGN_IN = [
  'login_identity',
  'credential',
  'mfa_factor',
  'mfa_recovery_code',
  'session',
  'password_reset_token',
  'mfa_challenge',
  'mobile_auth_code',
] as const;

/** Rows of every tenant table of `tenantId` (owner, in its RLS context) and of its identity rows. */
async function rowCounts(tenantId: string): Promise<Record<string, number>> {
  return withClient(env.migratorUrl!, async (c) => {
    const { rows: tables } = await c.query<{ name: string }>(
      `select c.relname as name from pg_class c
        where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
        order by 1`,
    );
    const counts: Record<string, number> = {};
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      for (const t of tables) {
        const { rows } = await c.query<{ n: number }>(
          `select count(*)::int as n from app."${t.name}"`,
        );
        counts[`app.${t.name}`] = rows[0]!.n;
      }
    } finally {
      await c.query('rollback');
    }
    for (const t of [
      ...SIGN_IN,
      'api_key_lookup',
      'invitation_token',
      'security_event',
      'tenant_directory',
    ]) {
      const { rows } = await c.query<{ n: number }>(
        `select count(*)::int as n from identity."${t}" where tenant_id = $1`,
        [tenantId],
      );
      counts[`identity.${t}`] = rows[0]!.n;
    }
    return counts;
  });
}

/** An asset with a history row and a photo, and a person without a login with a photo: rows and stored files. */
async function seed(tenancy: TenancyService, storage: FakeStorageAdapter, t: TenantFixture) {
  const keys: string[] = [];
  const personId = uuidv7();
  await tenancy.withTenantTx({ tenantId: t.tenantId }, async (trx) => {
    const company = await trx.company.findFirstOrThrow({ select: { id: true } });
    const status = await trx.status_label.findFirstOrThrow({
      where: { is_default: true },
      select: { id: true },
    });
    const categoryId = uuidv7();
    await trx.category.create({
      data: { id: categoryId, tenant_id: t.tenantId, name: 'Retention test', tag_prefix: 'RTN' },
    });
    const assetId = uuidv7();
    await trx.asset.create({
      data: {
        id: assetId,
        tenant_id: t.tenantId,
        company_id: company.id,
        asset_tag: `RTN-${assetId.slice(-6)}`,
        name: 'Retention laptop',
        category_id: categoryId,
        status_id: status.id,
      },
    });
    await trx.$executeRaw`insert into app.asset_history (id, tenant_id, asset_id, event_type)
      values (${uuidv7()}::uuid, ${t.tenantId}::uuid, ${assetId}::uuid, 'updated')`;
    await trx.person.create({
      data: {
        id: personId,
        tenant_id: t.tenantId,
        company_id: company.id,
        display_name: 'Pat Borrower',
        email: `pat-${personId.slice(-6)}@example.test`,
        kind: 'employee',
      },
    });
    for (const [entityType, entityId] of [
      ['asset', assetId],
      ['person', personId],
    ] as const) {
      const id = uuidv7();
      const key = newObjectKey(t.tenantId, { objectId: id });
      await trx.$executeRaw`insert into app.attachment
        (id, tenant_id, entity_type, entity_id, storage_key, filename, content_type, size_bytes)
        values (${id}::uuid, ${t.tenantId}::uuid, ${entityType}, ${entityId}::uuid, ${key}, 'p.jpg', 'image/jpeg', 3)`;
      storage.putObject(key, 'jpg', 'image/jpeg');
      keys.push(key);
    }
    // [M5-LIC] a licence with a seat of the person and one of the asset, and an expiry alert row (ED-66)
    const licenseId = uuidv7();
    await trx.license.create({
      data: {
        id: licenseId,
        tenant_id: t.tenantId,
        company_id: company.id,
        name: 'Retention suite',
        seats: 2,
        key_secret: new Uint8Array([1, 2, 3]),
      },
    });
    await trx.license_seat.create({
      data: { id: uuidv7(), tenant_id: t.tenantId, license_id: licenseId, person_id: personId },
    });
    await trx.license_seat.create({
      data: { id: uuidv7(), tenant_id: t.tenantId, license_id: licenseId, asset_id: assetId },
    });
    await trx.expiry_alert.create({
      data: {
        id: uuidv7(),
        tenant_id: t.tenantId,
        subject_type: 'license',
        subject_id: licenseId,
        expires_on: new Date('2030-01-01T00:00:00Z'),
        lead_days: 30,
        alert_date: new Date('2029-12-05T00:00:00Z'),
      },
    });
    // a finished full data export (M4-SHA-02) with its archive in storage
    const admin = await trx.user_account.findFirstOrThrow({
      where: { email: t.adminEmail },
      select: { id: true },
    });
    // [M5-SNIPE] a saved connection with its encrypted credential, a run, a staged object, a crosswalk entry (ED-71)
    const connectionId = uuidv7();
    const runId = uuidv7();
    await trx.integration_connection.create({
      data: {
        id: connectionId,
        tenant_id: t.tenantId,
        provider: 'snipeit',
        label: 'Retention suite',
        base_url: 'https://snipe.example.test',
        credential_secret: new Uint8Array([1, 2, 3]),
        key_id: 'mk1',
        saved: true,
      },
    });
    await trx.snipeit_run.create({
      data: {
        id: runId,
        tenant_id: t.tenantId,
        connection_id: connectionId,
        requested_by: admin.id,
        base_url: 'https://snipe.example.test',
        source_key: 'snipe.example.test',
        objects: ['assets'],
      },
    });
    await trx.snipeit_record.create({
      data: {
        tenant_id: t.tenantId,
        run_id: runId,
        object_type: 'assets',
        external_id: '1',
        data: { id: 1 },
      },
    });
    await trx.external_ref.create({
      data: {
        id: uuidv7(),
        tenant_id: t.tenantId,
        source: 'snipeit',
        source_key: 'snipe.example.test',
        object_type: 'assets',
        external_id: '1',
        entity_type: 'asset',
        entity_id: assetId,
        run_id: runId,
      },
    });
    const exportId = uuidv7();
    const archive = newObjectKey(t.tenantId, { objectId: exportId });
    await trx.data_export.create({
      data: {
        id: exportId,
        tenant_id: t.tenantId,
        requested_by: admin.id,
        status: 'succeeded',
        storage_key: archive,
        filename: 'export.zip',
        size_bytes: 3,
      },
    });
    storage.putObject(archive, 'zip', 'application/zip');
    keys.push(archive);
  });
  return { keys, personId };
}

describe.skipIf(!dbEnabled || !env.retentionUrl)(
  `the retention role app_retention (${mode})`,
  () => {
    const tenancy = newTenancy();
    const retention = newTenancy(env.retentionUrl!, 3);
    const storage = new FakeStorageAdapter();
    const actor = { subject: 'e2e' };
    let app: NestFastifyApplication;
    let A: TenantFixture;
    let B: TenantFixture;
    let seededA: Awaited<ReturnType<typeof seed>>;
    let seededB: Awaited<ReturnType<typeof seed>>;

    beforeAll(async () => {
      ({ app } = await startApp());
      A = await createTenant(app, tenancy, 'retA');
      B = await createTenant(app, tenancy, 'retB');
      seededA = await seed(tenancy, storage, A);
      seededB = await seed(tenancy, storage, B);
    });
    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      await retention.onModuleDestroy();
    });

    it('app_user can neither delete from nor drop the audit log or the asset history', async () => {
      const { rows } = await withClient(env.migratorUrl!, (c) =>
        c.query<{ name: string }>(
          `select c.relname as name from pg_class c join pg_inherits i on i.inhrelid = c.oid
          where i.inhparent = 'app.audit_log'::regclass and c.relname ~ '_[0-9]{4}_[0-9]{2}$' limit 1`,
        ),
      );
      await withClient(env.databaseUrl!, async (c) => {
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(await sqlState(c.query('delete from app.audit_log'))).toBe('42501');
        await c.query('rollback');
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(await sqlState(c.query('delete from app.asset_history'))).toBe('42501');
        await c.query('rollback');
        expect(await sqlState(c.query('truncate app.audit_log'))).toBe('42501');
        expect(await sqlState(c.query(`drop table app."${rows[0]!.name}"`))).toBe('42501');
        expect(await sqlState(c.query('delete from identity.tenant_directory'))).toBe('42501');
      });
    });

    it("the retention role never updates the audit log, inserts only into its own organisation's, and sees nothing without a tenant", async () => {
      await withClient(env.retentionUrl!, async (c) => {
        const { rows } = await c.query<{ n: number }>('select count(*)::int as n from app.asset');
        expect(rows[0]!.n).toBe(0);
        // M5-AUD-02 (ED-73): it may write an organisation's `audit_log.purged` entry, under that organisation's
        // context only (row-level security refuses a row of another organisation), and nothing else
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(
          await sqlState(
            c.query(
              `insert into app.audit_log (id, tenant_id, actor_type, action, entity_type)
             values ($1, $2, 'system', 'forged', 'tenant')`,
              [randomUUID(), B.tenantId],
            ),
          ),
        ).toBe('42501');
        await c.query('rollback');
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(
          await sqlState(
            c.query(
              `insert into app.asset_history (id, tenant_id, asset_id, event_type)
             values ($1, $2, $1, 'updated')`,
              [randomUUID(), A.tenantId],
            ),
          ),
        ).toBe('42501');
        await c.query('rollback');
        await c.query('begin');
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(await sqlState(c.query(`update app.audit_log set action = 'rewritten'`))).toBe(
          '42501',
        );
        await c.query('rollback');
        expect(
          await sqlState(
            c.query(`insert into app.category (id, tenant_id, name) values ($1, $2, 'x')`, [
              randomUUID(),
              A.tenantId,
            ]),
          ),
        ).toBe('42501');
      });
    });

    describe('offboarding purge', () => {
      it('refuses a wrong confirmation and an active organisation, changing nothing', async () => {
        const before = await rowCounts(A.tenantId);
        await expect(
          purgeTenant({ retention, storage }, { slug: A.slug, confirm: 'yes', actor }),
        ).rejects.toBeInstanceOf(RetentionRefusedError);
        await expect(
          purgeTenant({ retention, storage }, { slug: A.slug, confirm: A.slug, actor }),
        ).rejects.toThrow(/is active/);
        await expect(
          purgeTenant(
            { retention, storage },
            { slug: 'no-such-org', confirm: 'no-such-org', actor },
          ),
        ).rejects.toBeInstanceOf(RetentionRefusedError);
        expect(await rowCounts(A.tenantId)).toEqual(before);
        expect(storage.objects.has(seededA.keys[0]!)).toBe(true);
      });

      it('purges every row and file of the suspended organisation, audited, and nothing of the other', async () => {
        const beforeB = await rowCounts(B.tenantId);
        const beforeA = await rowCounts(A.tenantId);
        expect(beforeA['app.asset']).toBe(1);
        expect(beforeA['identity.credential']).toBe(1);
        await app.get(ControlPlaneService).setTenantStatus(A.tenantId, 'suspended');

        const result = await purgeTenant(
          { retention, storage },
          { slug: A.slug, confirm: A.slug, actor },
        );
        expect(result.tenantId).toBe(A.tenantId);
        expect(result.objects).toBe(seededA.keys.length);
        expect(result.rows['app.tenant']).toBe(1);
        expect(result.rows['app.asset']).toBe(1);
        expect(result.rows['app.data_export']).toBe(1);
        // [M5-LIC] the licences, their seats and the alert ledger go with the organisation
        expect(result.rows['app.license']).toBe(1);
        expect(result.rows['app.license_seat']).toBe(2);
        expect(result.rows['app.expiry_alert']).toBe(1);
        // [M5-SNIPE] connections (and their credential), runs, staging and the crosswalk too
        expect(result.rows['app.integration_connection']).toBe(1);
        expect(result.rows['app.snipeit_run']).toBe(1);
        expect(result.rows['app.snipeit_record']).toBe(1);
        expect(result.rows['app.external_ref']).toBe(1);
        expect(result.rows['app.audit_log']).toBeGreaterThan(0);
        expect(result.rows['identity.credential']).toBe(1);
        expect(result.rows['identity.tenant_directory']).toBe(1);

        const afterA = await rowCounts(A.tenantId);
        for (const [table, n] of Object.entries(afterA)) expect(n, table).toBe(0);
        for (const key of seededA.keys) expect(storage.objects.has(key), key).toBe(false);
        // the other organisation: every count and every file as before
        expect(await rowCounts(B.tenantId)).toEqual(beforeB);
        for (const key of seededB.keys) expect(storage.objects.has(key), key).toBe(true);

        // A's administrator cannot sign in any more; B's still can
        expect((await new Client(app).login(A.adminEmail, A.adminPassword)).status).toBe(401);
        expect((await new Client(app).login(B.adminEmail, B.adminPassword)).body.status).toBe(
          'authenticated',
        );
        // recorded in the control plane, which outlives the organisation
        const audit = await withClient(env.migratorUrl!, (c) =>
          c.query<{ subject: string; detail: { slug: string; rows: Record<string, number> } }>(
            `select subject, detail from identity.operator_audit
            where action = 'operator.organisation.purged' and tenant_id = $1`,
            [A.tenantId],
          ),
        );
        expect(audit.rows).toHaveLength(1);
        expect(audit.rows[0]!.subject).toBe('e2e');
        expect(audit.rows[0]!.detail.slug).toBe(A.slug);
        expect(audit.rows[0]!.detail.rows['app.asset']).toBe(1);
      });
    });

    describe('erasing one person (DPDP / DSAR)', () => {
      it('refuses the last active administrator and a confirmation that does not repeat the person', async () => {
        await expect(
          erasePerson(
            { retention, storage },
            { slug: B.slug, who: B.adminEmail, confirm: B.adminEmail, actor },
          ),
        ).rejects.toThrow(/only active administrator/);
        await expect(
          erasePerson(
            { retention, storage },
            { slug: B.slug, who: B.adminEmail, confirm: 'x', actor },
          ),
        ).rejects.toBeInstanceOf(RetentionRefusedError);
        // a full data export still running would write the person into a new archive
        const queued = uuidv7();
        const ownerTx = (sql: string, params: unknown[]) =>
          withClient(env.migratorUrl!, async (c) => {
            await c.query('begin');
            await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
            await c.query(sql, params);
            await c.query('commit');
          });
        await ownerTx(
          `insert into app.data_export (id, tenant_id, requested_by, status)
           select $1, $2, id, 'queued' from app.user_account where email = $3`,
          [queued, B.tenantId, B.adminEmail],
        );
        await expect(
          erasePerson(
            { retention, storage },
            { slug: B.slug, who: seededB.personId, confirm: seededB.personId, actor },
          ),
        ).rejects.toThrow(/data export of the organisation is running/);
        await ownerTx('delete from app.data_export where id = $1', [queued]);
      });

      it("deletes the person's sign-in and personal rows, anonymises them, keeps the audit trail and everybody else", async () => {
        const x = await createUser(app, B, 'viewer', 'dsar');
        await enrolMfa(x.client);
        const y = await createUser(app, B, 'viewer', 'keep');
        const [xPerson] = (await withClient(env.migratorUrl!, async (c) => {
          await c.query('begin');
          await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
          const r = await c.query<{ id: string }>('select id from app.person where user_id = $1', [
            x.id,
          ]);
          const photo = uuidv7();
          const key = newObjectKey(B.tenantId, { objectId: photo });
          await c.query(
            `insert into app.attachment (id, tenant_id, entity_type, entity_id, storage_key, filename, content_type, size_bytes)
             values ($1, $2, 'person', $3, $4, 'me.jpg', 'image/jpeg', 3)`,
            [photo, B.tenantId, r.rows[0]!.id, key],
          );
          storage.putObject(key, 'jpg', 'image/jpeg');
          // the app here audits through a fake writer: two real audit rows about and by the person
          for (const action of ['user.updated', 'asset.update']) {
            await c.query(
              `insert into app.audit_log (id, tenant_id, actor_type, actor_user_id, action, entity_type, entity_id, diff)
               values ($1, $2, 'user', $3, $4, 'user', $3, $5::jsonb)`,
              [uuidv7(), B.tenantId, x.id, action, JSON.stringify({ after: { email: x.email } })],
            );
          }
          await c.query('commit');
          return [{ id: r.rows[0]!.id, key }];
        }))!;
        const auditOf = (userId: string) =>
          withClient(env.migratorUrl!, async (c) => {
            await c.query('begin');
            await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
            const r = await c.query<{ n: number }>(
              'select count(*)::int as n from app.audit_log where entity_id = $1 or actor_user_id = $1',
              [userId],
            );
            await c.query('rollback');
            return r.rows[0]!.n;
          });
        const auditBefore = await auditOf(x.id);
        expect(auditBefore).toBeGreaterThan(0);

        const result = await erasePerson(
          { retention, storage },
          { slug: B.slug, who: x.email.toUpperCase(), confirm: x.email.toUpperCase(), actor },
        );
        expect(result).toMatchObject({ tenantId: B.tenantId, personId: xPerson.id, userId: x.id });
        expect(result.deleted['identity.credential']).toBe(1);
        expect(result.deleted['identity.mfa_factor']).toBe(1);
        expect(result.deleted['identity.mfa_recovery_code']).toBeGreaterThan(0);
        expect(result.deleted['app.attachment']).toBe(1);
        expect(storage.objects.has(xPerson.key)).toBe(false);
        // the organisation's export archive contained the person: gone, with its row
        expect(result.deleted['app.data_export']).toBe(1);
        expect(storage.objects.has(seededB.keys[2]!)).toBe(false);
        expect(result.objects).toBe(2);

        await withClient(env.migratorUrl!, async (c) => {
          for (const t of SIGN_IN) {
            const r = await c.query<{ n: number }>(
              `select count(*)::int as n from identity."${t}" where user_id = $1`,
              [x.id],
            );
            expect(r.rows[0]!.n, t).toBe(0);
          }
          await c.query('begin');
          await c.query(`select set_config('app.tenant_id', $1, true)`, [B.tenantId]);
          const u = await c.query(
            'select email, display_name, status, archived_at from app.user_account where id = $1',
            [x.id],
          );
          expect(u.rows[0]).toMatchObject({
            email: erasedEmail(x.id),
            display_name: ERASED_NAME,
            status: 'disabled',
          });
          expect(u.rows[0]!.archived_at).not.toBeNull();
          const p = await c.query(
            'select display_name, email, phone, notes, status from app.person where id = $1',
            [xPerson.id],
          );
          expect(p.rows[0]).toEqual({
            display_name: ERASED_NAME,
            email: null,
            phone: null,
            notes: null,
            status: 'inactive',
          });
          // the other login and its person are untouched
          const other = await c.query(
            'select u.email, u.status, p.display_name from app.user_account u join app.person p on p.user_id = u.id where u.id = $1',
            [y.id],
          );
          expect(other.rows[0]).toEqual({
            email: y.email,
            status: 'active',
            display_name: 'User keep',
          });
          await c.query('rollback');
        });
        // the audit trail is kept, row for row
        expect(await auditOf(x.id)).toBe(auditBefore);
        // the erased person is signed out and cannot sign in; the other one can
        expect((await x.client.get('/v1/auth/me')).status).toBe(401);
        expect((await new Client(app).login(x.email, x.password)).status).toBe(401);
        expect((await y.client.get('/v1/auth/me')).status).toBe(200);
        // the control-plane record names ids, never the address
        const audit = await withClient(env.migratorUrl!, (c) =>
          c.query<{ detail: Record<string, unknown> }>(
            `select detail from identity.operator_audit
            where action = 'operator.person.erased' and tenant_id = $1`,
            [B.tenantId],
          ),
        );
        expect(audit.rows).toHaveLength(1);
        expect(audit.rows[0]!.detail).toMatchObject({ person_id: xPerson.id, user_id: x.id });
        expect(JSON.stringify(audit.rows[0]!.detail)).not.toContain(x.email);
      });

      it('erases a person without a login by id, with their photo', async () => {
        const result = await erasePerson(
          { retention, storage },
          { slug: B.slug, who: seededB.personId, confirm: seededB.personId, actor },
        );
        expect(result.userId).toBeNull();
        expect(result.deleted['app.attachment']).toBe(1);
        expect(storage.objects.has(seededB.keys[1]!)).toBe(false);
        // the asset's photo stays
        expect(storage.objects.has(seededB.keys[0]!)).toBe(true);
        // [M5-LIC] ED-66: the person's licence seat stays as it was (id only, like custody periods), and now
        // resolves to "Erased person"; an administrator frees it when they want the seat back
        const seats = await ownerTenantSql(
          B.tenantId,
          `select s.unassigned_at, p.display_name from app.license_seat s
             join app.person p on p.id = s.person_id where s.person_id = $1`,
          [seededB.personId],
        );
        expect(seats.rows).toEqual([{ unassigned_at: null, display_name: 'Erased person' }]);
      });
    });

    describe('partitions past retention', () => {
      it(
        'are owned and dropped by the retention role only; the current ones stay; audited',
        { timeout: 120_000 },
        async () => {
          // ensurePartitions waits at most 200 ms for its locks and gives up (the scheduler tries again on its next
          // tick); the other files of the suite write assets at the same moment, so the test tries again too
          for (let attempt = 1; ; attempt++) {
            try {
              await withOwnerClient(env.migratorUrl!, (c) =>
                ensurePartitions(c, new Date('2001-01-15T00:00:00Z'), 2),
              );
              break;
            } catch (err) {
              if (attempt >= 100 || !/could not obtain lock/.test(String(err))) throw err;
              await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
            }
          }
          const owners = await withClient(env.migratorUrl!, (c) =>
            c.query<{ relname: string; owner: string }>(
              `select relname, relowner::regrole::text as owner from pg_class
            where relname in ('audit_log_2001_01', 'asset_history_2001_02', 'audit_log_default')
            order by relname`,
            ),
          );
          expect(owners.rows).toEqual([
            { relname: 'asset_history_2001_02', owner: 'app_retention' },
            { relname: 'audit_log_2001_01', owner: 'app_retention' },
            { relname: 'audit_log_default', owner: 'app_owner' },
          ]);
          await withClient(env.databaseUrl!, async (c) => {
            expect(await sqlState(c.query('drop table app.audit_log_2001_01'))).toBe('42501');
          });

          // the drop takes its locks with NOWAIT (the scheduler tries again next day); the other files of the suite
          // write assets at the same moment, so the test tries again on a lock conflict too
          let result!: Awaited<ReturnType<typeof dropExpiredPartitions>>;
          for (let attempt = 1; ; attempt++) {
            try {
              result = await withOwnerClient(env.retentionUrl!, (c) =>
                dropExpiredPartitions(
                  c,
                  { auditLogMonths: 36, assetHistoryMonths: 84, webhookDeliveryMonths: 3 },
                  actor,
                ),
              );
              break;
            } catch (err) {
              if (attempt >= 100 || !/could not obtain lock/.test(String(err))) throw err;
              await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
            }
          }
          expect(result.dropped).toEqual(
            expect.arrayContaining([
              'asset_history_2001_01',
              'asset_history_2001_02',
              'audit_log_2001_01',
              'audit_log_2001_02',
            ]),
          );
          const left = await withClient(env.migratorUrl!, (c) =>
            c.query<{ old: string | null; now: string | null }>(
              `select to_regclass('app.audit_log_2001_01')::text as old,
                  to_regclass('app.audit_log_' || to_char(now(), 'YYYY_MM'))::text as now`,
            ),
          );
          expect(left.rows[0]!.old).toBeNull();
          expect(left.rows[0]!.now).toMatch(/audit_log_\d{4}_\d{2}$/);
          const audit = await withClient(env.migratorUrl!, (c) =>
            c.query<{ detail: { dropped: string[] } }>(
              `select detail from identity.operator_audit
            where action = 'operator.retention.partitions_dropped' and subject = 'e2e'
            order by at desc limit 1`,
            ),
          );
          expect(audit.rows[0]!.detail.dropped).toEqual(
            expect.arrayContaining(['audit_log_2001_01']),
          );
        },
      );
    });

    it('the role audit is clean, and catches a widened grant, a lost one and a partition it does not own', async () => {
      await withClient(env.migratorUrl!, async (c) => {
        expect(await auditRoles(c)).toEqual([]);
        // a month no other test writes to (the ALTER holds its lock until the rollback)
        const { rows } = await c.query<{ name: string }>(
          `select 'audit_log_' || to_char(now() + interval '6 months', 'YYYY_MM') as name`,
        );
        await c.query('begin');
        try {
          await c.query('grant insert on app.asset_history to app_retention');
          await c.query('revoke delete on app.asset from app_retention');
          await c.query(`alter table app."${rows[0]!.name}" owner to app_owner`);
          const v = (await auditRoles(c)).join('\n');
          expect(v).toMatch(/app_retention has INSERT on app\.asset_history/);
          expect(v).toMatch(/app_retention lacks DELETE on app\.asset/);
          expect(v).toMatch(new RegExp(`app\\.${rows[0]!.name} is not owned by app_retention`));
        } finally {
          await c.query('rollback');
        }
      });
    });
  },
);
