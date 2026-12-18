import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { problem } from './http';
import { audit, guard } from './operator-handlers';
import { mockPricedCurrencies } from './operator-prices';
import { onMockReset } from './state';

/**
 * Mock of the operator console's payment providers and routing rules (ED-85; openapi `listOperatorPaymentProviders`,
 * `addOperatorPaymentProvider`, `getOperatorPaymentProvider`, `updateOperatorPaymentProvider`,
 * `removeOperatorPaymentProvider`, `testOperatorPaymentProvider`, `enableOperatorPaymentProvider`,
 * `disableOperatorPaymentProvider`, `getOperatorPaymentRouting`, `setOperatorPaymentRouting`), mirroring
 * apps/api/src/operator/operator-payments.service.ts: a provider is added DISABLED, keys need the authenticator code
 * (`422 mfa-invalid-code` otherwise), new keys clear the last test, Enable needs a passing test (`409`), Remove of a
 * provider in use is `409 provider-in-use` with the counts. Every action is written to the operator audit log.
 *
 * MOCK DATA: a live Razorpay provider, enabled and used by Acme's subscription, and a test one, disabled, whose last
 * test failed (its keys are "wrong" until they are changed). Every key is an obvious example (`rzp_live_EXAMPLEonly...`),
 * the secrets exist only as their last 4 characters. ED-89: a Paddle sandbox account (the Merchant of Record outside
 * India), enabled for USD, EUR and GBP, its products prepared. Mock-only.
 */
type PaymentProvider = components['schemas']['PaymentProvider'];
type Kind = PaymentProvider['kind'];
type RoutingRule = components['schemas']['PaymentRoutingRule'];
type Body = Record<string, unknown>;

interface MockProvider extends PaymentProvider {
  /** Mock only: the connection test fails until the keys are changed. */
  broken?: boolean;
}

interface MockPaymentsState {
  providers: MockProvider[];
  rules: Array<{ provider_id: string; currency: string | null; country: string | null }>;
  routingUpdatedAt: string | null;
  routingUpdatedBy: string | null;
}

const KEY = 'at-mock-payment-providers';

/** The seeded providers (the live one is the provider of Acme's subscription in operator-state.ts). */
export const MOCK_PAYMENT_PROVIDERS = {
  live: '0190a6b2-0000-7000-8000-00000000fa01',
  test: '0190a6b2-0000-7000-8000-00000000fa02',
  /** 0.8.0: a second enabled provider (no rule yet: the availability list offers it once a rule names it). */
  cashfree: '0190a6b2-0000-7000-8000-00000000fa12',
  /** ED-89: Paddle, the Merchant of Record outside India (plan-handlers.ts has the same id). */
  paddle: '0190a6b2-0000-7000-8000-00000000fa14',
} as const;

/** ED-89: Paddle Billing's currencies without INR (the API's `kinds[].currencies` of `paddle`). */
const PADDLE_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'AUD',
  'CAD',
  'CHF',
  'HKD',
  'SGD',
  'SEK',
  'ARS',
  'BRL',
  'CLP',
  'CNY',
  'COP',
  'CZK',
  'DKK',
  'HUF',
  'ILS',
  'KRW',
  'MXN',
  'NOK',
  'NZD',
  'PEN',
  'PLN',
  'RUB',
  'THB',
  'TRY',
  'TWD',
  'UAH',
  'VND',
  'ZAR',
  'XBA',
];
const PADDLE_TOKEN = /^(test|live)_[A-Za-z0-9]{10,64}$/;
/** ED-99: Stripe's publishable key (`pk_test_` or `pk_live_`). */
const STRIPE_KEY = /^pk_(test|live)_[A-Za-z0-9]{8,200}$/;
/** ED-99: the currencies of Stripe for customers outside India (the API's STRIPE_CURRENCIES: never INR). */
const STRIPE_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'AUD',
  'CAD',
  'CHF',
  'SGD',
  'AED',
  'JPY',
  'NZD',
  'HKD',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'RON',
  'ZAR',
  'MXN',
  'BRL',
  'MYR',
  'THB',
  'SAR',
  'QAR',
  'ILS',
  'TRY',
  'XDR',
];

