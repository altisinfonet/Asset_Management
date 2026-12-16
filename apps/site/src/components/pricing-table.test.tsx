// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appLinks } from '@site/config';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { CURRENCY_STORAGE_KEY, type PublicPrices } from '@/lib/live-prices';
import { fallbackPriceList, pricingTableProps } from '@/lib/plans';
import { CurrencySwitcher, LivePrices, TaxNote } from './live-prices';
import { PricingTable } from './pricing-table';

/** What the API answers: the console's prices (₹3,491 is not the fallback's ₹3,499) and EUR and USD. */
const LIVE: PublicPrices = {
  country: 'IN',
  currency: 'INR',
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
      prices: { starter: { monthly: 3900, yearly: 39000 }, pro: { monthly: 11900, yearly: null } },
    },
    {
      currency: 'USD',
      tax: 'local',
      prices: {
        starter: { monthly: 4500, yearly: 45000 },
        pro: { monthly: 13900, yearly: 139000 },
      },
    },
  ],
};

function page(lang: SiteLanguage = 'en') {
  const tr = getTranslator(lang);
  return render(
    <LivePrices lang={lang} apiUrl="https://api.example.test" fallback={fallbackPriceList()}>
      <CurrencySwitcher label={tr.t('prices.currency')} />
      <PricingTable {...pricingTableProps(tr)} />
      <TaxNote gst={tr.t('pricing.gstNote')} local={tr.t('pricing.taxNoteLocal')} />
    </LivePrices>,
  );
}

/** A fetch that answers the price list for `?country=` with that country's currency. */
function answering(currencyOf: (country: string | null) => string) {
  return vi.fn(async (url: string | URL | Request) => {
    const country = new URL(String(url)).searchParams.get('country');
    return new Response(
      JSON.stringify({ ...LIVE, country: country ?? 'IN', currency: currencyOf(country) }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  });
}

const languages = (tags: string[]) =>
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(tags);

beforeEach(() => {
  window.localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PricingTable', () => {
  it('shows the build-time rupee prices while the API cannot be reached, monthly and yearly, + GST', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetch);
    languages(['en-IN']);
    page();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹3,499 a month + GST');
    expect(screen.getByTestId('price-pro')).toHaveTextContent('₹10,999 a month + GST');
    expect(screen.getByTestId('price-free')).toHaveTextContent('₹0 forever');
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹34,990 a year + GST');
    expect(screen.getByTestId('price-pro')).toHaveTextContent('₹1,09,990 a year + GST');
    expect(screen.getByTestId('price-enterprise')).toHaveTextContent('Contact us');
    expect(screen.getByTestId('currency-switcher')).toBeDisabled();
    expect(screen.getByTestId('tax-note')).toHaveTextContent('GST (18 %) is added at checkout.');
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute(
      'href',
      appLinks.signup,
    );
    expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/contact\/?$/),
    );
  });

  it("swaps to the app's prices once they arrive (the console's ₹3,491, not the fallback's ₹3,499)", async () => {
    const fetch = answering(() => 'INR');
    vi.stubGlobal('fetch', fetch);
    languages(['en-IN', 'en']);
    page();
    // the fallback first, no empty price
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹3,499 a month + GST');
    await waitFor(() =>
      expect(screen.getByTestId('price-starter')).toHaveTextContent('₹3,491 a month + GST'),
    );
    expect(String(fetch.mock.calls[0]![0])).toBe(
      'https://api.example.test/v1/public/prices?country=IN',
    );
    expect(screen.getByTestId('currency-switcher')).toBeEnabled();
    expect(
      [...screen.getByTestId('currency-switcher').querySelectorAll('option')].map((o) => o.value),
    ).toEqual(['INR', 'EUR', 'USD']);
  });

  it("shows the currency the visitor's country pays in, without GST, and the local-tax note", async () => {
    vi.stubGlobal(
      'fetch',
      answering((c) => (c === 'US' ? 'USD' : 'INR')),
    );
    languages(['en-US']);
    page();
    await waitFor(() =>
      expect(screen.getByTestId('price-starter')).toHaveTextContent('$45 a month'),
    );
    expect(screen.getByTestId('price-starter')).not.toHaveTextContent('GST');
    expect(screen.getByTestId('price-free')).toHaveTextContent('$0 forever');
    expect(screen.getByTestId('tax-note')).toHaveTextContent(
      'Prices are before tax; a payment with a card issued outside India has no GST.',
    );
    expect(screen.getByTestId('currency-switcher')).toHaveValue('USD');
  });

  it('the switcher changes the currency and remembers it; a price missing in a currency says so', async () => {
    vi.stubGlobal(
      'fetch',
      answering(() => 'INR'),
    );
    languages(['en-IN']);
    page();
    await waitFor(() => expect(screen.getByTestId('currency-switcher')).toBeEnabled());
    await userEvent.selectOptions(screen.getByTestId('currency-switcher'), 'EUR');
    expect(screen.getByTestId('price-starter')).toHaveTextContent('€39 a month');
    expect(window.localStorage.getItem(CURRENCY_STORAGE_KEY)).toBe('EUR');
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(screen.getByTestId('price-pro')).toHaveTextContent('Not available in this currency');
  });

  it("a remembered currency wins over the country's while it is priced", async () => {
    window.localStorage.setItem(CURRENCY_STORAGE_KEY, 'USD');
    vi.stubGlobal(
      'fetch',
      answering(() => 'INR'),
    );
    languages(['en-IN']);
    page();
    await waitFor(() => expect(screen.getByTestId('currency-switcher')).toHaveValue('USD'));
    expect(screen.getByTestId('price-starter')).toHaveTextContent('$45 a month');
  });

  it('keeps working without browser storage (a private window)', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.stubGlobal(
      'fetch',
      answering(() => 'EUR'),
    );
    languages(['de-DE']);
    page();
    await waitFor(() => expect(screen.getByTestId('currency-switcher')).toHaveValue('EUR'));
    await userEvent.selectOptions(screen.getByTestId('currency-switcher'), 'INR');
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹3,491 a month + GST');
  });
});

describe('PricingTable in another language', () => {
  it('German labels and number format: the fallback in rupees, then euros without GST', async () => {
    vi.stubGlobal(
      'fetch',
      answering((c) => (c === 'DE' ? 'EUR' : 'INR')),
    );
    languages(['de-DE', 'de']);
    page('de');
    const de = getTranslator('de');
    expect(screen.getByRole('button', { name: de.t('pricing.table.monthly') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // German grouping (3.499 ₹, the space a non-breaking one), the fallback in rupees + GST
    expect(screen.getByTestId('price-starter')).toHaveTextContent(/^3\.499\s₹\s/);
    expect(screen.getByTestId('price-starter')).toHaveTextContent('pro Monat + GST');
    await waitFor(() => expect(screen.getByTestId('price-starter')).toHaveTextContent(/^39\s€\s/));
    expect(screen.getByTestId('price-starter')).toHaveTextContent(de.t('pricing.table.perMonth'));
    expect(screen.getByTestId('price-starter')).not.toHaveTextContent('GST');
    expect(screen.getByTestId('tax-note')).toHaveTextContent(de.t('pricing.taxNoteLocal'));
    expect(screen.getByRole('link', { name: de.t('common.contactUs') })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/de\/contact\/?$/),
    );
  });
});
