import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { docsConfig } from '../docs.config';
import { violations } from './axe';

/** The pages the smoke suite opens: one of each kind. */
const PAGES = [
  { name: 'home', path: '/', h1: `${docsConfig.productName} documentation` },
  { name: 'guides', path: '/guides/', h1: 'User guides' },
  { name: 'guide', path: '/guides/03-print-and-apply-labels/', h1: 'Print and apply labels' },
  { name: 'developer', path: '/developers/pagination/', h1: 'Pagination' },
  { name: 'operations', path: '/api/operations/', h1: 'All operations' },
  { name: 'changelog', path: '/changelog/', h1: "What's new" },
  { name: 'api', path: '/api/', h1: 'API reference' },
] as const;

const SHOTS = process.env.DOCS_SCREENSHOTS;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

/** Waits until Redoc has rendered the reference (its menu and the first operation). */
async function waitForReference(page: Page) {
  await expect(page.getByTestId('api-reference')).toHaveAttribute('data-state', 'ready', {
    timeout: 150_000,
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 375] as const) {
    test.describe(`${scheme}, ${width} px`, () => {
      test.use({ colorScheme: scheme, viewport: { width, height: width === 375 ? 812 : 900 } });
      for (const { name, path: url, h1 } of PAGES) {
        test(`${url}: heading, title, canonical, no horizontal scroll, no axe violations`, async ({
          page,
        }) => {
          // Redoc renders all 300+ operations, and axe then checks that whole page: slow on a busy machine
          if (name === 'api') test.setTimeout(300_000);
          const response = await page.goto(url);
          expect(response?.status()).toBe(200);
          await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(h1);
          await expect(page).toHaveTitle(new RegExp(docsConfig.productName));
          await expect(page.locator('html')).toHaveAttribute('lang', 'en');
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
            'href',
            `${docsConfig.docsUrl}${url}`,
          );
          await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
            'content',
            new RegExp(docsConfig.productName),
          );
          if (name === 'api') await waitForReference(page);
          const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(scroll).toBeLessThanOrEqual(width);
          expect(await violations(page)).toEqual([]);
          await shot(page, `${name}-${scheme}-${width}`);
        });
      }
    });
  }
}

/**
 * Presses a search shortcut until the dialog is open: right after `goto` the page may not be hydrated yet (the key
 * listener is not attached), which made these tests fail now and then when the machine was busy.
 */
async function openSearch(page: Page, key: string): Promise<void> {
  const dialog = page.getByTestId('search-dialog');
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press(key);
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

test.describe('search', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('opens with /, finds a guide and a developer page, and leads to it', async ({ page }) => {
    await page.goto('/');
    await openSearch(page, '/');
    await page.getByTestId('search-input').fill('idempotency');
    const results = page.getByTestId('search-results');
    await expect(results.getByRole('link', { name: /Idempotency-Key/ }).first()).toBeVisible({
      timeout: 15_000,
    });
    expect(await violations(page)).toEqual([]);
    await shot(page, 'search-light-1280');
    await results
      .getByRole('link', { name: /Idempotency-Key/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/developers\/idempotency\//);
  });

  test('opens with Ctrl K and finds a guide; Escape closes it', async ({ page }) => {
    await page.goto('/guides/');
    await openSearch(page, 'Control+k');
    await page.getByTestId('search-input').fill('label sheet');
    await expect(
      page
        .getByTestId('search-results')
        .getByRole('link', { name: /Print and apply labels/ })
        .first(),
    ).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('search-dialog')).toBeHidden();
  });

  test.describe('dark, phone', () => {
    test.use({ colorScheme: 'dark', viewport: { width: 375, height: 812 } });
    test('the dialog fits a phone and passes axe', async ({ page }) => {
      await page.goto('/');
      await page.getByTestId('search-button').click();
      await page.getByTestId('search-input').fill('stocktake');
      await expect(page.getByTestId('search-results').getByRole('link').first()).toBeVisible({
        timeout: 15_000,
      });
      expect(await violations(page)).toEqual([]);
      await shot(page, 'search-dark-375');
    });
  });
});

test.describe('pages', () => {
  test('a guide has the sidebar, "On this page", anchors, previous and next', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/guides/03-print-and-apply-labels/');
    const sidebar = page.getByRole('navigation', { name: 'Pages in this section', exact: true });
    await expect(sidebar.getByRole('link', { name: 'Print and apply labels' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible();
    const anchor = page.locator('.heading-anchor').first();
    await expect(anchor).toHaveAttribute('href', /^#/);
    const pager = page.getByRole('navigation', { name: 'Previous and next page' });
    await expect(pager.getByRole('link')).toHaveCount(2);
  });

  test('a code block has a copy button that copies', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'clipboard permissions');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/developers/pagination/');
    const button = page.locator('.copy-button').first();
    await button.click();
    await expect(button).toHaveText('Copied');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.length).toBeGreaterThan(10);
  });

  test('the theme toggle switches to dark and is remembered', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.locator('[data-theme-option="dark"]').first().click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.goto('/guides/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('the API reference lists operations, shows a curl sample and has no Try it', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/api/');
    await waitForReference(page);
    await expect(page.getByText('curl', { exact: false }).first()).toBeAttached();
    await expect(page.getByRole('button', { name: /try it/i })).toHaveCount(0);
    await expect(page.getByTestId('try-it-note')).toBeVisible();
  });

  test('Arabic pages are right to left, with translated menus and the English-only note', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/ar/guides/03-print-and-apply-labels/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.getByTestId('english-only')).toBeVisible();
    await expect(page.getByTestId('doc-body')).toHaveAttribute('lang', 'en');
    expect(await violations(page)).toEqual([]);
    await shot(page, 'guide-ar-1280');
  });

  test('the Postman collection and the contract download', async ({ request }) => {
    const postman = await request.get('/downloads/asset-tracker.postman_collection.json');
    expect(postman.status()).toBe(200);
    expect(JSON.stringify(await postman.json())).not.toContain('/v1/operator/');
    const spec = await request.get('/downloads/openapi.json');
    expect((await spec.json()).openapi).toBe('3.1.0');
  });

  test('sitemap, robots and the 404 page', async ({ page, request }) => {
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).toContain(`${docsConfig.docsUrl}/guides/03-print-and-apply-labels/`);
    expect(sitemap).toContain(`${docsConfig.docsUrl}/de/guides/`);
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toContain(`Sitemap: ${docsConfig.docsUrl}/sitemap.xml`);
    const response = await page.goto('/no-such-page/');
    expect(response?.status()).toBe(404);
    await expect(page.getByTestId('not-found')).toHaveText('Page not found');
    expect(await violations(page)).toEqual([]);
  });
});
