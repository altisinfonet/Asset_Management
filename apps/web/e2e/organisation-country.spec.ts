import type { Page } from '@playwright/test';
import { MOCK_INVITATIONS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * 0.8.0 (ED-86): the organisation's country, first day of the week and financial year (Settings > Organisation and
 * the set-up guide's first step), and billing details for any country (India, the United States, Germany), against
 * the mock API, light and dark, at 1280 pixels. With `ORG_INTL_SHOTS=<dir>` the pages are also saved as screenshots.
 */
const shots = process.env.ORG_INTL_SHOTS;
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

async function mockPlan(page: Page, value: Record<string, unknown>): Promise<void> {
  await page.addInitScript((v) => {
    try {
      if (!window.localStorage.getItem('at-mock-plan')) {
        window.localStorage.setItem('at-mock-plan', JSON.stringify(v));
      }
    } catch {
      // storage unavailable
    }
  }, value);
}

async function pickCountry(page: Page, box: ReturnType<Page['getByRole']>, name: string) {
  await box.fill(name);
  await page.getByRole('option', { name, exact: true }).click();
}

test.use({ viewport: { width: 1280, height: 900 } });

test.describe("the organisation's country and billing details for any country", () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`Settings > Organisation: a new country proposes its week, year and currency (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await gotoApp(page, '/settings/organisation');
      const country = page.getByRole('combobox', { name: /^Country/ });
      await expect(country).toHaveValue('India');
      await expect(page.getByRole('combobox', { name: /^Financial year starts in/ })).toContainText(
        'April to March',
      );
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await pickCountry(page, country, 'Germany');
      await expect(page.getByTestId('org-country-suggestion')).toContainText(
        'The usual currency in Germany is EUR.',
      );
      await expect(page.getByRole('combobox', { name: /^First day of the week/ })).toContainText(
        'Monday',
      );
      await expect(page.getByRole('combobox', { name: /^Financial year starts in/ })).toContainText(
        'January to December',
      );
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shoot(page, `settings-organisation-${scheme}`);
      await page.getByRole('button', { name: 'Use EUR' }).click();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Organisation saved').first()).toBeVisible();
      await page.reload();
      await expect(page.getByRole('combobox', { name: /^Country/ })).toHaveValue('Germany');
      await expect(page.getByRole('combobox', { name: /^Currency/ })).toContainText('EUR');
    });

    test(`the set-up guide asks the country in its first step (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`/invitation?token=${MOCK_INVITATIONS.owner}`);
      await page.getByLabel(/^Password/).fill('Riverside-owner-2026');
      await page.getByLabel(/^Confirm password/).fill('Riverside-owner-2026');
      await page.getByRole('checkbox', { name: /^I agree to the Terms of Service/ }).click();
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(page).toHaveURL(/\/settings\/setup\/?$/);
      const details = page.getByTestId('setup-step-details');
      const country = details.getByRole('combobox', { name: /^Country/ });
      await expect(country).toBeVisible();
      await pickCountry(page, country, 'United Kingdom');
      await expect(details.getByTestId('org-country-suggestion')).toContainText(
        'The next step suggests GBP, the usual currency in United Kingdom.',
      );
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shoot(page, `setup-guide-country-${scheme}`);
      await details.getByRole('button', { name: 'Save and continue' }).click();
      await expect(details.getByText('Done')).toBeVisible();
      await expect(
        page.getByTestId('setup-step-currency').getByRole('combobox', { name: /^Currency/ }),
      ).toContainText('GBP');
    });

    test(`Billing details for India, the United States and Germany (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await mockPlan(page, { plan: { key: 'starter', provider: 'razorpay', assetsInUse: 30 } });
      await gotoApp(page, '/settings/plan');
      const card = page.getByTestId('plan-billing');
      const country = card.getByRole('combobox', { name: /^Country of the payer/ });
      await expect(country).toHaveValue('India');
      await expect(card.getByLabel(/^PIN code/)).toHaveValue('700016');
      await expect(card.getByLabel(/^GSTIN/)).toHaveValue('19AAACR5055K1Z4');
      await card.scrollIntoViewIfNeeded();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      if (shots) await card.screenshot({ path: `${shots}/billing-details-IN-${scheme}.png` });

      await pickCountry(page, country, 'United States');
      await expect(card.getByLabel(/^ZIP code/)).toBeVisible();
      await card.getByLabel(/^ZIP code/).fill('01103');
      await card.getByRole('combobox', { name: /^State/ }).click();
      await page.getByRole('option', { name: 'Massachusetts' }).click();
      await card.getByRole('combobox', { name: /^Tax ID type/ }).click();
      await page.getByRole('option', { name: 'EIN (United States)' }).click();
      await card.getByLabel(/^Tax ID$|^Tax ID\b(?! type)/).fill('12-3456789');
      await expect(card.getByTestId('billing-export-note')).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      if (shots) await card.screenshot({ path: `${shots}/billing-details-US-${scheme}.png` });
      await card.getByRole('button', { name: 'Save billing details' }).click();
      await expect(page.getByText('Billing details saved.').first()).toBeVisible();

      await pickCountry(
        page,
        card.getByRole('combobox', { name: /^Country of the payer/ }),
        'Germany',
      );
      await card.getByLabel(/^Postal code/).fill('80331');
      await card.getByLabel(/^State, province or region/).fill('Bayern');
      await card.getByRole('combobox', { name: /^Tax ID type/ }).click();
      await page.getByRole('option', { name: 'EU VAT number' }).click();
      await card.getByLabel(/^Tax ID\b(?! type)/).fill('DE 123 456 789');
      await settled(page);
      expect(await violations(page)).toEqual([]);
      if (shots) await card.screenshot({ path: `${shots}/billing-details-DE-${scheme}.png` });
      await card.getByRole('button', { name: 'Save billing details' }).click();
      await expect(page.getByText('Billing details saved.').first()).toBeVisible();
      await page.reload();
      const again = page.getByTestId('plan-billing');
      await expect(again.getByRole('combobox', { name: /^Country of the payer/ })).toHaveValue(
        'Germany',
      );
      await expect(again.getByLabel(/^Tax ID\b(?! type)/)).toHaveValue('DE123456789');
    });
  }
});
