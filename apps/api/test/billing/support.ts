import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PasswordService } from '../../src/auth/index.js';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import {
  createOperatorAccount,
  type IssuedOperatorCredentials,
  OPERATOR_COOKIE,
} from '../../src/operator/index.js';
import { observe } from '../support/contract-observer.js';
import { awayFromStepEnd, env, freshIp, testPorts, uniq } from '../auth/support.js';

export interface Resp {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Record<string, string | string[] | number | undefined>;
  raw: string;
}

/** A browser of the operator console (ED-58): the operator cookie and its own CSRF token only. */
export class OperatorClient {
  cookie: string | undefined;
  csrf: string | undefined;
  constructor(
    readonly app: NestFastifyApplication,
    readonly ip: string = freshIp(),
  ) {}

  async request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body?: unknown,
  ): Promise<Resp> {
    const headers: Record<string, string> = { 'x-forwarded-for': this.ip };
    if (this.cookie) headers.cookie = this.cookie;
    if (method !== 'GET' && this.csrf) headers['x-csrf-token'] = this.csrf;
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
      if (name === OPERATOR_COOKIE) this.cookie = `${name}=${rest.join('=')}`;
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
  post = (url: string, body?: unknown) => this.request('POST', url, body);
  put = (url: string, body: unknown) => this.request('PUT', url, body);
  patch = (url: string, body: unknown) => this.request('PATCH', url, body);
  del = (url: string) => this.request('DELETE', url);
}

/** The operator's authenticator code offset steps from now (each code is accepted once, in increasing steps). */
export function operatorCode(creds: IssuedOperatorCredentials, offset = 0): string {
  return hotp(base32Decode(creds.totpSecret), totpStep(Date.now()) + offset);
}

/** A new operator account (as the CLI makes it) signed in on a fresh operator client. */
export async function signedInOperator(app: NestFastifyApplication, label = 'billing') {
  const creds: IssuedOperatorCredentials = await withOwnerClient(env.migratorUrl!, (c) =>
    createOperatorAccount(
      c,
      {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Asset Tracker',
      },
      { email: `${label}-${uniq()}@operators.example`, displayName: `Operator ${label}` },
    ),
  );
  const op = new OperatorClient(app);
  await awayFromStepEnd();
  const res = await op.post('/v1/operator/auth/login', {
    email: creds.email,
    password: creds.password,
    // one step back, so that the steps now and next are left for the actions that ask for the code again (ED-82, ED-85)
    code: hotp(base32Decode(creds.totpSecret), totpStep(Date.now()) - 1),
  });
  if (res.status !== 200) throw new Error(`operator sign-in failed: ${res.status} ${res.raw}`);
  op.csrf = res.body.csrf_token;
  return { op, creds };
}
