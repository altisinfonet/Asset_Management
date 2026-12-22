import { spawn, type ChildProcess } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { pngOf, startFakeBrandingApi } from '../../../scripts/lib/fake-branding-api.mjs';
import { siteConfig } from '../site.config';
import { violations } from './axe';

/**
 * ED-103: the operator's logo and tab icon (Settings > Branding of the operator console) on the website, through the
 * site's own server and a small stand-in for the API. Each worker has its own pair, so the logo can be changed.
 */
const LOGOS = {
  usual: [240, 160],
  'very wide': [480, 40],
  tall: [60, 160],
} as const;
const HOMES = ['/', '/hi/', '/es/', '/fr/', '/de/', '/ar/', '/bn/'];

let api: Awaited<ReturnType<typeof startFakeBrandingApi>>;
let server: ChildProcess;
let base: string;

test.beforeAll(async () => {
  api = await startFakeBrandingApi();
  server = spawn(
    process.execPath,
    [
      'scripts/serve-static.mjs',
      'out',
      '--port=0',
      '--branding-refresh-ms=100',
      `--csp-report=${process.env.AT_CSP_REPORT_LOG}`,
    ],
    { env: { ...process.env, BRANDING_API_URL: api.url }, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  base = await new Promise<string>((resolve, reject) => {
    server.stdout!.on('data', (text) => {
      const address = /http:\/\/localhost:\d+/.exec(String(text))?.[0];
      if (address) resolve(address);
    });
    server.on('exit', () => reject(new Error('the server did not start')));
  });
});
test.afterAll(async () => {
  server.kill();
  await api.down();
});
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/public/prices**', (route) => route.abort());
});

async function set(
  size: readonly [number, number] | null,
  rgb: [number, number, number] = [200, 40, 40],
) {
  api.state.settings = {
    support_email: 'help@example.test',
    logo: size ? api.image(pngOf(...size, rgb), ...size) : null,
    favicon: size ? api.image(pngOf(96, 96, rgb), 96, 96) : null,
  };
  // until the site's server has read it
  const { logo } = api.state.settings;
  await expect(async () => {
    const css = await (await fetch(`${base}/brand/brand.css`)).text();
    if (logo) expect(css).toContain(brandAddress(logo));
    else expect(css).not.toContain('/brand/');
  }).toPass();
}
const brandAddress = (image: { url: string }) => image.url.replace('/v1/public/images/', '/brand/');
const icons = (page: Page) =>
  page.locator('link[rel~="icon"]').evaluateAll((l) => l.map((e) => e.getAttribute('href')));

/** The logo shows with its proportions and the product's name is written beside it, on the same line. */
async function expectLogoAndName(page: Page, place: 'header' | 'footer', ratio: number) {
  const mark = page.locator(`${place} [data-testid="brand-mark"]`);
  await expect(mark.locator('svg')).toBeHidden();
  const seen = await mark.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.nextSibling!);
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const name = range.getBoundingClientRect();
    const middle = document.elementFromPoint(
      name.left + name.width / 2,
      Math.min(name.top + name.height / 2, innerHeight - 1),
    );
    return {
      logo: box(el.getBoundingClientRect()),
      name: box(name),
      text: el.nextSibling!.textContent,
      onTop: !!middle && el.parentElement!.contains(middle),
      rtl: document.documentElement.dir === 'rtl',
      width: innerWidth,
      barMiddle: (document.querySelector('header')!.getBoundingClientRect().height - 1) / 2,
      background: getComputedStyle(el).backgroundImage,
    };
  });
  expect(seen.background).toContain('/brand/');
  expect(seen.text).toContain(siteConfig.productName);
  const { logo, name } = seen;
  expect((logo.right - logo.left) / (logo.bottom - logo.top)).toBeCloseTo(ratio, 0);
  // the whole name, inside the window, not under anything
  expect(name.right - name.left).toBeGreaterThan(40);
  expect(name.left).toBeGreaterThanOrEqual(0);
  expect(name.right).toBeLessThanOrEqual(seen.width);
  expect(seen.onTop).toBe(true);
  // beside each other: the logo first in the reading direction, the middles on one line
  expect(seen.rtl ? logo.left - name.right : name.left - logo.right).toBeGreaterThan(0);
  expect(Math.abs((logo.top + logo.bottom - name.top - name.bottom) / 2)).toBeLessThan(2);
  if (place === 'header')
    expect(Math.abs((logo.top + logo.bottom) / 2 - seen.barMiddle)).toBeLessThan(2);
}

