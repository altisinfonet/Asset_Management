import { expect, type Page, test } from '@playwright/test';
import { siteConfig } from '../site.config';
import { violations } from './axe';

/**
 * The live prices (0.8.1) against a mocked API: the browser asks `${apiUrl}/v1/public/prices?country=<region of the
 * browser language>` and the pages show the answer in the visitor's currency; when the API is down the build-time
 * rupee prices stay. The mock answers like the API (CORS for the site's origin, the console's ₹3,491).
 */
const LIST = {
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
      prices: {
        starter: { monthly: 3900, yearly: 39000 },
        pro: { monthly: 11900, yearly: 119000 },
      },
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
const CURRENCY_OF: Record<string, string> = { IN: 'INR', DE: 'EUR', FR: 'EUR', US: 'USD' };

/** Mocks the API's price list; returns the countries asked. */
async function mockApi(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route('**/v1/public/prices**', async (route) => {
    const url = new URL(route.request().url());
    const country = url.searchParams.get('country') ?? 'IN';
    asked.push(country);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': new URL(page.url()).origin,
        'cache-control': 'public, max-age=300',
      },
      body: JSON.stringify({ ...LIST, country, currency: CURRENCY_OF[country] ?? 'INR' }),
    });
  });
  return asked;
}

test.describe('India (en-IN)', () => {
  test.use({ locale: 'en-IN', viewport: { width: 1280, height: 900 } });

  test("pricing shows the app's rupee prices + GST, monthly and yearly; axe passes", async ({
    page,
  }) => {
    const asked = await mockApi(page);
    const request = page.waitForRequest('**/v1/public/prices**');
    await page.goto('/pricing/');
    expect((await request).url()).toBe(`${siteConfig.apiUrl}/v1/public/prices?country=IN`);
    await expect(page.getByTestId('price-starter')).toHaveText('₹3,491 a month + GST');
    expect(asked).toEqual(['IN']);
    await expect(page.getByTestId('price-pro')).toHaveText('₹10,999 a month + GST');
    await page.getByRole('button', { name: 'Yearly' }).click();
    await expect(page.getByTestId('price-starter')).toHaveText('₹34,910 a year + GST');
    await expect(page.getByTestId('tax-note')).toContainText('GST (18 %) is added at checkout.');
    await expect(page.getByTestId('currency-switcher')).toHaveValue('INR');
    expect(await violations(page)).toEqual([]);
  });

  test('the switcher shows another currency, without GST, and the choice is kept after a reload', async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto('/pricing/');
    await expect(page.getByTestId('currency-switcher')).toBeEnabled();
    await page.getByTestId('currency-switcher').selectOption('EUR');
    await expect(page.getByTestId('price-starter')).toHaveText('€39 a month');
    await expect(page.getByTestId('tax-note')).toContainText(
      'Prices are before tax; a payment with a card issued outside India has no GST.',
    );
    await page.reload();
    await expect(page.getByTestId('price-starter')).toHaveText('€39 a month');
    // the home page's plans follow the same choice
    await page.goto('/');
    await expect(page.getByTestId('home-price-starter')).toHaveText('€39 a month');
  });

  test('the API is down: the build-time prices stay, nothing is empty, the switcher stays in place', async ({
    page,
  }) => {
    await page.route('**/v1/public/prices**', (route) => route.abort());
    await page.goto('/pricing/');
    await expect(page.getByTestId('price-starter')).toHaveText('₹3,499 a month + GST');
    await expect(page.getByTestId('currency-switcher')).toBeDisabled();
    await expect(page.getByTestId('currency-switcher')).toHaveValue('INR');
    await page.goto('/');
    await expect(page.getByTestId('home-price-starter')).toHaveText('₹3,499 a month + GST');
  });

  test('an error answer (429) keeps the fallback too', async ({ page }) => {
    await page.route('**/v1/public/prices**', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/problem+json',
        headers: { 'access-control-allow-origin': '*', 'retry-after': '60' },
        body: JSON.stringify({ code: 'too-many-requests' }),
      }),
    );
    await page.goto('/pricing/');
    await expect(page.getByTestId('price-starter')).toHaveText('₹3,499 a month + GST');
  });
});

test.describe('Germany (de-DE)', () => {
  test.use({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });

  test('the German page shows euros in German format, without GST; axe passes', async ({
    page,
  }) => {
    const asked = await mockApi(page);
    await page.goto('/de/pricing/');
    await expect(page.getByTestId('price-starter')).toHaveText('39 € pro Monat');
    expect(asked).toEqual(['DE']);
    await expect(page.getByTestId('tax-note')).toContainText('lokale Steuern');
    expect(await violations(page)).toEqual([]);
  });
});

test.describe('United States (en-US)', () => {
  test.use({ locale: 'en-US', viewport: { width: 390, height: 844 } });

  test('dollars on a phone, no horizontal scroll', async ({ page }) => {
    await mockApi(page);
    await page.goto('/pricing/');
    await expect(page.getByTestId('price-starter')).toHaveText('$45 a month');
    await expect(page.getByTestId('home-price-starter')).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
