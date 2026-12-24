import { LANGUAGES } from '@assettracker/schemas';
import type { Page } from '@playwright/test';
import arabic from '../src/i18n/locales/ar.json';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { alerts, expect, settled, test } from './fixtures';

/**
 * M4-TOPS-01: the operator console against the mock API. It has its own sign-in (email, password and
 * authenticator code) and session, separate from the tenant app: these tests start without a tenant
 * session, and signing out of the console never touches one.
 */
test.use({ session: 'none' });

async function signIn(page: Page, code: string = MOCK_OPERATOR.code) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name });

test('without an operator session the console goes to the operator sign-in', async ({ page }) => {
  await page.goto('/operator');
  await expect(page.getByRole('heading', { level: 1, name: 'Operator console' })).toBeVisible();
  expect(new URL(page.url()).pathname).toMatch(/^\/operator\/login\/?$/);
});

test('operator console: sign in, search, create, resend, suspend, reactivate, audit, sign out', async ({
  page,
}) => {
  // a wrong code is the same generic answer as a wrong password
  await signIn(page, '000000');
  await expect(alerts(page)).toHaveText('Email, password or authenticator code is incorrect.');

  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  await expect(page.getByTestId('operator-identity')).toContainText(MOCK_OPERATOR.displayName);
  await expect(row(page, 'Acme Schools')).toBeVisible();
  await expect(row(page, 'Globex Clinics').getByText('Suspended')).toBeVisible();
  await expect(row(page, 'Initech Labs').getByText('Invitation pending')).toBeVisible();

  // search (debounced) on name and slug
  const search = page.getByRole('searchbox', { name: 'Search organisations' });
  await search.fill('initech');
  await expect(row(page, 'Acme Schools')).toHaveCount(0);
  await expect(row(page, 'Initech Labs')).toBeVisible();
  await search.fill('');
  await expect(row(page, 'Acme Schools')).toBeVisible();

  // create: a taken slug is shown on the field, then a free one works
  await page.getByRole('button', { name: 'New organisation' }).click();
  const dialog = page.getByRole('dialog', { name: 'New organisation' });
  await dialog.getByLabel(/^Organisation name/).fill('Umbrella Health');
  await dialog.getByLabel(/^Owner email/).fill('ada@umbrella.example');
  await dialog.getByLabel(/^Slug/).fill('acme-schools');
  await dialog.getByRole('button', { name: 'Create organisation' }).click();
  await expect(
    dialog.getByText('This slug is already used by another organisation.'),
  ).toBeVisible();
  await dialog.getByLabel(/^Slug/).fill('umbrella-health');
  await dialog.getByRole('button', { name: 'Create organisation' }).click();
  await expect(dialog).toBeHidden();
  const umbrella = row(page, 'Umbrella Health');
  await expect(umbrella.getByText('Invitation pending')).toBeVisible();
  await expect(umbrella.getByText('ada@umbrella.example')).toBeVisible();

  // every row action is in the row's one Actions menu (founder 2026-12-11)
  const actions = page.getByRole('button', { name: 'Actions for Umbrella Health' });
  const menu = page.getByRole('menu');

  // resend the new owner's invitation
  await actions.click();
  await menu.getByRole('menuitem', { name: 'Resend invitation' }).click();
  // .first(): the toast and its screen-reader announcement both carry the text
  await expect(
    page.getByText('Invitation sent again to ada@umbrella.example.').first(),
  ).toBeVisible();

  // suspend with the confirmation, then reactivate
  await actions.click();
  await menu.getByRole('menuitem', { name: 'Suspend...' }).click();
  const confirm = page.getByRole('dialog', { name: 'Suspend Umbrella Health?' });
  await expect(confirm).toContainText('Its data is kept');
  await confirm.getByLabel(/^Reason/).fill('Trial ended');
  await confirm.getByRole('button', { name: 'Suspend' }).click();
  await expect(confirm).toBeHidden();
  await expect(umbrella.getByText('Suspended')).toBeVisible();
  // a suspended organisation's invitation cannot be resent
  await actions.click();
  await expect(menu.getByRole('menuitem', { name: 'Reactivate...' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Resend invitation' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Reactivate...' }).click();
  const reactivate = page.getByRole('dialog', { name: 'Reactivate Umbrella Health?' });
  await reactivate.getByRole('button', { name: 'Reactivate' }).click();
  await expect(reactivate).toBeHidden();
  await expect(umbrella.getByText('Active', { exact: true })).toBeVisible();

  // the audit log of the organisation shows every action, newest first
  await actions.click();
  await menu.getByRole('menuitem', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Organisation' })).toHaveValue('Umbrella Health');
  const events = page.getByRole('row').filter({ hasText: 'Umbrella Health' });
  await expect(events).toHaveCount(4);
  await expect(events.nth(0)).toContainText('Reactivated organisation');
  await expect(events.nth(1)).toContainText('Suspended organisation');
  await expect(events.nth(2)).toContainText('Resent owner invitation');
  await expect(events.nth(3)).toContainText('Created organisation');

  // the whole log also has the failed and the successful sign-in
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('combobox', { name: 'Organisation' })).toHaveValue('');
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'Sign-in failed' })
      .filter({ hasText: 'Failed' })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole('row').filter({ hasText: 'Signed in' }).filter({ hasText: 'Succeeded' }).first(),
  ).toBeVisible();

  // the nav goes back to the organisations
  await page
    .getByRole('navigation', { name: 'Operator console' })
    .getByRole('link', { name: 'Organisations' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();

  // sign out: back to the operator sign-in, and the console is closed again
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'signed out of the operator console' }),
  ).toBeVisible();
  await page.goto('/operator');
  await expect(page.getByRole('heading', { level: 1, name: 'Operator console' })).toBeVisible();
});

