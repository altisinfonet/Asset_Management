import { describe, expect, it } from 'vitest';
import {
  chosenProvider,
  needsProviderChoice,
  providerIdToSend,
} from '@/components/plan/payment-provider-choice';
import { accountsOfKind } from './payment-providers';
import { defaultCurrencyOf, type PriceList, priceWarnings } from './prices';

const price = (currency: string, plan: 'starter' | 'pro', interval: 'monthly' | 'yearly') => ({
  plan,
  interval,
  currency,
  amount: 100,
  tax: 'before_tax' as const,
  existing_amount: null,
  existing_from: null,
  notice_sent_at: null,
  updated_at: '2026-12-15T00:00:00Z',
  updated_by: 'ops@example.org',
});
const DEFAULTS: PriceList['default_currencies'] = [
  { currency: 'INR', countries: ['IN'] },
  { currency: 'EUR', countries: ['DE', 'FR'] },
  { currency: 'GBP', countries: ['GB'] },
  { currency: 'USD', countries: null },
];
const all = (c: string) =>
  (['starter', 'pro'] as const).flatMap((p) =>
    (['monthly', 'yearly'] as const).map((i) => price(c, p, i)),
  );

describe('the Prices page warnings (ED-88)', () => {
  it('the default currency of a paying country', () => {
    expect(defaultCurrencyOf(DEFAULTS, 'IN')).toBe('INR');
    expect(defaultCurrencyOf(DEFAULTS, 'FR')).toBe('EUR');
    expect(defaultCurrencyOf(DEFAULTS, 'GB')).toBe('GBP');
    expect(defaultCurrencyOf(DEFAULTS, 'JP')).toBe('USD');
  });

  it('a priced currency without a plan or period, and unpriced exceptions and defaults', () => {
    const warnings = priceWarnings({
      prices: [...all('INR'), price('EUR', 'starter', 'monthly')],
      currencies: ['INR', 'EUR'],
      country_currencies: [
        { country: 'CH', currency: 'CHF', updated_at: '2026-12-15T00:00:00Z', updated_by: 'x' },
        { country: 'AT', currency: 'EUR', updated_at: '2026-12-15T00:00:00Z', updated_by: 'x' },
      ],
      default_currencies: DEFAULTS,
      fallback_currency: 'INR',
    });
    expect(warnings).toEqual([
      { kind: 'missing', currency: 'EUR', plan: 'starter', interval: 'yearly' },
      { kind: 'missing', currency: 'EUR', plan: 'pro', interval: 'monthly' },
      { kind: 'missing', currency: 'EUR', plan: 'pro', interval: 'yearly' },
      { kind: 'exception_unpriced', country: 'CH', currency: 'CHF', fallback: 'INR' },
      { kind: 'default_unpriced', currency: 'GBP', fallback: 'INR' },
      { kind: 'default_unpriced', currency: 'USD', fallback: 'INR' },
    ]);
  });

  it('everything priced: nothing to say', () => {
    expect(
      priceWarnings({
        prices: ['INR', 'EUR', 'GBP', 'USD'].flatMap(all),
        currencies: ['INR', 'EUR', 'GBP', 'USD'],
        country_currencies: [],
        default_currencies: DEFAULTS,
        fallback_currency: 'INR',
      }),
    ).toEqual([]);
  });
});

describe('the provider the customer chooses (ED-88)', () => {
  const a = {
    id: 'a',
    kind: 'razorpay' as const,
    label: 'Razorpay',
    methods: ['card' as const],
    phone_required: false,
  };
  const b = {
    id: 'b',
    kind: 'cashfree' as const,
    label: 'Cashfree',
    methods: [],
    phone_required: true,
  };
  const builtin = { ...a, id: null, kind: 'fake' as const };
  it('a choice only with two or more; the first preselected; the id sent only when there was a choice', () => {
    expect(needsProviderChoice([a])).toBe(false);
    expect(needsProviderChoice([a, b])).toBe(true);
    expect(chosenProvider([a, b], undefined)).toBe(a);
    expect(chosenProvider([a, b], 'b')).toBe(b);
    expect(chosenProvider([a, b], 'gone')).toBe(a);
    expect(chosenProvider([], undefined)).toBeUndefined();
    expect(providerIdToSend([a], a)).toBeUndefined();
    expect(providerIdToSend([a, b], b)).toBe('b');
    // the built-in test provider has no id: nothing is sent (the API takes the first)
    expect(providerIdToSend([builtin, b], builtin)).toBeUndefined();
    expect(chosenProvider([builtin, b], 'builtin:fake')).toBe(builtin);
  });
});

describe('Add provider: the accounts already added of a kind (0.8.6)', () => {
  it('lists each account of the kind with its mode and state, in the list order', () => {
    const providers = [
      { kind: 'razorpay' as const, label: 'RP', mode: 'test' as const, status: 'enabled' as const },
      { kind: 'payu' as const, label: 'PayU', mode: 'live' as const, status: 'disabled' as const },
      {
        kind: 'razorpay' as const,
        label: 'RP live',
        mode: 'live' as const,
        status: 'disabled' as const,
      },
    ];
    expect(accountsOfKind(providers, 'razorpay')).toEqual([
      { label: 'RP', mode: 'test', status: 'enabled' },
      { label: 'RP live', mode: 'live', status: 'disabled' },
    ]);
    expect(accountsOfKind(providers, 'cashfree')).toEqual([]);
  });
});
