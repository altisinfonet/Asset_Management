import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { bootstrapTenant } from '../src/bootstrap/bootstrap-tenant.js';
import {
  AllModulesOnEntitlementSource,
  ControlPlaneService,
  TenantInactiveError,
} from '../src/control-plane/index.js';
import { generateToken, hashToken, IdentityLookupService } from '../src/identity/index.js';
import { uuidv7 } from '../src/ids/uuidv7.js';
import {
  ASSETS_PER_TENANT,
  DEMO_TENANTS,
  SeedRefusedError,
  seedDemoData,
} from '../src/seed/seed.js';
import { EnvelopeSecretBox, LocalKeyProvider } from '../src/crypto/index.js';
import { keyContext } from '../src/licenses/index.js';
import { DEMO_LICENSES, DEMO_WARRANTY_DAYS } from '../src/seed/licenses.js';
import { DEMO_LOANER_DEVICES, DEMO_LOANER_POOL, DEMO_LOAN_DUE_DAYS } from '../src/seed/loaners.js';
import { DEMO_WEBHOOKS } from '../src/seed/webhooks.js';
import { secretContext, verifySignature } from '../src/webhooks/index.js';
import { asBytes, Prisma, type Tx } from '../src/tenancy/index.js';
import {
  dbEnabled,
  env,
  mode,
  newIdentity,
  newTenancy,
  sqlState,
  withClient,
} from './support/db.js';

const TENANT_TABLES = [
  'app.tenant',
  'app.company',
  'app.role',
  'app.user_account',
  'app.invitation',
  'app.role_assignment',
  'app.api_key',
  'app.category',
  'app.manufacturer',
  'app.vendor',
  'app.asset_model',
  'app.status_label',
  'app.custom_field_def',
  'app.asset_tag_counter',
  'app.asset',
  'app.attachment',
  // M2 wave 1
  'app.location',
  'app.person',
  'app.assignment',
  'app.transfer',
  'app.asset_history',
  // [M2-W2 ACC]
  'app.accessory',
  'app.consumable',
  'app.stock_movement',
  // M2 wave 2 labels
  'app.label_template',
  'app.label_batch',
  'app.idempotency_key',
  'app.outbox_event',
  'app.audit_log',
] as const;