// M6-TOPS-02 (ED-94): cancel with a reason, the legal hold, undo; the audit log shows each action
test('operator console: cancel an organisation, legal hold, undo cancel', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  const acme = row(page, 'Acme Schools');
  const actions = page.getByRole('button', { name: 'Actions for Acme Schools' });
  const menu = page.getByRole('menu');

  await actions.click();
  await menu.getByRole('menuitem', { name: 'Cancel organisation...' }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancel Acme Schools?' });
  await expect(cancel).toContainText('deleted for good');
  await cancel.getByRole('button', { name: 'Cancel organisation' }).click();
  await expect(cancel.getByText('Enter a reason.')).toBeVisible();
  await cancel.getByLabel(/^Reason/).fill('Customer asked to close the account');
  await cancel.getByRole('button', { name: 'Cancel organisation' }).click();
  await expect(cancel).toBeHidden();
  await expect(acme.getByTestId('cancelled-acme-schools')).toContainText('Cancelled: deleted on');

  // cancelled: Undo cancel instead of Reactivate
  await actions.click();
  await expect(menu.getByRole('menuitem', { name: 'Reactivate...' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Legal hold...' }).click();
  const hold = page.getByRole('dialog', { name: 'Put Acme Schools on legal hold?' });
  await hold.getByLabel(/^Reason/).fill('Litigation');
  await hold.getByRole('button', { name: 'Put on legal hold' }).click();
  await expect(hold).toBeHidden();
  await expect(acme.getByTestId('legal-hold-acme-schools')).toBeVisible();
  await expect(acme.getByTestId('cancelled-acme-schools')).toContainText(
    'Cancelled: not deleted while on legal hold',
  );

  await actions.click();
  await menu.getByRole('menuitem', { name: 'Undo cancel...' }).click();
  const undo = page.getByRole('dialog', { name: 'Undo the cancellation of Acme Schools?' });
  await undo.getByRole('button', { name: 'Undo cancel' }).click();
  await expect(undo).toBeHidden();
  await expect(acme.getByTestId('cancelled-acme-schools')).toHaveCount(0);
  await expect(acme.getByTestId('status-acme-schools')).toHaveText('Active');
  // the hold stays until it is lifted
  await expect(acme.getByTestId('legal-hold-acme-schools')).toBeVisible();
});

test('the tenant session is not an operator credential, and the operator session is not a tenant one', async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  // the tenant app still asks for its own sign-in
  await page.goto('/assets');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
});

const SCREENS: Array<{ name: string; open: (page: Page) => Promise<void> }> = [
  {
    name: 'operator sign-in with an error',
    open: async (page) => {
      await signIn(page, '000000');
      await expect(alerts(page)).toBeVisible();
    },
  },
  {
    name: 'operator organisations',
    open: async (page) => {
      await signIn(page);
      await expect(row(page, 'Acme Schools')).toBeVisible();
    },
  },
  {
    name: 'operator new organisation dialog',
    open: async (page) => {
      await signIn(page);
      await expect(row(page, 'Acme Schools')).toBeVisible();
      await page.getByRole('button', { name: 'New organisation' }).click();
      await expect(page.getByRole('dialog', { name: 'New organisation' })).toBeVisible();
    },
  },
  {
    name: 'operator audit log',
    open: async (page) => {
      await signIn(page);
      await expect(row(page, 'Acme Schools')).toBeVisible();
      await page.goto('/operator/audit');
      await expect(page.getByRole('row').filter({ hasText: 'Signed in' }).first()).toBeVisible();
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const screen of SCREENS) {
    test(`axe: ${screen.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await screen.open(page);
      await settled(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}

test('the sales demo organisation: Reset demo data runs to Done (ED-110)', async ({ page }) => {
  await signIn(page);
  await expect(
    row(page, 'Axemtra Sales Demo').getByTestId('demo-axemtra-sales-demo'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Axemtra Sales Demo' }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'Reset demo data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reset demo data' });
  await expect(dialog).toContainText('Your Owner login stays.');
  await expect(dialog.getByRole('button', { name: 'Reset demo data' })).toBeEnabled();
  await settled(page);
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Reset demo data' }).click();
  await expect(dialog.getByRole('status')).toContainText('Resetting…');
  await expect(dialog.getByRole('status')).toContainText('Done: demo data reset', {
    timeout: 15_000,
  });
  await expect(dialog.getByRole('status')).toContainText('1,240 records written');
});

test('Reset demo data is accessible right to left, in Arabic (ED-110)', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  // the operator console reads the language chosen on the sign-in page; Arabic is off until switched on
  await page.evaluate(
    (switches) => {
      window.localStorage.setItem(
        'at-mock-languages',
        JSON.stringify({ switches, organisations: {}, people: {} }),
      );
      window.localStorage.setItem('assettracker.language', 'ar');
    },
    Object.fromEntries(
      LANGUAGES.map((l) => [
        l.code,
        { available: l.code === 'en' || l.code === 'ar', beta: l.code !== 'en', updated_at: null },
      ]),
    ),
  );
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const demo = arabic.operator.organisations.demo;
  // the organisation name is wrapped in bidi isolates inside the Arabic label
  await page.getByRole('button', { name: /Axemtra Sales Demo/ }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: demo.resetItem }).click();
  const dialog = page.getByRole('dialog', { name: demo.title });
  await expect(dialog.getByRole('button', { name: demo.confirmButton })).toBeEnabled();
  await settled(page);
  expect(await violations(page)).toEqual([]);
});
