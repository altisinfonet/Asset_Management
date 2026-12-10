import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPPORT_DENIED_PERMISSIONS } from '../../src/auth/index.js';
import { type Client, dbEnabled, env, ownerSql } from '../auth/support.js';
import { type Operation, isTenantOperation, operations } from '../conformance/spec.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode, sqlState, withClient } from '../support/db.js';
import {
  type App,
  createTenant,
  newTenancy,
  ownerTenantSql,
  seedBasics,
  startRegistryApp,
  type TenantFixture,
  unique,
} from '../registry/support.js';
import {
  grantSupport,
  newOperatorBrowser,
  startSupportSession,
} from '../support-access/support.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Isolation harness of the support console (M6-TOPS-04, ED-82), data-driven over the contract like the conformance
 * suite, direct and through PgBouncer:
 *  - a support session of organisation A never reaches organisation B (its records are 404, its lists never show
 *    them), even while B has granted support access too: the grant is bound to one organisation;
 *  - no session starts without a grant in force, whatever another organisation granted;
 *  - a read-only session is refused EVERY write operation of the contract (`403 support-read-only`) before anything
 *    runs: nothing is written but the audit entry of the refusal;
 *  - every operation on the deny-list and every self-service operation is refused (`403 support-not-allowed`) to a
 *    session that may change records;
 *  - the database roles: the runtime role reads no control-plane support row, the console role no tenant one.
 */
const OPS = operations();
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** A concrete URL for an operation: uuids for uuid path parameters, a harmless word for the others. */
function urlOf(op: Operation): string {
  let url = op.path;
  for (const p of op.pathParams) {
    const value =
      p.schema?.format === 'uuid'
        ? randomUUID()
        : String(p.schema?.examples?.[0] ?? p.schema?.enum?.[0] ?? 'isolation');
    url = url.replace(`{${p.name}}`, encodeURIComponent(value));
  }
  return url;
}

describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `support session isolation (M6-TOPS-04, ED-82; ${mode})`,
  () => {
    let app: App;
    const tenancy = newTenancy();
    let A: TenantFixture;
    let B: TenantFixture;
    let C: TenantFixture;
    let readOnly: Client;
    let changes: Client;
    let readOnlySession: string;
    const bRecords: Record<string, string> = {};

    beforeAll(async () => {
      ({ app } = await startRegistryApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
      A = await createTenant(app, tenancy, 'SupIsoA');
      B = await createTenant(app, tenancy, 'SupIsoB');
      C = await createTenant(app, tenancy, 'SupIsoC');
      // B's records the session of A must never see
      const basics = await seedBasics(B.admin);
      const asset = await B.admin.post('/v1/assets', {
        category_id: basics.category.id,
        name: unique('b-asset'),
      });
      expect(asset.status, asset.raw).toBe(201);
      bRecords.asset = asset.body.id;
      bRecords.category = basics.category.id;
      bRecords.model = basics.model.id;
      const location = await B.admin.post('/v1/locations', { name: unique('b-loc'), kind: 'site' });
      bRecords.location = location.body.id;
      const person = await B.admin.post('/v1/people', { display_name: unique('b-person') });
      bRecords.person = person.body.id;
      await seedBasics(A.admin);
      // A read-only grant in A, an "allow changes" grant in C; B grants too (to prove the binding)
      await grantSupport(A.admin, { level: 'read_only', duration: '1h' });
      await grantSupport(B.admin, { level: 'read_only', duration: '1h' });
      await grantSupport(C.admin, { level: 'allow_changes', duration: '1h' });
      const ro = await startSupportSession(app, A.tenantId);
      readOnly = ro.browser;
      readOnlySession = ro.session.body.id;
      changes = (await startSupportSession(app, C.tenantId)).browser;
    });

    afterAll(async () => {
      await app?.close();
      await tenancy.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it("A's session never reaches B's records, though B granted support access as well", async () => {
      for (const [path, id] of [
        ['/v1/assets', bRecords.asset],
        ['/v1/categories', bRecords.category],
        ['/v1/models', bRecords.model],
        ['/v1/locations', bRecords.location],
        ['/v1/people', bRecords.person],
      ] as const) {
        const res = await readOnly.get(`${path}/${id}`);
        expect(res.status, `${path}/${id}`).toBe(404);
      }
      const list = await readOnly.get('/v1/assets?limit=200');
      expect(list.status).toBe(200);
      expect(list.body.data.map((a: Json) => a.id)).not.toContain(bRecords.asset);
      const search = await readOnly.get(`/v1/search?q=${encodeURIComponent('b-asset')}`);
      expect([200, 400]).toContain(search.status);
      expect(JSON.stringify(search.body ?? {})).not.toContain(bRecords.asset);
      // the audit entries of A's session are A's only
      const inB = await ownerTenantSql(
        B.tenantId,
        `select count(*)::int as n from app.audit_log where actor_type = 'support' and actor_ref = $1`,
        [readOnlySession],
      );
      expect(inB.rows[0].n).toBe(0);
    });

    it('no session without a grant in force in THAT organisation, whatever others granted', async () => {
      const D = await createTenant(app, tenancy, 'SupIsoD');
      const op = await newOperatorBrowser(app);
      const res = await op.start(D.tenantId);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('support-access-not-granted');
      // an organisation that does not exist: 404 (a fresh operator: each code is accepted once)
      const unknown = await (await newOperatorBrowser(app)).start(randomUUID());
      expect(unknown.status).toBe(404);
    });

    it('a read-only session is refused EVERY write operation of the contract, before anything runs', async () => {
      const writes = OPS.filter(
        (o) => isTenantOperation(o) && WRITE.has(o.method) && o.operationId !== 'logout',
      );
      expect(writes.length).toBeGreaterThan(120);
      const marker = await ownerTenantSql(A.tenantId, `select now() as at`);
      const since = marker.rows[0].at as Date;
      const failures: string[] = [];
      for (const op of writes) {
        const res = await readOnly.request(op.method, urlOf(op), { body: {} });
        if (res.status !== 403 || res.body?.code !== 'support-read-only') {
          failures.push(
            `${op.method} ${op.path} (${op.operationId}): ${res.status} ${res.body?.code}`,
          );
        }
      }
      expect(failures).toEqual([]);
      // nothing but the refusals' own audit entries was written in A meanwhile
      const written = await ownerTenantSql(
        A.tenantId,
        `select action, count(*)::int as n from app.audit_log where at >= $1 group by action`,
        [since],
      );
      const byAction = Object.fromEntries(written.rows.map((r: Json) => [r.action, r.n]));
      expect(Object.keys(byAction)).toEqual(['support.request']);
      expect(byAction['support.request']).toBe(writes.length);
      // the session still works for reading afterwards
      expect((await readOnly.get('/v1/assets')).status).toBe(200);
    });

    it('a session that may change records is still refused every deny-listed and self-service operation', async () => {
      const denied = OPS.filter(
        (o) =>
          isTenantOperation(o) &&
          o.operationId !== 'logout' &&
          (o.selfService ||
            (o.permission !== null && SUPPORT_DENIED_PERMISSIONS.includes(o.permission))),
      );
      expect(denied.length).toBeGreaterThan(40);
      const failures: string[] = [];
      for (const op of denied) {
        const res = await changes.request(
          op.method,
          urlOf(op),
          WRITE.has(op.method) ? { body: {} } : {},
        );
        if (res.status !== 403 || res.body?.code !== 'support-not-allowed') {
          failures.push(
            `${op.method} ${op.path} (${op.operationId}): ${res.status} ${res.body?.code}`,
          );
        }
      }
      expect(failures).toEqual([]);
    });

    it('the database roles: the runtime role reads no support lookup row, the console role no tenant row', async () => {
      await withClient(env.databaseUrl!, async (c) => {
        for (const table of ['identity.support_grant_lookup', 'identity.support_session_lookup']) {
          expect(await sqlState(c.query(`select count(*) from ${table}`)), table).toBe('42501');
        }
      });
      await withClient(env.operatorUrl!, async (c) => {
        for (const table of ['app.support_grant', 'app.support_session']) {
          expect(await sqlState(c.query(`select count(*) from ${table}`)), table).toBe('42501');
        }
        // the console role cannot forge a grant
        expect(
          await sqlState(
            c.query(
              `insert into identity.support_grant_lookup (id, tenant_id, level, granted_by, expires_at)
               values ($1, $2, 'allow_changes', $1, now() + interval '1 hour')`,
              [randomUUID(), A.tenantId],
            ),
          ),
        ).toBe('42501');
      });
      // the tenant half is under FORCE RLS: B's context sees none of A's sessions
      const seen = await ownerTenantSql(
        B.tenantId,
        `select count(*)::int as n from app.support_session where tenant_id = $1`,
        [A.tenantId],
      );
      expect(seen.rows[0].n).toBe(0);
      const owner = await ownerSql(
        `select count(*)::int as n from identity.support_session_lookup where tenant_id = $1`,
        [A.tenantId],
      );
      expect(owner.rows[0].n).toBeGreaterThan(0);
    });
  },
);
