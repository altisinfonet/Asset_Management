import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { problem } from './http';
import { audit, guard } from './operator-handlers';
import { onMockReset } from './state';

/**
 * Mock of the operator console's Prices page (0.8.0, plan decision 37, ED-88; openapi `getOperatorPrices`,
 * `setOperatorCurrencyPrices`, `setOperatorCountryCurrencies`), mirroring
 * apps/api/src/operator/operator-prices.service.ts: amounts before tax in minor units, the authenticator code again
 * (`422 mfa-invalid-code` otherwise), an increase keeps the existing subscriptions' price for 30 days and answers
 * its notices, a decrease applies at once to the list. MOCK DATA: plan decision 34's INR prices; two of the mock
 * subscriptions are in INR Starter monthly (the notices count them). Mock-only.
 */
type PriceList = components['schemas']['OperatorPriceList'];
type OperatorPrice = components['schemas']['OperatorPrice'];
type Body = Record<string, unknown>;

const KEY = 'at-mock-prices';
const NOTICE_DAYS = 30;
const DAY = 86_400_000;
const EURO = [
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'AD',
  'MC',
  'SM',
  'VA',
];
const SLOTS = [
  ['starter', 'monthly'],
  ['starter', 'yearly'],
  ['pro', 'monthly'],
  ['pro', 'yearly'],
] as const;

interface MockPricesState {
  prices: OperatorPrice[];
  rules: Array<{ country: string; currency: string; updated_at: string; updated_by: string }>;
}

function seed(): MockPricesState {
  const at = new Date(Date.now() - 5 * DAY).toISOString();
  const amounts = { starter: [349900, 3499000], pro: [1099900, 10999000] } as const;
  return {
    prices: SLOTS.map(([plan, interval]) => ({
      plan,
      interval,
      currency: 'INR',
      amount: amounts[plan][interval === 'monthly' ? 0 : 1],
      tax: 'before_tax' as const,
      existing_amount: null,
      existing_from: null,
      notice_sent_at: null,
      updated_at: at,
      updated_by: 'migration 0798',
    })),
    rules: [],
  };
}

let memory: MockPricesState | undefined;

function state(): MockPricesState {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as MockPricesState;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: the seed
  }
  memory = seed();
  return memory;
}

function mutate<T>(change: (s: MockPricesState) => T): T {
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

/** The currencies with at least one price, INR first (the routing page's `priced_currencies` reads them too). */
export function mockPricedCurrencies(): string[] {
  return [...new Set(state().prices.map((p) => p.currency))].sort((a, b) =>
    a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b),
  );
}

