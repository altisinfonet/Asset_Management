import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PasswordService } from '../../src/auth/index.js';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { ControlPlaneService } from '../../src/control-plane/index.js';
import { auditRoles, withOwnerClient } from '../../src/db/maintenance.js';
import { JobHandlerRegistry, JobWorker } from '../../src/jobs/index.js';
import {
  createOperatorAccount,
  disableOperatorAccount,
  type IssuedOperatorCredentials,
  OPERATOR_COOKIE,
  resetOperatorAccount,
} from '../../src/operator/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { createFixtureTenant, mode, sqlState, withClient } from '../support/db.js';
import {
  awayFromStepEnd,
  COOKIE,
  Client,
  createTenant,
  dbEnabled,
  env,
  freshIp,
  mailToken,
  newTenancy,
  startApp,
  testPorts,
  uniq,
} from '../auth/support.js';
import { mobileSignIn, refreshGrant } from '../auth/mobile-support.js';

/**
 * M4-TOPS-01 (ED-58): the operator console. Proves, against the real database (direct and through PgBouncer):
 *  - the console's database role cannot read tenant data (no asset, person, file, audit, session, credential),
 *    and the application role cannot read the operator tables;
 *  - operator accounts exist only through the CLI (the console's role cannot insert or re-key one);
 *  - MFA is always required; wrong values answer one 401; TOTP replay is refused; sign-in is throttled;
 *  - an operator session is never accepted on a tenant route, and a tenant credential never on an operator route;
 *  - create (bootstrapTenant + owner invitation), resend, suspend (requests and jobs refused, data kept) and
 *    reactivate (restored) work;
 *  - every operator action, and every sign-in attempt, is in the operator audit log.
 */

interface Resp {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Record<string, string | string[] | number | undefined>;
  raw: string;
}

const totpAt = (secret: string, offsetSteps = 0) =>
  hotp(base32Decode(secret), totpStep(Date.now()) + offsetSteps);

/** A browser for the operator console: the operator cookie only, and its own CSRF token. */
class OperatorClient {
  cookie: string | undefined;
  csrf: string | undefined;
  constructor(
    readonly app: NestFastifyApplication,
    readonly ip: string = freshIp(),
  ) {}