for (const width of [1280, 360, 320]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });
    for (const [kind, size] of Object.entries(LOGOS)) {
      test(`a ${kind} logo and the name, in every language, header and footer`, async ({
        page,
      }) => {
        await set(size);
        for (const home of HOMES) {
          await page.goto(base + home);
          await expectLogoAndName(page, 'header', size[0] / size[1]);
          const button = await page.getByRole('banner').locator('a[href$="/signup"]').boundingBox();
          expect(button!.x).toBeGreaterThanOrEqual(0);
          expect(button!.x + button!.width).toBeLessThanOrEqual(width);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
            home,
          ).toBeLessThanOrEqual(width);
          await page.locator('footer [data-testid="brand-mark"]').scrollIntoViewIfNeeded();
          await expectLogoAndName(page, 'footer', size[0] / size[1]);
        }
      });
    }
  });
}

test('the name stays next to our own mark on a phone too', async ({ page }) => {
  await set(null);
  await page.setViewportSize({ width: 360, height: 800 });
  for (const home of HOMES) {
    await page.goto(base + home);
    await expect(page.locator('header [data-testid="brand-mark"] svg')).toBeVisible();
    const name = await page.getByTestId('brand').getByText(siteConfig.productName).boundingBox();
    expect(name!.width).toBeGreaterThan(40);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`with a logo, ${colorScheme}: no axe violations, nothing in the console`, async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('console', (m) => {
      // the price list is switched off above
      if (m.type() === 'error' && !m.location().url.includes('/v1/public/prices'))
        problems.push(m.text());
    });
    page.on('pageerror', (e) => problems.push(String(e)));
    await set(LOGOS.usual);
    await page.emulateMedia({ colorScheme });
    await page.goto(`${base}/pricing/`);
    await expect(page.locator('header [data-testid="brand-mark"]')).toHaveCSS('width', '48px');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('the tab icon: one link, the operator’s, on every kind of page and after moving between pages', async ({
  page,
}) => {
  await set(LOGOS.usual);
  const mine = brandAddress(api.state.settings.favicon);
  for (const p of ['/', '/ar/', '/help/03-print-and-apply-labels/', '/no-such-page/']) {
    await page.goto(base + p);
    expect(await icons(page), p).toEqual([mine]);
  }
  await page.goto(`${base}/`);
  await page.getByRole('banner').getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/pricing\/$/);
  await page.getByRole('banner').getByRole('link', { name: 'Security' }).click();
  await expect(page).toHaveURL(/\/security\/$/);
  await page.waitForLoadState('networkidle');
  expect(await icons(page)).toEqual([mine]);
  expect((await page.request.get(base + mine)).headers()['content-type']).toBe('image/png');
});

test('a change shows at the next load; the default comes back; an API that went away changes nothing', async ({
  page,
}) => {
  const mark = page.locator('header [data-testid="brand-mark"]');
  await set(LOGOS.usual);
  await page.goto(`${base}/`);
  const first = brandAddress(api.state.settings.logo);
  await expect(mark).toHaveCSS('background-image', `url("${base}${first}")`);

  await set(LOGOS['very wide'], [20, 120, 20]);
  const second = brandAddress(api.state.settings.logo);
  await page.reload();
  await expect(mark).toHaveCSS('background-image', `url("${base}${second}")`);

  await api.down();
  await page.waitForTimeout(500); // several failed reads
  await page.reload();
  await expect(mark).toHaveCSS('background-image', `url("${base}${second}")`);
  await api.up();

  await set(null);
  await page.reload();
  await expect(mark.locator('svg')).toBeVisible();
  expect(await icons(page)).toEqual(['/brand/icon.svg']);
  expect((await page.request.get(`${base}/brand/icon.svg`)).headers()['content-type']).toBe(
    'image/svg+xml',
  );
});
