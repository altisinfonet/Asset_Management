import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * 0.6.7 (founder 2026-12-11): the operator console's Organisations list can be searched by owner email,
 * filtered (status, plan or lapsed, payment, owner, set-up, support access, created dates) and sorted
 * by its column headers, on the server; the filters and the sort live in the address (a link opens the
 * same list, Back returns to the previous filters), with "Clear filters" and the number found. Against
 * the mock API, which filters as the API does over the seed's seven organisations.
 */
test.use({ session: 'none' });

async function signIn(page: Page, next = '/operator') {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  if (next !== '/operator') await page.goto(next);
}

const table = (page: Page) => page.getByRole('region', { name: 'Organisations' });
const bodyRows = (page: Page) =>
  table(page)
    .getByRole('row')
    .filter({ has: page.getByRole('cell') });
const count = (page: Page) => page.getByTestId('organisation-count');

async function choose(page: Page, filter: string, option: string) {
  await page.getByRole('combobox', { name: filter }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

const query = (page: Page) => new URL(page.url()).searchParams.toString();

test('filters, sorts and searches on the server; the address keeps them; Back and Clear filters work', async ({
  page,
}) => {
  await signIn(page);
  await expect(count(page)).toHaveText('7 organisations');
  await expect(bodyRows(page)).toHaveCount(7);

  // one filter: the address follows
  await choose(page, 'Plan', 'Lapsed (contract ended)');
  await expect(count(page)).toHaveText('1 organisation');
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first()).toContainText('Hooli Systems');
  await expect(bodyRows(page).first()).toContainText('Lapsed');
  expect(query(page)).toBe('plan=lapsed');

  // another filter on top: combined
  await choose(page, 'Plan', 'Any');
  await choose(page, 'Payment', 'Invoiced');
  await expect(count(page)).toHaveText('2 organisations');
  await choose(page, 'Owner', 'Joined');
  await expect(count(page)).toHaveText('2 organisations');
  await choose(page, 'Set-up', 'Finished');
  await expect(count(page)).toHaveText('1 organisation');
  await expect(bodyRows(page).first()).toContainText('Stark Logistics');
  expect(query(page)).toBe('payment=invoiced&owner=joined&setup=completed');

  // Back returns to the previous filters, Forward again
  await page.goBack();
  await expect(count(page)).toHaveText('2 organisations');
  await expect(page.getByRole('combobox', { name: 'Set-up' })).toHaveText('Any');
  expect(query(page)).toBe('payment=invoiced&owner=joined');
  await page.goForward();
  await expect(count(page)).toHaveText('1 organisation');
  await expect(page.getByRole('combobox', { name: 'Set-up' })).toHaveText('Finished');

  // Clear filters: everything again, and the button goes away
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(count(page)).toHaveText('7 organisations');
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  expect(query(page)).toBe('');

  // status, support access, owner pending
  await choose(page, 'Status', 'Suspended');
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first()).toContainText('Globex Clinics');
  await choose(page, 'Status', 'Any');
  await choose(page, 'Support access', 'Granted');
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first().getByTestId('operator-support-grant')).toBeVisible();
  await choose(page, 'Support access', 'Any');
  await choose(page, 'Owner', 'Invitation pending');
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first()).toContainText('Initech Labs');
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // the created dates
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('Created from').fill(day(80));
  await page.getByLabel('Created to').fill(day(30));
  await expect(count(page)).toHaveText('2 organisations');
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // the search finds the owner's email; typing replaces the address (no extra Back step)
  const search = page.getByRole('searchbox', { name: 'Search organisations' });
  await search.fill('PEPPER@');
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(bodyRows(page).first()).toContainText('pepper@stark.example');
  expect(query(page)).toBe('q=PEPPER%40');
  await search.fill('');
  await expect(count(page)).toHaveText('7 organisations');

  // sort by a column header: aria-sort, the address, the order
  const header = (name: string) => table(page).getByRole('columnheader', { name });
  await expect(header('Created')).toHaveAttribute('aria-sort', 'descending');
  await header('Users').getByRole('button').click();
  await expect(header('Users')).toHaveAttribute('aria-sort', 'ascending');
  await expect(bodyRows(page).first()).toContainText('Vandelay Imports');
  await header('Users').getByRole('button').click();
  await expect(header('Users')).toHaveAttribute('aria-sort', 'descending');
  await expect(bodyRows(page).first()).toContainText('Hooli Systems');
  expect(query(page)).toBe('sort=-users');
  await header('Active assets').getByRole('button').click();
  await expect(bodyRows(page).first()).toContainText('Initech Labs');
  await header('Organisation').getByRole('button').click();
  await expect(bodyRows(page).first()).toContainText('Acme Schools');
  expect(query(page)).toBe('sort=name');
});

test('a bookmarked filtered and sorted list opens as it was; unknown values are ignored', async ({
  page,
}) => {
  await signIn(page, '/operator?status=active&payment=none&sort=-users&plan=gold');
  await expect(count(page)).toHaveText('3 organisations');
  await expect(page.getByRole('combobox', { name: 'Status' })).toHaveText('Active');
  await expect(page.getByRole('combobox', { name: 'Payment' })).toHaveText('Nothing to pay');
  await expect(page.getByRole('combobox', { name: 'Plan' })).toHaveText('Any');
  await expect(table(page).getByRole('columnheader', { name: 'Users' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  await expect(bodyRows(page).nth(0)).toContainText('Axemtra Sales Demo');
  await expect(bodyRows(page).nth(1)).toContainText('Initech Labs');
  await expect(bodyRows(page).nth(2)).toContainText('Vandelay Imports');
  // the plain console address still opens the whole list (the existing links)
  await page.goto('/operator');
  await expect(count(page)).toHaveText('7 organisations');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: organisations with filters applied (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page, '/operator?status=active&setup=completed&sort=-users');
    await expect(count(page)).toHaveText('1 organisation');
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
}
