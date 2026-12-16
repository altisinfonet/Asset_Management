import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { snipeApi, type SnipeItRun } from '@/lib/snipeit/api';
import {
  MOCK_ACCOUNTS,
  MOCK_SNIPE_FLAKY_TOKEN,
  MOCK_SNIPE_FLOOD_TOKEN,
  MOCK_SNIPE_TOKEN,
} from '@/mocks/fixtures';
import { resetMockSnipeTiming, setMockSnipeTiming } from '@/mocks/snipeit-handlers';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { ImportsScreen } from '../imports-screen';
import { JobScreen } from '../job/job-screen';
import { NewImportScreen } from '../new/new-import-screen';
import SnipeItLayout from './layout';
import { RunScreen } from './run/run-screen';
import { SnipeItScreen } from './snipeit-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const URL_OK = 'https://snipe.example.com';
const SLOW = { timeout: 6000 };

async function until(id: string, state: SnipeItRun['state']): Promise<SnipeItRun> {
  for (let i = 0; i < 400; i += 1) {
    const run = (await snipeApi.getRun(id)).value;
    if (run.state === state) return run;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`the run never reached ${state}`);
}

const startRun = (token = MOCK_SNIPE_TOKEN) =>
  snipeApi.createRun({ connection: { base_url: URL_OK, token } });

const openRun = (id: string) => window.history.pushState({}, '', `/imports/snipeit/run?id=${id}`);

beforeEach(() => {
  resetRouter();
  seedSession(MOCK_ACCOUNTS.owner);
  setMockSnipeTiming({ start: 0, stepMs: 1, throttleMs: 0, dryMs: 1, fetchRows: 500 });
});
afterEach(() => resetMockSnipeTiming());

