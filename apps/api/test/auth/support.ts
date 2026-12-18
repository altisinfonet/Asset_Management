import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApiApp } from '../../src/app.js';
import { IdentityDb } from '../../src/identity/index.js';
import { bootstrapTenant } from '../../src/bootstrap/bootstrap-tenant.js';
import { loadConfig } from '../../src/config/env.js';
import { base32Decode, hotp, TOTP_STEP_SECONDS, totpStep } from '../../src/auth/totp.js';
import { dbEnabled, env, jobsSchema, newIdentity, newTenancy, withClient } from '../support/db.js';
import { observe } from '../support/contract-observer.js';
import { testPorts, TestPortsModule } from '../support/test-ports.js';
import type { TenancyService } from '../../src/tenancy/index.js';

export { dbEnabled, env, testPorts, withClient };

export const COOKIE = '__Host-at_session';
/** Cookie name when the app runs with SESSION_COOKIE_SECURE=false (ED-30). */
export const COOKIE_INSECURE = 'at_session';

export interface Resp {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Record<string, string | string[] | number | undefined>;
  raw: string;
}

/**
 * A unique client address per test client: per-IP throttling must not couple unrelated tests. Random over
 * 10.0.0.0/8 (16 million addresses): test files run in parallel processes and share the throttle table, so a
 * per-process counter could hand two files the same address.
 */
export const freshIp = () => {
  const [a, b, c] = randomBytes(3);
  return `10.${a}.${b}.${(c! % 250) + 1}`;
};

export const uniq = () => randomBytes(5).toString('hex');
export const newPassword = () => `Pw-${randomBytes(9).toString('base64url')}-ok`;

/**
 * `realPorts: true` leaves the capturing fakes out so the platform ports (PgAuditWriter,
 * QueuedMailSender, pg-boss, EnvelopeSecretBox) serve the auth module, as in production.
 */
export async function startApp(
  extra: Record<string, string> = {},
  options: { realPorts?: boolean; ports?: Type<unknown> } = {},
) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: env.databaseUrl!,
    IDENTITY_DATABASE_URL: env.identityUrl!,
    // E2E_LOG_LEVEL=error shows the server side of an unexpected 500 while diagnosing a run
    LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'silent',
    GIT_SHA: 'e2e',
    // Cheap argon2 so the suite is fast; the production defaults are covered by a unit test.
    ARGON2_MEMORY_KIB: '64',
    ARGON2_TIME_COST: '1',
    WEB_BASE_URL: 'http://web.test',
    JOBS_SCHEMA: jobsSchema,
    // app.inject connects from loopback; trusting only it lets each test client pick its address
    // through X-Forwarded-For (per-IP throttling must not couple unrelated tests).
    TRUST_PROXY: '127.0.0.1',
    IDEMPOTENCY_LOCK_TIMEOUT_MS: '500',
    // M5-API-02 (ED-75): the limiter runs (every key answer carries RateLimit-*) but never gets in a suite's way;
    // test/auth/rate-limit.e2e.test.ts sets a small limit of its own
    RATE_LIMIT_PER_MINUTE: '1000000',
    // the real local storage adapter (unused: the test ports bind fakes) must not write into the repo
    FILES_LOCAL_DIR: join(tmpdir(), 'at-api-e2e-files'),
    // M6-TOPS-03 (ED-96): usage recording opens a pool of its own per app (on OPERATOR_DATABASE_URL); off here so
    // the suite's connection count stays as it was; test/operator/usage turns it on
    USAGE_RECORDING: 'false',
    ...extra,
  });
  const app = await createApiApp(
    config,
    options.realPorts ? [] : [options.ports ?? TestPortsModule],
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, config };
}

/** A cookie-jar HTTP client over `app.inject` that behaves like the browser: cookie in, CSRF header on mutations. */
export class Client {
  cookie: string | undefined;
  /** Name of the session cookie the server uses; learned from the first Set-Cookie (secure mode by default). */
  cookieName: string = COOKIE;
  csrf: string | undefined;
  constructor(
    readonly app: NestFastifyApplication,
    readonly ip: string = freshIp(),
  ) {}

