import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The Storage tab of the operator console (ED-102): an account is saved, tested in three steps and switched on; what a
 * failed step says; read-only; 360 px, light and dark, axe. The mock's bucket names decide the result
 * (src/mocks/operator-settings.ts). The last test uses the real static server with an api behind it: a page opened
 * before the account was saved finishes the test. With `OPERATOR_SETTINGS_SHOTS=<dir>` it also saves screenshots.
 */
test.use({ session: 'none' });

const SHOTS = process.env.OPERATOR_SETTINGS_SHOTS;
const R2_ACCOUNT = 'ab'.repeat(16);
const NEW_ORIGIN = 'https://acme-files.s3.ap-south-1.amazonaws.com';

async function open(page: Page, base = '') {
  await page.goto(`${base}/operator/login`);
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  await page.goto(`${base}/operator/settings?tab=storage`);
  await expect(page.getByRole('tab', { name: 'Storage' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText("The server's own storage")).toBeVisible();
  await settled(page);
}

/** Without the messages of the steps before: they fade in and out, over the page. */
async function quiet(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  await expect(async () => {
    if ((await dismiss.count()) > 0) await dismiss.first().click({ timeout: 1000 });
    expect(await dismiss.count()).toBe(0);
  }).toPass();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await quiet(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

async function confirm(page: Page, button: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Authenticator code').fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toHaveCount(0);
}

async function save(page: Page, bucket: string, provider: 'Cloudflare R2' | 'Amazon S3') {
  await page.getByRole('combobox', { name: 'Provider' }).click();
  await page.getByRole('option', { name: provider }).click();
  await page.getByLabel('Bucket', { exact: true }).fill(bucket);
  if (provider === 'Cloudflare R2')
    await page.getByLabel('Account ID', { exact: true }).fill(R2_ACCOUNT);
  await page.getByLabel('Access key ID').fill('an-access-key');
  // made up for each run
  await page.getByLabel('Secret key').fill(crypto.randomUUID());
  await page.getByRole('button', { name: 'Save account' }).click();
  await confirm(page, 'Save account');
  await expect(page.getByRole('heading', { name: 'Test', exact: true })).toBeVisible();
}

const step = (page: Page, name: 'server' | 'browser' | 'files') =>
  page.getByTestId(`storage-step-${name}`);
const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('save, test and switch on, then back to the storage of the server', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await save(page, 'acme-files', 'Amazon S3');
  await expect(page.getByRole('button', { name: 'Switch on' })).toBeDisabled();

  await page.getByRole('button', { name: 'Test the account' }).click();
  // the page loads itself again under the new policy and goes on by itself
  await expect(page.getByText(/^This test counts until/)).toBeVisible({ timeout: 20_000 });
  for (const name of ['server', 'browser', 'files'] as const)
    await expect(step(page, name).getByText('Passed')).toBeVisible();
  await expect(page.getByLabel('Bucket', { exact: true })).toHaveValue('acme-files');

  await page.getByRole('button', { name: 'Switch on' }).click();
  await confirm(page, 'Switch on');
  await expect(page.getByText(/in the bucket acme-files at Amazon S3/)).toBeVisible();
  await shot(page, 'storage-switched-on');
  await page.reload();
  await page.getByRole('button', { name: "Use the server's storage" }).click();
  await confirm(page, "Use the server's storage");
  await expect(page.getByText("The server's own storage")).toBeVisible();
});

test('a bucket without its CORS rule, and a bucket without the files', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  for (const [bucket, name, text, picture] of [
    ['no-cors-files', 'browser', /The CORS rule of the bucket is probably missing/, 'no-cors'],
    ['missing-files', 'files', /^12 of 200 checked files are missing/, 'missing-files'],
  ] as const) {
    await save(page, bucket, 'Cloudflare R2');
    await page.getByRole('button', { name: 'Test the account' }).click();
    await expect(step(page, name).getByText(text)).toBeVisible({ timeout: 20_000 });
    await expect(step(page, name).getByText('Failed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Test the account' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Switch on' })).toBeDisabled();
    await quiet(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, `storage-${picture}`);
  }
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
});

test('a server with files on its own disk shows it and offers nothing', async ({ page }) => {
  await open(page);
  // any change writes the mock's state; then this server becomes one with a disk
  await save(page, 'acme-files', 'Amazon S3');
  await page.evaluate(() => {
    const key = 'at-mock-settings-2';
    const state = JSON.parse(localStorage.getItem(key)!);
    state.storage = { ...state.storage, readOnly: true, draft: null };
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(page.getByText(/keeps customers' files on its own disk/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save account' })).toHaveCount(0);
  await shot(page, 'storage-read-only');
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1440, 360]) {
    test(`at ${width} px, ${scheme}: readable, no side scroll, axe`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
      await open(page);
      const size = `${width === 360 ? '360' : 'desktop'}-${scheme}`;
      expect(await noSideScroll(page)).toBe(true);
      expect(await violations(page)).toEqual([]);
      await shot(page, `storage-empty-${size}`);
      await save(page, 'acme-files', 'Amazon S3');
      await page.getByRole('button', { name: 'Test the account' }).click();
      await expect(page.getByText(/^This test counts until/)).toBeVisible({ timeout: 20_000 });
      await quiet(page);
      expect(await noSideScroll(page)).toBe(true);
      expect(await violations(page)).toEqual([]);
      await shot(page, `storage-tested-${size}`);
    });
  }
}

test.describe('the policy of the page itself', () => {
  test.skip((process.env.E2E_TARGET ?? 'static') !== 'static', 'it serves the export out-mock');
  const listen = (server: Server) =>
    new Promise<string>((resolve) =>
      server.listen(0, () => resolve(`http://localhost:${(server.address() as AddressInfo).port}`)),
    );

  test('a page opened before the account was saved finishes the test', async ({ browser }) => {
    // the web server asks the api every 20 seconds
    test.setTimeout(90_000);
    // a page of its own: the shared one fails on a refusal of the policy, which this test provokes
    const context = await browser.newContext();
    const page = await context.newPage();
    // the api: names the new address from the moment the draft is saved
    let origins = ['https://files.example.com'];
    const api = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ file_origins: origins }));
    });
    const proxy = await listen(api);
    const free = createServer();
    const base = await listen(free);
    await new Promise((resolve) => free.close(resolve));
    const web = spawn(process.execPath, [
      'scripts/serve-static.mjs',
      'out-mock',
      `--port=${new URL(base).port}`,
      `--proxy=${proxy}`,
      '--files-origin=https://files.example.com',
    ]);
    // the browser may ask for the new address, or its policy refuses
    const reaches = () =>
      page.evaluate(
        (url) =>
          fetch(`${url}/storage-test.txt`).then(
            () => true,
            () => false,
          ),
        NEW_ORIGIN,
      );
    try {
      await expect
        .poll(() =>
          fetch(base).then(
            (r) => r.status,
            () => 0,
          ),
        )
        .toBe(200);
      await open(page, base);
      const opened = await page.evaluate(() => performance.timeOrigin);
      expect(await reaches()).toBe(false);
      await save(page, 'acme-files', 'Amazon S3');
      await page.getByRole('button', { name: 'Test the account' }).click();
      await expect(page.getByText(/^Getting ready/)).toBeVisible();
      await shot(page, 'storage-getting-ready');
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
      expect(await reaches()).toBe(false);

      origins = [...origins, NEW_ORIGIN];
      await expect(page.getByText(/^This test counts until/)).toBeVisible({ timeout: 45_000 });
      await expect(step(page, 'browser').getByText('Passed')).toBeVisible();
      expect(await page.evaluate(() => performance.timeOrigin)).toBeGreaterThan(opened);
      expect(await reaches()).toBe(true);
    } finally {
      await context.close();
      web.kill();
      api.closeAllConnections();
      api.close();
    }
  });
});