/** Row count of a table from the fixed lists in this file (Prisma.raw splices a trusted identifier). */
async function countOf(trx: Tx, table: string): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n from ${Prisma.raw(table)}`;
  return row!.n;
}

describe.skipIf(!dbEnabled)(`control plane, identity lookups, bootstrap and seed (${mode})`, () => {
  const tenancy = newTenancy();
  const identityDb = newIdentity();
  const dbs = { tenancy, identity: identityDb };
  const identity = new IdentityLookupService(identityDb);
  const controlPlane = new ControlPlaneService(
    tenancy,
    identityDb,
    new AllModulesOnEntitlementSource(),
  );
  const run = uuidv7().slice(-10);

  afterAll(async () => {
    await tenancy.onModuleDestroy();
    await identityDb.close();
  });

  const rowCounts = (tenantId: string) =>
    tenancy.withTenantTx({ tenantId }, async (trx) => {
      const counts: Record<string, number> = {};
      for (const t of TENANT_TABLES) counts[t] = await countOf(trx, t);
      return counts;
    });

  describe('tenant bootstrap (M1-TEN-09)', () => {
    const emailA = `owner-a-${run}@bootstrap.example`;
    const emailB = `owner-b-${run}@bootstrap.example`;

    it('creates tenant, company, roles, status labels, categories, the first admin and an invitation; two tenants back to back share no rows', async () => {
      const a = await bootstrapTenant(dbs, { name: `Boot A ${run}`, adminEmail: emailA });
      const b = await bootstrapTenant(dbs, { name: `Boot B ${run}`, adminEmail: emailB });
      expect(a.created && b.created).toBe(true);
      expect(a.tenantId).not.toBe(b.tenantId);
      expect(a.invitationToken).toBeTruthy();

      const countsA = await rowCounts(a.tenantId);
      expect(countsA).toMatchObject({
        'app.tenant': 1,
        'app.company': 1,
        'app.role': 5,
        'app.status_label': 7,
        'app.category': 6,
        'app.user_account': 1,
        'app.role_assignment': 1,
        'app.invitation': 1,
        'app.audit_log': 1,
        'app.outbox_event': 1,
        'app.asset': 0,
        'app.label_template': 6, // seeded by bootstrapTenant (app.seed_label_templates)
        'app.label_batch': 0,
      });
      expect(await rowCounts(b.tenantId)).toEqual(countsA);

      // No shared rows: ids visible to A never appear for B.
      const idsOf = (tenantId: string) =>
        tenancy.withTenantTx({ tenantId }, async (trx) => {
          const ids = new Set<string>();
          for (const rows of [
            await trx.role.findMany({ select: { id: true } }),
            await trx.status_label.findMany({ select: { id: true } }),
            await trx.category.findMany({ select: { id: true } }),
            await trx.user_account.findMany({ select: { id: true } }),
            await trx.company.findMany({ select: { id: true } }),
          ]) {
            for (const r of rows) ids.add(r.id);
          }
          return ids;
        });
      const [idsA, idsB] = [await idsOf(a.tenantId), await idsOf(b.tenantId)];
      expect([...idsA].filter((id) => idsB.has(id))).toEqual([]);

      // The admin has the tenant_admin role.
      await tenancy.withTenantTx({ tenantId: a.tenantId }, async (trx) => {
        const roles = await trx.role_assignment.findMany({
          select: { user_id: true, scope_type: true, role: { select: { key: true } } },
        });
        expect(roles).toEqual([
          { role: { key: 'tenant_admin' }, user_id: a.adminUserId, scope_type: 'tenant' },
        ]);
      });
    });

    it('is idempotent: a re-run returns the same tenant, adds nothing and issues no new invitation', async () => {
      const first = await bootstrapTenant(dbs, {
        name: `Idem ${run}`,
        adminEmail: `idem-${run}@bootstrap.example`,
      });
      const before = await rowCounts(first.tenantId);
      const again = await bootstrapTenant(dbs, {
        name: `Idem ${run}`,
        adminEmail: `idem-${run}@bootstrap.example`,
      });
      expect(again).toMatchObject({
        created: false,
        tenantId: first.tenantId,
        adminUserId: first.adminUserId,
      });
      expect(again.invitationToken).toBeUndefined();
      expect(await rowCounts(first.tenantId)).toEqual(before);
    });

    it('concurrent bootstraps of the same slug converge on one tenant', async () => {
      const input = { name: `Race ${run}`, adminEmail: `race-${run}@bootstrap.example` };
      const results = await Promise.all([bootstrapTenant(dbs, input), bootstrapTenant(dbs, input)]);
      expect(results[0].tenantId).toBe(results[1].tenantId);
      expect(results.filter((r) => r.created)).toHaveLength(1);
    });

    it('rejects an invalid admin email', async () => {
      await expect(
        bootstrapTenant(dbs, { name: 'X Corp', adminEmail: 'not-an-email' }),
      ).rejects.toThrow();
    });
  });

  describe('identity schema: pre-tenant lookups (M1-TEN-08)', () => {
    it('resolves email, API key prefix, session token and invitation token with NO tenant set, and cannot read any tenant table', async () => {
      const email = `shared-${run}@lookup.example`;
      const a = await bootstrapTenant(dbs, { name: `Lookup A ${run}`, adminEmail: email });
      const b = await bootstrapTenant(dbs, { name: `Lookup B ${run}`, adminEmail: email });

      // The same email exists in two tenants.
      const candidates = await identity.findLoginCandidates(email.toUpperCase());
      expect(candidates.map((c) => c.tenantId).sort()).toEqual([a.tenantId, b.tenantId].sort());
      expect(candidates.every((c) => c.tenantStatus === 'active')).toBe(true);

      // A session and an API key for tenant A.
      const sessionToken = generateToken();
      const keyPrefix = `k${run.replace(/[^a-z0-9]/gi, '').slice(0, 9)}`.padEnd(8, '0');
      const keyHash = hashToken(generateToken());
      const apiKeyId = uuidv7();
      await tenancy.withTenantTx({ tenantId: a.tenantId }, async (trx) => {
        await trx.api_key.create({
          data: {
            id: apiKeyId,
            tenant_id: a.tenantId,
            name: 'ci key',
            key_prefix: keyPrefix,
            scopes: ['asset:read'],
          },
        });
      });
      // The sign-in rows go through the sign-in pool (M4-DB-01, ED-61), once the key row committed.
      await identityDb.tx(async (itx) => {
        await itx.api_key_lookup.create({
          data: {
            key_prefix: keyPrefix,
            key_hash: asBytes(keyHash),
            tenant_id: a.tenantId,
            api_key_id: apiKeyId,
          },
        });
        await itx.session.create({
          data: {
            id: uuidv7(),
            token_hash: asBytes(hashToken(sessionToken)),
            tenant_id: a.tenantId,
            user_id: a.adminUserId,
            auth_method: 'password',
            idle_expires_at: new Date(Date.now() + 3600_000),
            expires_at: new Date(Date.now() + 7200_000),
          },
        });
      });

      const session = await identity.findSessionByTokenHash(hashToken(sessionToken));
      expect(session).toMatchObject({
        tenantId: a.tenantId,
        userId: a.adminUserId,
        authMethod: 'password',
      });
      expect(await identity.findSessionByTokenHash(hashToken('forged'))).toBeNull();

      const key = await identity.findApiKeyByPrefix(keyPrefix);
      expect(key).toMatchObject({ tenantId: a.tenantId, apiKeyId });
      expect(key?.keyHash.equals(keyHash)).toBe(true);
      expect(await identity.findApiKeyByPrefix('nosuchprefix')).toBeNull();

      const invite = await identity.findInvitationByTokenHash(hashToken(a.invitationToken!));
      expect(invite).toMatchObject({ tenantId: a.tenantId });

      // ... and with no tenant context, every tenant table is invisible (fail closed).
      await tenancy.withPreTenantTx(async (trx) => {
        for (const t of TENANT_TABLES) {
          expect(await countOf(trx, t), `${t} visible without a tenant`).toBe(0);
        }
      });
      // The sign-in role cannot even name a tenant table (no USAGE on schema app).
      await withClient(env.identityUrl!, async (c) => {
        for (const t of TENANT_TABLES) {
          expect(await sqlState(c.query(`select count(*) from ${t}`)), t).toBe('42501');
        }
      });
    });

    it('failed logins and invalid API keys go to the control-plane security log, not the tenant audit log', async () => {
      const t = await bootstrapTenant(dbs, {
        name: `SecLog ${run}`,
        adminEmail: `seclog-${run}@lookup.example`,
      });
      const auditBefore = (await rowCounts(t.tenantId))['app.audit_log'];
      await identity.recordSecurityEvent({
        eventType: 'login_failed',
        tenantId: t.tenantId,
        subject: `seclog-${run}@lookup.example`,
        ip: '203.0.113.9',
        detail: { reason: 'bad_password' },
      });
      await identity.recordSecurityEvent({
        eventType: 'api_key_invalid',
        subject: 'deadbeef',
        ip: '203.0.113.9',
      });
      // The log is written blind: neither the sign-in role nor app_user can read it back (ED-61); the owner can.
      const events = await withClient(env.migratorUrl!, async (c) => {
        const { rows } = await c.query<{ event_type: string }>(
          `select event_type from identity.security_event where ip = '203.0.113.9'::inet`,
        );
        return rows;
      });
      expect(events.map((e) => e.event_type)).toEqual(
        expect.arrayContaining(['login_failed', 'api_key_invalid']),
      );
      for (const url of [env.identityUrl!, env.databaseUrl!]) {
        await withClient(url, async (c) => {
          expect(await sqlState(c.query('select count(*) from identity.security_event'))).toBe(
            '42501',
          );
        });
      }
      expect((await rowCounts(t.tenantId))['app.audit_log']).toBe(auditBefore);
    });

    it('app_user has only the narrow identity grants (no UPDATE on api_key_lookup, no DELETE on credential)', async () => {
      await tenancy.withPreTenantTx(async (trx) => {
        const rows = await trx.$queryRaw<Array<{ k: boolean; c: boolean; s: boolean }>>`
          select has_table_privilege('app_user', 'identity.api_key_lookup', 'update') as k,
                 has_table_privilege('app_user', 'identity.credential', 'delete') as c,
                 has_table_privilege('app_user', 'identity.security_event', 'update') as s`;
        expect(rows[0]).toEqual({ k: false, c: false, s: false });
      });
    });
  });

  describe('control plane (M1-TEN-07)', () => {
    it('resolves tenants to cell us-1, lists active tenants, serves an all-modules-on entitlement stub', async () => {
      const t = await bootstrapTenant(dbs, {
        name: `CP ${run}`,
        adminEmail: `cp-${run}@cp.example`,
      });
      expect(await controlPlane.resolveTenant(t.tenantId)).toEqual({
        tenantId: t.tenantId,
        slug: t.slug,
        status: 'active',
        cell: 'us-1',
      });
      expect(await controlPlane.findBySlug(t.slug)).toMatchObject({ tenantId: t.tenantId });
      expect((await controlPlane.listActiveTenants()).map((x) => x.tenantId)).toContain(t.tenantId);
      expect(await controlPlane.resolveTenant(uuidv7())).toBeNull();

      const ent = await controlPlane.entitlementsFor(t.tenantId);
      expect(Object.values(ent.modules).every(Boolean)).toBe(true);
      // no plan row: Free (ED-77; no exemption, founder decision 2026-12-09), every module
      expect(ent.plan.key).toBe('free');
      expect(ent.limits).toEqual({ assets: 250, users: null, licenses: 25 });
    });

    it('rejects requests and jobs for suspended, pending-deletion and unknown tenants', async () => {
      const t = await bootstrapTenant(dbs, {
        name: `CPS ${run}`,
        adminEmail: `cps-${run}@cp.example`,
      });
      await expect(controlPlane.assertTenantActive(t.tenantId)).resolves.toMatchObject({
        status: 'active',
      });

      for (const status of ['suspended', 'pending_deletion'] as const) {
        await controlPlane.setTenantStatus(t.tenantId, status);
        await expect(controlPlane.assertTenantActive(t.tenantId)).rejects.toBeInstanceOf(
          TenantInactiveError,
        );
        expect((await controlPlane.listActiveTenants()).map((x) => x.tenantId)).not.toContain(
          t.tenantId,
        );
        // the tenant row and the registry stay in step
        const row = await tenancy.withTenantTx({ tenantId: t.tenantId }, (trx) =>
          trx.tenant.findFirstOrThrow({ select: { status: true } }),
        );
        expect(row.status).toBe(status);
      }
      await controlPlane.setTenantStatus(t.tenantId, 'active');
      await expect(controlPlane.assertTenantActive(t.tenantId)).resolves.toBeTruthy();
      await expect(controlPlane.assertTenantActive(uuidv7())).rejects.toBeInstanceOf(
        TenantInactiveError,
      );
    });
  });

  describe('seed (M1-REPO-05)', () => {
    it('refuses to run in production', async () => {
      await expect(seedDemoData(dbs, { nodeEnv: 'production' })).rejects.toBeInstanceOf(
        SeedRefusedError,
      );
    });

    it('creates Acme and Globex with 4 users and 210 assets each (200 demo assets and the ten loaner Chromebooks), overlapping tags and serials, and is idempotent', async () => {
      // Own tenants with unique slugs and domains: the shared demo tenants (Acme, Globex) are used and
      // changed by other suites and by the real-stack e2e, so exact seed counts can only be asserted on
      // tenants nobody else touches.
      const tag = randomUUID().slice(0, 8);
      const specs = DEMO_TENANTS.map((t) => ({
        name: `${t.name} ${tag}`,
        slug: `${t.slug}-${tag}`,
        domain: `${tag}.${t.domain}`,
      }));
      const first = await seedDemoData(dbs, { nodeEnv: 'test', tenants: specs });
      const second = await seedDemoData(dbs, { nodeEnv: 'test', tenants: specs });
      expect(second.tenants.map((t) => t.seeded)).toEqual([false, false]);
      expect(second.tenants.map((t) => t.tenantId)).toEqual(first.tenants.map((t) => t.tenantId));
      expect(first.tenants.map((t) => t.slug)).toEqual(specs.map((t) => t.slug));
      expect(first.tenants.map((t) => t.seeded)).toEqual([true, true]);

      const snapshot = async (tenantId: string) =>
        tenancy.withTenantTx({ tenantId }, async (trx) => ({
          counts: await (async () => {
            const c: Record<string, number> = {};
            for (const t of [
              'app.asset',
              'app.user_account',
              'app.category',
              'app.asset_model',
              'app.custom_field_def',
              'app.status_label',
            ] as const) {
              c[t] = await countOf(trx, t);
            }
            return c;
          })(),
          tags: (
            await trx.asset.findMany({ select: { asset_tag: true }, orderBy: { asset_tag: 'asc' } })
          ).map((r) => r.asset_tag),
          serials: (
            await trx.asset.findMany({ select: { serial: true }, orderBy: { serial: 'asc' } })
          ).map((r) => r.serial),
          roles: (
            await trx.role_assignment.findMany({
              select: { role: { select: { key: true } } },
              orderBy: { role: { key: 'asc' } },
            })
          ).map((r) => r.role.key),
        }));
      const [acme, globex] = [
        await snapshot(first.tenants[0]!.tenantId),
        await snapshot(first.tenants[1]!.tenantId),
      ];
      for (const s of [acme, globex]) {
        expect(s.counts).toMatchObject({
          'app.asset': ASSETS_PER_TENANT + DEMO_LOANER_DEVICES,
          'app.user_account': 4,
          'app.status_label': 7,
          'app.asset_model': 19, // 18 demo models and the Chromebook of the loaner pool
          'app.custom_field_def': 12,
        });
        expect(s.roles).toEqual(['asset_manager', 'technician', 'tenant_admin', 'viewer']);
      }
      // M2 wave 1 demo data: a location tree, people, assets with a place, assets checked out
      for (const tenant of first.tenants) {
        await tenancy.withTenantTx({ tenantId: tenant.tenantId }, async (trx) => {
          expect(await countOf(trx, 'app.location')).toBe(18); // 2 sites, 4 buildings, 2 floors, rooms
          expect(await trx.location.count({ where: { parent_id: null } })).toBe(2);
          expect(await trx.location.count({ where: { kind: 'building' } })).toBe(4);
          expect(await trx.location.count({ where: { depth: 3 } })).toBe(5); // rooms under floors
          // 12 people without a login + one person per login account (created by the database)
          expect(await countOf(trx, 'app.person')).toBe(16);
          expect(await trx.person.count({ where: { user_id: null } })).toBe(12);
          expect(await trx.asset.count({ where: { location_id: null } })).toBe(0);
          const open = await trx.assignment.count({
            where: { checked_in_at: null, asset_id: { not: null } },
          });
          expect(open).toBeGreaterThan(40);
          expect(
            await trx.assignment.count({
              where: { checked_in_at: null, location_id: { not: null } },
            }),
          ).toBeGreaterThan(0);
          const [late] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.assignment
             where checked_in_at is null and expected_return < current_date`;
          // three of the demo check-outs and two of the five demo loans are overdue
          expect(late!.n).toBe(3 + DEMO_LOAN_DUE_DAYS.filter((d) => d < 0).length);
          // every asset has a "created" entry; every demo custody period a "checked_out" one
          const [created] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.asset_history where event_type = 'created'`;
          expect(created!.n).toBe(ASSETS_PER_TENANT + DEMO_LOANER_DEVICES);
          const [out] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.asset_history where event_type = 'checked_out'`;
          expect(out!.n).toBe(open);
        });
        // Loaner pool of the demo (ED-20): ten Chromebooks, five of them on loan, two overdue, one due today
        await tenancy.withTenantTx({ tenantId: tenant.tenantId }, async (trx) => {
          const pool = await trx.loaner_pool.findFirstOrThrow({
            where: { name: DEMO_LOANER_POOL },
          });
          expect(await trx.loaner_pool_member.count({ where: { loaner_pool_id: pool.id } })).toBe(
            DEMO_LOANER_DEVICES,
          );
          const loans = await trx.assignment.findMany({
            where: { loaner_pool_id: pool.id, checked_in_at: null },
            orderBy: { expected_return: 'asc' },
          });
          expect(loans).toHaveLength(DEMO_LOAN_DUE_DAYS.length);
          expect(loans.every((l) => l.person_id !== null && l.asset_id !== null)).toBe(true);
          const [counts] = await trx.$queryRaw<Array<{ late: number; today: number }>>`
            select count(*) filter (where expected_return < current_date)::int as late,
                   count(*) filter (where expected_return = current_date)::int as today
              from app.assignment where loaner_pool_id = ${pool.id}::uuid and checked_in_at is null`;
          expect(counts).toEqual({ late: 2, today: 1 });
          expect(pool.owner_user_id).not.toBeNull();
        });
        // Repairs of the demo: every active asset labelled "In repair" has exactly one open repair that
        // moved it there (the Repairs page, the dashboard and the asset's tab agree); "Broken" has none.
        await tenancy.withTenantTx({ tenantId: tenant.tenantId }, async (trx) => {
          const inRepair = await trx.status_label.findFirstOrThrow({
            where: { name: 'In repair' },
          });
          const ready = await trx.status_label.findFirstOrThrow({
            where: { name: 'Ready to deploy' },
          });
          const broken = await trx.status_label.findFirstOrThrow({ where: { name: 'Broken' } });
          const assets = await trx.asset.findMany({
            where: { status_id: inRepair.id, archived_at: null },
            select: { id: true },
          });
          expect(assets.length).toBeGreaterThan(0);
          const records = await trx.maintenance_record.findMany();
          expect(records).toHaveLength(assets.length);
          expect(new Set(records.map((r) => r.asset_id))).toEqual(new Set(assets.map((a) => a.id)));
          const now = Date.now();
          for (const r of records) {
            expect(['open', 'in_progress']).toContain(r.status);
            expect(r.kind).toBe('repair');
            expect(r.set_status_id).toBe(inRepair.id);
            expect(r.restore_status_id).toBe(ready.id);
            expect(r.title.length).toBeGreaterThan(0);
            expect(r.description).toBeTruthy();
            const age = (now - r.reported_at.getTime()) / 86_400_000;
            expect(age).toBeGreaterThanOrEqual(0.9);
            expect(age).toBeLessThanOrEqual(31);
            expect(r.completed_at).toBeNull();
            expect(r.status === 'in_progress').toBe(r.started_at !== null);
            expect((r.cost_minor === null) === (r.currency === null)).toBe(true);
          }
          // a mix: open and in progress, supplier and in-house, quoted and not
          expect(new Set(records.map((r) => r.status)).size).toBe(2);
          expect(records.some((r) => r.vendor_id !== null)).toBe(true);
          expect(
            records.some((r) => r.vendor_id === null && r.performed_by_person_id !== null),
          ).toBe(true);
          expect(records.some((r) => r.cost_minor !== null)).toBe(true);
          expect(records.some((r) => r.cost_minor === null)).toBe(true);
          // one repair_opened history entry per record, and none for the Broken assets
          const [opened] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.asset_history
             where event_type = 'repair_opened' and (payload->>'repair_id')::uuid in
                   (select id from app.maintenance_record)`;
          expect(opened!.n).toBe(records.length);
          expect(await trx.asset.count({ where: { status_id: broken.id } })).toBeGreaterThan(0);
          expect(
            await trx.maintenance_record.count({
              where: { asset: { status_id: broken.id } },
            }),
          ).toBe(0);
        });
        // [M2-W2 ACC] demo accessories (some out, one with a partial return, some low) and consumables with a ledger
        await tenancy.withTenantTx({ tenantId: tenant.tenantId }, async (trx) => {
          expect(await trx.accessory.count()).toBe(6);
          expect(await trx.consumable.count()).toBe(5);
          expect(await trx.category.count({ where: { kind: 'accessory' } })).toBe(4);
          expect(await trx.category.count({ where: { kind: 'consumable' } })).toBe(3);
          const lowAccessories = await trx.$queryRaw<Array<{ name: string }>>`
            select name from app.v_low_stock where item_type = 'accessory' order by name`;
          expect(lowAccessories.map((r) => r.name)).toEqual(['HDMI cable 2 m']);
          const lowConsumables = await trx.$queryRaw<Array<{ name: string }>>`
            select name from app.v_low_stock where item_type = 'consumable' order by name`;
          expect(lowConsumables.map((r) => r.name)).toEqual(['Toner cyan (HP 410X)']);
          // the latch matches the state: nothing alerts again on the next movement of a low item
          expect(await trx.consumable.count({ where: { low_stock_alerted: true } })).toBe(1);
          expect(await trx.accessory.count({ where: { low_stock_alerted: true } })).toBe(1);
          // the balance is the ledger
          const [drift] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.consumable c
             where c.qty_on_hand <> coalesce((select sum(qty_delta) from app.stock_movement m where m.consumable_id = c.id), 0)`;
          expect(drift!.n).toBe(0);
          const partial = await trx.assignment.count({
            where: {
              accessory_id: { not: null },
              checked_in_at: null,
              quantity_returned: { gt: 0 },
            },
          });
          expect(partial).toBe(1);
        });
      }
      expect(acme.tags).toEqual(globex.tags); // deliberately overlapping
      expect(acme.serials).toEqual(globex.serials);
      expect(new Set(acme.tags).size).toBe(ASSETS_PER_TENANT + DEMO_LOANER_DEVICES);
    });

    it('seeds the demo licences with encrypted keys and seats, idempotently, keeping edits (M5-LIC demo data)', async () => {
      const tag = randomUUID().slice(0, 8);
      const spec = { name: `Acme ${tag}`, slug: `acme-lic-${tag}`, domain: `${tag}.lic.example` };
      const secretBox = new EnvelopeSecretBox(
        new LocalKeyProvider({ k1: new Uint8Array(32).fill(7) }, 'k1'),
      );
      const lines: string[] = [];
      const logger = { info: (m: string) => lines.push(m) };
      const first = await seedDemoData(dbs, {
        nodeEnv: 'test',
        tenants: [spec],
        secretBox,
        logger,
      });
      const tenantId = first.tenants[0]!.tenantId;
      expect(lines.some((l) => l.includes(`demo licences: ${DEMO_LICENSES.length} added`))).toBe(
        true,
      );

      const snapshot = () =>
        tenancy.withTenantTx({ tenantId }, async (trx) => ({
          licenses: await trx.license.count(),
          seats: await trx.license_seat.count(),
          open: await trx.license_seat.count({ where: { unassigned_at: null } }),
          categories: await trx.category.count({ where: { kind: 'license' } }),
          manufacturers: await trx.manufacturer.count(),
          vendors: await trx.vendor.count(),
          webhooks: (
            await trx.$queryRaw<Array<{ e: number; d: number }>>`
            select (select count(*)::int from app.webhook_endpoint) as e,
                   (select count(*)::int from app.webhook_delivery) as d`
          )[0],
          warranties: await trx.asset.count({
            where: {
              warranty_end: { gte: new Date(), lte: new Date(Date.now() + 30 * 86_400_000) },
            },
          }),
        }));
      const before = await snapshot();
      expect(before).toMatchObject({ licenses: DEMO_LICENSES.length, categories: 6 });
      expect(before.warranties).toBeGreaterThanOrEqual(DEMO_WARRANTY_DAYS.length);

      await tenancy.withTenantTx({ tenantId }, async (trx) => {
        const rows = await trx.license.findMany();
        const used = new Map<string, number>();
        for (const s of await trx.license_seat.findMany({ where: { unassigned_at: null } })) {
          used.set(s.license_id, (used.get(s.license_id) ?? 0) + 1);
        }
        const byName = new Map(rows.map((r) => [r.name, r]));
        const today = Date.UTC(
          new Date().getUTCFullYear(),
          new Date().getUTCMonth(),
          new Date().getUTCDate(),
        );
        const daysLeft = (name: string) =>
          (byName.get(name)!.expiration_date!.getTime() - today) / 86_400_000;
        expect(daysLeft('Adobe Creative Cloud All Apps')).toBe(20); // expiring: the 30-day alert
        expect(daysLeft('Zoom Workplace Pro')).toBe(-10); // expired
        expect(byName.get('Windows 11 Pro (volume licence)')!.expiration_date).toBeNull();
        const autocad = byName.get('AutoCAD LT')!;
        expect(used.get(autocad.id)).toBe(autocad.seats); // full
        const vs = byName.get('Visual Studio Professional 2022')!;
        expect([used.get(vs.id), vs.seats]).toEqual([6, 4]); // over-assigned
        expect(byName.get('Canva for Education')!.purchase_cost_minor).toBe(0n);
        expect(rows.every((r) => r.licensed_to === spec.name && r.currency === 'USD')).toBe(true);
        // seats held by devices and freed seats in the history
        expect(
          await trx.license_seat.count({ where: { asset_id: { not: null }, unassigned_at: null } }),
        ).toBeGreaterThan(0);
        expect(await trx.license_seat.count({ where: { unassigned_at: { not: null } } })).toBe(3);
        // every seat within its licence's limit, except the over-assigned one
        for (const r of rows) {
          if (r.id !== vs.id) expect(used.get(r.id) ?? 0).toBeLessThanOrEqual(r.seats);
        }
        // keys: envelope-encrypted under the API's context, never in clear
        const keyed = rows.filter((r) => r.key_secret !== null);
        expect(keyed.map((r) => r.name).sort()).toEqual(
          DEMO_LICENSES.filter((l) => l.key)
            .map((l) => l.name)
            .sort(),
        );
        for (const r of keyed) {
          const clear = Buffer.from(
            await secretBox.decrypt(asBytes(r.key_secret!), keyContext(tenantId, r.id)),
          ).toString('utf8');
          expect(clear).toMatch(/^DEMO-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
          expect(Buffer.from(r.key_secret!).includes(clear)).toBe(false);
          const [hit] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n from app.license
             where position(convert_to(${clear}, 'UTF8') in coalesce(key_secret, ''::bytea)) > 0
                or position(${clear} in coalesce(notes, '') || coalesce(order_number, '')) > 0`;
          expect(hit!.n).toBe(0);
        }
        // demo webhooks (ED-74): every demo endpoint with its log, finished deliveries only, signed with the
        // endpoint's own secret, which is stored encrypted under the API's context
        const endpoints = await trx.$queryRaw<
          Array<{ id: string; url: string; status: string; secret: Uint8Array }>
        >`select id, url, status, secret from app.webhook_endpoint order by url`;
        expect(endpoints.map((e) => e.url).sort()).toEqual(DEMO_WEBHOOKS.map((w) => w.url).sort());
        // every demo endpoint starts paused: their .example addresses never resolve (founder 2026-12-09)
        expect(endpoints.every((e) => e.status === 'paused')).toBe(true);
        const deliveries = await trx.$queryRaw<
          Array<{
            endpoint_id: string;
            status: string;
            body: string;
            request_headers: Record<string, string>;
          }>
        >`select endpoint_id, status, body, request_headers from app.webhook_delivery`;
        expect(deliveries).toHaveLength(DEMO_WEBHOOKS.reduce((n, w) => n + w.deliveries.length, 0));
        expect(deliveries.every((d) => d.status === 'succeeded' || d.status === 'dead')).toBe(true);
        for (const e of endpoints) {
          const secret = Buffer.from(
            await secretBox.decrypt(asBytes(e.secret), secretContext(tenantId, e.id)),
          ).toString('utf8');
          expect(Buffer.from(e.secret).includes(secret)).toBe(false);
          for (const d of deliveries.filter((x) => x.endpoint_id === e.id)) {
            const h = d.request_headers;
            expect(
              verifySignature(
                secret,
                h['X-Signature']!,
                h['X-Timestamp']!,
                d.body,
                Number(h['X-Timestamp']),
              ),
            ).toBe(true);
            expect(JSON.parse(d.body)).toMatchObject({
              type: h['X-Event-Type'],
              id: h['X-Event-Id'],
            });
          }
        }

        // the founder edits a demo licence
        await trx.license.update({
          where: { id: byName.get('Zoom Workplace Pro')!.id },
          data: { seats: 7, notes: 'Edited by the founder' },
        });
      });

      // a demo endpoint the first seed (2026-12-08) left active is paused once; one the founder resumed is left alone
      const helpdesk = DEMO_WEBHOOKS[0]!;
      const alerts = DEMO_WEBHOOKS[1]!;
      await tenancy.withTenantTx({ tenantId }, async (trx) => {
        await trx.$executeRaw`
          update app.webhook_endpoint set status = 'active', paused_reason = null, paused_at = null,
                 description = ${helpdesk.formerDescription!} where url = ${helpdesk.url}`;
        await trx.$executeRaw`
          update app.webhook_endpoint set status = 'active', paused_reason = null, paused_at = null
           where url = ${alerts.url}`;
      });

      lines.length = 0;
      const second = await seedDemoData(dbs, {
        nodeEnv: 'test',
        tenants: [spec],
        secretBox,
        logger,
      });
      expect(second.tenants[0]).toMatchObject({ tenantId, seeded: false });
      await tenancy.withTenantTx({ tenantId }, async (trx) => {
        const rows = await trx.$queryRaw<
          Array<{ url: string; status: string; description: string }>
        >`
          select url, status, description from app.webhook_endpoint where url in (${helpdesk.url}, ${alerts.url})`;
        const byUrl = new Map(rows.map((r) => [r.url, r]));
        expect(byUrl.get(helpdesk.url)).toMatchObject({
          status: 'paused',
          description: helpdesk.description,
        });
        expect(byUrl.get(alerts.url)!.status).toBe('active');
      });
      expect(lines.some((l) => l.includes('demo licences: 0 added (0 seats assigned)'))).toBe(true);
      expect(await snapshot()).toEqual(before);
      await tenancy.withTenantTx({ tenantId }, async (trx) => {
        const zoom = await trx.license.findFirstOrThrow({ where: { name: 'Zoom Workplace Pro' } });
        expect([zoom.seats, zoom.notes]).toEqual([7, 'Edited by the founder']);
      });
    });
  });
});
