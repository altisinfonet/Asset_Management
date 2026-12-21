import path from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The operator console's Settings (ED-101): a mail account is saved, tested and switched on; the logo, the tab icon
 * and the support address reach the pages customers see, and so does the console; 360 px, light and dark,
 * axe. With `OPERATOR_SETTINGS_SHOTS=<dir>` it also saves screenshots.
 */
test.use({ session: 'none' });

const SHOTS = process.env.OPERATOR_SETTINGS_SHOTS;
const TABS = ['Email', 'Branding', 'General'] as const;

async function open(page: Page, tab: (typeof TABS)[number]) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  await page.goto(`/operator/settings?tab=${tab.toLowerCase()}`);
  await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
  await settled(page);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await settled(page);
  // from the top, without the messages of the steps before: a full page would show both over its middle
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const message of await page.getByRole('button', { name: 'Dismiss' }).all())
    await message.click({ timeout: 1000 }).catch(() => undefined);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

async function confirm(page: Page, button: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Authenticator code').fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toHaveCount(0);
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** A PNG with a white disc on blue: easy to see on light and on dark. */
function png(width: number, height: number): Buffer {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inDisc = Math.hypot(x - height / 2, y - height / 2) < height / 3;
      const bar = x > height && Math.abs(y - height / 2) < height / 8 && x < width - height / 4;
      rows.set(inDisc || bar ? [255, 255, 255] : [32, 84, 147], y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function upload(page: Page, kind: 'logo' | 'favicon', bytes: Buffer) {
  await page
    .getByTestId(`branding-${kind}-file`)
    .setInputFiles({ name: `${kind}.png`, mimeType: 'image/png', buffer: bytes });
  await page.getByRole('button', { name: 'Use this image' }).click();
  await confirm(page, 'Use this image');
  const name = kind === 'logo' ? 'Logo' : 'Browser tab icon';
  await expect(page.getByRole('img', { name: `Preview: ${name}` }).first()).toHaveAttribute(
    'src',
    /^\/v1\/public\/images\//,
  );
}

async function saveAccount(page: Page) {
  await page.getByLabel('Server (SMTP host)').fill('smtp.acme.example');
  await page.getByLabel(/^User name/).fill('assets@acme.example');
  // made up for each run
  await page.getByLabel(/^Password/).fill(crypto.randomUUID());
  await page.getByLabel('Sender name').fill('Acme Assets');
  await page.getByLabel('Sender address').fill('assets@acme.example');
  await page.getByRole('button', { name: 'Save account' }).click();
  await confirm(page, 'Save account');
  await expect(page.getByText('Saved, not tested yet')).toBeVisible();
}

test('email: save, test, switch on, and back to the server', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'Email');
  await saveAccount(page);
  await expect(page.getByRole('button', { name: 'Switch on' })).toBeDisabled();
  await page.getByRole('button', { name: 'Send a test email' }).click();
  await expect(page.getByText(/^Test passed/)).toBeVisible();
  await shot(page, 'email-desktop');
  await page.getByRole('button', { name: 'Switch on' }).click();
  await confirm(page, 'Switch on');
  await expect(page.getByText(/^Email goes through smtp\.acme\.example:587/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: "Use the server's settings" }).click();
  await confirm(page, "Use the server's settings");
  await expect(page.getByText("The server's own mail settings")).toBeVisible();
});

test('branding and support address: customers see them, and so does the console', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'Branding');
  await upload(page, 'logo', png(360, 100));
  await upload(page, 'favicon', png(96, 96));
  await shot(page, 'branding-desktop');
  // the console's own tab shows it at once, and after a reload
  const tabIcon = page.locator('head link[rel="icon"]');
  await expect(tabIcon).toHaveAttribute('href', /^\/v1\/public\/images\/[0-9a-f]{64}\.png$/);
  // and an iPhone would take it for its home screen
  await expect(page.locator('head link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    /^\/v1\/public\/images\/[0-9a-f]{64}\.png$/,
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Use the default: Browser tab icon' }),
  ).toBeVisible();
  await expect(tabIcon).toHaveAttribute('data-service-favicon', '');

  await page.getByRole('tab', { name: 'General' }).click();
  await expect(page).toHaveURL(/tab=general/);
  await page.getByLabel(/^Support address/).fill('help@acme.example');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await confirm(page, 'Save settings');

  await page.goto('/login');
  const logo = page.getByTestId('service-logo');
  await expect(logo).toBeVisible();
  // the picture itself arrived, not only its element
  expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(360);
  await expect(page.locator('head link[rel="icon"]')).toHaveAttribute(
    'href',
    /^\/v1\/public\/images\/[0-9a-f]{64}\.png$/,
  );
  // the framework may put its own icons back after ours (it does on a reload); the browser takes the last one added, so
  // ours is added anew (AUDIT B.141). Added by hand here: when the framework does it depends on the timing.
  await page.evaluate(() => {
    const late = document.createElement('link');
    late.rel = 'icon';
    late.href = '/icon.svg';
    document.head.append(late);
  });
  await expect(page.locator('head link[rel$="icon"]').last()).toHaveAttribute(
    'data-service-favicon',
    '',
  );
  // a wide logo never takes the place of the product's name (founder 2026-12-21)
  await expect(page.getByRole('main').getByText('Axemtra', { exact: true })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, 'sign-in-with-logo');
  await page.goto('/delete-account');
  await expect(page.getByRole('link', { name: 'help@acme.example' }).first()).toBeVisible();

  await page.goto('/operator/settings?tab=branding');
  await expect(page.getByRole('button', { name: 'Use the default: Logo' })).toBeVisible();
  // the console's own side panel shows it too, next to the console's name
  await expect(page.locator('aside').getByTestId('service-logo')).toBeVisible();
  await expect(page.locator('aside').getByText('Operator console', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Use the default: Logo' }).click();
  await confirm(page, 'Use the default');
  await expect(page.getByTestId('service-logo')).toHaveCount(0);
  await page.getByRole('button', { name: 'Use the default: Browser tab icon' }).click();
  await confirm(page, 'Use the default');
  await expect(page.locator('head link[data-service-favicon]')).toHaveCount(0);
  await expect(page.locator('head link[rel="icon"]').first()).toHaveAttribute('href', /icon/);
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByTestId('service-logo')).toHaveCount(0);
});

test.describe('a signed-in customer', () => {
  test.use({ session: 'alice@example.org' });
  test('has the logo in the side panel, next to the product name', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, 'Branding');
    await upload(page, 'logo', png(360, 100));
    await page.goto('/');
    await expect(page.getByTestId('service-logo').first()).toBeVisible();
    await expect(page.getByTestId('tenant-name').first()).toBeVisible();
    const name = page.locator('aside').getByText('Axemtra', { exact: true });
    await expect(name).toBeVisible();
    // whole, not cut off by a wide logo
    expect(await name.evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(
      await page.locator('aside').evaluate((el) => el.getBoundingClientRect().right),
    );
    expect(await violations(page)).toEqual([]);
    await shot(page, 'side-panel-with-logo');
  });
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 360]) {
    test(`every tab at ${width} px, ${scheme}: readable, no side scroll, axe`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
      await open(page, 'Email');
      await saveAccount(page);
      for (const tab of TABS) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByRole('tabpanel').getByRole('heading').first()).toBeVisible();
        await settled(page);
        if (tab === 'General') {
          await page.getByLabel('Set the company details here').check();
          await page.getByRole('combobox', { name: /can sign up/ }).click();
          await page.getByRole('option', { name: 'Off', exact: true }).click();
        }
        expect(await noSideScroll(page), tab).toBe(true);
        expect(await violations(page), tab).toEqual([]);
        await shot(page, `${tab.toLowerCase()}-${width === 360 ? '360' : 'desktop'}-${scheme}`);
      }
    });
  }
}
