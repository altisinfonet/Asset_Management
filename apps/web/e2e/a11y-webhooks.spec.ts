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
  await expect(page.getByText('Paused after failures').filter({ visible: true })).toBeVisible();
  await settled(page);
  await page.getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add webhook endpoint' });
  await dialog
    .getByLabel(/^Endpoint URL/)
    .fill('https://integrations.example-helpdesk-provider.com/inbound/asset-tracker/v1/events');
  await dialog.getByRole('button', { name: /^Assets/ }).click();
  await dialog.getByRole('checkbox', { name: /An asset was checked out/ }).click();
  await dialog.getByRole('button', { name: 'Add endpoint' }).click();
  await expect(page.getByTestId('webhook-secret')).toBeVisible();
}

/** The add dialog with Assets open, two events chosen and the event codes shown. */
async function openPickerExpanded(page: Page): Promise<void> {
  await gotoApp(page, '/settings/webhooks');
  await settled(page);
  await page.getByRole('button', { name: 'Add endpoint' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add webhook endpoint' });
  await dialog.getByRole('button', { name: /^Assets/ }).click();
  await dialog.getByRole('checkbox', { name: /An asset was checked out/ }).click();
  await dialog.getByRole('checkbox', { name: /An asset was checked in/ }).click();
  await dialog.getByRole('checkbox', { name: 'Show event codes' }).click();
  await expect(dialog.getByText('asset.checked_in', { exact: true })).toBeVisible();
}

/** The edit dialog of an endpoint with events: its groups open. */
async function openEditPicker(page: Page): Promise<void> {
  await openHelpdesk(page);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit webhook endpoint' });
  await expect(dialog.getByRole('button', { name: /^Loans/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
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
      await expect(p.getByText('Paused after failures').filter({ visible: true })).toBeVisible();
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
  { name: 'webhooks: add dialog with Assets open and codes shown', open: openPickerExpanded },
  { name: 'webhooks: edit dialog with its groups open', open: openEditPicker },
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
        .getByRole('button')
        .click();
      const drawer = p.getByRole('dialog', { name: 'Delivery details' });
      await expect(drawer.getByTestId('webhook-attempts')).toBeVisible();
    },
  },
  {
    name: 'webhooks: rotated secret',
    open: async (p) => {
      await openHelpdesk(p);
      await p.getByRole('button', { name: 'More', exact: true }).click();
      await p.getByRole('menuitem', { name: 'Rotate secret' }).click();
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

/** Sideways scroll of the page and of every table box on it (none may scroll at these widths). */
async function sidewaysScroll(page: Page): Promise<number[]> {
  return page.evaluate(() => [
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ...[
      ...document.querySelectorAll(
        '[data-testid="webhook-table-box"], [data-testid="webhook-log-box"]',
      ),
    ]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => el.scrollWidth - el.clientWidth),
  ]);
}

const WIDE = ['webhooks: list', 'webhooks: endpoint with its delivery log'];

test.describe('Settings > Webhooks at 390, 768 and 1024 px', () => {
  for (const width of [390, 768, 1024]) {
    for (const scenario of SCENARIOS.filter((s) => WIDE.includes(s.name))) {
      for (const scheme of ['light', 'dark'] as const) {
        test(`${scenario.name} at ${width}px (${scheme}): no sideways scroll, axe`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme: scheme });
          await scenario.open(page);
          await settled(page);
          for (const overflow of await sidewaysScroll(page)) {
            expect(overflow).toBeLessThanOrEqual(0);
          }
          expect(await violations(page)).toEqual([]);
        });
      }
    }
  }

  for (const scenario of SCENARIOS.filter((s) => !WIDE.includes(s.name))) {
    test(`${scenario.name} has no horizontal page scroll at 390px`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await scenario.open(page);
      await settled(page);
      for (const overflow of await sidewaysScroll(page)) {
        expect(overflow).toBeLessThanOrEqual(0);
      }
    });
  }

  test('endpoints and deliveries are cards on a phone; a tap opens them', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, '/settings/webhooks');
    await expect(page.getByRole('table', { name: 'Webhook endpoints' })).toBeHidden();
    const endpoints = page.getByTestId('webhook-endpoint-cards');
    await expect(endpoints.getByRole('listitem')).toHaveCount(2);
    await endpoints.getByTestId(`webhook-endpoint-card-${MOCK_WEBHOOK_IDS.helpdesk}`).click();
    await expect(page.getByTestId('webhook-url')).toHaveText(
      'https://helpdesk.example.com/hooks/asset-tracker',
    );
    await expect(page.getByRole('table', { name: 'Deliveries' })).toBeHidden();
    const cards = page.getByTestId('webhook-delivery-cards');
    await expect(cards.getByRole('listitem')).toHaveCount(25);
    await cards
      .getByTestId(`webhook-delivery-card-${MOCK_WEBHOOK_IDS.dead}`)
      .getByRole('button')
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Delivery details' }).getByTestId('webhook-attempts'),
    ).toBeVisible();
  });
});