const SECRETS: Record<Kind, string[]> = {
  razorpay: ['key_secret', 'webhook_secret'],
  stripe: ['secret_key', 'webhook_secret'],
  cashfree: ['secret_key'],
  payu: ['salt'],
  paddle: ['api_key', 'webhook_secret'],
  fake: [],
};
const KEY_ID_LABEL: Record<Kind, string | null> = {
  razorpay: 'Key id',
  stripe: 'Publishable key',
  cashfree: 'App id',
  payu: 'Merchant key',
  paddle: 'Client-side token',
  fake: null,
};
const AVAILABLE: Kind[] = ['razorpay', 'cashfree', 'payu', 'paddle', 'stripe', 'fake'];
const KINDS: Kind[] = ['razorpay', 'stripe', 'cashfree', 'payu', 'paddle', 'fake'];
/** 0.8.2: the currencies each kind takes for recurring payments (null: any), as the API's `kinds[].currencies`. */
const SUPPORTED: Record<Kind, string[] | null> = {
  razorpay: null,
  stripe: STRIPE_CURRENCIES,
  cashfree: ['INR'],
  payu: ['INR'],
  paddle: PADDLE_CURRENCIES,
  fake: null,
};
const CURRENCY = /^[A-Z]{3}$/;

/** 0.8.2: "Currencies accepted" checked as the API does (`422` at `/settings/currencies/{i}`). */
function currencyErrors(kind: Kind, currencies: unknown) {
  if (currencies === undefined) return [];
  if (!Array.isArray(currencies) || currencies.length === 0)
    return [
      {
        pointer: '/settings/currencies',
        code: 'too_small',
        message: 'Choose at least one currency.',
      },
    ];
  const supported = SUPPORTED[kind];
  return currencies.flatMap((c, i) =>
    typeof c !== 'string' || !CURRENCY.test(c)
      ? [
          {
            pointer: `/settings/currencies/${i}`,
            code: 'invalid',
            message: 'an ISO 4217 code, for example INR',
          },
        ]
      : supported && !supported.includes(c)
        ? [
            {
              pointer: `/settings/currencies/${i}`,
              code: 'currency-unsupported',
              message: `${kind} takes recurring payments in ${supported.join(', ')} only.`,
            },
          ]
        : [],
  );
}
const RAZORPAY_KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/;
const CASHFREE_APP_ID = /^[A-Za-z0-9]{8,64}$/;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const origin = () => globalThis.location?.origin ?? 'https://app.assettracker.example';
const webhookUrl = (id: string) => `${origin()}/v1/billing/webhooks/${id}`;