  /** A mobile access token (ED-44): when set, requests carry `Authorization: Bearer` instead of the cookie. */
  bearer: string | undefined;
  /** The browser's device cookie (`name=value`, 0.8.5, ED-93): kept like a browser keeps it, sent with every request. */
  deviceCookie: string | undefined;
  /** ED-98: the sign-in flow cookie of Google / Microsoft (`name=value`), kept and sent like a browser does. */
  flowCookie: string | undefined;

  clone(): Client {
    const c = new Client(this.app, this.ip);
    c.cookie = this.cookie;
    c.cookieName = this.cookieName;
    c.csrf = this.csrf;
    c.bearer = this.bearer;
    c.deviceCookie = this.deviceCookie;
    c.flowCookie = this.flowCookie;
    return c;
  }

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      /** send the CSRF header on non-GET (default true when this client has a token) */
      csrf?: boolean | string;
      /** send the cookie (default true) */
      cookie?: boolean | string;
    } = {},
  ): Promise<Resp> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.ip, ...opts.headers };
    // M3-AUTH-01: a bearer client (the mobile app) sends its access token and no cookie, no CSRF header.
    if (this.bearer && opts.cookie !== true) {
      headers.authorization ??= `Bearer ${this.bearer}`;
      opts = { ...opts, cookie: false, csrf: false };
    }
    const cookie =
      opts.cookie === false
        ? undefined
        : typeof opts.cookie === 'string'
          ? opts.cookie
          : this.cookie;
    const cookies = [
      ...(cookie ? [cookie.includes('=') ? cookie : `${this.cookieName}=${cookie}`] : []),
      ...(this.deviceCookie && opts.cookie !== false ? [this.deviceCookie] : []),
      ...(this.flowCookie && opts.cookie !== false ? [this.flowCookie] : []),
    ];
    if (cookies.length) headers.cookie = cookies.join('; ');
    if (method !== 'GET' && opts.csrf !== false) {
      const token = typeof opts.csrf === 'string' ? opts.csrf : this.csrf;
      if (token) headers['x-csrf-token'] = token;
    }
    const res = await this.app.inject({
      method,
      url,
      headers,
      ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
    });
    observe(method, url, res.statusCode);
    const set = res.headers['set-cookie'];
    const lines = Array.isArray(set) ? set : set ? [set] : [];
    for (const line of lines) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair!.split('=');
      if (name === COOKIE || name === COOKIE_INSECURE) {
        this.cookieName = name;
        const value = rest.join('=');
        this.cookie = /Max-Age=0/i.test(line) || value === '' ? undefined : `${name}=${value}`;
      } else if (name === '__Host-at_device' || name === 'at_device') {
        this.deviceCookie = `${name}=${rest.join('=')}`;
      } else if (name === '__Host-at_oidc' || name === 'at_oidc') {
        const value = rest.join('=');
        this.flowCookie = /Max-Age=0/i.test(line) || value === '' ? undefined : `${name}=${value}`;
      }
    }
    let body: unknown;
    try {
      body = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      body = undefined;
    }
    return { status: res.statusCode, body, headers: res.headers, raw: res.body };
  }

  get = (url: string, o?: Parameters<Client['request']>[2]) => this.request('GET', url, o);
  post = (url: string, body?: unknown, o?: Parameters<Client['request']>[2]) =>
    this.request('POST', url, { ...o, body });
  patch = (url: string, body: unknown, o?: Parameters<Client['request']>[2]) =>
    this.request('PATCH', url, { ...o, body });
  put = (url: string, body: unknown, o?: Parameters<Client['request']>[2]) =>
    this.request('PUT', url, { ...o, body });
  del = (url: string, body?: unknown, o?: Parameters<Client['request']>[2]) =>
    this.request('DELETE', url, { ...o, body });

  /** Raw cookie token value (what the browser holds). */
  get token(): string | undefined {
    return this.cookie?.slice(this.cookieName.length + 1);
  }

  async login(email: string, password: string, extra: Record<string, unknown> = {}): Promise<Resp> {
    const res = await this.post('/v1/auth/login', { email, password, ...extra });
    if (res.body?.csrf_token) this.csrf = res.body.csrf_token;
    return res;
  }
}

export interface TenantFixture {
  tenantId: string;
  slug: string;
  name: string;
  adminEmail: string;
  adminPassword: string;
  admin: Client;
  roles: Record<string, string>;
}

