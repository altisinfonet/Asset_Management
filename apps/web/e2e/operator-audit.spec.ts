import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { MOCK_ORGANISATIONS } from '../src/mocks/operator-state';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The operator console's Audit log (founder 2026-12-11) against the mock API: every action in plain words, the
 * 20 requests of the seeded support session in one line that opens to the requests, the drawer of a plan change
 * (before / after) and of a support request, the filters kept in the address, and the CSV export of the filtered
 * list. With `OPERATOR_AUDIT_SHOTS=<dir>` it also saves screenshots at 1280 px, light and dark.
 */
test.use({ session: 'none', viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.OPERATOR_AUDIT_SHOTS;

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
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

const table = (page: Page) => page.getByRole('region', { name: 'Operator audit log' });

test('the audit log in words: a support session in one line, its requests, the drawer, filters and export', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/operator/audit');
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();

  // one line for the 20 requests of the support session, between its start and its end
  const group = table(page).getByTestId('op-audit-group');
  await expect(group).toHaveCount(1);
  await expect(group).toContainText(
    'Support session by operator@assettracker.test for Acme Schools: 20 requests',
  );
  await expect(table(page).getByText('Started support session')).toBeVisible();
  await expect(table(page).getByText('Support session ended')).toBeVisible();
  await expect(table(page).getByText('Changed plan')).toBeVisible();
  await expect(table(page).getByText(/^operator\./)).toHaveCount(0);

  // it opens to the requests, in words
  await page.getByRole('button', { name: 'Show the requests' }).click();
  await expect(table(page).getByText('Support was refused (read-only)')).toBeVisible();
  await expect(table(page).getByText('Support viewed assets').first()).toBeVisible();
  // the header, 10 entries (the 8 seeded around the session, this sign-in and the session's line), 20 requests
  await expect(table(page).getByRole('row')).toHaveCount(1 + 10 + 20);

  // a request in the drawer: method, path, status, the session
  await table(page).getByRole('row').filter({ hasText: 'Support was refused (read-only)' }).click();
  const request = page.getByRole('dialog', { name: 'Support was refused (read-only)' });
  await expect(request.getByTestId('op-audit-details')).toContainText('PATCH');
  await expect(request.getByTestId('op-audit-details')).toContainText('403');
  await expect(request.getByTestId('op-audit-details')).toContainText('support-read-only');
  await page.keyboard.press('Escape');
  await expect(request).toBeHidden();

  // the plan change: before and after
  await page.getByRole('button', { name: /^Details: Changed plan/ }).click();
  const plan = page.getByRole('dialog', { name: 'Changed plan' });
  await expect(plan.getByTestId('op-audit-diff').getByRole('row', { name: /^Plan/ })).toContainText(
    'Starter',
  );
  await expect(plan.getByTestId('op-audit-diff').getByRole('row', { name: /^Plan/ })).toContainText(
    'Pro',
  );
  await page.keyboard.press('Escape');

  // filters: failed only, kept in the address
  await page.getByRole('combobox', { name: 'Outcome' }).click();
  await page.getByRole('option', { name: 'Failed' }).click();
  await expect(page).toHaveURL(/\/operator\/audit\/?\?outcome=failed$/);
  await expect(table(page).getByText('Sign-in failed')).toBeVisible();
  await expect(table(page).getByText('Changed plan')).toHaveCount(0);
  await expect(group).toContainText('1 request,');

  // the export of the filtered list
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^operator-audit-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync(await file.path(), 'utf8').replace(/^\uFEFF/, '');
  const lines = csv.trim().split('\r\n');
  expect(lines[0]).toMatch(/^Time \(UTC\),Operator,Operator id,Action,Outcome,/);
  expect(lines).toHaveLength(3);

  // a reload keeps the filter
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Outcome' })).toContainText('Failed');
});

test('the link from an organisation opens its events; the action filter is grouped', async ({
  page,
}) => {
  await signIn(page);
  await page.goto(`/operator/audit?organisation=${MOCK_ORGANISATIONS.globex}`);
  await expect(page.getByRole('combobox', { name: 'Organisation' })).toHaveValue('Globex Clinics');
  await expect(table(page).getByText('Suspended organisation')).toBeVisible();
  await expect(table(page).getByText('Created organisation')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Action' }).click();
  const listbox = page.getByRole('listbox');
  for (const heading of [
    'Sign-in',
    'Organisations',
    'Plans and billing',
    'Payment providers',
    'Support',
    'Data retention',
  ]) {
    await expect(listbox.getByText(heading, { exact: true })).toBeVisible();
  }
  await listbox.getByRole('option', { name: 'Changed plan' }).click();
  await expect(page).toHaveURL(/action=operator\.organisation\.plan_set/);
  await expect(table(page).getByRole('row')).toHaveCount(2);
});

const SCREENS: Array<{ name: string; open: (page: Page) => Promise<void> }> = [
  {
    name: 'list-filtered',
    open: async (page) => {
      await page.goto('/operator/audit?outcome=succeeded&from=2020-01-01');
      await expect(table(page).getByTestId('op-audit-group')).toBeVisible();
    },
  },
  {
    name: 'support-session-expanded',
    open: async (page) => {
      await page.goto('/operator/audit');
      await page.getByRole('button', { name: 'Show the requests' }).click();
      await expect(table(page).getByText('Support was refused (read-only)')).toBeVisible();
    },
  },
  {
    name: 'drawer-plan-change',
    open: async (page) => {
      await page.goto('/operator/audit');
      await page.getByRole('button', { name: /^Details: Changed plan/ }).click();
      await expect(page.getByRole('dialog', { name: 'Changed plan' })).toBeVisible();
    },
  },
  {
    name: 'drawer-support-request',
    open: async (page) => {
      await page.goto('/operator/audit');
      await page.getByRole('button', { name: 'Show the requests' }).click();
      await table(page)
        .getByRole('row')
        .filter({ hasText: 'Support was refused (read-only)' })
        .click();
      await expect(
        page.getByRole('dialog', { name: 'Support was refused (read-only)' }),
      ).toBeVisible();
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const screen of SCREENS) {
    test(`axe: operator audit ${screen.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await signIn(page);
      await screen.open(page);
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shot(page, `${screen.name}-${scheme}`);
    });
  }
}