  async request(
    method: 'GET' | 'POST',
    url: string,
    opts: {
      body?: unknown;
      headers?: Record<string, string>;
      csrf?: boolean | string;
      cookie?: string | false;
    } = {},
  ): Promise<Resp> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.ip, ...opts.headers };
    const cookie = opts.cookie === false ? undefined : (opts.cookie ?? this.cookie);
    if (cookie) headers.cookie = cookie;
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
    for (const line of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair!.split('=');
      if (name === OPERATOR_COOKIE) {
        const value = rest.join('=');
        this.cookie = /Max-Age=0/i.test(line) || value === '' ? undefined : `${name}=${value}`;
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

  get = (url: string, o?: Parameters<OperatorClient['request']>[2]) => this.request('GET', url, o);
  post = (url: string, body?: unknown, o?: Parameters<OperatorClient['request']>[2]) =>
    this.request('POST', url, { ...o, body });

  get token(): string | undefined {
    return this.cookie?.slice(OPERATOR_COOKIE.length + 1);
  }

  async login(
    op: IssuedOperatorCredentials,
    offsetSteps = 0,
    password = op.password,
  ): Promise<Resp> {
    // the previous step's code is two steps old once a step boundary passes: then it is rightly refused
    if (offsetSteps < 0) await awayFromStepEnd();
    const res = await this.post('/v1/operator/auth/login', {
      email: op.email,
      password,
      code: totpAt(op.totpSecret, offsetSteps),
    });
    if (res.body?.csrf_token) this.csrf = res.body.csrf_token;
    return res;
  }
}

const ownerSql = (sql: string, values: unknown[] = []) =>
  withClient(env.migratorUrl!, (c) => c.query(sql, values));

describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `operator console (M4-TOPS-01, ED-58; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let newOperator: (label?: string) => Promise<IssuedOperatorCredentials>;

    beforeAll(async () => {
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        LOGIN_MAX_FAILURES_PER_ACCOUNT: '3',
      }));
      tenancy = newTenancy();
      // the app's own argon2 parameters (cheap in the suite) and its secret box: what the CLI would use
      const deps = {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Axemtra',
      };
      newOperator = (label = 'op') =>
        withOwnerClient(env.migratorUrl!, (c) =>
          createOperatorAccount(c, deps, {
            email: `${label}-${uniq()}@operators.example`,
            displayName: `Operator ${label}`,
          }),
        );
    });

    afterAll(async () => {
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    // ------------------------------------------------------------------------------ the database role

    describe('the database role app_operator', () => {
      it('cannot read any tenant data or pre-auth secret; only the control-plane tables and the directory', async () => {
        const t = await createFixtureTenant(tenancy, 'OpRole');
        await withClient(env.operatorUrl!, async (c) => {
          for (const table of [
            'app.asset',
            'app.person',
            'app.user_account',
            'app.attachment',
            'app.audit_log',
            'app.tenant',
            'app.location',
            'app.invitation',
          ]) {
            expect(await sqlState(c.query(`select count(*) from ${table}`)), table).toBe('42501');
          }
          // Even with a tenant context set, the schema itself is closed to the role.
          await c.query('begin');
          await c.query("select set_config('app.tenant_id', $1, true)", [t.id]);
          expect(await sqlState(c.query('select id from app.asset limit 1'))).toBe('42501');
          await c.query('rollback');
          for (const table of [
            'identity.session',
            'identity.credential',
            'identity.login_identity',
            'identity.mfa_factor',
            'identity.invitation_token',
            'identity.api_key_lookup',
            'identity.security_event',
          ]) {
            expect(await sqlState(c.query(`select count(*) from ${table}`)), table).toBe('42501');
          }
          // What it may read: the directory (no names, no data) and its own tables.
          const dir = await c.query(
            'select slug, status from identity.tenant_directory where tenant_id = $1',
            [t.id],
          );
          expect(dir.rows).toEqual([{ slug: t.slug, status: 'active' }]);
          for (const table of [
            'operator_account',
            'operator_session',
            'operator_audit',
            'tenant_overview',
          ]) {
            await expect(c.query(`select count(*) from identity.${table}`)).resolves.toBeTruthy();
          }
          // It cannot change an organisation's status directly (that goes through the system path, audited).
          expect(
            await sqlState(
              c.query(
                `update identity.tenant_directory set status = 'suspended' where tenant_id = $1`,
                [t.id],
              ),
            ),
          ).toBe('42501');
          // The audit log is append-only for it.
          expect(await sqlState(c.query('delete from identity.operator_audit'))).toBe('42501');
          expect(
            await sqlState(c.query("update identity.operator_audit set action = 'operator.login'")),
          ).toBe('42501');
        });
      });

      it('cannot create or re-key an operator account: accounts come from the CLI (owner) only', async () => {
        const op = await newOperator('cli');
        await withClient(env.operatorUrl!, async (c) => {
          expect(
            await sqlState(
              c.query(
                `insert into identity.operator_account (id, email, display_name, password_hash, totp_secret_encrypted)
               values (gen_random_uuid(), 'x@y.example', 'x', 'x', '\\x00')`,
              ),
            ),
          ).toBe('42501');
          expect(
            await sqlState(
              c.query(`update identity.operator_account set password_hash = 'x' where id = $1`, [
                op.id,
              ]),
            ),
          ).toBe('42501');
          expect(
            await sqlState(
              c.query(
                `update identity.operator_account set totp_secret_encrypted = '\\x00' where id = $1`,
                [op.id],
              ),
            ),
          ).toBe('42501');
          expect(
            await sqlState(
              c.query(`update identity.operator_account set status = 'active' where id = $1`, [
                op.id,
              ]),
            ),
          ).toBe('42501');
        });
        // ...and no route creates one.
        const anyone = new OperatorClient(app);
        expect((await anyone.post('/v1/operator/operators', { email: 'x@y.example' })).status).toBe(
          404,
        );
      });

      it('the application role (tenant requests) cannot read or write the operator tables', async () => {
        await withClient(env.databaseUrl!, async (c) => {
          for (const table of [
            'operator_account',
            'operator_session',
            'operator_audit',
            'tenant_overview',
          ]) {
            expect(await sqlState(c.query(`select count(*) from identity.${table}`)), table).toBe(
              '42501',
            );
          }
        });
      });

      it('the role audit is clean and would catch a widened grant', async () => {
        await withClient(env.migratorUrl!, async (c) => {
          expect(await auditRoles(c)).toEqual([]);
          await c.query('begin');
          await c.query('grant select on identity.session to app_operator');
          await c.query('grant select on identity.operator_session to app_user');
          await c.query('grant insert on identity.operator_account to app_operator');
          const v = (await auditRoles(c)).join('\n');
          await c.query('rollback');
          expect(v).toMatch(/app_operator has SELECT on identity\.session/);
          expect(v).toMatch(/app_user has SELECT on identity\.operator_session/);
          expect(v).toMatch(/app_operator has INSERT on identity\.operator_account/);
        });
      });
    });

    // ---------------------------------------------------------------------------------- sign-in, MFA

    describe('sign-in', () => {
      it('always needs the authenticator code; every wrong value answers the same 401', async () => {
        const op = await newOperator('mfa');
        const c = new OperatorClient(app);
        // no code at all: the request is malformed
        expect(
          (await c.post('/v1/operator/auth/login', { email: op.email, password: op.password }))
            .status,
        ).toBe(422);
        const wrongCode = await c.post('/v1/operator/auth/login', {
          email: op.email,
          password: op.password,
          code: totpAt(op.totpSecret, 5),
        });
        const wrongPassword = await c.login(op, -1, `${op.password}x`);
        const unknown = await c.post('/v1/operator/auth/login', {
          email: `nobody-${uniq()}@operators.example`,
          password: op.password,
          code: totpAt(op.totpSecret),
        });
        for (const r of [wrongCode, wrongPassword, unknown]) {
          expect([r.status, r.body.code, r.body.detail]).toEqual([
            401,
            'invalid-credentials',
            'The email or password is incorrect.',
          ]);
          expect(r.headers['set-cookie']).toBeUndefined();
        }
        const code = totpAt(op.totpSecret);
        const ok = await c.post('/v1/operator/auth/login', {
          email: op.email,
          password: op.password,
          code,
        });
        expect(ok.status, ok.raw).toBe(200);
        expect(ok.body.operator).toMatchObject({ id: op.id, email: op.email });
        expect(ok.body.csrf_token).toEqual(expect.any(String));
        const cookie = String(ok.headers['set-cookie']);
        expect(cookie).toMatch(/^__Host-at_operator=/);
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/Secure/);
        expect(cookie).toMatch(/SameSite=Strict/);
        // short session: 15 minutes idle, 4 hours absolute
        const idle = Date.parse(ok.body.session.idle_expires_at) - Date.now();
        const absolute = Date.parse(ok.body.session.absolute_expires_at) - Date.now();
        expect(idle).toBeGreaterThan(14 * 60_000);
        expect(idle).toBeLessThanOrEqual(15 * 60_000);
        expect(absolute).toBeGreaterThan(3.9 * 3_600_000);
        expect(absolute).toBeLessThanOrEqual(4 * 3_600_000);
        // the same code again (replay inside its window) is refused
        const replay = await new OperatorClient(app).post('/v1/operator/auth/login', {
          email: op.email,
          password: op.password,
          code,
        });
        expect([replay.status, replay.body.code]).toEqual([401, 'invalid-credentials']);
      });

      it('refuses a disabled operator, and a reset issues new credentials and ends the sessions', async () => {
        const op = await newOperator('dis');
        const c = new OperatorClient(app);
        expect((await c.login(op, -1)).status).toBe(200);
        expect(
          await withOwnerClient(env.migratorUrl!, (o) =>
            disableOperatorAccount(o, { email: op.email }),
          ),
        ).toBe(true);
        expect((await c.get('/v1/operator/auth/me')).status).toBe(401);
        expect((await new OperatorClient(app).login(op, 0)).status).toBe(401);
        const fresh = await withOwnerClient(env.migratorUrl!, (o) =>
          resetOperatorAccount(
            o,
            {
              passwords: app.get(PasswordService),
              secretBox: testPorts.secretBox,
              totpIssuer: 'Axemtra',
            },
            { email: op.email },
          ),
        );
        expect(fresh.password).not.toBe(op.password);
        expect(
          (
            await new OperatorClient(app).login(
              { ...op, password: op.password, totpSecret: fresh.totpSecret },
              1,
            )
          ).status,
        ).toBe(401);
        expect((await new OperatorClient(app).login(fresh, 1)).status).toBe(200);
      });

      it('locks an account after repeated failures, even with the right credentials afterwards', async () => {
        const op = await newOperator('lock');
        const c = new OperatorClient(app);
        for (let i = 0; i < 3; i++)
          expect((await c.login(op, 0, 'wrong-password-123')).status).toBe(401);
        const locked = await c.login(op, 0);
        expect([locked.status, locked.body.code]).toEqual([429, 'account-locked']);
        expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
      });

      it('a stranger who only knows the email locks only their own address, not the operator (security review 2026-12-16, M3)', async () => {
        const op = await newOperator('stranger');
        const stranger = new OperatorClient(app);
        for (let i = 0; i < 6; i++) {
          const r = await stranger.post('/v1/operator/auth/login', {
            email: op.email,
            password: `nope-${i}-${uniq()}`,
            code: '000000',
          });
          expect(r.status).toBe(i < 3 ? 401 : 429);
        }
        // the operator, from another address, with the right password and code (before: 429 account-locked)
        const real = await new OperatorClient(app).login(op, 0);
        expect(real.status, real.raw).toBe(200);
      });

      it('wrong codes after the RIGHT password lock the account everywhere; parallel guesses are counted one by one (M1, M3)', async () => {
        const op = await newOperator('codes');
        const rs = await Promise.all(
          Array.from({ length: 12 }, () =>
            new OperatorClient(app).post('/v1/operator/auth/login', {
              email: op.email,
              password: op.password,
              code: String((Number(totpAt(op.totpSecret, 0)) + 500_000) % 1_000_000).padStart(
                6,
                '0',
              ),
            }),
          ),
        );
        const wrongCodes = rs.filter((r) => r.status === 401).length;
        expect(wrongCodes).toBeLessThanOrEqual(3);
        const real = await new OperatorClient(app).login(op, 1);
        expect([real.status, real.body.code]).toEqual([429, 'account-locked']);
      });

      it('ends on sign-out, on the idle timeout and on the absolute timeout', async () => {
        const op = await newOperator('end');
        const a = new OperatorClient(app);
        expect((await a.login(op, -1)).status).toBe(200);
        expect((await a.get('/v1/operator/auth/me')).status).toBe(200);
        expect((await a.post('/v1/operator/auth/logout')).status).toBe(204);
        expect(a.cookie).toBeUndefined();
        const b = new OperatorClient(app);
        expect((await b.login(op, 0)).status).toBe(200);
        const token = b.token!;
        expect(
          (await a.get('/v1/operator/auth/me', { cookie: `${OPERATOR_COOKIE}=${token}` })).status,
        ).toBe(200);
        await ownerSql(
          `update identity.operator_session set idle_expires_at = now() - interval '1 second' where operator_id = $1 and revoked_at is null`,
          [op.id],
        );
        const idle = await b.get('/v1/operator/auth/me');
        expect([idle.status, idle.body.code]).toEqual([401, 'session-expired']);
        const c = new OperatorClient(app);
        expect((await c.login(op, 1)).status).toBe(200);
        await ownerSql(
          `update identity.operator_session set idle_expires_at = now() - interval '1 second', expires_at = now() - interval '1 second' where operator_id = $1 and revoked_at is null`,
          [op.id],
        );
        expect((await c.get('/v1/operator/auth/me')).status).toBe(401);
      });
    });

    // ------------------------------------------------------------------------------------ separation

    describe('operator and tenant credentials never cross', () => {
      let op: IssuedOperatorCredentials;
      let operator: OperatorClient;
      let tenantAdmin: Client;
      let tenantToken: string;

      beforeAll(async () => {
        op = await newOperator('sep');
        operator = new OperatorClient(app);
        expect((await operator.login(op, -1)).status).toBe(200);
        const t = await createTenant(app, tenancy, 'OpSep');
        tenantAdmin = t.admin;
        tenantToken = tenantAdmin.token!;
      });

      it('an operator session is refused on tenant routes', async () => {
        const probe = new Client(app);
        for (const url of [
          '/v1/auth/me',
          '/v1/assets',
          '/v1/people',
          '/v1/users',
          '/v1/locations',
        ]) {
          // the operator cookie as the browser would send it
          const asIs = await probe.get(url, { cookie: operator.cookie! });
          expect(asIs.status, url).toBe(401);
          // the operator token planted in the tenant cookie
          const planted = await probe.get(url, { cookie: `${COOKIE}=${operator.token!}` });
          expect(planted.status, url).toBe(401);
        }
        const write = await probe.post(
          '/v1/assets',
          { name: 'x' },
          { cookie: operator.cookie!, csrf: operator.csrf! },
        );
        expect(write.status).toBe(401);
      });

      it('a tenant session, a tenant token in the operator cookie, or an API key is refused on operator routes', async () => {
        const anon = new OperatorClient(app);
        for (const url of [
          '/v1/operator/auth/me',
          '/v1/operator/organisations',
          '/v1/operator/audit-events',
        ]) {
          expect((await anon.get(url, { cookie: tenantAdmin.cookie! })).status, url).toBe(401);
          expect(
            (await anon.get(url, { cookie: `${OPERATOR_COOKIE}=${tenantToken}` })).status,
            url,
          ).toBe(401);
        }
        const key = await tenantAdmin.post('/v1/api-keys', {
          name: 'op-probe',
          scopes: ['asset:read'],
        });
        expect(key.status).toBe(201);
        const withKey = await anon.get('/v1/operator/organisations', {
          cookie: false,
          headers: { authorization: `Bearer ${key.body.secret}` },
        });
        expect(withKey.status).toBe(401);
        const create = await anon.post(
          '/v1/operator/organisations',
          { name: 'Nope', owner_email: 'nope@nope.example' },
          { cookie: tenantAdmin.cookie!, csrf: tenantAdmin.csrf! },
        );
        expect(create.status).toBe(401);
      });

      it("operator mutations need the operator session's own CSRF token", async () => {
        const body = { name: `CSRF ${uniq()}`, owner_email: `csrf-${uniq()}@csrf.example` };
        const none = await operator.post('/v1/operator/organisations', body, { csrf: false });
        expect([none.status, none.body.code]).toEqual([403, 'csrf-invalid']);
        const tenantCsrf = await operator.post('/v1/operator/organisations', body, {
          csrf: tenantAdmin.csrf!,
        });
        expect([tenantCsrf.status, tenantCsrf.body.code]).toEqual([403, 'csrf-invalid']);
      });
    });

    // ------------------------------------------------------------------------------- organisations

    describe('organisations', () => {
      let op: IssuedOperatorCredentials;
      let operator: OperatorClient;

      beforeAll(async () => {
        op = await newOperator('orgs');
        operator = new OperatorClient(app);
        expect((await operator.login(op, -1)).status).toBe(200);
      });

      it('lists organisations with the plan and aggregate counts only', async () => {
        const t = await createFixtureTenant(tenancy, `OpList${uniq()}`);
        const res = await operator.get(
          `/v1/operator/organisations?q=${encodeURIComponent(t.slug)}`,
        );
        expect(res.status, res.raw).toBe(200);
        expect(res.body.data).toHaveLength(1);
        const org = res.body.data[0];
        expect(org).toMatchObject({
          id: t.id,
          slug: t.slug,
          status: 'active',
          // M6 (ED-77): no plan row is Free; the payment way, contract end and lapse come with it
          plan: { key: 'free', name: 'Free', payment: 'none', contract_end: null, lapsed: false },
          active_assets: 5,
          users: 0,
          owner_email: null,
          owner_status: null,
        });
        expect(Object.keys(org).sort()).toEqual(
          [
            'active_assets',
            'activation',
            // M6-TOPS-02 (ED-94): the cancellation and the legal hold (null here)
            'cancellation',
            'legal_hold',
            'counted_at',
            // ED-86: the organisation's country and the paying country (nothing else of the billing details)
            'country',
            'paying_country',
            'created_at',
            'id',
            'name',
            'owner_email',
            'owner_status',
            'plan',
            'setup_guide',
            'slug',
            'status',
            // M6-TOPS-03 (ED-96): the usage summary (zeros until the summary job has counted it)
            'usage',
            // ED-110: which demo organisation this is (null here)
            'demo',
            'users',
          ].sort(),
        );
        // archived assets are not active; counts are refreshed once older than a minute
        await tenancy.withTenantTx({ tenantId: t.id }, (trx) =>
          trx.asset.updateMany({
            where: { id: { in: t.assetIds.slice(0, 2) } },
            data: { archived_at: new Date() },
          }),
        );
        await ownerSql(
          `update identity.tenant_overview set refreshed_at = now() - interval '2 minutes' where tenant_id = $1`,
          [t.id],
        );
        const again = await operator.get(
          `/v1/operator/organisations?q=${encodeURIComponent(t.slug)}`,
        );
        expect(again.body.data[0].active_assets).toBe(3);
        // the stored overview holds counts, a name, the first owner and the activation timestamps (ED-60), the country (ED-86) and which demo organisation it is (ED-110), nothing else
        const { rows } = await ownerSql(
          'select * from identity.tenant_overview where tenant_id = $1',
          [t.id],
        );
        expect(Object.keys(rows[0]).sort()).toEqual(
          [
            'active_assets',
            'country',
            'created_by',
            'demo_kind',
            'first_asset_at',
            'first_label_printed_at',
            'guide_completed_at',
            'guide_dismissed_at',
            'guide_started_at',
            'guide_status',
            'hundred_assets_at',
            'name',
            'owner_email',
            'owner_status',
            'owner_user_id',
            'refreshed_at',
            'tenant_id',
            'users',
          ].sort(),
        );
      });

      it('creates an organisation through bootstrapTenant and invites its first owner; a taken slug is 409', async () => {
        const slug = `op-new-${uniq()}`;
        const ownerEmail = `Owner-${uniq()}@${slug}.example`;
        const before = testPorts.mail.sent.length;
        const res = await operator.post('/v1/operator/organisations', {
          name: 'Operator Created Org',
          owner_email: ownerEmail,
          owner_name: 'Olivia Owner',
          slug,
          base_currency: 'INR',
        });
        expect(res.status, res.raw).toBe(201);
        expect(res.body).toMatchObject({
          slug,
          name: 'Operator Created Org',
          status: 'active',
          users: 1,
          active_assets: 0,
          owner_email: ownerEmail.toLowerCase(),
          owner_status: 'invited',
        });
        const tenantId = res.body.id as string;
        // the bootstrap's defaults exist (roles, categories, label templates)
        const defaults = await tenancy.withTenantTx({ tenantId }, async (trx) => ({
          roles: await trx.role.count(),
          categories: await trx.category.count(),
          currency: (await trx.tenant.findUniqueOrThrow({ where: { id: tenantId } })).base_currency,
        }));
        expect(defaults.roles).toBeGreaterThanOrEqual(5);
        expect(defaults.categories).toBeGreaterThanOrEqual(6);
        expect(defaults.currency).toBe('INR');
        // one invitation mail to the owner, whose link signs them in
        const mails = testPorts.mail.sent
          .slice(before)
          .filter((m) => m.template === 'auth.invitation');
        expect(mails.map((m) => m.to)).toEqual([ownerEmail.toLowerCase()]);
        expect(mails[0]!.data.tenantName).toBe('Operator Created Org');
        const info = await new Client(app).get(`/v1/auth/invitations/${mailToken(mails[0]!)}`);
        expect(info.status, info.raw).toBe(200);

        const dup = await operator.post('/v1/operator/organisations', {
          name: 'Again',
          owner_email: ownerEmail,
          slug,
        });
        expect([dup.status, dup.body.code]).toEqual([409, 'conflict']);
      });

      it("shows the activation events and the set-up guide's status, copied by the system with the counts (M4-TOPS-03, ED-60)", async () => {
        const slug = `op-act-${uniq()}`;
        const ownerEmail = `owner-${uniq()}@${slug}.example`;
        const before = testPorts.mail.sent.length;
        const created = await operator.post('/v1/operator/organisations', {
          name: 'Activation Org',
          owner_email: ownerEmail,
          slug,
        });
        expect(created.status, created.raw).toBe(201);
        expect(created.body.activation).toEqual({
          first_asset_at: null,
          hundred_assets_at: null,
          first_label_printed_at: null,
        });
        expect(created.body.setup_guide).toEqual({
          status: 'open',
          started_at: null,
          completed_at: null,
          dismissed_at: null,
        });
        // the invited owner accepts, opens the guide, skips a step and creates the first asset
        const mail = testPorts.mail.sent
          .slice(before)
          .find((m) => m.to === ownerEmail && m.template === 'auth.invitation');
        const owner = new Client(app);
        const accepted = await owner.post('/v1/auth/invitations/accept', {
          token: mailToken(mail!),
          password: `Pw-${uniq()}-operator-ok`,
          display_name: 'Owner',
          accept_terms: true,
        });
        expect(accepted.status, accepted.raw).toBe(200);
        owner.csrf = accepted.body.csrf_token;
        expect((await owner.post('/v1/onboarding/start', {})).status).toBe(200);
        expect((await owner.put('/v1/onboarding/steps/team', { state: 'skipped' })).status).toBe(
          200,
        );
        const categories = await owner.get('/v1/categories');
        const asset = await owner.post('/v1/assets', {
          category_id: categories.body.data[0].id,
          name: 'First laptop',
        });
        expect(asset.status, asset.raw).toBe(201);
        await ownerSql(
          `update identity.tenant_overview set refreshed_at = now() - interval '2 minutes' where tenant_id = $1`,
          [created.body.id],
        );
        const listed = await operator.get(
          `/v1/operator/organisations?q=${encodeURIComponent(slug)}`,
        );
        const org = listed.body.data[0];
        expect(org.active_assets).toBe(1);
        expect(org.activation.first_asset_at).not.toBeNull();
        expect(org.activation.hundred_assets_at).toBeNull();
        expect(org.setup_guide.status).toBe('open');
        expect(org.setup_guide.started_at).not.toBeNull();
        // the operator role read only its own table: still nothing in schema app
        await expect(
          withClient(env.operatorUrl!, (c) => c.query('select * from app.tenant_onboarding')),
        ).rejects.toThrow(/permission denied/);
      });

      it('resends the owner invitation (the old link dies) until the owner accepts; then 409', async () => {
        const slug = `op-resend-${uniq()}`;
        const ownerEmail = `owner-${uniq()}@${slug}.example`;
        const created = await operator.post('/v1/operator/organisations', {
          name: 'Resend Org',
          owner_email: ownerEmail,
          slug,
        });
        expect(created.status).toBe(201);
        const id = created.body.id as string;
        const first = testPorts.mail.sent.filter((m) => m.to === ownerEmail).at(-1)!;
        const before = testPorts.mail.sent.length;
        const resent = await operator.post(`/v1/operator/organisations/${id}/resend-invitation`);
        expect(resent.status, resent.raw).toBe(204);
        const second = testPorts.mail.sent.slice(before).find((m) => m.to === ownerEmail)!;
        expect(mailToken(second)).not.toBe(mailToken(first));
        const anon = new Client(app);
        expect((await anon.get(`/v1/auth/invitations/${mailToken(first)}`)).status).toBe(404);
        expect((await anon.get(`/v1/auth/invitations/${mailToken(second)}`)).status).toBe(200);
        // the organisation's own audit log records it, as the system
        const audit = await tenancy.withTenantTx(
          { tenantId: id },
          (trx) =>
            trx.$queryRaw<Array<{ actor_type: string }>>`
          select actor_type from app.audit_log where action = 'invitation.resent'`,
        );
        expect(audit).toEqual([{ actor_type: 'system' }]);
        // the owner accepts: no more resending
        const accepted = await anon.post('/v1/auth/invitations/accept', {
          token: mailToken(second),
          password: `Pw-${uniq()}-${uniq()}-ok`,
          display_name: 'Owner',
          accept_terms: true,
        });
        expect(accepted.status, accepted.raw).toBe(200);
        const again = await operator.post(`/v1/operator/organisations/${id}/resend-invitation`);
        expect([again.status, again.body.code]).toEqual([409, 'conflict']);
        await ownerSql(
          `update identity.tenant_overview set refreshed_at = now() - interval '2 minutes' where tenant_id = $1`,
          [id],
        );
        const listed = await operator.get(`/v1/operator/organisations?q=${slug}`);
        expect(listed.body.data[0]).toMatchObject({ owner_status: 'active', users: 1 });
        expect(
          (
            await operator.post(
              `/v1/operator/organisations/${'0'.repeat(8)}-0000-7000-8000-${'0'.repeat(12)}/resend-invitation`,
            )
          ).status,
        ).toBe(404);
      });

      it("suspend refuses the organisation's requests and jobs and keeps its data; reactivate restores them", async () => {
        const t = await createTenant(app, tenancy, 'OpSusp');
        const asset = await t.admin.post('/v1/categories', {
          name: `Kept ${uniq()}`,
          tag_prefix: 'KPT',
        });
        expect(asset.status, asset.raw).toBe(201);
        const handle = vi.fn(async () => undefined);
        const registry = new JobHandlerRegistry();
        registry.registerTenant('tenant.heartbeat', handle);
        const runner = registry.forRunner('worker')[0]!;
        const worker = new JobWorker(
          {
            boss: {} as never,
            tenancy,
            controlPlane: app.get(ControlPlaneService),
            registry,
            logger: pino({ level: 'silent' }),
          },
          {
            runner: 'worker',
            pollingIntervalSeconds: 1,
            localConcurrency: 1,
            tenantConcurrency: 1,
          },
        );
        const job = () =>
          ({
            id: randomUUID(),
            name: 'tenant.heartbeat',
            data: { tenantId: t.tenantId, bucket: 1 },
            retryCount: 0,
          }) as never;

        const suspended = await operator.post(`/v1/operator/organisations/${t.tenantId}/suspend`, {
          reason: 'beta test',
        });
        expect(suspended.status, suspended.raw).toBe(200);
        expect(suspended.body.status).toBe('suspended');
        // requests: session, sign-in
        expect((await t.admin.get('/v1/auth/me')).status).toBe(403);
        expect((await new Client(app).login(t.adminEmail, t.adminPassword)).status).toBe(403);
        // jobs: skipped, and the scheduler no longer fans out to it
        await worker.run(runner, job());
        expect(handle).not.toHaveBeenCalled();
        expect(
          (await app.get(ControlPlaneService).listActiveTenants()).map((x) => x.tenantId),
        ).not.toContain(t.tenantId);
        // data kept
        const kept = await tenancy.withTenantTx({ tenantId: t.tenantId }, (trx) =>
          trx.category.count({ where: { tag_prefix: 'KPT' } }),
        );
        expect(kept).toBe(1);
        expect([
          (await operator.post(`/v1/operator/organisations/${t.tenantId}/suspend`)).status,
        ]).toEqual([409]);
        // resending to a suspended organisation is refused
        expect(
          (await operator.post(`/v1/operator/organisations/${t.tenantId}/resend-invitation`))
            .status,
        ).toBe(409);

        const reactivated = await operator.post(
          `/v1/operator/organisations/${t.tenantId}/reactivate`,
        );
        expect(reactivated.status, reactivated.raw).toBe(200);
        expect(reactivated.body.status).toBe('active');
        expect((await t.admin.get('/v1/auth/me')).status).toBe(200);
        await worker.run(runner, job());
        expect(handle).toHaveBeenCalledTimes(1);
        expect(
          (await app.get(ControlPlaneService).listActiveTenants()).map((x) => x.tenantId),
        ).toContain(t.tenantId);
        expect(
          (await operator.post(`/v1/operator/organisations/${t.tenantId}/reactivate`)).status,
        ).toBe(409);
      });
      it('answers every credential of a suspended organisation with the same 403 tenant-inactive, whichever way the session began; reactivation lets them in again (B.60)', async () => {
        const slug = `op-inact-${uniq()}`;
        const ownerEmail = `owner-${uniq()}@${slug}.example`;
        const password = `Pw-${uniq()}-inactive-ok`;
        const before = testPorts.mail.sent.length;
        const created = await operator.post('/v1/operator/organisations', {
          name: 'Inactive Org',
          owner_email: ownerEmail,
          slug,
        });
        expect(created.status, created.raw).toBe(201);
        const tenantId = created.body.id as string;
        const mail = testPorts.mail.sent
          .slice(before)
          .find((m) => m.to === ownerEmail && m.template === 'auth.invitation');
        // session 1: the one the invitation's acceptance opens
        const accepted = new Client(app);
        const accept = await accepted.post('/v1/auth/invitations/accept', {
          token: mailToken(mail!),
          password,
          display_name: 'Owner',
          accept_terms: true,
        });
        expect(accept.status, accept.raw).toBe(200);
        accepted.csrf = accept.body.csrf_token;
        // session 2: an ordinary sign-in; 3: the phone
        const signedIn = new Client(app);
        expect((await signedIn.login(ownerEmail, password)).status).toBe(200);
        const phone = await mobileSignIn(app, ownerEmail, password);
        for (const c of [accepted, signedIn, phone.client]) {
          expect((await c.get('/v1/auth/me')).status).toBe(200);
        }
        const key = await accepted.post('/v1/api-keys', {
          name: 'inactive',
          scopes: ['asset:read'],
        });
        expect(key.status, key.raw).toBe(201);
        const withKey = {
          cookie: false as const,
          headers: { authorization: `Bearer ${key.body.secret}` },
        };

        expect((await operator.post(`/v1/operator/organisations/${tenantId}/suspend`)).status).toBe(
          200,
        );
        const inactive = {
          status: 403,
          code: 'tenant-inactive',
          detail: 'This workspace is not active. Contact your administrator.',
        };
        const pick = (r: { status: number; body: { code?: string; detail?: string } }) => ({
          status: r.status,
          code: r.body.code,
          detail: r.body.detail,
        });
        // every session, however it began, and any endpoint: the one answer, never 401
        expect(pick(await accepted.get('/v1/auth/me'))).toEqual(inactive);
        expect(pick(await signedIn.get('/v1/auth/me'))).toEqual(inactive);
        expect(pick(await accepted.get('/v1/assets'))).toEqual(inactive);
        expect(pick(await phone.client.get('/v1/auth/me'))).toEqual(inactive);
        // /me of a browser session carries its CSRF token (what a reloaded page needs to sign out); a phone's does not
        expect((await accepted.get('/v1/auth/me')).body.csrf_token).toBe(accepted.csrf);
        expect((await phone.client.get('/v1/auth/me')).body.csrf_token).toBeUndefined();
        expect((await accepted.get('/v1/assets')).body.csrf_token).toBeUndefined();
        // signing in again (browser and phone) and the phone's refresh
        expect(pick(await new Client(app).login(ownerEmail, password))).toEqual(inactive);
        expect(
          pick(
            await new Client(app).post(
              '/v1/auth/mobile/token',
              refreshGrant(phone.refresh, phone.deviceId),
            ),
          ),
        ).toEqual(inactive);
        // a wrong password still says only that (nothing about the organisation)
        expect((await new Client(app).login(ownerEmail, 'not-the-password-1')).status).toBe(401);
        // Sign out still ends the session (only sign-out: the cookie is cleared, the session revoked), with the
        // CSRF token from /me as a reloaded page has it
        signedIn.csrf = (await signedIn.get('/v1/auth/me')).body.csrf_token;
        const out = await signedIn.post('/v1/auth/logout');
        expect(out.status, out.raw).toBe(204);
        expect(String(out.headers['set-cookie'] ?? '')).toMatch(
          /Max-Age=0|Expires=Thu, 01 Jan 1970/i,
        );
        // an API key of the organisation gets the same 403 as everything else, sign-out included
        expect(pick(await new Client(app).get('/v1/assets', withKey))).toEqual(inactive);
        expect(pick(await new Client(app).post('/v1/auth/logout', undefined, withKey))).toEqual(
          inactive,
        );

        expect(
          (await operator.post(`/v1/operator/organisations/${tenantId}/reactivate`)).status,
        ).toBe(200);
        // the credentials were kept: the sessions and the phone's refresh token work again, except the one signed out
        expect((await accepted.get('/v1/auth/me')).status).toBe(200);
        expect((await signedIn.get('/v1/auth/me')).status).toBe(401);
        const refreshed = await new Client(app).post(
          '/v1/auth/mobile/token',
          refreshGrant(phone.refresh, phone.deviceId),
        );
        expect(refreshed.status, refreshed.raw).toBe(200);
      });
    });

    // ----------------------------------------------------------------------------------- audit log

    describe('the operator audit log', () => {
      it('records every action and every sign-in attempt with operator, organisation, time and IP', async () => {
        const op = await newOperator('audit');
        const c = new OperatorClient(app, '203.0.113.77');
        const started = Date.now();
        expect((await c.login(op, 0, 'not-the-password-1')).status).toBe(401);
        expect((await c.login(op, -1)).status).toBe(200);
        const slug = `op-audit-${uniq()}`;
        const created = await c.post('/v1/operator/organisations', {
          name: 'Audit Org',
          owner_email: `o-${uniq()}@${slug}.example`,
          slug,
        });
        const id = created.body.id as string;
        expect((await c.post(`/v1/operator/organisations/${id}/resend-invitation`)).status).toBe(
          204,
        );
        expect(
          (await c.post(`/v1/operator/organisations/${id}/suspend`, { reason: 'audit test' }))
            .status,
        ).toBe(200);
        expect((await c.post(`/v1/operator/organisations/${id}/suspend`)).status).toBe(409); // refused, still audited
        expect((await c.post(`/v1/operator/organisations/${id}/reactivate`)).status).toBe(200);

        const page = await c.get(`/v1/operator/audit-events?organisation_id=${id}&limit=50`);
        expect(page.status, page.raw).toBe(200);
        const events = (page.body.data as Array<Record<string, unknown>>).slice().reverse();
        expect(events.map((e) => [e.action, e.outcome])).toEqual([
          ['operator.organisation.create', 'succeeded'],
          ['operator.organisation.resend_invitation', 'succeeded'],
          ['operator.organisation.suspend', 'succeeded'],
          ['operator.organisation.suspend', 'failed'],
          ['operator.organisation.reactivate', 'succeeded'],
        ]);
        for (const e of events) {
          expect(e).toMatchObject({
            operator_id: op.id,
            operator_email: op.email,
            organisation_id: id,
            organisation_name: 'Audit Org',
            ip: '203.0.113.77',
          });
          expect(Date.parse(e.at as string)).toBeGreaterThanOrEqual(started - 1000);
        }
        expect(events[2]!.detail).toEqual({ reason: 'audit test' });

        // sign-in attempts, failed and successful, with the email tried
        const { rows } = await ownerSql(
          `select action, outcome, subject, host(ip) as ip from identity.operator_audit
          where subject = $1 and action = 'operator.login' order by at`,
          [op.email],
        );
        expect(rows).toEqual([
          { action: 'operator.login', outcome: 'failed', subject: op.email, ip: '203.0.113.77' },
          { action: 'operator.login', outcome: 'succeeded', subject: op.email, ip: '203.0.113.77' },
        ]);

        // pagination: a cursor walks the whole log without repeats
        const first = await c.get('/v1/operator/audit-events?limit=2');
        expect(first.body.data).toHaveLength(2);
        expect(first.body.page.has_more).toBe(true);
        const next = await c.get(
          `/v1/operator/audit-events?limit=2&cursor=${encodeURIComponent(first.body.page.next_cursor)}`,
        );
        expect(next.status).toBe(200);
        const ids = [...first.body.data, ...next.body.data].map((e: { id: string }) => e.id);
        expect(new Set(ids).size).toBe(4);
        expect((await c.get('/v1/operator/audit-events?cursor=garbage')).status).toBe(400);
      });
    });
  },
);

describe.skipIf(!dbEnabled)(
  `operator console switched off (no OPERATOR_DATABASE_URL; ${mode})`,
  () => {
    let app: NestFastifyApplication;
    beforeAll(async () => {
      ({ app } = await startApp());
    });
    afterAll(async () => {
      await app?.close();
    });

    it('answers 404 on its routes and leaves the tenant API untouched', async () => {
      const c = new OperatorClient(app);
      const res = await c.post('/v1/operator/auth/login', {
        email: 'a@b.example',
        password: 'x',
        code: '123456',
      });
      expect([res.status, res.body.code]).toEqual([404, 'not-found']);
      expect((await c.get('/v1/auth/password-policy')).status).toBe(200);
    });
  },
);
