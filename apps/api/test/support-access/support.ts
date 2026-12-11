import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PasswordService, SUPPORT_COOKIE } from '../../src/auth/index.js';
import { base32Decode, hotp, TOTP_STEP_SECONDS, totpStep } from '../../src/auth/totp.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import {
  createOperatorAccount,
  type IssuedOperatorCredentials,
  OPERATOR_COOKIE,
} from '../../src/operator/index.js';
import { Client, env, freshIp, type Resp, testPorts, uniq } from '../auth/support.js';
import { observe } from '../support/contract-observer.js';

/**
 * Helpers of the support console suites (M6-TOPS-04, ED-82): an operator's browser (the operator cookie and its
 * CSRF token), a fresh operator per support session (each start asks for the authenticator code again, and a code's
 * time step is accepted once), and the support browser (the support cookie and the CSRF token of `/v1/auth/me`).
 */

const totpAt = (secret: string, offsetSteps = 0) =>
  hotp(base32Decode(secret), totpStep(Date.now()) + offsetSteps);

/**
 * Waits for the next time step when the current one ends within 3 seconds: the previous step's code is accepted
 * only while the current step lasts, and a slow CI request crossing the boundary would see it two steps old.
 */
async function awayFromStepEnd(): Promise<void> {
  const stepMs = TOTP_STEP_SECONDS * 1000;
  const left = stepMs - (Date.now() % stepMs);
  if (left < 3000) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

export class OperatorBrowser {
  cookie: string | undefined;
  csrf: string | undefined;
  /** The support cookie the last start set (`__Host-at_support=...`), cleared by an end. */
  supportCookie: string | undefined;
  constructor(
    readonly app: NestFastifyApplication,
    readonly op: IssuedOperatorCredentials,
    readonly ip: string = freshIp(),
  ) {}

  async request(method: 'GET' | 'POST', url: string, body?: unknown, csrf = true): Promise<Resp> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.ip };
    if (this.cookie) headers.cookie = this.cookie;
    if (method !== 'GET' && csrf && this.csrf) headers['x-csrf-token'] = this.csrf;
    const res = await this.app.inject({
      method,
      url,
      headers,
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    observe(method, url, res.statusCode);
    const set = res.headers['set-cookie'];
    for (const line of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair] = line.split(';');
      const [name, ...rest] = pair!.split('=');
      const value = rest.join('=');
      const gone = /Max-Age=0/i.test(line) || value === '';
      if (name === OPERATOR_COOKIE) this.cookie = gone ? undefined : `${name}=${value}`;
      if (name === SUPPORT_COOKIE) this.supportCookie = gone ? undefined : `${name}=${value}`;
    }
    let parsed: unknown;
    try {
      parsed = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      parsed = undefined;
    }
    return { status: res.statusCode, body: parsed, headers: res.headers, raw: res.body };
  }

  get = (url: string) => this.request('GET', url);
  post = (url: string, body?: unknown, csrf = true) => this.request('POST', url, body, csrf);

  /** Signs in with the code of the PREVIOUS time step, so the current one is free for a session start. */
  async login(): Promise<void> {
    await awayFromStepEnd();
    const res = await this.post('/v1/operator/auth/login', {
      email: this.op.email,
      password: this.op.password,
      code: totpAt(this.op.totpSecret, -1),
    });
    if (res.status !== 200) throw new Error(`operator login failed: ${res.status} ${res.raw}`);
    this.csrf = res.body.csrf_token;
  }

  /** `POST /v1/operator/organisations/{id}/support-sessions` with the current code (or a given one). */
  start(tenantId: string, reason = 'HD-2291: labels print blank', code?: string): Promise<Resp> {
    return this.post(`/v1/operator/organisations/${tenantId}/support-sessions`, {
      code: code ?? totpAt(this.op.totpSecret, 0),
      reason,
    });
  }
}

/** A new operator account (the CLI's code path, over the owner connection), signed in to the console. */
export async function newOperatorBrowser(
  app: NestFastifyApplication,
  label = 'support',
): Promise<OperatorBrowser> {
  const op = await withOwnerClient(env.migratorUrl!, (c) =>
    createOperatorAccount(
      c,
      {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Asset Tracker',
      },
      { email: `${label}-${uniq()}@operators.example`, displayName: `Operator ${label} ${uniq()}` },
    ),
  );
  const browser = new OperatorBrowser(app, op);
  await browser.login();
  return browser;
}

/** The browser of a started support session: the support cookie only, and the CSRF token from `/v1/auth/me`. */
export async function supportBrowser(app: NestFastifyApplication, cookie: string): Promise<Client> {
  const client = new Client(app);
  client.cookie = cookie;
  const me = await client.get('/v1/auth/me');
  if (me.status !== 200) throw new Error(`support /auth/me failed: ${me.status} ${me.raw}`);
  client.csrf = me.body.csrf_token;
  return client;
}

/** A fresh operator starts a session in the organisation; returns the operator, the answer and the browser. */
export async function startSupportSession(
  app: NestFastifyApplication,
  tenantId: string,
  reason?: string,
): Promise<{ operator: OperatorBrowser; session: Resp; browser: Client }> {
  const operator = await newOperatorBrowser(app);
  const session = await operator.start(tenantId, reason);
  if (session.status !== 201 || !operator.supportCookie) {
    throw new Error(`support session not started: ${session.status} ${session.raw}`);
  }
  return { operator, session, browser: await supportBrowser(app, operator.supportCookie) };
}

/** Grants support access as the organisation's Administrator. */
export async function grantSupport(
  admin: Client,
  body: {
    duration?: '1h' | '24h' | '7d';
    level?: 'read_only' | 'allow_changes';
    note?: string;
  } = {},
): Promise<Resp> {
  const res = await admin.post('/v1/settings/support-access', body);
  if (res.status !== 201) throw new Error(`grant failed: ${res.status} ${res.raw}`);
  return res;
}
