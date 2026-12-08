import type { Page } from '@playwright/test';
import { MOCK_SNIPE_FLAKY_TOKEN, MOCK_SNIPE_TOKEN } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { api, loadApp } from './w3-helpers';

/**
 * axe (WCAG 2.2 A/AA incl. contrast) in light and dark for the screens of the Snipe-IT importer
 * (M5-SNIPE-04): the runs and saved connections, connect with a test result, choose, reading, the dry
 * run review, finished and failed. Then the same screens at 375, 768 and 1440 px: no horizontal page
 * scroll. Runs are arranged through the mock API and waited for (the mock reads in about ten seconds).
 */
interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

interface RunLite {
  id: string;
  state: string;
  dry_run_digest: string | null;
}

const LONG = { timeout: 30_000 };

async function runAt(
  page: Page,
  state: 'fetching' | 'fetched' | 'dry_run_done' | 'completed' | 'failed',
): Promise<string> {
  await loadApp(page);
  const token = state === 'failed' ? MOCK_SNIPE_FLAKY_TOKEN : MOCK_SNIPE_TOKEN;
  const created = await api<RunLite>(page, 'POST', '/v1/integrations/snipeit/runs', {
    connection: { base_url: 'https://snipe.example.com', token },
  });
  const id = created.json.id;
  const wait = async (target: string) => {
    await expect
      .poll(
        async () =>
          (await api<RunLite>(page, 'GET', `/v1/integrations/snipeit/runs/${id}`)).json.state,
        { timeout: 30_000, intervals: [500] },
      )
      .toBe(target);
  };
  if (state === 'fetching') return id;
  if (state === 'failed') {
    await wait('failed');
    return id;
  }
  await wait('fetched');
  if (state === 'fetched') return id;
  await api(page, 'POST', `/v1/integrations/snipeit/runs/${id}/dry-run`);
  await wait('dry_run_done');
  if (state === 'dry_run_done') return id;
  const run = await api<RunLite>(page, 'GET', `/v1/integrations/snipeit/runs/${id}`);
  await api(page, 'POST', `/v1/integrations/snipeit/runs/${id}/commit`, {
    dry_run_digest: run.json.dry_run_digest,
  });
  await wait('completed');
  return id;
}

const openRun = (page: Page, id: string) => page.goto(`/imports/snipeit/run?id=${id}`);

const SCENARIOS: Scenario[] = [
  {
    name: 'snipeit: runs and saved connections',
    open: async (p) => {
      await loadApp(p);
      await api(p, 'POST', '/v1/integrations/connections', {
        provider: 'snipeit',
        label: 'Snipe-IT production',
        base_url: 'https://snipe.example.com',
        token: MOCK_SNIPE_TOKEN,
      });
      await runAt(p, 'fetched');
      await p.goto('/imports/snipeit');
      await expect(
        p.getByRole('table', { name: 'Snipe-IT imports' }).getByText('Ready for a dry run'),
      ).toBeVisible();
      await expect(p.getByText('Snipe-IT production')).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'snipeit: connect with a working test',
    open: async (p) => {
      await p.goto('/imports/snipeit/run');
      await p.getByLabel(/^Snipe-IT address/).fill('https://snipe.example.com');
      await p.getByLabel(/^API token/).fill(MOCK_SNIPE_TOKEN);
      await p.getByRole('checkbox', { name: 'Save this connection for repeat imports' }).click();
      await p.getByRole('button', { name: 'Test connection' }).click();
      await expect(p.getByTestId('snipeit-test-result')).toContainText('Connected.');
    },
  },
  {
    name: 'snipeit: connect with a refused token',
    open: async (p) => {
      await p.goto('/imports/snipeit/run');
      await p.getByLabel(/^Snipe-IT address/).fill('https://snipe.example.com');
      await p.getByLabel(/^API token/).fill('wrong');
      await p.getByRole('button', { name: 'Test connection' }).click();
      await expect(p.getByTestId('snipeit-test-result')).toContainText('refused the API token');
    },
  },
  {
    name: 'snipeit: choose what to import',
    open: async (p) => {
      await p.goto('/imports/snipeit/run');
      await p.getByLabel(/^Snipe-IT address/).fill('https://snipe.example.com');
      await p.getByLabel(/^API token/).fill(MOCK_SNIPE_TOKEN);
      await p.getByRole('button', { name: 'Test connection' }).click();
      await expect(p.getByTestId('snipeit-test-result')).toContainText('Connected.');
      await p.getByRole('button', { name: 'Next' }).click();
      await expect(p.getByRole('heading', { name: 'Choose what to import' })).toBeVisible();
    },
  },
  {
    name: 'snipeit: reading from Snipe-IT',
    open: async (p) => {
      const id = await runAt(p, 'fetching');
      await openRun(p, id);
      await expect(p.getByRole('heading', { name: 'Reading from Snipe-IT' })).toBeVisible();
      await expect(p.getByTestId('snipeit-progress-text')).toContainText(/Reading /);
    },
  },
  {
    name: 'snipeit: dry run review',
    open: async (p) => {
      const id = await runAt(p, 'dry_run_done');
      await openRun(p, id);
      await expect(p.getByRole('table', { name: 'What the dry run would do' })).toBeVisible(LONG);
      await p
        .getByRole('table', { name: 'What the dry run would do' })
        .getByRole('row', { name: /^Assets/ })
        .getByText(/^Why \(/)
        .click();
      await settled(p);
    },
  },
  {
    name: 'snipeit: finished report',
    open: async (p) => {
      const id = await runAt(p, 'completed');
      await openRun(p, id);
      await expect(p.getByRole('heading', { name: 'Import finished' })).toBeVisible(LONG);
      await settled(p);
    },
  },
  {
    name: 'snipeit: failed with resume',
    open: async (p) => {
      const id = await runAt(p, 'failed');
      await openRun(p, id);
      await expect(p.getByRole('button', { name: 'Resume' })).toBeVisible(LONG);
      await settled(p);
    },
  },
];

test.describe.configure({ timeout: 120_000 });

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: ${scenario.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.open(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}

test.describe('responsive layout of the Snipe-IT screens (375, 768, 1440)', () => {
  const FIT = [
    'snipeit: runs and saved connections',
    'snipeit: choose what to import',
    'snipeit: dry run review',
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
      });
    }
  }
});
