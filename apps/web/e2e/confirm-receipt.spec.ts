import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The receiver's page of an e-mailed link (V1.1-6, ED-109) against the mock API: public, on a phone.
 * The address holds the link's secret, so no request may carry it on as `Referer`.
 */

test.use({ session: 'none', viewport: { width: 390, height: 844 } });

test('shows both answers on a phone, and sends no referrer with the token', async ({ page }) => {
  // the API's requests (it logs their headers); the chunks the browser asks for before it reads the
  // page's referrer rule go to the web server, which has the address already
  const api: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/v1/')) api.push(`${pathname} ${request.headers().referer ?? ''}`);
  });
  await page.goto('/confirm-receipt/?token=demo-open');
  const received = page.getByRole('button', { name: 'I received it' });
  await expect(received).toBeInViewport();
  await expect(page.getByRole('button', { name: "This isn't right" })).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await settled(page);
  expect(await violations(page)).toEqual([]);

  await received.click();
  await expect(page.getByText('Your confirmation is recorded.')).toBeVisible();
  expect(api.length).toBeGreaterThan(2);
  expect(api.filter((line) => line.includes('token='))).toEqual([]);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
});

test('is right to left for an Arabic organisation', async ({ page }) => {
  await page.goto('/confirm-receipt/?token=demo-open-ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('button', { name: 'استلمته' })).toBeVisible();
  await page.getByRole('button', { name: 'هناك خطأ ما' }).click();
  await expect(page.getByRole('textbox')).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);
});
