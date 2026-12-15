import { describe, expect, it } from 'vitest';
import { loadConfig, siteOrigins } from '../config/env.js';
import { publicPrices } from './public-prices.controller.js';
import type { PriceRow } from './prices.js';

const row = (over: Partial<PriceRow>): PriceRow => ({
  plan_key: 'starter',
  billing_interval: 'monthly',
  currency: 'INR',
  amount: 349_100,
  previous_amount: null,
  existing_from: null,
  notice_at: null,
  updated_at: new Date('2026-12-15T00:00:00Z'),
  updated_by: 'ops@example.org',
  ...over,
});

const inr = [
  row({}),
  row({ billing_interval: 'yearly', amount: 3_499_000 }),
  row({ plan_key: 'pro', amount: 1_099_900 }),
  row({ plan_key: 'pro', billing_interval: 'yearly', amount: 10_999_000 }),
];

describe('the public price list (0.8.1)', () => {
  it('every priced currency, INR first with GST on top, the others with local tax; a missing price is null', () => {
    const out = publicPrices(
      'IN',
      [
        ...inr,
        row({ currency: 'EUR', amount: 3900 }),
        row({ currency: 'EUR', plan_key: 'pro', amount: 9900 }),
      ],
      new Map(),
    );
    expect(out).toEqual({
      country: 'IN',
      currency: 'INR',
      fallback_currency: 'INR',
      currencies: [
        {
          currency: 'INR',
          tax: 'gst',
          prices: {
            starter: { monthly: 349_100, yearly: 3_499_000 },
            pro: { monthly: 1_099_900, yearly: 10_999_000 },
          },
        },
        {
          currency: 'EUR',
          tax: 'local',
          prices: {
            starter: { monthly: 3900, yearly: null },
            pro: { monthly: 9900, yearly: null },
          },
        },
      ],
    });
  });

  it("the country's currency by the checkout's rule: the default, the operator's exception, INR while unpriced", () => {
    const rows = [...inr, row({ currency: 'EUR', amount: 3900 })];
    expect(publicPrices('DE', rows, new Map()).currency).toBe('EUR');
    expect(publicPrices('US', rows, new Map()).currency).toBe('INR'); // USD has no price: INR as at checkout
    expect(publicPrices('CH', rows, new Map([['CH', 'EUR']])).currency).toBe('EUR');
    expect(publicPrices('GB', inr, new Map()).currencies.map((c) => c.currency)).toEqual(['INR']);
  });

  const base = {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none',
    IDENTITY_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/none',
  };

  it('SITE_URL: the origins of a comma list; a bad entry is a configuration error', () => {
    expect(siteOrigins(loadConfig(base))).toEqual(['http://localhost:3005']);
    expect(
      siteOrigins(
        loadConfig({
          ...base,
          SITE_URL:
            'https://assettrack.com/, https://www.assettrack.com/pricing,https://assettrack.com',
        }),
      ),
    ).toEqual(['https://assettrack.com', 'https://www.assettrack.com']);
    expect(() => loadConfig({ ...base, SITE_URL: 'assettrack.com' })).toThrow(/SITE_URL/);
  });
});