/**
 * The plan a test organisation is given (ED-77; founder decision 2026-12-09: there is no exemption, an organisation
 * without a plan row is on Free). Written through the real plan table, as the operator's Plan action would:
 *  - `test` (the default of {@link createTenant}): Enterprise, invoiced, with an active-asset override of 10,000,000, so
 *    the suites that are not about plans (thousands of assets, many licences, location-scoped roles, API keys at the
 *    suite's own `RATE_LIMIT_PER_MINUTE`, Enterprise's rate being by agreement) run as before; the plan suites
 *    (test/billing, test/signup) set the plan they test;
 *  - `free`: an explicit Free row; `none`: no row (Free by default).
 */
export type TestPlan = 'test' | 'free' | 'none';

export async function setTestPlan(tenantId: string, plan: TestPlan): Promise<void> {
  if (plan === 'none') {
    await ownerSql('delete from identity.tenant_plan where tenant_id = $1', [tenantId]);
    return;
  }
  const [key, payment, assets] =
    plan === 'test' ? ['enterprise', 'invoiced', 10_000_000] : ['free', 'none', null];
  await ownerSql(
    `insert into identity.tenant_plan (tenant_id, plan_key, payment, asset_limit, note, updated_by)
     values ($1, $2, $3, $4, 'e2e test organisation', 'test')
     on conflict (tenant_id) do update
       set plan_key = excluded.plan_key, payment = excluded.payment, asset_limit = excluded.asset_limit`,
    [tenantId, key, payment, assets],
  );
}

/**
 * Bootstraps a tenant through the real code path, accepts the admin invitation through the API. The tenant's time zone
 * is `UTC` unless `timeZone` is given (ED-84): the suites that compute "today" as a UTC day (`current_date`,
 * `toISOString()`) stay right at any hour; the time zone suites set their zones explicitly.
 */
export async function createTenant(
  app: NestFastifyApplication,
  tenancy: TenancyService,
  label: string,
  opts: { adminEmail?: string; plan?: TestPlan; timeZone?: string; country?: string } = {},
): Promise<TenantFixture> {
  const id = uniq();
  const slug = `a-${label.toLowerCase()}-${id}`;
  const adminEmail = opts.adminEmail ?? `admin-${id}@${slug}.example`;
  const boot = await bootstrapTenant(
    { tenancy, identity: app.get(IdentityDb) },
    {
      name: `Tenant ${label} ${id}`,
      slug,
      adminEmail,
      adminName: `Admin ${label}`,
      timeZone: opts.timeZone ?? 'UTC',
      // ED-86: fixtures keep the currency they always had (a new organisation takes its country's)
      baseCurrency: 'USD',
      ...(opts.country ? { country: opts.country } : {}),
    },
  );
  await setTestPlan(boot.tenantId, opts.plan ?? 'test');
  const adminPassword = newPassword();
  const admin = new Client(app);
  const res = await admin.post('/v1/auth/invitations/accept', {
    token: boot.invitationToken,
    password: adminPassword,
    display_name: `Admin ${label}`,
    accept_terms: true,
  });
  if (res.status !== 200) throw new Error(`accept failed: ${res.status} ${res.raw}`);
  admin.csrf = res.body.csrf_token;
  const roles = await admin.get('/v1/roles');
  return {
    tenantId: boot.tenantId,
    slug,
    name: `Tenant ${label} ${id}`,
    adminEmail,
    adminPassword,
    admin,
    roles: Object.fromEntries(
      roles.body.data.map((r: { key: string; id: string }) => [r.key, r.id]),
    ),
  };
}

export interface UserFixture {
  id: string;
  email: string;
  password: string;
  client: Client;
}

