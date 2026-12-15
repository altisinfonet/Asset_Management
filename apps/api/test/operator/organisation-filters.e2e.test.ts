import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../../src/auth/index.js';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import {
  createOperatorAccount,
  type IssuedOperatorCredentials,
  OPERATOR_COOKIE,
} from '../../src/operator/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { createFixtureTenant, mode, withClient } from '../support/db.js';
import {
  awayFromStepEnd,
  createTenant,
  dbEnabled,
  env,
  freshIp,
  newTenancy,
  startApp,
  testPorts,
  uniq,
} from '../auth/support.js';

/**
 * The operator console's organisation list (0.6.7, founder 2026-12-11): search by name, slug and the first owner's
 * email; filters by status, plan, lapse, payment, owner, set-up guide, support access and creation date; sort by
 * creation, name, active assets and users; cursor pages that keep the filters. Server-side, on the operator pool
 * (control-plane rows only), direct and through PgBouncer. Every query is narrowed by a token of this run, since
 * other suites create organisations at the same time.
 */

interface Resp {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw: string;
}

const ownerSql = (sql: string, values: unknown[] = []) =>
  withClient(env.migratorUrl!, (c) => c.query(sql, values));

describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `operator console: organisation search, filters and sort (${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let op: IssuedOperatorCredentials;
    let cookie: string | undefined;
    const ip = freshIp();
    // one token in every name of this run; another only in one owner's email
    const token = `orgflt${uniq()}`;
    const emailToken = `mailflt${uniq()}`;
    const ids: Record<'a' | 'b' | 'c' | 'd' | 'e', string> = { a: '', b: '', c: '', d: '', e: '' };

    const get = async (url: string, as: string | false = cookie ?? false): Promise<Resp> => {
      const headers: Record<string, string> = { 'x-forwarded-for': ip };
      if (as) headers.cookie = as;
      const res = await app.inject({ method: 'GET', url, headers });
      observe('GET', url, res.statusCode);
      let body: unknown;
      try {
        body = res.body ? JSON.parse(res.body) : undefined;
      } catch {
        body = undefined;
      }
      return { status: res.statusCode, body, raw: res.body };
    };

    /** The organisations of this run matching `params`, by fixture letter, in the order answered. */
    const list = async (params: string): Promise<string[]> => {
      const res = await get(`/v1/operator/organisations?q=${token}&${params}`);
      expect(res.status, res.raw).toBe(200);
      const byId = new Map(Object.entries(ids).map(([k, v]) => [v, k]));
      return (res.body.data as Array<{ id: string }>).map((o) => byId.get(o.id) ?? o.id);
    };

    beforeAll(async () => {
      ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
      tenancy = newTenancy();
      const deps = {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Asset Tracker',
      };
      op = await withOwnerClient(env.migratorUrl!, (c) =>
        createOperatorAccount(c, deps, {
          email: `filters-${uniq()}@operators.example`,
          displayName: 'Operator filters',
        }),
      );
      await awayFromStepEnd();
      const login = await app.inject({
        method: 'POST',
        url: '/v1/operator/auth/login',
        headers: { 'x-forwarded-for': ip },
        payload: {
          email: op.email,
          password: op.password,
          code: hotp(base32Decode(op.totpSecret), totpStep(Date.now()) - 1),
        },
      });
      expect(login.statusCode, login.body).toBe(200);
      const set = login.headers['set-cookie'];
      const line = (Array.isArray(set) ? set : [String(set)]).find((l) =>
        l.startsWith(`${OPERATOR_COOKIE}=`),
      )!;
      cookie = line.split(';')[0];

      for (const key of Object.keys(ids) as Array<keyof typeof ids>) {
        ids[key] = (await createFixtureTenant(tenancy, `${token}${key}`)).id;
      }
      // the first list counts them (their overview rows are written), then the fixture sets what the console shows;
      // `refreshed_at` in the future keeps the counts from being taken again during the run
      expect((await list('')).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
      const fixture: Array<{
        key: keyof typeof ids;
        name: string;
        status: string;
        assets: number;
        users: number;
        owner: [string, string] | null;
        guide: string | null;
        created: string;
      }> = [
        {
          key: 'a',
          name: `${token} Alpha`,
          status: 'active',
          assets: 10,
          users: 2,
          owner: ['ada@alpha.example', 'invited'],
          guide: 'open',
          created: '2026-01-10T09:00:00Z',
        },
        {
          key: 'b',
          name: `${token} Bravo`,
          status: 'suspended',
          assets: 300,
          users: 9,
          owner: [`Boss-${emailToken.toUpperCase()}@bravo.example`, 'active'],
          guide: 'completed',
          created: '2026-02-15T23:30:00Z',
        },
        {
          key: 'c',
          name: `${token} Charlie`,
          status: 'active',
          assets: 50,
          users: 30,
          owner: ['cat@charlie.example', 'active'],
          guide: 'not_offered',
          created: '2026-03-20T00:00:00Z',
        },
        {
          key: 'd',
          name: `${token} Delta`,
          status: 'active',
          assets: 0,
          users: 1,
          owner: ['dan@delta.example', 'disabled'],
          guide: 'dismissed',
          created: '2026-04-05T12:00:00Z',
        },
        {
          key: 'e',
          name: `${token} Echo`,
          status: 'active',
          assets: 50,
          users: 4,
          owner: null,
          guide: null,
          created: '2026-05-01T00:00:00Z',
        },
      ];
      for (const f of fixture) {
        await ownerSql(
          `update identity.tenant_directory set status = $2, created_at = $3 where tenant_id = $1`,
          [ids[f.key], f.status, f.created],
        );
        await ownerSql(
          `update identity.tenant_overview
              set name = $2, active_assets = $3, users = $4, owner_email = $5, owner_status = $6,
                  guide_status = $7, refreshed_at = now() + interval '1 day'
            where tenant_id = $1`,
          [
            ids[f.key],
            f.name,
            f.assets,
            f.users,
            f.owner?.[0] ?? null,
            f.owner?.[1] ?? null,
            f.guide,
          ],
        );
      }
      // plans: a none (Free), b Pro by card, c Enterprise invoiced whose contract ended long ago (lapsed),
      // d Starter invoiced running, e Free set explicitly
      const plan = (key: keyof typeof ids, planKey: string, payment: string, end: string | null) =>
        ownerSql(
          `insert into identity.tenant_plan (tenant_id, plan_key, payment, contract_end, grace_days)
           values ($1, $2, $3, $4::date, 14)`,
          [ids[key], planKey, payment, end],
        );
      await plan('b', 'pro', 'card', null);
      await plan('c', 'enterprise', 'invoiced', '2020-01-31');
      await plan('d', 'starter', 'invoiced', '2099-12-31');
      await plan('e', 'free', 'none', null);
      // support access: b (suspended) and c in force, d revoked, e expired
      const grant = (key: keyof typeof ids, expires: string, revoked: boolean) =>
        ownerSql(
          `insert into identity.support_grant_lookup (id, tenant_id, level, granted_by, granted_at, expires_at, revoked_at)
           values ($1, $2, 'read_only', $3, now() - interval '2 days', $4::timestamptz, $5)`,
          [randomUUID(), ids[key], randomUUID(), expires, revoked ? new Date() : null],
        );
      const inADay = new Date(Date.now() + 86_400_000).toISOString();
      await grant('b', inADay, false);
      await grant('c', inADay, false);
      await grant('d', inADay, true);
      await grant('e', new Date(Date.now() - 3_600_000).toISOString(), false);
      // [ORG-INTL] ED-86: the organisation's country (as counted) and the paying country (billing details):
      // a IN paid from IN, b US paid from DE (a head office abroad), c DE paid from DE, d IN with none, e not yet
      // counted, paid from US
      const countries: Array<[keyof typeof ids, string | null]> = [
        ['a', 'IN'],
        ['b', 'US'],
        ['c', 'DE'],
        ['d', 'IN'],
        ['e', null],
      ];
      for (const [key, country] of countries) {
        await ownerSql(`update identity.tenant_overview set country = $2 where tenant_id = $1`, [
          ids[key],
          country,
        ]);
      }
      const payer = (key: keyof typeof ids, country: string, state: string | null) =>
        ownerSql(
          `insert into identity.billing_profile (tenant_id, legal_name, address_line1, city, country, state_code, updated_by)
           values ($1, 'Payer', '1 Street', 'City', $2, $3, 'test')`,
          [ids[key], country, state],
        );
      await payer('a', 'IN', '19');
      await payer('b', 'DE', null);
      await payer('c', 'DE', null);
      await payer('e', 'US', null);
    });

    afterAll(async () => {
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it('is for operators only: no session or a tenant session is 401, filters or not', async () => {
      expect((await get(`/v1/operator/organisations?status=active`, false)).status).toBe(401);
      const tenant = await createTenant(app, tenancy, 'OrgFilterProbe');
      const asTenant = await get(
        `/v1/operator/organisations?q=${token}&sort=name`,
        tenant.admin.cookie!,
      );
      expect(asTenant.status).toBe(401);
      // the tenant token planted in the operator cookie is not a credential either
      const planted = await get(
        `/v1/operator/organisations?q=${token}`,
        `${OPERATOR_COOKIE}=${tenant.admin.token!}`,
      );
      expect(planted.status).toBe(401);
    });

    it('lists newest first by default, with a page', async () => {
      const res = await get(`/v1/operator/organisations?q=${token}`);
      expect(res.status).toBe(200);
      expect(res.body.page).toEqual({ next_cursor: null, has_more: false });
      expect(await list('')).toEqual(['e', 'd', 'c', 'b', 'a']);
    });

    it("searches the first owner's email too, case-insensitively", async () => {
      const res = await get(`/v1/operator/organisations?q=${emailToken.toUpperCase()}`);
      expect(res.status).toBe(200);
      expect(res.body.data.map((o: { id: string }) => o.id)).toEqual([ids.b]);
      expect(res.body.data[0].owner_email).toBe(`Boss-${emailToken.toUpperCase()}@bravo.example`);
      // ...and still the name and the slug
      expect(await list('')).toHaveLength(5);
      const slug = await get(`/v1/operator/organisations?q=${token.toUpperCase()}c`);
      expect(slug.body.data.map((o: { id: string }) => o.id)).toEqual([ids.c]);
    });

    it('filters by status', async () => {
      expect(await list('status=suspended')).toEqual(['b']);
      expect(await list('status=active')).toEqual(['e', 'd', 'c', 'a']);
      expect(await list('status=active,suspended')).toHaveLength(5);
      // a repeated parameter is the same list
      expect(await list('status=suspended&status=active')).toHaveLength(5);
    });

    it('filters by plan (as set) and by lapse', async () => {
      expect(await list('plan=free')).toEqual(['e', 'a']);
      expect(await list('plan=pro')).toEqual(['b']);
      expect(await list('plan=enterprise')).toEqual(['c']);
      expect(await list('plan=starter,pro')).toEqual(['d', 'b']);
      expect(await list('lapsed=true')).toEqual(['c']);
      expect(await list('lapsed=false')).toEqual(['e', 'd', 'b', 'a']);
      const lapsed = await get(`/v1/operator/organisations?q=${token}&lapsed=true`);
      expect(lapsed.body.data[0].plan).toMatchObject({ key: 'enterprise', lapsed: true });
    });

    it('filters by payment', async () => {
      expect(await list('payment=card')).toEqual(['b']);
      expect(await list('payment=invoiced')).toEqual(['d', 'c']);
      expect(await list('payment=none')).toEqual(['e', 'a']);
    });

    it("filters by the owner's invitation", async () => {
      expect(await list('owner=pending')).toEqual(['a']);
      // joined: accepted, whether active or disabled since; an organisation without an owner is neither
      expect(await list('owner=joined')).toEqual(['d', 'c', 'b']);
      expect(await list('owner=pending,joined')).toEqual(['d', 'c', 'b', 'a']);
    });

    it('filters by the set-up guide', async () => {
      expect(await list('setup_guide=not_offered')).toEqual(['c']);
      expect(await list('setup_guide=open')).toEqual(['a']);
      expect(await list('setup_guide=completed')).toEqual(['b']);
      expect(await list('setup_guide=dismissed')).toEqual(['d']);
      expect(await list('setup_guide=open,completed')).toEqual(['b', 'a']);
    });

    it('filters by support access in force (an active organisation; revoked and expired grants do not count)', async () => {
      expect(await list('support=granted')).toEqual(['c']);
      expect(await list('support=none')).toEqual(['e', 'd', 'b', 'a']);
    });

    it('filters by the creation day, both ends inclusive (UTC)', async () => {
      expect(await list('created_from=2026-02-15&created_to=2026-03-20')).toEqual(['c', 'b']);
      expect(await list('created_from=2026-04-01')).toEqual(['e', 'd']);
      expect(await list('created_to=2026-01-10')).toEqual(['a']);
      expect(await list('created_from=2026-01-11&created_to=2026-02-14')).toEqual([]);
    });

    it('combines filters (AND) with the search', async () => {
      expect(await list('status=active&payment=invoiced&lapsed=false')).toEqual(['d']);
      expect(await list('plan=free&owner=pending&setup_guide=open')).toEqual(['a']);
      expect(await list('status=active&support=none&created_from=2026-03-01')).toEqual(['e', 'd']);
      expect(await list('plan=pro&status=active')).toEqual([]);
    });

    it('sorts by creation, name, active assets and users, both ways', async () => {
      expect(await list('sort=created_at')).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(await list('sort=-created_at')).toEqual(['e', 'd', 'c', 'b', 'a']);
      expect(await list('sort=name')).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(await list('sort=-name')).toEqual(['e', 'd', 'c', 'b', 'a']);
      // c and e both have 50 active assets: the id breaks the tie, ascending both ways (c's uuidv7 is the smaller)
      expect(await list('sort=active_assets')).toEqual(['d', 'a', 'c', 'e', 'b']);
      expect(await list('sort=-active_assets')).toEqual(['b', 'c', 'e', 'a', 'd']);
      expect(await list('sort=users')).toEqual(['d', 'a', 'e', 'b', 'c']);
      expect(await list('sort=-users')).toEqual(['c', 'b', 'e', 'a', 'd']);
    });

    it('pages with the filters and the sort kept, and counts the whole result', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res: Resp = await get(
          `/v1/operator/organisations?q=${token}&status=active&sort=-active_assets&limit=2&include_total=true${
            cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
          }`,
        );
        expect(res.status, res.raw).toBe(200);
        expect(res.body.page.total).toBe(4);
        for (const o of res.body.data as Array<{ id: string }>) {
          seen.push(Object.entries(ids).find(([, v]) => v === o.id)![0]);
        }
        cursor = res.body.page.next_cursor;
        expect(res.body.page.has_more).toBe(cursor !== null);
        pages += 1;
      } while (cursor && pages < 5);
      expect(pages).toBe(2);
      expect(seen).toEqual(['c', 'e', 'a', 'd']);

      // paging by creation time (microseconds) and by name works the same way
      const first = await get(`/v1/operator/organisations?q=${token}&limit=3`);
      expect(first.body.page.has_more).toBe(true);
      const second = await get(
        `/v1/operator/organisations?q=${token}&limit=3&cursor=${encodeURIComponent(first.body.page.next_cursor)}`,
      );
      expect(
        [...first.body.data, ...second.body.data].map(
          (o: { id: string }) => Object.entries(ids).find(([, v]) => v === o.id)![0],
        ),
      ).toEqual(['e', 'd', 'c', 'b', 'a']);
      expect(second.body.page).toEqual({ next_cursor: null, has_more: false });
      const byName = await get(`/v1/operator/organisations?q=${token}&sort=-name&limit=4`);
      const rest = await get(
        `/v1/operator/organisations?q=${token}&sort=-name&limit=4&cursor=${encodeURIComponent(byName.body.page.next_cursor)}`,
      );
      expect(rest.body.data.map((o: { id: string }) => o.id)).toEqual([ids.a]);

      // a cursor of another filter or sort is refused
      const other = await get(
        `/v1/operator/organisations?q=${token}&status=suspended&sort=-active_assets&limit=2&cursor=${encodeURIComponent(
          first.body.page.next_cursor,
        )}`,
      );
      expect([other.status, other.body.code]).toEqual([400, 'invalid-cursor']);
    });

    it('shows and filters the country and the paying country (ED-86)', async () => {
      const res = await get(`/v1/operator/organisations?q=${token}&sort=name`);
      expect(res.status, res.raw).toBe(200);
      expect(
        (res.body.data as Array<{ country: string | null; paying_country: string | null }>).map(
          (o) => [o.country, o.paying_country],
        ),
      ).toEqual([
        ['IN', 'IN'],
        ['US', 'DE'],
        ['DE', 'DE'],
        ['IN', null],
        [null, 'US'],
      ]);
      expect(await list('country=IN&sort=name')).toEqual(['a', 'd']);
      expect(await list('country=US,DE&sort=name')).toEqual(['b', 'c']);
      expect(await list('paying_country=DE&sort=name')).toEqual(['b', 'c']);
      expect(await list('paying_country=none&sort=name')).toEqual(['d']);
      expect(await list('paying_country=none,US&sort=name')).toEqual(['d', 'e']);
      // two different questions: where the organisation is, and who pays
      expect(await list('country=US&paying_country=DE')).toEqual(['b']);
      expect(await list('country=DE&paying_country=IN')).toEqual([]);
    });

    it('refuses a bad value with the parameter named', async () => {
      for (const [params, pointer] of [
        ['status=closed', 'query:status'],
        ['status=', 'query:status'],
        ['plan=gold', 'query:plan'],
        ['lapsed=yes', 'query:lapsed'],
        ['payment=cash', 'query:payment'],
        ['owner=maybe', 'query:owner'],
        ['setup_guide=started', 'query:setup_guide'],
        ['support=yes', 'query:support'],
        ['created_from=2026-13-01', 'query:created_from'],
        ['created_to=yesterday', 'query:created_to'],
        ['created_from=2026-03-02&created_to=2026-03-01', 'query:created_to'],
        ['sort=slug', 'query:sort'],
        ['sort=name,users', 'query:sort'],
        ['limit=0', 'query:limit'],
        ['limit=201', 'query:limit'],
        ['include_total=yes', 'query:include_total'],
        ['country=in', 'query:country'],
        ['country=XX', 'query:country'],
        ['country=none', 'query:country'],
        ['paying_country=India', 'query:paying_country'],
      ] as const) {
        const res = await get(`/v1/operator/organisations?${params}`);
        expect([res.status, res.body.code], params).toEqual([400, 'bad-request']);
        expect(
          res.body.errors.map((e: { pointer: string }) => e.pointer),
          params,
        ).toContain(pointer);
      }
      const garbled = await get(`/v1/operator/organisations?cursor=not-a-cursor`);
      expect([garbled.status, garbled.body.code]).toEqual([400, 'invalid-cursor']);
    });
  },
);