function listView(): PriceList {
  const s = state();
  const order = (p: OperatorPrice) =>
    `${p.currency}.${p.plan === 'starter' ? 0 : 1}.${p.interval === 'monthly' ? 0 : 1}`;
  return {
    prices: s.prices.slice().sort((a, b) => order(a).localeCompare(order(b))),
    currencies: mockPricedCurrencies(),
    country_currencies: s.rules.slice().sort((a, b) => a.country.localeCompare(b.country)),
    default_currencies: [
      { currency: 'INR', countries: ['IN'] },
      { currency: 'EUR', countries: [...EURO] },
      { currency: 'GBP', countries: ['GB'] },
      { currency: 'USD', countries: null },
    ],
    fallback_currency: 'INR',
    notice_days: NOTICE_DAYS,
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

/** MOCK DATA: the live subscriptions of each price (the notices of an increase count them). */
const subscriptionsOf = (currency: string, plan: string, interval: string) =>
  currency === 'INR' && plan === 'starter' && interval === 'monthly' ? 2 : 0;

export const operatorPriceHandlers: HttpHandler[] = [
  http.get('/v1/operator/prices', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json(listView());
  }),

  http.put('/v1/operator/prices/:currency', async ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const currency = String(params.currency);
    if (!/^[A-Z]{3}$/.test(currency)) return problem(400, 'bad-request', 'A currency: 3 letters.');
    const body = await readBody(request);
    const prices = body?.prices as Record<string, Record<string, unknown>> | undefined;
    if (!body || !prices || typeof prices !== 'object')
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/prices', code: 'required', message: 'Required.' }],
      });
    if (body.code !== MOCK_OPERATOR.code) {
      audit('operator.billing.prices_updated', 'failed', null, { reason: 'code', currency });
      return problem(422, 'mfa-invalid-code', 'Invalid code', {
        detail: 'The authenticator code is not right.',
      });
    }
    const now = new Date();
    const notices: components['schemas']['OperatorPriceNotice'][] = [];
    const changes: Array<Record<string, unknown>> = [];
    mutate((s) => {
      for (const [plan, interval] of SLOTS) {
        const wanted = prices[plan]?.[interval];
        const at = s.prices.findIndex(
          (p) => p.currency === currency && p.plan === plan && p.interval === interval,
        );
        const current = at >= 0 ? s.prices[at]! : null;
        if (wanted === null || wanted === undefined) {
          if (current) {
            s.prices.splice(at, 1);
            changes.push({ plan, interval, from: current.amount, to: null });
          }
          continue;
        }
        const amount = Number(wanted);
        if (current && current.amount === amount) continue;
        const underNotice =
          current?.existing_from != null && Date.parse(current.existing_from) > now.getTime();
        const inForce = current
          ? underNotice
            ? (current.existing_amount ?? current.amount)
            : current.amount
          : null;
        const increase = inForce !== null && amount > inForce;
        const existingFrom = new Date(now.getTime() + NOTICE_DAYS * DAY).toISOString();
        const next: OperatorPrice = {
          plan,
          interval,
          currency,
          amount,
          tax: 'before_tax',
          existing_amount: increase ? inForce : null,
          existing_from: increase ? existingFrom : null,
          notice_sent_at: increase ? now.toISOString() : null,
          updated_at: now.toISOString(),
          updated_by: MOCK_OPERATOR.email,
        };
        if (current) s.prices[at] = next;
        else s.prices.push(next);
        changes.push({ plan, interval, from: current?.amount ?? null, to: amount });
        if (increase) {
          const n = subscriptionsOf(currency, plan, interval);
          notices.push({
            plan,
            interval,
            currency,
            from: inForce,
            to: amount,
            existing_from: existingFrom,
            subscriptions: n,
            mailed: n,
          });
        }
      }
    });
    if (changes.length > 0) {
      audit('operator.billing.prices_updated', 'succeeded', null, {
        currency,
        tax: 'before_tax',
        changes,
      });
    }
    return HttpResponse.json({ ...listView(), notices });
  }),

  http.put('/v1/operator/country-currencies', async ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const body = await readBody(request);
    if (!body || !Array.isArray(body.rules))
      return problem(400, 'bad-request', 'rules is required');
    const rules = body.rules as Body[];
    const seen = new Set<string>();
    const errors: Array<{ pointer: string; code: string; message: string }> = [];
    rules.forEach((r, i) => {
      const country = String(r.country ?? '');
      if (!/^[A-Z]{2}$/.test(country))
        errors.push({ pointer: `/rules/${i}/country`, code: 'invalid', message: 'Two letters.' });
      else if (seen.has(country))
        errors.push({
          pointer: `/rules/${i}/country`,
          code: 'duplicate',
          message: 'This country is listed twice.',
        });
      seen.add(country);
      if (!/^[A-Z]{3}$/.test(String(r.currency ?? '')))
        errors.push({
          pointer: `/rules/${i}/currency`,
          code: 'invalid',
          message: 'Three letters.',
        });
    });
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const before = state().rules.map(({ country, currency }) => ({ country, currency }));
    mutate((s) => {
      const at = new Date().toISOString();
      s.rules = rules.map((r) => ({
        country: String(r.country),
        currency: String(r.currency),
        updated_at: at,
        updated_by: MOCK_OPERATOR.email,
      }));
    });
    audit('operator.billing.currency_rules_updated', 'succeeded', null, {
      before,
      after: rules.map((r) => ({ country: r.country, currency: r.currency })),
    });
    return HttpResponse.json(listView());
  }),
];
