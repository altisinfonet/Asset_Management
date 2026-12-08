import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setTenantApiLimit } from '../../src/auth/api-limit-admin.js';
import { RateLimitService } from '../../src/auth/rate-limit.service.js';
import { mode } from '../support/db.js';
import {
  Client,
  type TenantFixture,
  createTenant,
  dbEnabled,
  env,
  newTenancy,
  ownerSql,
  startApp,
  withClient,
} from './support.js';

type App = Awaited<ReturnType<typeof startApp>>['app'];

/**
 * M5-API-02 (ED-75): the per-organisation API rate limit. Counted in PostgreSQL (identity.api_request_window) on
 * the sign-in pool, so two api instances share one count; `RateLimit-*` on every key answer; `429` problem with
 * `Retry-After` over the limit; people, health and other organisations are not affected; an organisation's own
 * limit (the CLI) comes first. Measures the limiter's cost per request.
 */
describe.skipIf(!dbEnabled)(`API rate limit (M5-API-02, ED-75; ${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let app2: App;
  let T: TenantFixture;
  let U: TenantFixture;

  beforeAll(async () => {
    // two instances of the api behind one "load balancer", one database
    ({ app } = await startApp({ RATE_LIMIT_PER_MINUTE: '5' }));
    ({ app: app2 } = await startApp({ RATE_LIMIT_PER_MINUTE: '5' }));
    T = await createTenant(app, tenancy, 'Limit');
    U = await createTenant(app, tenancy, 'Limit2');
  });
  afterAll(async () => {
    await app?.close();
    await app2?.close();
    await tenancy.onModuleDestroy();
  });

  const newKey = async (tenant: TenantFixture, scopes = ['asset:read']) => {
    const res = await tenant.admin.post('/v1/api-keys', { name: `k ${Date.now()}`, scopes });
    expect(res.status).toBe(201);
    return res.body.secret as string;
  };
  const keyClient = (onApp: App, secret: string) => {
    const c = new Client(onApp);
    c.bearer = secret;
    return c;
  };
  /** The counting window is the database's minute: start a sequence with at least `need` seconds of it left. */
  const roomInMinute = async (need = 15) => {
    const { rows } = await ownerSql(`select extract(second from clock_timestamp())::float8 as s`);
    const left = 60 - Number(rows[0].s);
    if (left < need) await new Promise((r) => setTimeout(r, (left + 0.3) * 1000));
  };

  it('counts every key of the organisation together across instances; RateLimit-* on each answer; 429 with Retry-After after the limit', async () => {
    await roomInMinute();
    const one = keyClient(app, await newKey(T));
    const two = keyClient(app2, await newKey(T));
    const seen: Array<{ status: number; limit: string; remaining: string; reset: number }> = [];
    for (const c of [one, two, one, two, one]) {
      const res = await c.get('/v1/assets');
      seen.push({
        status: res.status,
        limit: res.headers['ratelimit-limit'] as string,
        remaining: res.headers['ratelimit-remaining'] as string,
        reset: Number(res.headers['ratelimit-reset']),
      });
    }
    expect(seen.map((s) => s.status)).toEqual([200, 200, 200, 200, 200]);
    expect(seen.map((s) => s.limit)).toEqual(['5', '5', '5', '5', '5']);
    expect(seen.map((s) => s.remaining)).toEqual(['4', '3', '2', '1', '0']);
    for (const s of seen) expect(s.reset).toBeGreaterThanOrEqual(1);
    for (const s of seen) expect(s.reset).toBeLessThanOrEqual(60);

    for (const c of [two, one]) {
      const over = await c.get('/v1/assets');
      expect(over.status).toBe(429);
      expect(over.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(over.body).toMatchObject({ code: 'too-many-requests', status: 429 });
      expect(over.headers['retry-after']).toBe(over.headers['ratelimit-reset']);
      expect(Number(over.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(over.headers['ratelimit-remaining']).toBe('0');
    }
    // refused before anything ran: even a route the key may not use answers 429, not 403
    expect((await one.get('/v1/webhooks')).status).toBe(429);

    // the same organisation's people are not counted, health never is, another organisation has its own minute
    const people = await T.admin.get('/v1/assets');
    expect(people.status).toBe(200);
    expect(people.headers['ratelimit-limit']).toBeUndefined();
    const health = await new Client(app).get('/v1/health');
    expect(health.headers['ratelimit-limit']).toBeUndefined();
    expect([200, 503]).toContain(health.status);
    const other = await keyClient(app, await newKey(U)).get('/v1/assets');
    expect(other.status).toBe(200);
    expect(other.headers['ratelimit-remaining']).toBe('4');
  });

  it('a wrong key is never counted (a stranger cannot use up the minute)', async () => {
    await roomInMinute();
    const V = await createTenant(app, tenancy, 'Limit3');
    const secret = await newKey(V);
    const prefix = secret.split('.')[0];
    for (let i = 0; i < 8; i++) {
      expect((await keyClient(app, `${prefix}.${'x'.repeat(43)}`).get('/v1/assets')).status).toBe(
        401,
      );
    }
    const res = await keyClient(app, secret).get('/v1/assets');
    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-remaining']).toBe('4');
  });

  it("an organisation's own limit comes first: a number, or unlimited (no RateLimit fields at all)", async () => {
    await roomInMinute();
    const big = await createTenant(app, tenancy, 'LimitBig');
    const free = await createTenant(app, tenancy, 'LimitFree');
    await withClient(env.migratorUrl!, async (c) => {
      await setTenantApiLimit(c, {
        slug: big.slug,
        setting: { kind: 'limit', perMinute: 7 },
        subject: 'cli:test',
      });
      await setTenantApiLimit(c, {
        slug: free.slug,
        setting: { kind: 'unlimited' },
        subject: 'cli:test',
      });
    });
    const b = await keyClient(app, await newKey(big)).get('/v1/assets');
    expect(b.headers['ratelimit-limit']).toBe('7');
    expect(b.headers['ratelimit-remaining']).toBe('6');
    const fk = keyClient(app, await newKey(free));
    for (let i = 0; i < 8; i++) {
      const res = await fk.get('/v1/assets');
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit-limit']).toBeUndefined();
    }
    // an unlimited organisation costs no counter row
    const rows = await ownerSql(
      `select count(*)::int as n from identity.api_request_window where tenant_id = $1`,
      [free.tenantId],
    );
    expect(rows.rows[0].n).toBe(0);
    // recorded in the operator audit
    const audit = await ownerSql(
      `select detail from identity.operator_audit
        where action = 'operator.organisation.api_limit_set' and tenant_id = $1`,
      [big.tenantId],
    );
    expect(audit.rows[0].detail).toMatchObject({ slug: big.slug, requests_per_minute: 7 });
    // and `default` removes the override
    await withClient(env.migratorUrl!, (c) =>
      setTenantApiLimit(c, { slug: big.slug, setting: { kind: 'default' }, subject: 'cli:test' }),
    );
    const gone = await ownerSql(`select 1 from identity.tenant_api_limit where tenant_id = $1`, [
      big.tenantId,
    ]);
    expect(gone.rowCount).toBe(0);
  });

  it('concurrent requests on two instances are counted exactly (no lost or double increments)', async () => {
    await roomInMinute(20);
    const W = await createTenant(app, tenancy, 'LimitRace');
    await withClient(env.migratorUrl!, (c) =>
      setTenantApiLimit(c, {
        slug: W.slug,
        setting: { kind: 'limit', perMinute: 30 },
        subject: 'cli:test',
      }),
    );
    const secret = await newKey(W);
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => keyClient(i % 2 ? app : app2, secret).get('/v1/assets')),
    );
    const ok = results.filter((r) => r.status === 200).length;
    const limited = results.filter((r) => r.status === 429).length;
    expect(ok).toBe(30);
    expect(limited).toBe(10);
    const remaining = results
      .filter((r) => r.status === 200)
      .map((r) => Number(r.headers['ratelimit-remaining']))
      .sort((a, b) => a - b);
    expect(remaining).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });

  it('with RATE_LIMIT_SESSIONS=true people count too; with RATE_LIMIT_PER_MINUTE=0 nobody is limited', async () => {
    const withPeople = await startApp({ RATE_LIMIT_PER_MINUTE: '50', RATE_LIMIT_SESSIONS: 'true' });
    const off = await startApp({ RATE_LIMIT_PER_MINUTE: '0' });
    try {
      const P = await createTenant(withPeople.app, tenancy, 'LimitPeople');
      const res = await P.admin.get('/v1/assets');
      expect(res.headers['ratelimit-limit']).toBe('50');
      const O = await createTenant(off.app, tenancy, 'LimitOff');
      const key = await O.admin.post('/v1/api-keys', { name: 'k', scopes: ['asset:read'] });
      const k = new Client(off.app);
      k.bearer = key.body.secret;
      const answer = await k.get('/v1/assets');
      expect(answer.status).toBe(200);
      expect(answer.headers['ratelimit-limit']).toBeUndefined();
    } finally {
      await withPeople.app.close();
      await off.app.close();
    }
  });

  it('costs one short statement per counted request (measured)', async () => {
    const M = await createTenant(app, tenancy, 'LimitCost');
    await withClient(env.migratorUrl!, (c) =>
      setTenantApiLimit(c, {
        slug: M.slug,
        setting: { kind: 'limit', perMinute: 1_000_000 },
        subject: 'cli:test',
      }),
    );
    const limiter = app.get(RateLimitService);
    await limiter.hit(M.tenantId); // warm: the override is cached from here on
    const times: number[] = [];
    for (let i = 0; i < 300; i++) {
      const t0 = performance.now();
      await limiter.hit(M.tenantId);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p50 = times[Math.floor(times.length * 0.5)]!;
    const p95 = times[Math.floor(times.length * 0.95)]!;
    console.log(`[rate limit cost, ${mode}] p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`);
    // generous bound for a loaded CI machine; the ED records the measured numbers
    expect(p95).toBeLessThan(50);
  });
});
