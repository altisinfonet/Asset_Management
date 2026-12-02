import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import {
  loadApp,
  openStocktake,
  ROOM_101,
  ROOM_204,
  scan,
  shelfTags,
  startStocktake,
} from './stocktake-helpers';

/**
 * axe (WCAG 2.2 A/AA incl. contrast) in light and dark for the stocktake screens (M3-STK-03): the
 * list (empty and with stocktakes), the new stocktake dialog (and its error), one stocktake while
 * counting (with a scan answer, on the variance tab, as an Auditor), the finish dialog (before and
 * after), the cancel dialog and a completed stocktake. Then the same screens at 375, 768 and 1440 px.
 */
interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

/** A stocktake of Room 101 with one found, one missing, one unexpected and one unknown. */
async function counted(page: Page, name: string) {
  await loadApp(page);
  const s = await startStocktake(page, name, ROOM_101);
  const tags = await shelfTags(page, ROOM_101, 2);
  const [stray] = await shelfTags(page, ROOM_204, 1);
  await scan(page, s.id, tags[0]!);
  await scan(page, s.id, stray!);
  await scan(page, s.id, 'NOT-A-TAG-1');
  return { s, tags, stray: stray! };
}

const SCENARIOS: Scenario[] = [
  {
    name: 'stocktakes: first use',
    open: async (p) => {
      await p.goto('/stocktakes');
      await expect(p.getByRole('heading', { name: 'No stocktakes yet' })).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'stocktakes: list with stocktakes',
    open: async (p) => {
      await counted(p, 'Room 101 count');
      await p.goto('/stocktakes');
      await expect(p.getByRole('row', { name: /Room 101 count/ })).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'stocktakes: new stocktake dialog',
    open: async (p) => {
      await p.goto('/stocktakes');
      await p.getByRole('button', { name: 'New stocktake' }).first().click();
      await expect(p.getByRole('dialog', { name: 'New stocktake' })).toBeVisible();
    },
  },
  {
    name: 'stocktakes: new stocktake dialog with an error',
    open: async (p) => {
      await p.goto('/stocktakes');
      await p.getByRole('button', { name: 'New stocktake' }).first().click();
      const dialog = p.getByRole('dialog', { name: 'New stocktake' });
      await dialog.getByRole('button', { name: 'Start stocktake' }).click();
      await expect(dialog.getByRole('alert').first()).toBeVisible();
    },
  },
  {
    name: 'stocktake: counting with a scan answer',
    open: async (p) => {
      const { s } = await counted(p, 'Counting');
      await openStocktake(p, s.id);
      const field = p.getByRole('textbox', { name: 'Scan or type tag to confirm' });
      await field.fill('NOT-A-TAG-2');
      await field.press('Enter');
      await expect(p.getByTestId('stocktake-scan-result')).toContainText('Unknown code');
      await settled(p);
    },
  },
  {
    name: 'stocktake: needs attention with choices and a selection',
    open: async (p) => {
      const { s, stray } = await counted(p, 'Attention');
      await openStocktake(p, s.id, 'variance');
      await p.getByRole('checkbox', { name: `Select row ${stray}` }).check();
      await expect(p.getByRole('button', { name: 'Move here', exact: true })).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'stocktake: finish dialog',
    open: async (p) => {
      const { s } = await counted(p, 'Finishing');
      await openStocktake(p, s.id);
      await p.getByRole('button', { name: 'Finish stocktake...' }).click();
      const dialog = p.getByRole('dialog', { name: 'Finish Finishing' });
      await expect(dialog.getByTestId('finish-plan')).toContainText('Completing will');
    },
  },
  {
    name: 'stocktake: finish dialog with the result',
    open: async (p) => {
      const { s } = await counted(p, 'Finished');
      await openStocktake(p, s.id);
      await p.getByRole('button', { name: 'Finish stocktake...' }).click();
      const dialog = p.getByRole('dialog', { name: 'Finish Finished' });
      await expect(dialog.getByTestId('finish-plan')).toContainText('Completing will');
      await dialog.getByRole('button', { name: 'Complete stocktake' }).click();
      await expect(dialog.getByTestId('finish-result')).toBeVisible();
    },
  },
  {
    name: 'stocktake: cancel confirmation',
    open: async (p) => {
      await loadApp(p);
      const s = await startStocktake(p, 'To cancel');
      await openStocktake(p, s.id);
      await p.getByRole('button', { name: 'Cancel stocktake' }).click();
      await expect(p.getByRole('dialog', { name: 'Cancel To cancel?' })).toBeVisible();
    },
  },
  {
    name: 'stocktake: completed',
    open: async (p) => {
      const { s } = await counted(p, 'Done count');
      const done = await p.evaluate(async (id) => {
        const res = await fetch(`/v1/stocktakes/${id}/complete`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-csrf-token': 'csrf-e2e',
            'idempotency-key': `a11y-${Date.now()}-complete`,
          },
          body: JSON.stringify({ missing_action: 'mark_lost', unexpected_action: 'move' }),
        });
        return res.status;
      }, s.id);
      expect(done).toBe(200);
      await openStocktake(p, s.id, 'variance');
      await expect(p.getByTestId('stocktake-resolutions')).toBeVisible();
      await settled(p);
    },
  },
];

const AUDITOR: Scenario = {
  name: 'stocktake: counting as an auditor',
  open: async (p) => {
    const { s } = await counted(p, 'Auditor view');
    await openStocktake(p, s.id, 'unexpected');
    await expect(p.getByText(/You can finish with Ignore only/).first()).toBeVisible();
    await settled(p);
  },
};

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: ${scenario.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.open(page);
      expect(await violations(page)).toEqual([]);
    });
  }
  test.describe(`as an auditor (${scheme})`, () => {
    test.use({ session: MOCK_ACCOUNTS.auditor });
    test(`axe: ${AUDITOR.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await AUDITOR.open(page);
      expect(await violations(page)).toEqual([]);
    });
  });
}

/** The screens at the three reference widths: no page-level horizontal scroll, dialogs inside the screen. */
test.describe('responsive layout of the stocktake screens (375, 768, 1440)', () => {
  const FIT = [
    'stocktakes: list with stocktakes',
    'stocktakes: new stocktake dialog',
    'stocktake: counting with a scan answer',
    'stocktake: needs attention with choices and a selection',
    'stocktake: finish dialog',
    'stocktake: completed',
  ];
  for (const width of [375, 768, 1440]) {
    for (const scenario of SCENARIOS.filter((s) => FIT.includes(s.name))) {
      test(`${scenario.name} has no horizontal page scroll at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await scenario.open(page);
        await settled(page);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        const dialog = page.getByRole('dialog');
        if (await dialog.count()) {
          const box = (await dialog.first().boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
      });
    }
  }
});
