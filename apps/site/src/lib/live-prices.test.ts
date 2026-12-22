import { describe, expect, it, vi } from 'vitest';
import { PRICES_INR } from '@site/config';
import {
  chooseCurrency,
  countryFromLanguages,
  fallbackPrices,
  fetchPublicPrices,
  formatMoney,
  isPublicPrices,
  pricesUrl,
  type PublicPrices,
} from './live-prices';

const LIST: PublicPrices = {
  country: 'DE',
  currency: 'EUR',
  fallback_currency: 'INR',
  currencies: [
    {
      currency: 'INR',
      tax: 'gst',
      prices: {
        starter: { monthly: 349100, yearly: 3491000 },
        pro: { monthly: 1099900, yearly: 10999000 },
      },
    },
    {
      currency: 'EUR',
      tax: 'local',
      prices: { starter: { monthly: 3900, yearly: null }, pro: { monthly: 11900, yearly: null } },
    },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('the live prices of the website (0.8.1)', () => {
  it('the fallback is PRICES_INR in paise, INR with GST', () => {
    const list = fallbackPrices(PRICES_INR);
    expect(list.currency).toBe('INR');
    expect(list.currencies).toEqual([
      {
        currency: 'INR',
        tax: 'gst',
        prices: {
          starter: {
            monthly: PRICES_INR.starter.monthly * 100,
            yearly: PRICES_INR.starter.yearly * 100,
          },
          pro: { monthly: PRICES_INR.pro.monthly * 100, yearly: PRICES_INR.pro.yearly * 100 },
        },
      },
    ]);
    expect(isPublicPrices(list)).toBe(true);
  });

  it("the visitor's country is the region of the browser language", () => {
    expect(countryFromLanguages(['en-IN', 'en'])).toBe('IN');
    expect(countryFromLanguages(['de-DE'])).toBe('DE');
    expect(countryFromLanguages(['en-US'])).toBe('US');
    expect(countryFromLanguages(['de', 'fr-FR'])).toBe('FR'); // the first with a region
    expect(countryFromLanguages(['zh-Hant-TW'])).toBe('TW');
    expect(countryFromLanguages(['es-419'])).toBe(null); // a region, not a country
    expect(countryFromLanguages(['de'])).toBe(null);
    expect(countryFromLanguages([])).toBe(null);
    expect(countryFromLanguages(undefined)).toBe(null);
    expect(countryFromLanguages(['not a tag!'])).toBe(null);
  });

  it('asks the API for the country (none: the server decides)', () => {
    expect(pricesUrl('https://app.example.test/', 'DE')).toBe(
      'https://app.example.test/v1/public/prices?country=DE',
    );
    expect(pricesUrl('https://app.example.test', null)).toBe(
      'https://app.example.test/v1/public/prices',
    );
  });

  it('fetches the price list; an error, a bad answer, a network failure or a timeout give null', async () => {
    const ok = vi.fn(async () => json(LIST));
    expect(await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: ok })).toEqual(LIST);
    expect(ok).toHaveBeenCalledWith(
      'https://api.test/v1/public/prices?country=DE',
      expect.objectContaining({ credentials: 'omit' }),
    );
    const err = vi.fn(async () => json({ code: 'too-many-requests' }, 429));
    expect(await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: err })).toBeNull();
    const bad = vi.fn(async () => json({ currency: 'EUR', currencies: [] }));
    expect(await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: bad })).toBeNull();
    const notJson = vi.fn(async () => new Response('<html>', { status: 200 }));
    expect(await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: notJson })).toBeNull();
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: down })).toBeNull();
    const slow = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    expect(
      await fetchPublicPrices('https://api.test', 'DE', { fetchImpl: slow, timeoutMs: 20 }),
    ).toBeNull();
  });

  it("the currency shown: the visitor's choice while priced, else the country's, else the first", () => {
    expect(chooseCurrency(LIST, null)).toBe('EUR');
    expect(chooseCurrency(LIST, 'INR')).toBe('INR');
    expect(chooseCurrency(LIST, 'USD')).toBe('EUR'); // not priced (any more)
    expect(chooseCurrency({ ...LIST, currency: 'GBP' }, null)).toBe('INR');
  });

  it('formats a price in the page language, no decimals on a whole amount', () => {
    expect(formatMoney(349100, 'INR', 'en')).toBe('₹3,491');
    expect(formatMoney(10999000, 'INR', 'en')).toBe('₹1,09,990');
    expect(formatMoney(3900, 'EUR', 'de')).toBe('39 €');
    expect(formatMoney(1999, 'USD', 'en')).toBe('$19.99');
    expect(formatMoney(3900, 'EUR', 'fr')).toBe('39 €');
    expect(formatMoney(0, 'USD', 'es')).toBe('0 US$');
    expect(formatMoney(3900, 'EUR', 'hi')).toBe('€39');
    // Bengali (0.8.12): Latin digits, never ১,২৩৪
    expect(formatMoney(349900, 'INR', 'bn')).toMatch(/^₹3,499$/);
    expect(formatMoney(1999, 'USD', 'bn')).toMatch(/19\.99/);
    expect(formatMoney(10999000, 'INR', 'bn')).not.toMatch(/[\u09E6-\u09EF]/);
    // Arabic (0.8.2): Western digits, and a currency symbol with letters isolated left to right (not "$US")
    expect(formatMoney(1999, 'USD', 'ar')).toContain('\u2066US$\u2069');
    expect(formatMoney(1999, 'USD', 'ar')).toContain('19.99');
  });
});