function seed(): MockPaymentsState {
  const by = MOCK_OPERATOR.email;
  return {
    providers: [
      {
        id: MOCK_PAYMENT_PROVIDERS.live,
        kind: 'razorpay',
        label: 'Razorpay India (live)',
        mode: 'live',
        status: 'enabled',
        key_id: 'rzp_live_EXAMPLEonlyKeyId',
        secrets: [
          { name: 'key_secret', set: true, last4: 'x9Qa' },
          { name: 'webhook_secret', set: true, last4: 'h7Lm' },
        ],
        settings: { method: null, currencies: ['INR'] },
        webhook_url: webhookUrl(MOCK_PAYMENT_PROVIDERS.live),
        last_test: { at: daysAgo(3), ok: true, error: null },
        usage: { subscriptions: 2, mandates: 2, pending_payments: 0 },
        created_at: daysAgo(40),
        created_by: by,
        updated_at: daysAgo(3),
        updated_by: by,
      },
      {
        id: MOCK_PAYMENT_PROVIDERS.test,
        kind: 'razorpay',
        label: 'Razorpay India (test)',
        mode: 'test',
        status: 'disabled',
        key_id: 'rzp_test_EXAMPLEonlyKeyId',
        secrets: [
          { name: 'key_secret', set: true, last4: 'T3st' },
          { name: 'webhook_secret', set: true, last4: 'W8hk' },
        ],
        settings: { method: 'upi', currencies: ['INR'] },
        webhook_url: webhookUrl(MOCK_PAYMENT_PROVIDERS.test),
        last_test: {
          at: daysAgo(1),
          ok: false,
          error:
            'Razorpay refused the keys (401 Unauthorized): check the key id and the key secret.',
        },
        usage: { subscriptions: 0, mandates: 0, pending_payments: 0 },
        created_at: daysAgo(10),
        created_by: by,
        updated_at: daysAgo(1),
        updated_by: by,
        broken: true,
      },
      {
        id: MOCK_PAYMENT_PROVIDERS.cashfree,
        kind: 'cashfree',
        label: 'Cashfree Payments (live)',
        mode: 'live',
        status: 'enabled',
        key_id: 'EXAMPLEonlyCashfreeAppId',
        secrets: [{ name: 'secret_key', set: true, last4: 'cF42' }],
        settings: { method: null, currencies: ['INR'] },
        webhook_url: webhookUrl(MOCK_PAYMENT_PROVIDERS.cashfree),
        last_test: { at: daysAgo(2), ok: true, error: null },
        usage: { subscriptions: 0, mandates: 0, pending_payments: 0 },
        created_at: daysAgo(2),
        created_by: by,
        updated_at: daysAgo(2),
        updated_by: by,
      },
      {
        id: MOCK_PAYMENT_PROVIDERS.paddle,
        kind: 'paddle',
        label: 'Paddle (sandbox)',
        mode: 'test',
        status: 'enabled',
        key_id: 'test_EXAMPLEonlyClientToken',
        secrets: [
          { name: 'api_key', set: true, last4: 'pK7d' },
          { name: 'webhook_secret', set: true, last4: 'nT5s' },
        ],
        settings: {
          method: null,
          currencies: ['USD', 'EUR', 'GBP'],
          tax_category: 'saas',
          product_ids: {
            starter: 'pro_EXAMPLEonly0000000000000001',
            pro: 'pro_EXAMPLEonly0000000000000002',
          },
        },
        webhook_url: webhookUrl(MOCK_PAYMENT_PROVIDERS.paddle),
        last_test: { at: daysAgo(1), ok: true, error: null },
        usage: { subscriptions: 1, mandates: 1, pending_payments: 0 },
        created_at: daysAgo(1),
        created_by: by,
        updated_at: daysAgo(1),
        updated_by: by,
      },
    ],
    rules: [
      { provider_id: MOCK_PAYMENT_PROVIDERS.live, currency: 'INR', country: 'IN' },
      { provider_id: MOCK_PAYMENT_PROVIDERS.test, currency: null, country: null },
    ],
    routingUpdatedAt: daysAgo(3),
    routingUpdatedBy: by,
  };
}

let memory: MockPaymentsState | undefined;

function state(): MockPaymentsState {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as MockPaymentsState;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: the seed
  }
  memory = seed();
  return memory;
}

function mutate<T>(change: (s: MockPaymentsState) => T): T {
  const s = state();
  const result = change(s);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
  } catch {
    // memory only
  }
  return result;
}

onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

/** The provider as the API answers it (no mock-only members). */
function view(p: MockProvider): PaymentProvider {
  const { broken: _broken, ...rest } = p;
  void _broken;
  // a state saved before 0.8.2 has no currencies: INR, as the API answers
  return {
    ...rest,
    settings: { ...rest.settings, currencies: rest.settings.currencies ?? ['INR'] },
  };
}

function routingView() {
  const s = state();
  return {
    rules: s.rules.map((r, i): RoutingRule => {
      const p = s.providers.find((x) => x.id === r.provider_id);
      return {
        position: i + 1,
        provider_id: r.provider_id,
        provider_label: p?.label ?? '',
        provider_status: p?.status ?? 'disabled',
        currency: r.currency,
        country: r.country,
      };
    }),
    updated_at: s.routingUpdatedAt,
    updated_by: s.routingUpdatedBy,
    // 0.7.2: the currencies with prices (the page warns about a rule for another one); 0.8.0: the price list's
    priced_currencies: mockPricedCurrencies(),
  };
}

