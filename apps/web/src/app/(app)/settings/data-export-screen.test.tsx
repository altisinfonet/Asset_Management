import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataExportsApi } from '@/lib/data-export/api';
import { MOCK_ZIP_URL } from '@/mocks/data-export-handlers';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { SettingsGate } from './settings-gate';
import { SettingsNav } from './settings-nav';
import { SettingsSectionScreen } from './settings-section';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const history = () => screen.findByRole('table', { name: 'Data exports' });

describe('Settings > Data export (M4-SHA-02)', () => {
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
  });
  afterEach(() => vi.restoreAllMocks());

  it('explains what the file holds and lists the history with a download for the ready export', async () => {
    const { container } = renderApp(<SettingsSectionScreen section="data-export" />);
    expect(await screen.findByRole('heading', { name: 'Data export' })).toBeVisible();
    expect(screen.getByText('What is in the file')).toBeVisible();
    expect(screen.getByText('Never in the file')).toBeVisible();
    expect(screen.getByText(/Passwords, two-step verification secrets/)).toBeVisible();
    expect(screen.getByTestId('data-export-parts').querySelectorAll('li')).toHaveLength(6);
    const table = await history();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Ready');
    expect(rows[0]).toHaveTextContent('Alice Owner');
    expect(rows[0]).toHaveTextContent('64 files');
    expect(within(rows[0]!).getByRole('button', { name: /^Download the export of/ })).toBeVisible();
    expect(rows[1]).toHaveTextContent('Deleted after 7 days');
    expect(within(rows[1]!).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export all data' })).toBeEnabled();
    await expectNoA11yViolations(container);
  });

  it('download asks the API for a link and hands it to the browser', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const download = vi.spyOn(dataExportsApi, 'download');
    renderApp(<SettingsSectionScreen section="data-export" />);
    const table = await history();
    await user.click(within(table).getByRole('button', { name: /^Download the export of/ }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(download).toHaveBeenCalledTimes(1);
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.href).toBe(MOCK_ZIP_URL);
    expect(link.download).toMatch(/^data-export-\d{4}-\d{2}-\d{2}\.zip$/);
  });

  it('starts an export, shows its progress and phase, then the ready message and a new row', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="data-export" />);
    await history();
    await user.click(screen.getByRole('button', { name: 'Export all data' }));
    expect(await screen.findByTestId('data-export-current')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Export all data' })).toBeDisabled();
    // the page reads the export every two seconds: running with a phase and a progress bar
    const bar = await screen.findByRole('progressbar', { name: 'Export progress' });
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '20'), { timeout: 4000 });
    expect(screen.getByText('Writing data/assets.csv')).toBeVisible();
    expect(screen.getByTestId('data-export-state')).toHaveTextContent('Making the file · 20% done');
    // move the mock on (every read advances it) so the next poll finds it finished
    const id = (await dataExportsApi.list()).data[0]!.id;
    await dataExportsApi.get(id);
    await dataExportsApi.get(id);
    expect(
      await screen.findByText('Your data export is ready', undefined, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByTestId('data-export-current')).not.toBeInTheDocument();
    await waitFor(async () =>
      expect(
        within(await history())
          .getAllByRole('row')
          .slice(1),
      ).toHaveLength(3),
    );
    expect(screen.getByRole('button', { name: 'Export all data' })).toBeEnabled();
  }, 15_000);

  it('says so when an export is already being made (409)', async () => {
    const user = userEvent.setup();
    renderApp(<SettingsSectionScreen section="data-export" />);
    await history();
    // somebody else started one a moment ago
    await dataExportsApi.create();
    await user.click(screen.getByRole('button', { name: 'Export all data' }));
    expect(
      await screen.findByText('An export is already being made. Wait for it to finish.'),
    ).toBeVisible();
    expect(await screen.findByTestId('data-export-current')).toBeVisible();
  });

  it('is not offered to anyone without organisation:manage', async () => {
    for (const email of [MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      window.history.pushState({}, '', '/settings/data-export');
      const view = renderApp(
        <>
          <SettingsNav />
          <SettingsGate>
            <SettingsSectionScreen section="data-export" />
          </SettingsGate>
        </>,
      );
      const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
      await waitFor(() => expect(within(nav).getAllByRole('link').length).toBeGreaterThan(0));
      expect(within(nav).queryByRole('link', { name: 'Data export' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Export all data' })).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('Settings > Organisation points an Administrator to the data export', async () => {
    renderApp(<SettingsSectionScreen section="organisation" />);
    expect(
      await screen.findByRole('link', { name: 'Export it from Settings, Data export.' }),
    ).toHaveAttribute('href', '/settings/data-export');
  });
});
