import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTITLEMENT_SOURCE } from '../../src/control-plane/index.js';
import { APP_CONFIG } from '../../src/config/config.module.js';
import { IdentityDb } from '../../src/identity/index.js';
import { OutboxSubscribers } from '../../src/outbox/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { erasePerson } from '../../src/retention/index.js';
import { SupportRequestMailer } from '../../src/support/support-request-mailer.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  Client,
  createTenant,
  createUser,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  startApp,
  testPorts,
  type TenantFixture,
  type UserFixture,
} from '../auth/support.js';
import { OperatorClient, signedInOperator } from '../billing/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode, sqlState, withClient } from '../support/db.js';
import { check } from '../support/schema-check.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MESSAGE = 'Labels print blank on our Brother QL-820 since this morning.';
const MIGRATION = join(import.meta.dirname, '../../migrations/0700_support_request_lookup.sql');

/** A made-up reference of the `SR-` shape (Crockford base 32, no I, L, O, U), random so runs never collide. */
function reference(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let out = 'SR-';
  for (let i = 0; i < 8; i += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

/**
 * The operator console's Support requests page (M6-TOPS-06 follow-up, ED-83, ED-58 amendment of 2026-12-11), direct
 * and through PgBouncer: the api writes a control-plane copy of every Contact support message
 * (`identity.support_request_lookup`, migration 0700) in the request that stores it; the console lists the copies
 * (filters, newest first, pages) and never reads the tenant table; nobody without an operator session gets them; the
 * database roles keep every side to its part; the migration's backfill copies the messages stored before it; an
 * erased person's copies go; and the worker, which has no sign-in pool, still mails a message.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl || !env.retentionUrl)(
  `operator console: Support requests (ED-83; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let op: OperatorClient;
    let A: TenantFixture;
    let B: TenantFixture;
    let tech: UserFixture;
    let sent: Json;

    const lookup = async (id: string): Promise<Json | undefined> =>
      (
        await ownerSql(
          `select id::text as id, tenant_id::text as tenant_id, reference, organisation_name, user_id::text as user_id,
                  user_name, user_email, user_roles, category, message, app_version, user_agent, created_at
             from identity.support_request_lookup where id = $1`,
          [id],
        )
      ).rows[0] as Json | undefined;

    /** Every entry of a filtered list, page by page. */
    async function all(query: string, limit: number) {
      const out: Json[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 20; i += 1) {
        const res = await op.get(
          `/v1/operator/support-requests?${query}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        expect(res.status, res.raw).toBe(200);
        expect(
          check({ $ref: '#/components/schemas/OperatorSupportRequestList' }, res.body),
        ).toEqual([]);
        out.push(...res.body.data);
        cursor = res.body.page.next_cursor;
        if (!res.body.page.has_more) break;
        expect(res.body.data).toHaveLength(limit);
      }
      return out;
    }

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        SUPPORT_EMAIL: 'helpdesk@support.example',
        SUPPORT_REQUESTS_PER_HOUR: '5',
      }));
      tenancy = newTenancy();
      ({ op } = await signedInOperator(app, 'support-requests'));
      A = await createTenant(app, tenancy, 'SrA');
      B = await createTenant(app, tenancy, 'SrB');
      tech = await createUser(app, A, 'technician', 'srtech');
      const res = await A.admin.post(
        '/v1/support/requests',
        { category: 'problem', message: MESSAGE, app_version: '0.6.8' },
        { headers: { 'user-agent': 'Mozilla/5.0 (e2e) Firefox/140.0' } },
      );
      expect(res.status, res.raw).toBe(201);
      sent = res.body;
    });

    afterAll(async () => {
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('the api writes the control-plane copy with the message; the console lists it', async () => {
      const row = await lookup(sent.id);
      expect(row).toMatchObject({
        tenant_id: A.tenantId,
        reference: sent.reference,
        organisation_name: A.name,
        user_name: 'Admin SrA',
        user_email: A.adminEmail,
        user_roles: 'Administrator',
        category: 'problem',
        message: MESSAGE,
        app_version: '0.6.8',
        user_agent: 'Mozilla/5.0 (e2e) Firefox/140.0',
      });
      expect((row!.created_at as Date).toISOString()).toBe(sent.created_at);

      const list = await all(`organisation_id=${A.tenantId}`, 50);
      expect(list).toHaveLength(1);
      expect(list[0]).toEqual({
        id: sent.id,
        reference: sent.reference,
        received_at: sent.created_at,
        organisation: { id: A.tenantId, name: A.name, slug: A.slug, status: 'active' },
        person: {
          id: row!.user_id,
          name: 'Admin SrA',
          email: A.adminEmail,
          roles: 'Administrator',
        },
        category: 'problem',
        message: MESSAGE,
        app_version: '0.6.8',
        user_agent: 'Mozilla/5.0 (e2e) Firefox/140.0',
      });
      // the console's unfiltered list has it too (newest first, other suites' messages around it)
      const first = await op.get('/v1/operator/support-requests?limit=200');
      expect(first.status).toBe(200);
      expect(first.body.data.map((x: Json) => x.id)).toContain(sent.id);
    });

    it("a refused message leaves no copy; a technician's copy names their role", async () => {
      const short = await tech.client.post('/v1/support/requests', {
        category: 'question',
        message: 'too short',
      });
      expect(short.status).toBe(422);
      const ok = await tech.client.post('/v1/support/requests', {
        category: 'question',
        message: 'How do I print a sheet of labels for one room?',
      });
      expect(ok.status, ok.raw).toBe(201);
      expect(await lookup(ok.body.id)).toMatchObject({
        user_email: tech.email,
        user_roles: 'Technician',
        category: 'question',
        app_version: null,
      });
      const n = await ownerSql(
        'select count(*)::int as n from identity.support_request_lookup where tenant_id = $1',
        [A.tenantId],
      );
      expect(n.rows[0].n).toBe(2);
    });

    describe('filters, newest first, pages', () => {
      // planted for B on days long ago, so the date filters see only these
      const planted: Array<{ id: string; day: string; category: string }> = [];
      beforeAll(async () => {
        const categories = ['question', 'problem', 'billing', 'other'];
        for (let i = 0; i < 9; i += 1) {
          const id = randomUUID();
          const day = `2001-02-0${i + 1}`;
          const category = categories[i % 4]!;
          planted.push({ id, day, category });
          await ownerSql(
            `insert into identity.support_request_lookup
               (id, tenant_id, reference, organisation_name, user_id, user_name, user_email, user_roles, category,
                message, app_version, user_agent, created_at)
             values ($1, $2, $3, $4, $5, 'Planted Person', 'planted@srb.example', 'Viewer', $6,
                     'A planted message of the test, long enough.', null, null, $7::date + interval '9 hours')`,
            [id, B.tenantId, reference(), B.name, randomUUID(), category, day],
          );
        }
      });

      it('one organisation, newest first, across pages of 4', async () => {
        const list = await all(`organisation_id=${B.tenantId}`, 4);
        expect(list.map((x) => x.id)).toEqual([...planted].reverse().map((p) => p.id));
        expect(list[0]).toMatchObject({
          organisation: { id: B.tenantId, slug: B.slug },
          person: { name: 'Planted Person', roles: 'Viewer' },
          app_version: null,
          user_agent: null,
        });
      });

      it('category (comma list) and the days (UTC, both inclusive)', async () => {
        const billing = await all(`organisation_id=${B.tenantId}&category=billing,other`, 2);
        expect(billing.map((x) => x.id).sort()).toEqual(
          planted
            .filter((p) => p.category === 'billing' || p.category === 'other')
            .map((p) => p.id)
            .sort(),
        );
        const days = await all(`organisation_id=${B.tenantId}&from=2001-02-03&to=2001-02-05`, 50);
        expect(days.map((x) => x.id)).toEqual([planted[4]!.id, planted[3]!.id, planted[2]!.id]);
        const none = await all(`organisation_id=${B.tenantId}&from=2001-03-01`, 50);
        expect(none).toEqual([]);
        // without the organisation: the date filter alone still finds B's (and only rows of those days)
        const all2001 = await all('from=2001-02-01&to=2001-02-09', 200);
        expect(all2001.filter((x) => x.organisation.id === B.tenantId)).toHaveLength(9);
      });

      it('a bad value is 400 with the parameter; a cursor of other filters is refused', async () => {
        for (const [query, pointer] of [
          ['category=sales', 'query:category'],
          ['from=2001-13-01', 'query:from'],
          ['organisation_id=nope', 'query:organisation_id'],
          ['from=2001-02-05&to=2001-02-01', 'query:to'],
          ['limit=0', 'query:limit'],
        ] as const) {
          const res = await op.get(`/v1/operator/support-requests?${query}`);
          expect(res.status, query).toBe(400);
          expect(
            res.body.errors.map((e: Json) => e.pointer),
            query,
          ).toContain(pointer);
        }
        const page = await op.get(
          `/v1/operator/support-requests?organisation_id=${B.tenantId}&limit=2`,
        );
        const cursor = encodeURIComponent(page.body.page.next_cursor);
        const other = await op.get(
          `/v1/operator/support-requests?organisation_id=${A.tenantId}&limit=2&cursor=${cursor}`,
        );
        expect(other.status).toBe(400);
        expect(other.body.code).toBe('invalid-cursor');
      });
    });

    it('only an operator: no credential, a tenant session or a tenant cookie on the operator route is 401', async () => {
      const anon = new OperatorClient(app);
      const res = await anon.get('/v1/operator/support-requests');
      expect(res.status).toBe(401);
      // the organisation's Administrator, signed in: never an operator credential
      const tenant = await A.admin.get('/v1/operator/support-requests');
      expect(tenant.status).toBe(401);
      expect(JSON.stringify(tenant.body)).not.toContain(MESSAGE);
      // a fresh tenant browser without a session either
      const fresh = await new Client(app).get('/v1/operator/support-requests');
      expect(fresh.status).toBe(401);
    });

    it('the database roles: the console reads only the copy, the sign-in role only adds, a tenant query neither', async () => {
      await withClient(env.operatorUrl!, async (c) => {
        expect(await sqlState(c.query('select count(*) from app.support_request'))).toBe('42501');
        expect(
          await sqlState(
            c.query(`delete from identity.support_request_lookup where tenant_id = $1`, [
              A.tenantId,
            ]),
          ),
        ).toBe('42501');
        const r = await c.query<{ n: number }>(
          'select count(*)::int as n from identity.support_request_lookup where tenant_id = $1',
          [A.tenantId],
        );
        expect(r.rows[0]!.n).toBe(2);
      });
      await withClient(env.identityUrl!, async (c) => {
        expect(
          await sqlState(c.query('select count(*) from identity.support_request_lookup')),
        ).toBe('42501');
      });
      await withClient(env.databaseUrl!, async (c) => {
        expect(
          await sqlState(c.query('select count(*) from identity.support_request_lookup')),
        ).toBe('42501');
        expect(
          await sqlState(
            c.query(
              `insert into identity.support_request_lookup
                 (id, tenant_id, reference, organisation_name, user_id, user_name, user_email, category, message,
                  created_at)
               values ($1, $2, 'SR-00000000', 'x', $1, 'x', 'x@x.example', 'other', 'forged message text', now())`,
              [randomUUID(), B.tenantId],
            ),
          ),
        ).toBe('42501');
      });
    });

    it("the migration's backfill copies a message stored without its copy", async () => {
      const before = await lookup(sent.id);
      await ownerSql('delete from identity.support_request_lookup where id = $1', [sent.id]);
      expect(await lookup(sent.id)).toBeUndefined();
      const sql = readFileSync(MIGRATION, 'utf8');
      const all = 'select tenant_id from identity.tenant_directory loop';
      expect(sql).toContain(all);
      // only this file's organisation: run over every organisation, the backfill would re-copy the messages of a
      // person another file has just erased (a race between test files, seen in the 0.8.5 runs)
      const block = sql
        .slice(sql.indexOf('do $$'))
        .replace(
          all,
          `select tenant_id from identity.tenant_directory where tenant_id = '${A.tenantId}' loop`,
        );
      expect(block).toMatch(/^do \$\$[\s\S]+\$\$;\s*$/);
      await ownerSql(block);
      expect(await lookup(sent.id)).toEqual(before);
      // and running it again adds nothing (the copies already there are kept)
      await ownerSql(block);
      const n = await ownerSql(
        'select count(*)::int as n from identity.support_request_lookup where tenant_id = $1',
        [A.tenantId],
      );
      expect(n.rows[0].n).toBe(2);
    });

    it('the worker (no sign-in pool) mails the message: the subscriber without an identity pool', async () => {
      const res = await tech.client.post('/v1/support/requests', {
        category: 'billing',
        message: 'Please send the invoice for December again.',
      });
      expect(res.status, res.raw).toBe(201);
      // the worker's subscriber: the same mailer, and the worker has no IDENTITY_DATABASE_URL (IdentityDb(null)
      // throws on use); delivered in a tenant transaction of the runtime role, as the relay does
      expect(new IdentityDb(null).enabled).toBe(false);
      const mailer = new SupportRequestMailer(
        new OutboxSubscribers(),
        testPorts.mail,
        app.get(ENTITLEMENT_SOURCE, { strict: false }),
        app.get(APP_CONFIG, { strict: false }),
      );
      const before = testPorts.mail.sent.length;
      await app
        .get(TenancyService, { strict: false })
        .withTenantTx({ tenantId: A.tenantId, requestId: 'outbox-relay' }, (tx) =>
          mailer.send(
            {
              id: randomUUID(),
              tenantId: A.tenantId,
              type: 'support_request.created',
              aggregateType: 'support_request',
              aggregateId: res.body.id,
              payload: { supportRequestId: res.body.id },
              version: 1,
              createdAt: new Date(),
              attempts: 0,
            },
            tx,
          ),
        );
      const mails = testPorts.mail.sent
        .slice(before)
        .filter((m) => m.data.reference === res.body.reference);
      expect(mails.map((m) => m.template).sort()).toEqual([
        'support.request',
        'support.request-received',
      ]);
      expect(mails.find((m) => m.template === 'support.request')?.data).toMatchObject({
        organisationSlug: A.slug,
        userRoles: 'Technician',
      });
    });

    it("erasing a person removes their copies; the organisation's purge list has the table", async () => {
      const retention = newTenancy(env.retentionUrl!, 2);
      try {
        const result = await erasePerson(
          { retention, storage: new FakeStorageAdapter() },
          { slug: A.slug, who: tech.email, confirm: tech.email, actor: { subject: 'e2e' } },
        );
        expect(result.deleted['identity.support_request_lookup']).toBe(2);
      } finally {
        await retention.onModuleDestroy();
      }
      const n = await ownerSql(
        'select count(*)::int as n from identity.support_request_lookup where tenant_id = $1 and user_id = $2',
        [A.tenantId, tech.id],
      );
      expect(n.rows[0].n).toBe(0);
      // the Administrator's copy stays
      expect(await lookup(sent.id)).toBeDefined();
    });
  },
);
