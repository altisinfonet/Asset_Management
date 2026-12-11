import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { check } from '../support/schema-check.js';
import {
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  startApp,
  type TenantFixture,
} from '../auth/support.js';
import { OperatorClient, signedInOperator } from '../billing/support.js';

/**
 * The operator audit log (founder 2026-12-11, ED-58 amendment): its filters (operator, organisation, action,
 * outcome, time, one support session), the support requests of a session grouped into one entry with exact
 * pagination, the CSV export of the filtered list (quoting, formula guard, no secrets) and the operator accounts;
 * none of it for a caller without an operator session. Entries are planted with the owner role (the writers are
 * tested where they live), under a fresh operator so the shared table of the suite does not get in the way.
 */
describe.skipIf(!dbEnabled || !env.operatorUrl)(`operator audit log (0.6.7; ${mode})`, () => {
  let app: NestFastifyApplication;
  let tenancy: TenancyService;
  let op: OperatorClient;
  let operatorId: string;
  let org: TenantFixture;
  let other: TenantFixture;
  const sessionA = randomUUID();
  const sessionB = randomUUID();
  // a fixed hour long ago, so the time filters see only the planted entries
  const base = Date.parse('2001-02-03T12:00:00.000Z');
  const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString();
  // made up, and built from pieces so secret scanners do not take it for a real key
  const SECRET = ['sk', 'live', 'do_not_show_9f8e7d6c'].join('_');
  // a long token-like path segment, random so no fixed made-up token sits in the source
  const TOKEN_SEGMENT = randomBytes(24).toString('base64url');

  async function plant(e: {
    at: string;
    action: string;
    outcome?: 'succeeded' | 'failed';
    tenantId?: string | null;
    detail?: Record<string, unknown>;
    userAgent?: string;
  }): Promise<void> {
    await ownerSql(
      `insert into identity.operator_audit
         (id, at, action, outcome, operator_id, subject, tenant_id, ip, user_agent, request_id, detail)
       values ($1, $2, $3, $4, $5, $6, $7, '203.0.113.10', $8, $9, $10::jsonb)`,
      [
        randomUUID(),
        e.at,
        e.action,
        e.outcome ?? 'succeeded',
        operatorId,
        'planted@operators.example',
        e.tenantId === undefined ? org.tenantId : e.tenantId,
        e.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0) Firefox/133.0',
        `req-${randomUUID().slice(0, 8)}`,
        JSON.stringify(e.detail ?? {}),
      ],
    );
  }

  const list = (query: string) =>
    op.get(`/v1/operator/audit-events?operator_id=${operatorId}&${query}`);

  /** Every entry of a filtered list, page by page. */
  async function all(query: string, limit = 7) {
    const out: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    let cursor: string | null = null;
    for (let i = 0; i < 50; i += 1) {
      const res = await list(
        `${query}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      expect(res.status, res.raw).toBe(200);
      expect(check({ $ref: '#/components/schemas/OperatorAuditEventList' }, res.body)).toEqual([]);
      expect(res.body.data.length).toBeLessThanOrEqual(limit);
      out.push(...res.body.data);
      cursor = res.body.page.next_cursor;
      if (!res.body.page.has_more) break;
      expect(res.body.data.length).toBe(limit);
    }
    return out;
  }

  beforeAll(async () => {
    ({ app } = await startApp({ OPERATOR_DATABASE_URL: env.operatorUrl! }));
    tenancy = newTenancy();
    const signedIn = await signedInOperator(app, 'audit');
    op = signedIn.op;
    operatorId = signedIn.creds.id;
    org = await createTenant(app, tenancy, 'OpAudit');
    other = await createTenant(app, tenancy, 'OpAuditOther');
    // the console's organisation snapshot (names) is refreshed by the list
    expect((await op.get('/v1/operator/organisations')).status).toBe(200);

    await plant({
      at: at(0),
      action: 'operator.login',
      tenantId: null,
      detail: { session_id: randomUUID() },
    });
    await plant({
      at: at(1),
      action: 'operator.organisation.plan_set',
      detail: {
        before: { plan_key: 'free', payment: 'none', asset_limit: null },
        after: { plan_key: 'pro', payment: 'invoiced', asset_limit: 4000, note: 'PO 2026-118' },
      },
    });
    await plant({
      at: at(2),
      action: 'operator.organisation.suspend',
      tenantId: other.tenantId,
      // a reason a spreadsheet would take for a formula, and a quote and a comma in the user agent
      detail: { reason: '=HYPERLINK("http://evil.example")' },
      userAgent: 'Agent "quoted", with comma',
    });
    await plant({
      at: at(3),
      action: 'operator.support.session_started',
      detail: {
        session_id: sessionA,
        level: 'read_only',
        reason: 'HD-2291: labels print blank',
        expires_at: at(63),
      },
    });
    // session A: 20 requests over 12:04-12:23, one refused (read-only), one with a token-like path, one with a
    // secret under a secret's key; session B (another organisation) interleaved: 3 requests
    for (let i = 0; i < 20; i += 1) {
      const refused = i === 7;
      await plant({
        at: at(4 + i),
        action: 'operator.support.request',
        outcome: refused ? 'failed' : 'succeeded',
        detail: {
          session_id: sessionA,
          method: refused ? 'PATCH' : 'GET',
          path: i === 9 ? `/v1/labels/${TOKEN_SEGMENT}` : `/v1/assets/${randomUUID()}`,
          status: refused ? 403 : 200,
          ...(refused ? { refused: 'support-read-only' } : {}),
          ...(i === 11 ? { api_token: SECRET } : {}),
        },
      });
      if (i % 7 === 0) {
        await plant({
          at: new Date(Date.parse(at(4 + i)) + 1000).toISOString(),
          action: 'operator.support.request',
          tenantId: other.tenantId,
          detail: { session_id: sessionB, method: 'GET', path: '/v1/people', status: 200 },
        });
      }
    }
    await plant({
      at: at(30),
      action: 'operator.support.session_ended',
      detail: { session_id: sessionA, end_reason: 'ended' },
    });
  });

  afterAll(async () => {
    await app?.close();
    await tenancy?.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const window = () => `from=${encodeURIComponent(at(-1))}&to=${encodeURIComponent(at(60))}`;

  it('lists every planted entry with its user agent, request id and redacted detail', async () => {
    const entries = await all(window());
    // login, plan, suspend, start, 20 + 3 requests, end
    expect(entries).toHaveLength(28);
    expect(entries.map((e) => e.at)).toEqual([...entries.map((e) => e.at)].sort().reverse());
    const plan = entries.find((e) => e.action === 'operator.organisation.plan_set')!;
    expect(plan.organisation_name).toBe(org.name);
    expect(plan.user_agent).toContain('Firefox');
    expect(plan.request_id).toMatch(/^req-/);
    expect(plan.detail.after).toMatchObject({ plan_key: 'pro', asset_limit: 4000 });
    expect(plan.group).toBeNull();
    const raw = JSON.stringify(entries);
    expect(raw).not.toContain(SECRET);
    expect(raw).not.toContain(TOKEN_SEGMENT);
    expect(raw).toContain('/v1/labels/[REDACTED]');
  });

  it('filters by action, outcome, organisation, time and support session (and they combine)', async () => {
    const suspend = await all(`${window()}&action=operator.organisation.suspend`);
    expect(suspend.map((e) => [e.action, e.organisation_id, e.detail.reason])).toEqual([
      ['operator.organisation.suspend', other.tenantId, '=HYPERLINK("http://evil.example")'],
    ]);
    const failed = await all(`${window()}&outcome=failed`);
    expect(failed.map((e) => e.detail.refused)).toEqual(['support-read-only']);
    const inOther = await all(`${window()}&organisation_id=${other.tenantId}`);
    expect(inOther).toHaveLength(4); // the suspension and session B's 3 requests
    const firstMinutes = await all(
      `from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(3))}`,
    );
    expect(firstMinutes.map((e) => e.action)).toEqual([
      'operator.organisation.suspend',
      'operator.organisation.plan_set',
      'operator.login',
    ]);
    const sessionEntries = await all(`${window()}&support_session_id=${sessionA}`);
    expect(sessionEntries).toHaveLength(22); // start, 20 requests, end; never session B
    expect(new Set(sessionEntries.map((e) => e.detail.session_id))).toEqual(new Set([sessionA]));
    const combined = await all(
      `${window()}&support_session_id=${sessionA}&action=operator.support.request&outcome=succeeded`,
    );
    expect(combined).toHaveLength(19);
    // another operator's filter sees none of them
    const res = await op.get(`/v1/operator/audit-events?operator_id=${randomUUID()}&${window()}`);
    expect(res.body.data).toEqual([]);
  });

  it('groups the requests of each support session into one entry, exactly once across pages', async () => {
    for (const limit of [1, 2, 3, 25]) {
      const entries = await all(`${window()}&group=support_session`, limit);
      // login, plan, suspend, start, end, and one entry per session
      expect(entries, `limit ${limit}`).toHaveLength(7);
      const groups = entries.filter((e) => e.group !== null);
      expect(groups.map((g) => [g.group.session_id, g.group.count, g.group.failed])).toEqual([
        [sessionA, 20, 1],
        [sessionB, 3, 0],
      ]);
      const a = groups[0]!;
      expect(a.action).toBe('operator.support.request');
      expect(a.group.first_at).toBe(at(4));
      expect(a.group.last_at).toBe(at(23));
      expect(a.at).toBe(a.group.last_at);
      expect(a.organisation_name).toBe(org.name);
      // in time order with the other entries: after the start, before the end
      expect(entries.map((e) => e.action)).toEqual([
        'operator.support.session_ended',
        'operator.support.request',
        'operator.support.request',
        'operator.support.session_started',
        'operator.organisation.suspend',
        'operator.organisation.plan_set',
        'operator.login',
      ]);
    }
    // the group follows the filters: only the refused request
    const refused = await all(`${window()}&group=support_session&outcome=failed`);
    expect(refused.map((e) => [e.group?.count, e.group?.failed])).toEqual([[1, 1]]);
    // a group expands to its requests
    const expanded = await all(
      `${window()}&support_session_id=${sessionB}&action=operator.support.request`,
    );
    expect(expanded).toHaveLength(3);
    expect(expanded.every((e) => e.group === null)).toBe(true);
  });

  it('binds the cursor to the filters and refuses bad filters', async () => {
    const first = await list(`${window()}&limit=2`);
    const cursor = encodeURIComponent(first.body.page.next_cursor);
    expect((await list(`${window()}&limit=2&cursor=${cursor}&group=support_session`)).status).toBe(
      400,
    );
    expect((await list(`${window()}&limit=2&cursor=${cursor}&outcome=failed`)).status).toBe(400);
    for (const bad of [
      'action=operator.nope',
      'outcome=maybe',
      'from=yesterday',
      'support_session_id=nope',
      'group=organisation',
    ]) {
      const res = await list(bad);
      expect([res.status, res.body.code], bad).toEqual([400, 'bad-request']);
    }
  });

  it('exports the filtered list as CSV: one line per entry, quoted, formula-guarded, no secrets', async () => {
    const res = await op.get(
      `/v1/operator/audit-events/export?operator_id=${operatorId}&${window()}`,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="operator-audit-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.raw.startsWith('\uFEFF')).toBe(true);
    const lines = res.raw.slice(1).split('\r\n').filter(Boolean);
    expect(lines[0]).toBe(
      'Time (UTC),Operator,Operator id,Action,Outcome,Organisation,Organisation id,IP address,User agent,Request id,Support session,Method,Path,Status,Details',
    );
    expect(lines).toHaveLength(1 + 28); // never grouped
    const suspend = lines.find((l) => l.includes('operator.organisation.suspend'))!;
    expect(suspend).toContain('"Agent ""quoted"", with comma"');
    // the reason sits in the Details JSON; a cell starting with = would get an apostrophe
    expect(suspend).toContain('"{""reason"":""=HYPERLINK(\\""http://evil.example\\"")""}"');
    const refused = lines.find((l) => l.includes(',PATCH,'))!;
    expect(refused).toContain(`,${sessionA},PATCH,/v1/assets/`);
    expect(refused).toContain(',403,');
    expect(refused).toContain('support-read-only');
    expect(res.raw).not.toContain(SECRET);
    expect(res.raw).not.toContain(TOKEN_SEGMENT);
    // the filters apply
    const one = await op.get(
      `/v1/operator/audit-events/export?operator_id=${operatorId}&${window()}&action=operator.organisation.plan_set`,
    );
    expect(one.raw.slice(1).split('\r\n').filter(Boolean)).toHaveLength(2);
    // a cell that starts with a formula character gets the apostrophe
    await plant({
      at: at(40),
      action: 'operator.organisation.reactivate',
      tenantId: other.tenantId,
      userAgent: '=cmd|calc',
    });
    const guarded = await op.get(
      `/v1/operator/audit-events/export?operator_id=${operatorId}&action=operator.organisation.reactivate`,
    );
    expect(guarded.raw).toContain(",'=cmd|calc,");
  });

  it('lists the operator accounts for the filter', async () => {
    const res = await op.get('/v1/operator/operators');
    expect(res.status).toBe(200);
    expect(check({ $ref: '#/components/schemas/OperatorList' }, res.body)).toEqual([]);
    const me = res.body.data.find((o: { id: string }) => o.id === operatorId);
    expect(me).toMatchObject({ display_name: 'Operator audit' });
    expect(me.last_login_at).not.toBeNull();
    expect(Object.keys(me).sort()).toEqual(['display_name', 'email', 'id', 'last_login_at']);
  });

  it('refuses all of it without an operator session (anonymous or a tenant session: 401)', async () => {
    const anon = new OperatorClient(app);
    const tenant = new OperatorClient(app);
    tenant.cookie = org.admin.cookie;
    for (const url of [
      '/v1/operator/audit-events?group=support_session',
      '/v1/operator/audit-events/export',
      '/v1/operator/operators',
    ]) {
      expect((await anon.get(url)).status, url).toBe(401);
      expect((await tenant.get(url)).status, url).toBe(401);
    }
    // and the tenant routes do not answer an operator session
    const asOperator = await app.inject({
      method: 'GET',
      url: '/v1/audit-log',
      headers: { cookie: op.cookie! },
    });
    expect(asOperator.statusCode).toBe(401);
  });
});