async function readBody(request: Request): Promise<Body | null> {
  const text = await request.text();
  if (!text) return {};
  try {
    const body = JSON.parse(text) as unknown;
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Body)
      : null;
  } catch {
    return null;
  }
}

const notFound = () =>
  problem(404, 'not-found', 'Not found', { detail: 'No such payment provider.' });
const find = (id: unknown) => state().providers.find((p) => p.id === id);
const last4 = (v: string) => v.slice(-4);

type FieldError = { pointer: string; code: string; message: string };

/** As the API: Razorpay's key id says the mode, a Cashfree TEST app id is test, else what the operator chose. */
function modeOf(kind: Kind, keyId: string | null, chosen: unknown): 'test' | 'live' {
  if (kind === 'razorpay' && keyId) return keyId.startsWith('rzp_live_') ? 'live' : 'test';
  if (kind === 'paddle' && keyId) return keyId.startsWith('live_') ? 'live' : 'test';
  if (kind === 'stripe' && keyId) return keyId.startsWith('pk_live_') ? 'live' : 'test';
  if (kind === 'cashfree' && keyId?.startsWith('TEST')) return 'test';
  return chosen === 'live' ? 'live' : 'test';
}

function credentialErrors(
  kind: Kind,
  keyId: unknown,
  secrets: unknown,
  partial: boolean,
): FieldError[] {
  const errors: FieldError[] = [];
  if (kind === 'razorpay' && keyId !== undefined && keyId !== null) {
    if (typeof keyId !== 'string' || !RAZORPAY_KEY_ID.test(keyId))
      errors.push({ pointer: '/key_id', code: 'invalid', message: 'Not a razorpay key id.' });
  }
  if (kind === 'cashfree' && keyId !== undefined && keyId !== null) {
    if (typeof keyId !== 'string' || !CASHFREE_APP_ID.test(keyId))
      errors.push({ pointer: '/key_id', code: 'invalid', message: 'Not a cashfree app id.' });
  }
  if (kind === 'paddle' && keyId !== undefined && keyId !== null) {
    if (typeof keyId !== 'string' || !PADDLE_TOKEN.test(keyId))
      errors.push({
        pointer: '/key_id',
        code: 'invalid',
        message: 'Not a paddle client-side token.',
      });
  }
  if (kind === 'stripe' && keyId !== undefined && keyId !== null) {
    if (typeof keyId !== 'string' || !STRIPE_KEY.test(keyId))
      errors.push({
        pointer: '/key_id',
        code: 'invalid',
        message: 'Not a stripe publishable key.',
      });
  }
  if (!partial && KEY_ID_LABEL[kind] && !keyId)
    errors.push({ pointer: '/key_id', code: 'required', message: 'Key id is required.' });
  const given = (typeof secrets === 'object' && secrets !== null ? secrets : {}) as Body;
  for (const [name, value] of Object.entries(given)) {
    if (!SECRETS[kind].includes(name))
      errors.push({
        pointer: `/secrets/${name}`,
        code: 'unknown',
        message: `${kind} has no ${name}.`,
      });
    else if (typeof value !== 'string' || value.length < 8)
      errors.push({
        pointer: `/secrets/${name}`,
        code: 'too_small',
        message: 'At least 8 characters.',
      });
  }
  if (!partial) {
    for (const name of SECRETS[kind]) {
      if (!given[name])
        errors.push({
          pointer: `/secrets/${name}`,
          code: 'required',
          message: `${name} is required.`,
        });
    }
  }
  return errors;
}

function wrongCode(code: unknown, action: string, subject: string): Response | null {
  if (code === MOCK_OPERATOR.code) return null;
  audit(action, 'failed', null, { error: 'mfa-invalid-code', subject });
  return problem(422, 'mfa-invalid-code', 'Invalid code', {
    detail: 'The authenticator code is not right.',
  });
}

