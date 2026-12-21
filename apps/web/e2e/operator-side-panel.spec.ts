import path from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/** The operator console's sections in a side panel (founder 2026-12-21), a drawer on a phone. */
test.use({ session: 'none' });

const SECTIONS = [
  'Organisations',
  'Sign-ups',
  'Payment providers',
  'Prices',
  'Languages',
  'Usage',
  'Support requests',
  'Audit log',
  'Settings',
];
const SHOTS = process.env.OPERATOR_PANEL_SHOTS;
const nav = (page: Page) => page.getByRole('navigation', { name: 'Operator console' });

async function signIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await settled(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

const noSideScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('desktop: every section in the side panel, the open one marked; the panel collapses and stays so', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await expect(nav(page).getByRole('link')).toHaveText(SECTIONS);
  for (const name of SECTIONS) {
    await nav(page).getByRole('link', { name }).click();
    await expect(nav(page).locator('[aria-current="page"]')).toHaveText(name);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await noSideScroll(page), name).toBe(true);
  }
  expect(await violations(page)).toEqual([]);
  await shot(page, 'desktop');

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await nav(page).getByRole('link', { name: 'Usage' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Usage' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await shot(page, 'collapsed');
});

test('phone: the menu button opens the sections; choosing one closes them', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await expect(nav(page)).toHaveCount(0);
  expect(await noSideScroll(page)).toBe(true);
  await shot(page, 'phone');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(nav(page).getByRole('link')).toHaveText(SECTIONS);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  expect(await violations(page)).toEqual([]);
  await shot(page, 'phone-menu');
  await nav(page).getByRole('link', { name: 'Prices' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Prices' })).toBeVisible();
  await expect(nav(page)).toHaveCount(0);
});
