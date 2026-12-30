import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { appLinks, siteConfig, siteUrl } from '../site.config';
import { violations } from './axe';

/** Every page of the site (one help guide stands for all of them). */
const PAGES = [
  { path: '/', h1: 'Know where every device is.' },
  { path: '/features/', h1: `What ${siteConfig.productName} does` },
  { path: '/pricing/', h1: 'Simple plans by active assets' },
  { path: '/security/', h1: 'Your devices list is safe with us' },
  { path: '/help/', h1: 'Guides' },
  { path: '/help/03-print-and-apply-labels/', h1: 'Print and apply labels' },
  { path: '/contact/', h1: 'Talk to us' },
  { path: '/privacy/', h1: 'Privacy policy' },
  { path: '/terms/', h1: 'Terms of service' },
  { path: '/delete-account/', h1: `Delete your ${siteConfig.productName} account` },
] as const;

// The live prices (0.8.1) are e2e/prices.spec.ts's: here the API is unreachable, so every page shows the build-time
// fallback prices (PRICES_INR) whatever runs on the developer's machine.
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/public/prices**', (route) => route.abort());
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 1280, height: 900 } });
    for (const { path, h1 } of PAGES) {
      test(`${path}: heading, title, canonical, no axe violations`, async ({ page }) => {
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
        await expect(page).toHaveTitle(new RegExp(siteConfig.productName));
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          `${siteUrl}${path}`,
        );
        await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
          'content',
          new RegExp(siteConfig.productName),
        );
        expect(await violations(page)).toEqual([]);
      });
    }
  });
}

test.describe('phone width (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const { path } of PAGES) {
    test(`${path}: no horizontal scroll`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(390);
    });
  }

  test('the menu opens and leads to a page; axe passes with it open', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Menu', { exact: true }).click();
    const menu = page.getByRole('navigation', { name: 'Main (menu)' });
    await expect(menu).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await menu.getByRole('link', { name: 'Pricing' }).click();
    await expect(page).toHaveURL(/\/pricing\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Simple plans by active assets',
    );
  });
});

test('Start free and Sign in go to the app', async ({ page }) => {
  await page.goto('/');
  expect(appLinks.signup).toBe(`${siteConfig.appUrl}/signup`);
  await expect(page.getByTestId('cta-signup')).toHaveAttribute('href', appLinks.signup);
  await expect(page.getByTestId('cta-login')).toHaveAttribute('href', appLinks.login);
  const header = page.getByRole('banner');
  await expect(header.getByRole('link', { name: 'Start free' })).toHaveAttribute(
    'href',
    appLinks.signup,
  );
  await expect(header.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    appLinks.login,
  );
});

test('Contact and Help link to Help and support in the app', async ({ page }) => {
  expect(appLinks.help).toBe(`${siteConfig.appUrl}/help`);
  await page.goto('/contact/');
  await expect(page.getByTestId('contact-app-help')).toHaveAttribute('href', appLinks.help);
  await expect(page.getByRole('link', { name: 'Open Help and support in the app' })).toBeVisible();
  await page.goto('/help/');
  await expect(page.getByTestId('help-app-link')).toHaveAttribute('href', appLinks.help);
});

test('the product name and company come from the settings', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(siteConfig.productName);
  await expect(page.getByTestId('brand')).toHaveText(siteConfig.productName);
  await expect(page.getByTestId('copyright')).toContainText(siteConfig.companyName);
  await expect(page.getByTestId('copyright')).toContainText(String(new Date().getFullYear()));
});

test('theme toggle: Dark and Light are kept after a reload, System follows the OS', async ({
  page,
}) => {
  await page.goto('/');
  const html = page.locator('html');
  await page.locator('[data-theme-option="dark"]').first().click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('[data-theme-option="dark"]').first()).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('[data-theme-option="light"]').first().click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.locator('[data-theme-option="system"]').first().click();
  await expect(html).not.toHaveAttribute('data-theme', /.*/);
});

test('pricing: the fallback prices monthly and yearly before GST, Enterprise by agreement', async ({
  page,
}) => {
  await page.goto('/pricing/');
  await expect(page.getByTestId('price-free')).toContainText('₹0');
  await expect(page.getByTestId('price-starter')).toHaveText('₹3,499 a month + GST');
  await expect(page.getByTestId('price-pro')).toHaveText('₹10,999 a month + GST');
  await expect(page.getByTestId('price-enterprise')).toHaveText('Contact us');
  await page.getByRole('button', { name: 'Yearly' }).click();
  await expect(page.getByTestId('price-starter')).toHaveText('₹34,990 a year + GST');
  await expect(page.getByTestId('price-pro')).toHaveText('₹1,09,990 a year + GST');
  await expect(page.getByTestId('plan-free')).toContainText('Up to 250 active assets');
  await expect(page.getByTestId('plan-starter')).toContainText('Up to 500 active assets');
  await expect(page.getByTestId('plan-pro')).toContainText('Up to 2,500 active assets');
  await expect(page.getByTestId('plan-pro')).toContainText('50 GB of files and photos');
  await expect(
    page.getByTestId('plan-starter').getByRole('link', { name: 'Choose Starter' }),
  ).toHaveAttribute('href', appLinks.signup);
});