const METHODS = new Set(['card', 'upi', null]);

export const operatorPaymentProviderHandlers: HttpHandler[] = [
  http.get('/v1/operator/payment-providers', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json({
      data: state().providers.map(view),
      kinds: KINDS.map((kind) => ({
        kind,
        available: AVAILABLE.includes(kind),
        key_id_label: KEY_ID_LABEL[kind],
        secrets: SECRETS[kind],
        currencies: SUPPORTED[kind],
      })),
    });
  }),

  http.post('/v1/operator/payment-providers', async ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const kind = body.kind as Kind;
    if (!KINDS.includes(kind)) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/kind', code: 'enum', message: 'Unknown provider.' }],
      });
    }
    if (!AVAILABLE.includes(kind)) {
      return problem(422, 'provider-not-available', 'Payment provider not available yet', {
        detail: `${kind} is not available yet (phase 2). Razorpay, Cashfree, PayU, Paddle and Stripe can be added now.`,
      });
    }
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const errors = [
      ...credentialErrors(kind, body.key_id, body.secrets, false),
      ...currencyErrors(kind, (body.settings as Body | undefined)?.currencies),
    ];
    if (!label || label.length > 80)
      errors.unshift({ pointer: '/label', code: 'required', message: 'Enter a name.' });
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const refused = wrongCode(body.code, 'operator.billing.provider_added', label);
    if (refused) return refused;
    const keyId = typeof body.key_id === 'string' ? body.key_id : null;
    const secrets = (body.secrets ?? {}) as Record<string, string>;
    const method = (body.settings as Body | undefined)?.method ?? null;
    const id = `0190a6b2-0000-7000-8000-${Date.now().toString(16).slice(-12).padStart(12, '0')}`;
    const now = new Date().toISOString();
    const provider: MockProvider = {
      id,
      kind,
      label,
      mode: modeOf(kind, keyId, body.mode),
      status: 'disabled',
      key_id: keyId,
      secrets: SECRETS[kind].map((name) => ({
        name,
        set: !!secrets[name],
        last4: secrets[name] ? last4(secrets[name]) : null,
      })),
      settings: {
        method: METHODS.has(method as string | null) ? (method as 'card' | 'upi' | null) : null,
        currencies:
          ((body.settings as Body | undefined)?.currencies as string[] | undefined) ??
          (kind === 'paddle' || kind === 'stripe' ? ['USD', 'EUR', 'GBP'] : ['INR']),
        // ED-89: Paddle's tax category; its products are prepared by the first Test connection
        ...(kind === 'paddle'
          ? {
              tax_category:
                ((body.settings as Body | undefined)?.tax_category as
                  | 'saas'
                  | 'standard'
                  | 'digital-goods'
                  | 'software-programming-services'
                  | undefined) ?? 'saas',
              product_ids: null,
            }
          : kind === 'stripe'
            ? // ED-99: Stripe Tax on or off; the products and the account are read by the first Test connection
              {
                stripe_tax: (body.settings as Body | undefined)?.stripe_tax === true,
                product_ids: null,
                account_country: null,
                account_currency: null,
              }
            : {}),
      },
      webhook_url: webhookUrl(id),
      last_test: null,
      usage: { subscriptions: 0, mandates: 0, pending_payments: 0 },
      created_at: now,
      created_by: MOCK_OPERATOR.email,
      updated_at: now,
      updated_by: MOCK_OPERATOR.email,
    };
    mutate((s) => {
      s.providers.push(provider);
    });
    audit('operator.billing.provider_added', 'succeeded', null, {
      provider_id: id,
      kind,
      key_id: keyId,
      secrets_last4: Object.fromEntries(provider.secrets.map((x) => [x.name, x.last4])),
    });
    return HttpResponse.json(view(provider), { status: 201 });
  }),

  http.get('/v1/operator/payment-providers/:id', ({ request, params }) => {
    const denied = guard(request);
    if (denied) return denied;
    const p = find(params.id);
    return p ? HttpResponse.json(view(p)) : notFound();
  }),

  http.patch('/v1/operator/payment-providers/:id', async ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const p = find(params.id);
    if (!p) return notFound();
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const keys = body.key_id !== undefined || body.secrets !== undefined;
    const errors = [
      ...credentialErrors(p.kind, body.key_id, body.secrets, true),
      ...currencyErrors(p.kind, (body.settings as Body | undefined)?.currencies),
    ];
    if (body.label !== undefined && (typeof body.label !== 'string' || !body.label.trim()))
      errors.push({ pointer: '/label', code: 'required', message: 'Enter a name.' });
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const action = keys
      ? 'operator.billing.provider_keys_changed'
      : 'operator.billing.provider_updated';
    if (keys) {
      const refused = wrongCode(body.code, action, p.label);
      if (refused) return refused;
    }
    const before = Object.fromEntries(p.secrets.map((x) => [x.name, x.last4]));
    const updated = mutate((s) => {
      const current = s.providers.find((x) => x.id === p.id)!;
      if (typeof body.label === 'string') current.label = body.label.trim();
      const method = (body.settings as Body | undefined)?.method;
      if (method !== undefined && METHODS.has(method as string | null))
        current.settings = { ...current.settings, method: method as 'card' | 'upi' | null };
      const stripeTax = (body.settings as Body | undefined)?.stripe_tax;
      if (current.kind === 'stripe' && typeof stripeTax === 'boolean')
        current.settings = { ...current.settings, stripe_tax: stripeTax };
      const currencies = (body.settings as Body | undefined)?.currencies;
      if (Array.isArray(currencies))
        current.settings = { ...current.settings, currencies: currencies as string[] };
      if (keys) {
        if (typeof body.key_id === 'string') {
          current.key_id = body.key_id;
          current.mode = modeOf(current.kind, body.key_id, body.mode ?? current.mode);
        }
        const secrets = (body.secrets ?? {}) as Record<string, string>;
        current.secrets = current.secrets.map((x) =>
          secrets[x.name] ? { ...x, set: true, last4: last4(secrets[x.name]!) } : x,
        );
        current.last_test = null;
        current.broken = false;
      }
      current.updated_at = new Date().toISOString();
      current.updated_by = MOCK_OPERATOR.email;
      return current;
    });
    audit(action, 'succeeded', null, {
      provider_id: p.id,
      label: updated.label,
      ...(keys
        ? {
            secrets_last4_before: before,
            secrets_last4_after: Object.fromEntries(updated.secrets.map((x) => [x.name, x.last4])),
          }
        : {}),
    });
    return HttpResponse.json(view(updated));
  }),

  http.delete('/v1/operator/payment-providers/:id', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const p = find(params.id);
    if (!p) return notFound();
    const { subscriptions, mandates, pending_payments } = p.usage;
    if (subscriptions + mandates + pending_payments > 0) {
      audit('operator.billing.provider_removed', 'failed', null, {
        provider_id: p.id,
        error: 'provider-in-use',
      });
      return problem(409, 'provider-in-use', 'Payment provider in use', {
        detail: `${p.label} is still used by ${subscriptions} subscription(s), ${mandates} saved payment method(s) and ${pending_payments} pending payment(s). Disable it instead: it then takes no new checkout, and the renewals already on it continue.`,
        extensions: { subscriptions, mandates, pending_payments },
      });
    }
    mutate((s) => {
      s.providers = s.providers.filter((x) => x.id !== p.id);
      s.rules = s.rules.filter((r) => r.provider_id !== p.id);
    });
    audit('operator.billing.provider_removed', 'succeeded', null, {
      provider_id: p.id,
      label: p.label,
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/operator/payment-providers/:id/test', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const p = find(params.id);
    if (!p) return notFound();
    const ok = !p.broken;
    const updated = mutate((s) => {
      const current = s.providers.find((x) => x.id === p.id)!;
      // ED-89: a passing test of Paddle prepares the products of our plans once
      if (ok && current.kind === 'paddle' && !current.settings.product_ids) {
        current.settings = {
          ...current.settings,
          product_ids: {
            starter: 'pro_EXAMPLEonly0000000000000001',
            pro: 'pro_EXAMPLEonly0000000000000002',
          },
        };
      }
      // ED-99: a passing test of Stripe reads the account and prepares the products once
      if (ok && current.kind === 'stripe' && !current.settings.product_ids) {
        current.settings = {
          ...current.settings,
          product_ids: { starter: 'prod_EXAMPLEonly0001', pro: 'prod_EXAMPLEonly0002' },
          account_country: 'IN',
          account_currency: 'INR',
        };
      }
      current.last_test = {
        at: new Date().toISOString(),
        ok,
        error: ok
          ? null
          : 'Razorpay refused the keys (401 Unauthorized): check the key id and the key secret.',
      };
      return current;
    });
    audit('operator.billing.provider_tested', ok ? 'succeeded' : 'failed', null, {
      provider_id: p.id,
      ...(ok ? {} : { error: updated.last_test?.error }),
    });
    return HttpResponse.json(view(updated));
  }),

  http.post('/v1/operator/payment-providers/:id/enable', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const p = find(params.id);
    if (!p) return notFound();
    if (!p.last_test?.ok) {
      audit('operator.billing.provider_enabled', 'failed', null, {
        provider_id: p.id,
        error: 'conflict',
      });
      return problem(409, 'conflict', 'Conflict', {
        detail: 'Test the connection first: the last test did not pass.',
      });
    }
    const updated = mutate((s) => {
      const current = s.providers.find((x) => x.id === p.id)!;
      current.status = 'enabled';
      return current;
    });
    audit('operator.billing.provider_enabled', 'succeeded', null, { provider_id: p.id });
    return HttpResponse.json(view(updated));
  }),

  http.post('/v1/operator/payment-providers/:id/disable', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const p = find(params.id);
    if (!p) return notFound();
    const updated = mutate((s) => {
      const current = s.providers.find((x) => x.id === p.id)!;
      current.status = 'disabled';
      return current;
    });
    audit('operator.billing.provider_disabled', 'succeeded', null, { provider_id: p.id });
    return HttpResponse.json(view(updated));
  }),

  http.get('/v1/operator/payment-routing', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json(routingView());
  }),

  http.put('/v1/operator/payment-routing', async ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const body = await readBody(request);
    if (body === null || !Array.isArray(body.rules))
      return problem(400, 'bad-request', 'rules is required');
    const rules = body.rules as Body[];
    const errors: FieldError[] = [];
    rules.forEach((r, i) => {
      if (!find(r.provider_id))
        errors.push({
          pointer: `/rules/${i}/provider_id`,
          code: 'unknown',
          message: 'No such payment provider.',
        });
      if (r.currency !== null && r.currency !== undefined && !/^[A-Z]{3}$/.test(String(r.currency)))
        errors.push({
          pointer: `/rules/${i}/currency`,
          code: 'invalid',
          message: 'Three letters.',
        });
      if (r.country !== null && r.country !== undefined && !/^[A-Z]{2}$/.test(String(r.country)))
        errors.push({ pointer: `/rules/${i}/country`, code: 'invalid', message: 'Two letters.' });
    });
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const before = routingView().rules;
    mutate((s) => {
      s.rules = rules.map((r) => ({
        provider_id: String(r.provider_id),
        currency: (r.currency as string | null | undefined) ?? null,
        country: (r.country as string | null | undefined) ?? null,
      }));
      s.routingUpdatedAt = new Date().toISOString();
      s.routingUpdatedBy = MOCK_OPERATOR.email;
    });
    audit('operator.billing.routing_updated', 'succeeded', null, {
      before: before.map(({ provider_id, currency, country }) => ({
        provider_id,
        currency,
        country,
      })),
      after: routingView().rules.map(({ provider_id, currency, country }) => ({
        provider_id,
        currency,
        country,
      })),
    });
    return HttpResponse.json(routingView());
  }),
];