/** Invites a user through the admin API, accepts the mailed token and returns the signed-in client. */
export async function createUser(
  app: NestFastifyApplication,
  tenant: TenantFixture,
  roleKey: string,
  label = roleKey,
): Promise<UserFixture> {
  const email = `${label}-${uniq()}@${tenant.slug}.example`;
  const before = testPorts.mail.sent.length;
  const created = await tenant.admin.post('/v1/users', {
    email,
    display_name: `User ${label}`,
    role_assignments: [{ role_id: tenant.roles[roleKey] }],
  });
  if (created.status !== 201)
    throw new Error(`create user failed: ${created.status} ${created.raw}`);
  const mail = testPorts.mail.sent
    .slice(before)
    .find((m) => m.to === email && m.template === 'auth.invitation');
  if (!mail) throw new Error('no invitation mail captured');
  const password = newPassword();
  const client = new Client(app);
  const res = await client.post('/v1/auth/invitations/accept', {
    token: mailToken(mail),
    password,
    display_name: `User ${label}`,
    accept_terms: true,
  });
  if (res.status !== 200) throw new Error(`accept failed: ${res.status} ${res.raw}`);
  client.csrf = res.body.csrf_token;
  return { id: created.body.id, email, password, client };
}

/**
 * Enrols TOTP for the client's user; returns the secret, the recovery codes and the time step whose code confirmed
 * the enrolment (a later replay must reuse that step, not "now": a 30 s boundary can pass in between). Leaves the
 * session rotated.
 */
export async function enrolMfa(
  client: Client,
  /** The current password: required when the session is limited (security review 2026-12-16, L2). */
  password?: string,
): Promise<{ secret: Uint8Array; recoveryCodes: string[]; enrolStep: number }> {
  const enrol = await client.post('/v1/auth/mfa/enrol', password === undefined ? {} : { password });
  if (enrol.status !== 200) throw new Error(`enrol failed ${enrol.status} ${enrol.raw}`);
  const secret = base32Decode(enrol.body.secret);
  const enrolStep = totpStep(Date.now());
  const confirm = await client.post('/v1/auth/mfa/enrol/confirm', {
    code: hotp(secret, enrolStep),
  });
  if (confirm.status !== 200) throw new Error(`confirm failed ${confirm.status} ${confirm.raw}`);
  client.csrf = confirm.body.csrf_token;
  return { secret, recoveryCodes: confirm.body.recovery_codes, enrolStep };
}

/** The TOTP code for the current step plus `offset` steps. */
export const codeAt = (secret: Uint8Array, offset: number) =>
  hotp(secret, totpStep(Date.now()) + offset);

/** The single-use token inside a captured invitation / password-reset mail (it travels only as a link). */
export const mailToken = (mail: { data: Record<string, unknown> }): string => {
  const url = String(mail.data.acceptUrl ?? mail.data.resetUrl);
  const token = new URL(url).searchParams.get('token');
  if (!token) throw new Error(`no token in mail link ${url}`);
  return token;
};

export const mailsTo = (email: string, template?: string) =>
  testPorts.mail.sent.filter((m) => m.to === email && (!template || m.template === template));

/** Runs raw SQL as the schema owner (no RLS bypass: tenant tables still need a tenant; identity tables do not). */
export async function ownerSql(sql: string, params: unknown[] = []) {
  return withClient(env.migratorUrl!, (c) => c.query(sql, params));
}

/** Owner SQL inside a tenant context (FORCE RLS binds the owner too): for aging rows, planting fixtures. */
export async function ownerTenantSql(tenantId: string, sql: string, params: unknown[] = []) {
  return withClient(env.migratorUrl!, async (c) => {
    await c.query('begin');
    try {
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await c.query(sql, params);
      await c.query('commit');
      return result;
    } catch (err) {
      await c.query('rollback');
      throw err;
    }
  });
}

/** Sets `app.tenant.settings.mfa_required` (off | admins | all). */
export const setMfaPolicy = (tenantId: string, mode: 'off' | 'admins' | 'all') =>
  ownerTenantSql(
    tenantId,
    `update app.tenant set settings = jsonb_set(settings, '{mfa_required}', to_jsonb($1::text)) where id = $2`,
    [mode, tenantId],
  );

export { newIdentity, newTenancy };

/**
 * Waits for the next time step when the current one ends within 3 seconds: the previous step's code is accepted
 * only while the current step lasts, and a slow CI request crossing the boundary would see it two steps old.
 */
export async function awayFromStepEnd(): Promise<void> {
  const stepMs = TOTP_STEP_SECONDS * 1000;
  const left = stepMs - (Date.now() % stepMs);
  if (left < 3000) await new Promise((resolve) => setTimeout(resolve, left + 50));
}