test('help: the index lists the guides, a guide shows its screenshots and links to other guides', async ({
  page,
}) => {
  await page.goto('/help/');
  const list = page.getByTestId('guide-list');
  // every customer guide of docs/guides (guide 10, the Expo Go test guide, and guide 32, the sales demo for our own
  // team, are left out)
  const guides = readdirSync(path.resolve(process.cwd(), '../../docs/guides')).filter(
    (f) => /^\d{2}-[a-z0-9-]+\.md$/.test(f) && !f.startsWith('10-') && !f.startsWith('32-'),
  );
  expect(guides.length).toBeGreaterThan(20);
  await expect(list.getByRole('listitem')).toHaveCount(guides.length);
  await list.getByRole('link', { name: /Print and apply labels/ }).click();
  await expect(page).toHaveURL(/\/help\/03-print-and-apply-labels\/$/);
  const body = page.getByTestId('guide-body');
  const image = body.locator('img').first();
  await image.scrollIntoViewIfNeeded();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const guideLink = body.locator('a[href^="/help/01-import-your-spreadsheet/"]').first();
  await expect(guideLink).toBeVisible();
  await expect(body.locator('a[href$=".md"]')).toHaveCount(0);
});

test('legal pages are published: no draft banner, the date, no binding note in English', async ({
  page,
}) => {
  for (const path of ['/privacy/', '/terms/', '/delete-account/']) {
    await page.goto(path);
    await expect(page.getByTestId('draft-banner')).toHaveCount(0);
  }
  for (const [path, date] of [
    ['/privacy/', '30 December 2026'],
    ['/terms/', '29 December 2026'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByTestId('legal-updated')).toContainText(date);
    await expect(page.getByTestId('legal-binding-note')).toHaveCount(0);
  }
});

test('an unknown address is a 404 page with a way home, no axe violations', async ({ page }) => {
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page.getByTestId('not-found')).toHaveText('Page not found');
  await expect(page.getByRole('link', { name: 'Go to the home page' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('security.txt is in the export and served as text (RFC 9116)', async ({ request }) => {
  const response = await request.get('/.well-known/security.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');
  expect(await response.text()).toContain(`Contact: mailto:${siteConfig.securityEmail}`);
});

test('sitemap.xml and robots.txt use the configured domain', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain(`<loc>${siteUrl}/pricing/</loc>`);
  expect(sitemap).toContain(`<loc>${siteUrl}/help/03-print-and-apply-labels/</loc>`);
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain(`Sitemap: ${siteUrl}/sitemap.xml`);
});

test('skip link moves to the main content', async ({ page }) => {
  await page.goto('/pricing/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
});

/** The other languages (0.8.1): their headings, from the translation files. */
const TRANSLATED = ['hi', 'es', 'fr', 'de', 'bn'] as const;
const catalogue = (lang: string) =>
  JSON.parse(
    readFileSync(path.resolve(process.cwd(), `src/i18n/locales/${lang}.json`), 'utf8'),
  ) as {
    home: { title: string };
    pricing: { title: string };
    legal: { bindingNote: string };
  };

test.describe('the site in other languages', () => {
  test.use({ colorScheme: 'light', viewport: { width: 1280, height: 900 } });
  for (const lang of TRANSLATED) {
    test(`/${lang}/: html lang, heading, hreflang, beta notice, no axe violations`, async ({
      page,
    }) => {
      const texts = catalogue(lang);
      for (const [p, h1] of [
        [`/${lang}/`, texts.home.title],
        [`/${lang}/pricing/`, texts.pricing.title],
      ] as const) {
        const response = await page.goto(p);
        expect(response?.status()).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          `${siteUrl}${p}`,
        );
        await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1);
        await expect(page.getByTestId('beta-notice')).toBeVisible();
        expect(await violations(page)).toEqual([]);
      }
      await page.goto(`/${lang}/privacy/`);
      await expect(page.getByTestId('legal-binding-note')).toHaveText(texts.legal.bindingNote);
    });
  }

  test('the language menu switches the same page to another language and back', async ({
    page,
  }) => {
    await page.goto('/pricing/');
    await page.getByTestId('language-menu').locator('summary').click();
    await page.getByTestId('language-menu').getByRole('link', { name: 'Deutsch' }).click();
    await expect(page).toHaveURL(/\/de\/pricing\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.getByTestId('language-links').getByRole('link', { name: 'English' }).click();
    await expect(page).toHaveURL(/\/pricing\/$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('phone width in other languages (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const p of [
    ...TRANSLATED.flatMap((lang) => [`/${lang}/`, `/${lang}/pricing/`, `/${lang}/contact/`]),
    '/de/features/',
    '/fr/privacy/',
  ]) {
    test(`${p}: no horizontal scroll`, async ({ page }) => {
      await page.goto(p);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width).toBeLessThanOrEqual(390);
    });
  }
});
