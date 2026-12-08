import type { Page } from '@playwright/test';
import { MOCK_WEBHOOK_IDS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * axe (WCAG 2.2 A/AA incl. contrast) in light and dark for Settings > Webhooks (M5-HOOK): the list,
 * the add dialog with the secret shown once, the endpoint page with its delivery log, a delivery's
 * details and the rotation dialog with the new secret. Then the same screens at 390 px: no horizontal
 * page scroll (long URLs and JSON bodies wrap or scroll inside their own box).
 */
interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

async function addEndpoint(page: Page): Promise<void> {
  await gotoApp(page, '/settings/webhooks');
  await expect(page.getByRole('region', { name: 'Webhook endpoints' })).toBeVisible();
  await settled(page);
  await page.getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add webhook endpoint' });
  await dialog
    .getByLabel(/^Endpoint URL/)
    .fill('https://integrations.example-helpdesk-provider.com/inbound/asset-tracker/v1/events');
  await dialog.getByRole('checkbox', { name: /An asset was checked out/ }).click();
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  await expect(page.getByTestId('webhook-secret')).toBeVisible();
}

async function openHelpdesk(page: Page): Promise<void> {
  await gotoApp(page, `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.helpdesk}`);
  await expect(page.getByTestId('webhook-url')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Delivery log' })).toBeVisible();
  await settled(page);
}

const SCENARIOS: Scenario[] = [
  {
    name: 'webhooks: list',
    open: async (p) => {
      await gotoApp(p, '/settings/webhooks');
      await expect(p.getByText('Paused after failures')).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'webhooks: add dialog with the form',
    open: async (p) => {
      await gotoApp(p, '/settings/webhooks');
      await settled(p);
      await p.getByRole('button', { name: 'Add endpoint' }).click();
      const dialog = p.getByRole('dialog', { name: 'Add webhook endpoint' });
      await dialog.getByRole('button', { name: 'Add endpoint' }).click();
      await expect(dialog.getByText('Choose at least one event.')).toBeVisible();
    },
  },
  {
    name: 'webhooks: secret shown once',
    open: addEndpoint,
  },
  {
    name: 'webhooks: endpoint with its delivery log',
    open: openHelpdesk,
  },
  {
    name: 'webhooks: endpoint paused after failures',
    open: async (p) => {
      await gotoApp(p, `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.crm}`);
      await expect(p.getByTestId('webhook-paused-banner')).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'webhooks: delivery details',
    open: async (p) => {
      await openHelpdesk(p);
      const dead = MOCK_WEBHOOK_IDS.dead;
      // the table row from md up, the card on a phone
      await p
        .locator(
          `[data-testid="webhook-delivery-${dead}"], [data-testid="webhook-delivery-card-${dead}"]`,
        )
        .filter({ visible: true })
        .getByRole('button', { name: /^Details of/ })
        .click();
      const drawer = p.getByRole('dialog', { name: 'Delivery details' });
      await expect(drawer.getByTestId('webhook-attempts')).toBeVisible();
    },
  },
  {
    name: 'webhooks: rotated secret',
    open: async (p) => {
      await openHelpdesk(p);
      await p.getByRole('button', { name: 'Rotate secret' }).click();
      await p
        .getByRole('dialog', { name: 'Rotate the signing secret?' })
        .getByRole('button', { name: 'Rotate secret' })
        .click();
      await expect(p.getByTestId('webhook-overlap')).toBeVisible();
    },
  },
];

test.describe.configure({ timeout: 60_000 });

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: ${scenario.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.open(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}

test.describe('Settings > Webhooks at 390 px', () => {
  for (const scenario of SCENARIOS) {
    test(`${scenario.name} has no horizontal page scroll`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await scenario.open(page);
      await settled(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test('the delivery log is a list of cards on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHelpdesk(page);
    await expect(page.getByRole('table', { name: 'Deliveries' })).toBeHidden();
    const cards = page.getByTestId('webhook-delivery-cards');
    await expect(cards).toBeVisible();
    await expect(cards.getByRole('listitem')).toHaveCount(25);
  });
});
