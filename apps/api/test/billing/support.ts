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
import { awayFromStepEnd, env, freshIp, testPorts, uniq, withClient } from '../auth/support.js';

/**
 * The payment routing of the billing suites (AUDIT B.102). The rules (`identity.payment_route`) are ONE table for the
 * whole deployment and the suites run side by side on one database, so:
 *  - each rule a suite adds names a country of its own, listed here: a rule matches every checkout of its country,
 *    and two suites routing the same country took each other's checkouts (the refund test of payments.e2e and the
 *    Razorpay suite both used XR: the refund's checkout went to Razorpay, 502). Never reuse a code; add a new one;
 *  - rules are added, and a suite's providers retired, under one advisory lock (`withRoutingLock`), which the
 *    payments routing test also holds while it reads, replaces and restores the whole list through the API.
 * ISO 3166 user-assigned codes (XA-XZ), never a real country: real ones route the other suites' checkouts.
 */
export const ROUTING_COUNTRY = {
  /** payments.e2e: the suite's default (BILLING_DEFAULT_COUNTRY) */
  payments: 'XP',
  /** payments.e2e: the routing test (rules replaced through the API) */
  paymentsRouting: 'XQ',
  /** payments.e2e: the routing test's "another country" (no rule may ever name it) */
  paymentsUnrouted: 'XZ',
  /** payments.e2e: a checkout through the routed provider */
  paymentsInUse: 'XU',
  /** payments.e2e: the unused provider that is removed */
  paymentsSpare: 'XV',
  /** payments.e2e: webhooks */
  paymentsWebhooks: 'XW',
  /** payments.e2e: a refund's state follows the provider */
  paymentsRefunds: 'XS',
  /** cashfree.e2e */
  cashfree: 'XC',
  /** payu.e2e */
  payu: 'XY',
  /** razorpay.e2e */
  razorpay: 'XR',
  /** prices.e2e: the paying country (its currency the test currency XTS) */
  pricesPaying: 'XG',
  /** prices.e2e: the choice of provider (BILLING_DEFAULT_COUNTRY) */
  pricesChoosing: 'XH',
  /** payments-review.e2e: the built-in fake's country (no console provider routes it) */
  review: 'XN',
  /** payments-review.e2e: its own console providers (webhooks) */
  reviewRouted: 'XO',
  /** plan-currency.e2e: the payer outside India (its currency the test currency XBC) */
  planCurrencyPaying: 'XJ',
  /** plan-currency.e2e: the server's default country of its console-only app (its provider routed here) */
  planCurrencyDefault: 'XK',
  /** plan-currency.e2e: a country whose own currency (USD) has no price: the INR fallback */
  planCurrencyFallback: 'XL',
  /** payment-location.e2e: the payer outside India (its currency the test currency XBD) */
  locationPaying: 'XM',
  /** public-prices.e2e: the operator's exception (its currency the test currency XBB) */
  publicPricesException: 'XE',
  /** public-prices.e2e: a country whose own currency (USD) has no price (no rule may ever name it) */
  publicPricesUnpriced: 'XF',
  /** paddle.e2e (ED-89): the payer outside India paying Paddle (its currency the test currency XBA) */
  paddle: 'XD',
  /** stripe.e2e (ED-99): the payer outside India paying Stripe (its currency the test currency XDR) */
  stripe: 'XT',
  /** billing-recovery.e2e (AUDIT B.159): the built-in fake's country (no console provider routes it) */
  recovery: 'XI',
} as const;
{
  const codes = Object.values(ROUTING_COUNTRY);
  if (new Set(codes).size !== codes.length)
    throw new Error(`a routing country is used twice: ${codes}`);
}

/** Advisory lock key of the routing table in the e2e suites (any constant no other test uses). */
const ROUTING_LOCK = 8_510_102;

/**
 * Runs `fn` while holding the e2e routing lock (a session advisory lock on its own owner connection): no other suite
 * adds or removes a rule meanwhile. For a test that reads and writes the whole list (GET, PUT, PUT back).
 */
