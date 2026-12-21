import pg from 'pg';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import type { IssuedOperatorCredentials } from '../../src/operator/index.js';
import { awayFromStepEnd, env, withClient } from '../auth/support.js';
import type { OperatorClient } from '../billing/support.js';
import { observe } from '../support/contract-observer.js';

export const owner = (sql: string, params: unknown[] = []) =>
  withClient(env.migratorUrl!, async (c) => (await c.query(sql, params)).rows);

export const reset = () =>
  owner(`update identity.service_setting
            set active = false, settings = '{}', secret_ciphertext = null, secret_hints = '{}', draft_settings = null,
                draft_secret_ciphertext = null, draft_secret_hints = '{}', draft_tested_at = null,
                draft_test_ok = null, draft_test_error = null, draft_test_steps = null,
                updated_by = null, version = version + 1`);

/** The settings are one set of rows for the whole database: the files that change them take turns. */
const LOCK = 1020102;
export const WAIT_FOR_THE_OTHER_MS = 300_000;
export async function alone(): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: env.migratorUrl! });
  await client.connect();
  await client.query('select pg_advisory_lock($1)', [LOCK]);
  return () => client.end();
}

/** The Settings page of a signed-in operator. */
export class SettingsPage {
  constructor(
    readonly op: OperatorClient,
    private readonly creds: IssuedOperatorCredentials,
  ) {}

  /** This operator's newest audit entries: other test files write to the same log at the same time. */
  audit() {
    return this.op.get(`/v1/operator/audit-events?operator_id=${this.creds.id}&limit=50`);
  }

  /** A code that works: each is accepted once, so the last one used is forgotten first. */
  async code(): Promise<string> {
    await awayFromStepEnd();
    await owner(
      'update identity.operator_account set totp_last_used_step = null where lower(email) = lower($1)',
      [this.creds.email],
    );
    return hotp(base32Decode(this.creds.totpSecret), totpStep(Date.now()));
  }

  async send(
    method: 'POST' | 'PUT',
    path: string,
    body: object | undefined,
    ifMatch: string | null,
  ) {
    const url = `/v1/operator/settings/${path}`;
    const res = await this.op.app.inject({
      method,
      url,
      headers: {
        'x-forwarded-for': this.op.ip,
        cookie: this.op.cookie!,
        'x-csrf-token': this.op.csrf!,
        ...(ifMatch ? { 'if-match': ifMatch } : {}),
      },
      ...(body ? { payload: body } : {}),
    });
    observe(method, url, res.statusCode);
    return { status: res.statusCode, body: res.json(), raw: res.body };
  }

  get = (tab: string) => this.op.get(`/v1/operator/settings/${tab}`);
  etag = async (tab: string) => String((await this.get(tab)).headers.etag);

  /** As the screen does it: read the tab, then change it with a fresh code. */
  async change(method: 'POST' | 'PUT', path: string, body: object = {}) {
    const etag = await this.etag(path.split('/')[0]!);
    return this.send(method, path, { ...body, code: await this.code() }, etag);
  }

  /** Tests the draft of a tab: no code. */
  test = async (tab: 'email' | 'storage') =>
    this.send('POST', `${tab}/test`, undefined, await this.etag(tab));
}