describe('Snipe-IT import: access', () => {
  it('shows the 403 screen to a Viewer and an Asset manager', async () => {
    for (const account of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager]) {
      seedSession(account);
      const view = renderApp(
        <SnipeItLayout>
          <p>inside</p>
        </SnipeItLayout>,
      );
      expect(await screen.findByTestId('access-denied')).toBeInTheDocument();
      expect(screen.queryByText('inside')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('offers Snipe-IT on the imports list and the new import screen only to an administrator', async () => {
    const owner = renderApp(<ImportsScreen />);
    expect(await screen.findByRole('link', { name: 'Import from Snipe-IT' })).toHaveAttribute(
      'href',
      '/imports/snipeit',
    );
    owner.unmount();
    renderApp(<NewImportScreen />);
    expect(await screen.findByRole('heading', { name: 'Import from Snipe-IT' })).toBeVisible();
  });

  it('does not offer Snipe-IT to an Asset manager', async () => {
    seedSession(MOCK_ACCOUNTS.manager);
    renderApp(<ImportsScreen />);
    await screen.findByRole('heading', { name: 'Imports' });
    await waitFor(() =>
      expect(screen.queryByRole('link', { name: 'Import from Snipe-IT' })).not.toBeInTheDocument(),
    );
  });
});

describe('Snipe-IT import: runs and saved connections', () => {
  it('lists runs and saved connections, tests and deletes a connection', async () => {
    const user = userEvent.setup();
    await snipeApi.createConnection({
      provider: 'snipeit',
      label: 'Production',
      base_url: URL_OK,
      token: MOCK_SNIPE_TOKEN,
    });
    const run = await startRun();
    await until(run.id, 'fetched');
    renderApp(<SnipeItScreen />);
    expect(await screen.findByRole('link', { name: 'New Snipe-IT import' })).toHaveAttribute(
      'href',
      '/imports/snipeit/run',
    );
    const runs = await screen.findByRole('table', { name: 'Snipe-IT imports' });
    expect(await within(runs).findByText('Ready for a dry run')).toBeVisible();
    expect(
      within(runs).getByRole('link', { name: /^Continue the import from snipe.example.com/ }),
    ).toHaveAttribute('href', `/imports/snipeit/run?id=${run.id}`);

    const connections = screen.getByRole('table', { name: 'Saved Snipe-IT connections' });
    expect(await within(connections).findByText('Production')).toBeVisible();
    expect(within(connections).getByText('Not tested yet')).toBeVisible();
    expect(document.body.textContent).not.toContain(MOCK_SNIPE_TOKEN);
    await expectNoA11yViolations();

    await user.click(
      within(connections).getByRole('button', { name: 'Test the connection Production' }),
    );
    expect(await screen.findByText('Production: the connection works.')).toBeVisible();
    expect(await within(connections).findByText(/^Worked on /)).toBeVisible();
    expect(
      within(connections).getByRole('link', {
        name: 'Start an import with the connection Production',
      }),
    ).toHaveAttribute('href', expect.stringContaining('/imports/snipeit/run?connection='));

    await user.click(
      within(connections).getByRole('button', { name: 'Delete the connection Production' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete the connection Production?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete connection' }));
    expect(
      await screen.findByText(
        'No saved connections. A connection is only kept when you choose to save it.',
      ),
    ).toBeVisible();
  });
});

describe('Snipe-IT import: a new run', () => {
  it('tests the connection in plain words: refused token, private address, then a working one', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/imports/snipeit/run');
    renderApp(<RunScreen />);
    expect(await screen.findByRole('heading', { name: 'Connect to Snipe-IT' })).toBeVisible();
    expect(screen.getByTestId('snipeit-step-caption')).toHaveTextContent('Step 1 of 5: Connect');

    // nothing entered: the fields say what is missing
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Enter the address of your Snipe-IT.')).toBeVisible();
    expect(screen.getByText('Enter the API token.')).toBeVisible();

    const address = screen.getByLabelText(/^Snipe-IT address/);
    const token = screen.getByLabelText(/^API token/);
    expect(token).toHaveAttribute('type', 'password');
    await user.type(address, URL_OK);
    await user.type(token, 'not-the-token');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByTestId('snipeit-test-result')).toHaveTextContent(
      /Snipe-IT refused the API token/,
    );

    await user.clear(address);
    await user.type(address, 'https://169.254.169.254');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByTestId('snipeit-test-result')).toHaveTextContent(
      /private or internal network/,
    );

    await user.clear(address);
    await user.type(address, `${URL_OK}/api/v1`);
    await user.clear(token);
    await user.type(token, MOCK_SNIPE_TOKEN);
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    const ok = await screen.findByTestId('snipeit-test-result');
    expect(ok).toHaveTextContent('Connected. Snipe-IT has 300 assets this token can read.');
    expect(ok).toHaveTextContent(/Reading everything takes about \d+ minutes?\./);
    await expectNoA11yViolations();
  });

  it('chooses what to import, with history and files, and starts the run', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/imports/snipeit/run');
    renderApp(<RunScreen />);
    await user.type(await screen.findByLabelText(/^Snipe-IT address/), URL_OK);
    await user.type(screen.getByLabelText(/^API token/), MOCK_SNIPE_TOKEN);
    await user.click(
      screen.getByRole('checkbox', { name: 'Save this connection for repeat imports' }),
    );
    await user.type(screen.getByLabelText('Name of the connection (optional)'), 'Snipe prod');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await screen.findByText(/Connected\./);
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Choose what to import' })).toBeVisible();
    const group = screen.getByRole('group', { name: 'What to import' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(15);
    for (const box of within(group).getAllByRole('checkbox')) expect(box).toBeChecked();
    expect(
      screen.getByText(/Who had each asset and when.*Adds about \d+ minutes?\./),
    ).toBeVisible();
    await expectNoA11yViolations();

    // none chosen is refused in place
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await user.click(screen.getByRole('button', { name: 'Start reading from Snipe-IT' }));
    expect(await screen.findByText('Choose at least one kind of data.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(within(group).getByRole('checkbox', { name: 'Maintenances (repairs)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Include check-out history' }));

    await user.click(screen.getByRole('button', { name: 'Start reading from Snipe-IT' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    const target = router.replace.mock.calls[0]![0] as string;
    expect(target).toMatch(/^\/imports\/snipeit\/run\?id=/);
    const id = new URLSearchParams(target.split('?')[1]).get('id')!;
    const run = (await snipeApi.getRun(id)).value;
    expect(run.objects).not.toContain('maintenances');
    expect(run.objects).toHaveLength(14);
    expect(run.include_history).toBe(true);
    expect(run.include_files).toBe(false);
    // saved for repeat imports, token never returned
    const saved = await snipeApi.listConnections();
    expect(saved.map((c) => c.label)).toEqual(['Snipe prod']);
  });

  it('starts from a saved connection', async () => {
    const user = userEvent.setup();
    const saved = await snipeApi.createConnection({
      provider: 'snipeit',
      label: 'Production',
      base_url: URL_OK,
      token: MOCK_SNIPE_TOKEN,
    });
    window.history.pushState({}, '', `/imports/snipeit/run?connection=${saved.value.id}`);
    renderApp(<RunScreen />);
    expect(await screen.findByRole('radio', { name: 'Use a saved connection' })).toBeChecked();
    expect(await screen.findByRole('combobox', { name: /Saved connection/ })).toHaveValue(
      saved.value.id,
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Start reading from Snipe-IT' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    const runs = await snipeApi.listRuns();
    expect(runs.data[0]!.connection_id).toBe(saved.value.id);
  });
});

describe('Snipe-IT import: one run', () => {
  it('shows reading progress, a throttled wait and Cancel', async () => {
    const user = userEvent.setup();
    setMockSnipeTiming({ start: 0, stepMs: 20, fetchRows: 40, throttleMs: 60_000 });
    const run = await startRun();
    openRun(run.id);
    renderApp(<RunScreen />);
    expect(await screen.findByRole('heading', { name: 'Reading from Snipe-IT' })).toBeVisible();
    expect(screen.getByTestId('snipeit-step-caption')).toHaveTextContent(
      'Step 3 of 5: Read from Snipe-IT',
    );
    expect(await screen.findByTestId('snipeit-throttled', {}, SLOW)).toHaveTextContent(
      /Snipe-IT asked us to slow down; continuing at /,
    );
    expect(screen.getByTestId('snipeit-progress-text')).toHaveTextContent(/Reading assets: /);
    await expectNoA11yViolations();
    await user.click(screen.getByRole('button', { name: 'Cancel import' }));
    expect(await screen.findByRole('heading', { name: 'Import cancelled' }, SLOW)).toBeVisible();
  });

  it('runs the dry run, shows the reconciliation, links the child imports, imports and reports', async () => {
    const user = userEvent.setup();
    const run = await startRun();
    await until(run.id, 'fetched');
    openRun(run.id);
    renderApp(<RunScreen />);
    expect(await screen.findByRole('table', { name: 'What was read from Snipe-IT' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Run the dry run' }));

    const plan = await screen.findByRole('table', { name: 'What the dry run would do' }, SLOW);
    expect(screen.getByTestId('snipeit-step-caption')).toHaveTextContent('Step 4 of 5: Dry run');
    const assets = within(plan).getByRole('row', { name: /^Assets/ });
    expect(
      within(assets)
        .getAllByRole('cell')
        .map((c) => c.textContent),
    ).toEqual(expect.arrayContaining(['300', '295', '2', '3']));
    const review = within(plan).getByRole('link', { name: 'Review rows of Assets' });
    const reviewed = (await snipeApi.getRun(run.id)).value;
    expect(review).toHaveAttribute('href', `/imports/job?id=${reviewed.child_imports.asset}`);
    // the reasons fold away
    await user.click(within(assets).getByText(/^Why \(2 notes\)/));
    expect(
      within(assets).getByText(/The model of the asset was deleted in Snipe-IT\./),
    ).toBeVisible();
    expect(screen.getByText(/records have problems and will not be imported/)).toBeVisible();
    await expectNoA11yViolations();

    await user.click(screen.getByRole('button', { name: /^Import \d+ records$/ }));
    expect(await screen.findByRole('heading', { name: 'Import finished' }, SLOW)).toBeVisible();
    const result = screen.getByRole('table', { name: 'What was imported' });
    expect(within(result).getByRole('row', { name: /^Assets/ })).toHaveTextContent('295');
    expect(
      screen.getByText(/records that came from Snipe-IT are updated, never created twice/),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Start another Snipe-IT import' })).toHaveAttribute(
      'href',
      '/imports/snipeit/run',
    );
    await expectNoA11yViolations();
  });

  it('opens a child import on the existing dry-run screen, imported from the run', async () => {
    const run = await startRun();
    await until(run.id, 'fetched');
    await snipeApi.dryRun(run.id);
    const reviewed = await until(run.id, 'dry_run_done');
    window.history.pushState({}, '', `/imports/job?id=${reviewed.child_imports.person}`);
    renderApp(<JobScreen />);
    expect(await screen.findByRole('heading', { name: 'Dry run' })).toBeVisible();
    expect(await screen.findByTestId('import-tile-skip')).toHaveTextContent('1');
    expect(screen.getByTestId('import-from-snipeit')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Import \d+ rows?$/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the Snipe-IT import' })).toHaveAttribute(
      'href',
      '/imports/snipeit',
    );
  });

  it('a run that went past what one import may stage says so in a plain sentence (security review 2026-12-16)', async () => {
    const run = await startRun(MOCK_SNIPE_FLOOD_TOKEN);
    await until(run.id, 'failed');
    openRun(run.id);
    renderApp(<RunScreen />);
    expect(await screen.findByRole('heading', { name: 'The import stopped' })).toBeVisible();
    expect(screen.getByTestId('snipeit-error')).toHaveTextContent(
      /Snipe-IT sent more data than one import may hold on your plan/,
    );
  });

  it('resumes a failed run', async () => {
    const user = userEvent.setup();
    const run = await startRun(MOCK_SNIPE_FLAKY_TOKEN);
    await until(run.id, 'failed');
    openRun(run.id);
    renderApp(<RunScreen />);
    expect(await screen.findByRole('heading', { name: 'The import stopped' })).toBeVisible();
    expect(screen.getByTestId('snipeit-error')).toHaveTextContent(/did not answer in time/);
    expect(screen.getByText('It stopped while reading from Snipe-IT.')).toBeVisible();
    await expectNoA11yViolations();
    await user.click(screen.getByRole('button', { name: 'Resume' }));
    expect(await screen.findByRole('button', { name: 'Run the dry run' }, SLOW)).toBeVisible();
  });

  it('explains that a run whose connection is gone needs a new import', async () => {
    const saved = await snipeApi.createConnection({
      provider: 'snipeit',
      label: 'Flaky',
      base_url: URL_OK,
      token: MOCK_SNIPE_FLAKY_TOKEN,
    });
    const run = await snipeApi.createRun({ connection_id: saved.value.id });
    await until(run.id, 'failed');
    await snipeApi.deleteConnection(saved.value.id);
    openRun(run.id);
    renderApp(<RunScreen />);
    expect(
      await screen.findByText(/The connection of this import was deleted, so it cannot carry on/),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start another Snipe-IT import' })).toBeVisible();
  });

  it('says so when the run does not exist', async () => {
    openRun('0190a6b2-0052-7000-8000-000000000999');
    renderApp(<RunScreen />);
    expect(
      await screen.findByText('This Snipe-IT import does not exist, or you cannot see it.'),
    ).toBeVisible();
  });
});