export async function withRoutingLock<T>(fn: () => Promise<T>): Promise<T> {
  return withClient(env.migratorUrl!, async (c) => {
    await c.query('select pg_advisory_lock($1)', [ROUTING_LOCK]);
    try {
      return await fn();
    } finally {
      await c.query('select pg_advisory_unlock($1)', [ROUTING_LOCK]);
    }
  });
}

/** One owner transaction holding the routing lock until it commits. */
async function routingTx(statements: Array<[string, unknown[]]>): Promise<void> {
  await withClient(env.migratorUrl!, async (c) => {
    await c.query('begin');
    try {
      await c.query('select pg_advisory_xact_lock($1)', [ROUTING_LOCK]);
      for (const [sql, params] of statements) await c.query(sql, params);
      await c.query('commit');
    } catch (err) {
      await c.query('rollback');
      throw err;
    }
  });
}

/**
 * Adds a routing rule for `providerId` at the end of the list (once: an identical rule is not added again). Under the
 * routing lock, so two suites adding rules at once never take the same position (the unique `position` failed a
 * suite's beforeAll with payment_route_position_key).
 */
export async function addRoute(
  providerId: string,
  rule: { country: string; currency?: string | null },
): Promise<void> {
  await routingTx([
    [
      `insert into identity.payment_route (id, position, provider_id, currency, country, updated_by)
       select gen_random_uuid(), coalesce((select max(position) from identity.payment_route), 0) + 1, $1, $2, $3, 'test'
        where not exists (select 1 from identity.payment_route where provider_id = $1 and country is not distinct from $3
                            and currency is not distinct from $2)`,
      [providerId, rule.currency ?? null, rule.country],
    ],
  ]);
}

/** Advisory lock key of the operator's country currencies (`identity.billing_currency_rule`) in the e2e suites. */
const CURRENCY_RULES_LOCK = 8_510_113;

/**
 * The country currencies (`identity.billing_currency_rule`) are ONE list for the deployment, like the routing rules,
 * and `PUT /v1/operator/country-currencies` REPLACES it: prices.e2e reads the list and puts it back with its own
 * exception, so a rule another suite added or removed in between was undone (plan-currency's XJ rule lost, AUDIT B.115).
 * Every change of the list in the e2e suites (the API's read and put, a fixture's insert or delete) holds this lock.
 */
export async function withCurrencyRulesLock<T>(fn: () => Promise<T>): Promise<T> {
  return withClient(env.migratorUrl!, async (c) => {
    await c.query('select pg_advisory_lock($1)', [CURRENCY_RULES_LOCK]);
    try {
      return await fn();
    } finally {
      await c.query('select pg_advisory_unlock($1)', [CURRENCY_RULES_LOCK]);
    }
  });
}

/** Sets (`currency`) or removes (`null`) the suite's own country currency rules, under the lock. */
export async function setCurrencyRules(rules: Array<[country: string, currency: string | null]>) {
  await withCurrencyRulesLock(() =>
    withClient(env.migratorUrl!, async (c) => {
      for (const [country, currency] of rules) {
        if (currency === null) {
          await c.query('delete from identity.billing_currency_rule where country = $1', [country]);
        } else {
          await c.query(
            `insert into identity.billing_currency_rule (country, currency, updated_by) values ($1, $2, 'test')
             on conflict (country) do update set currency = excluded.currency`,
            [country, currency],
          );
        }
      }
    }),
  );
}

/**
 * A suite's provider leaves with it: DISABLED FIRST, then its rules deleted (with `remove`, also removed and its
 * secrets erased). The other order left an enabled provider without a rule for a moment, and a table without any rule
 * offers every enabled provider: the other suites' checkouts could go to it.
 */
export async function retireProvider(providerId: string, opts: { remove?: boolean } = {}) {
  await routingTx([
    [
      opts.remove
        ? `update identity.payment_provider set status = 'disabled', secret_ciphertext = null, removed_at = now()
            where id = $1`
        : `update identity.payment_provider set status = 'disabled' where id = $1`,
      [providerId],
    ],
    [`delete from identity.payment_route where provider_id = $1`, [providerId]],
  ]);
}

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
        totpIssuer: 'Axemtra',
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
