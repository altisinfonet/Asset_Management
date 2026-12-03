import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskScreen } from '@/app/(app)/loaners/desk/desk-screen';
import { StocktakeView } from '@/app/(app)/stocktakes/view/stocktake-view';
import { AppShell } from '@/components/app-shell/app-shell';
import { loanersApi } from '@/lib/loaners/api';
import { assetsApi } from '@/lib/registry/api';
import { scanTimings } from '@/lib/scan/camera/timings';
import { stocktakesApi } from '@/lib/stocktakes/api';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { uid } from '@/mocks/registry-fixtures';
import { registry } from '@/mocks/registry-state';
import { installBrowserCamera } from '@/test/camera';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/**
 * M3-WEB-01 on the real screens: a code read by the camera goes through the screen's own scan handler,
 * exactly like a typed or wedge-scanned code (the browser's camera and BarcodeDetector are faked).
 */
let browser: ReturnType<typeof installBrowserCamera>;
beforeEach(() => {
  resetRouter();
  window.localStorage.clear();
  scanTimings.clear();
  browser = installBrowserCamera();
});
afterEach(() => browser.restore());

const cameraDialog = () => screen.findByRole('dialog', { name: 'Scan with camera' });

describe('scan panel', () => {
  async function shell() {
    seedSession(MOCK_ACCOUNTS.owner);
    renderApp(
      <AppShell>
        <p>page content</p>
      </AppShell>,
    );
    await screen.findByTestId('tenant-name');
  }

  it('open mode: one read opens the asset like a typed tag, then the camera is off', async () => {
    await shell();
    const asset = (await assetsApi.list({ sort: ['asset_tag'], limit: 1 })).data[0]!;
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Scan assets' }));
    const panel = await screen.findByRole('dialog', { name: 'Scan assets' });
    await user.click(within(panel).getByRole('button', { name: 'Scan with camera' }));
    await cameraDialog();
    browser.state.sees = asset.asset_tag;
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${asset.id}&scanned=1`),
    );
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(browser.camera.tracks[0]!.stop).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Scan with camera' })).toBeNull(),
    );
    // the same announcement as a typed scan
    expect(screen.getByTestId('scan-announcement')).toHaveTextContent(`Opened ${asset.asset_tag}`);
    await waitFor(() => expect(scanTimings.list()).toHaveLength(1));
    expect(scanTimings.list()[0]).toMatchObject({ decoder: 'native', outcome: 'ok' });
  });

  it('check-in mode: the camera keeps scanning and every read lands in the batch log', async () => {
    await shell();
    const [first, second] = (
      await assetsApi.list({ assigned: true, sort: ['asset_tag'], limit: 2 })
    ).data;
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Scan assets' }));
    const panel = await screen.findByRole('dialog', { name: 'Scan assets' });
    await user.click(within(panel).getByRole('combobox', { name: 'When I scan' }));
    await user.click(await screen.findByRole('option', { name: 'Check in' }));
    await user.click(within(panel).getByRole('button', { name: 'Scan with camera' }));
    const camera = await cameraDialog();
    const status = within(camera).getByTestId('camera-scan-status');

    browser.state.sees = first!.asset_tag;
    await waitFor(() => expect(status).toHaveTextContent(`${first!.asset_tag} checked in.`));
    browser.state.sees = second!.asset_tag;
    await waitFor(() => expect(status).toHaveTextContent(`${second!.asset_tag} checked in.`));
    expect(router.push).not.toHaveBeenCalled();
    expect((await assetsApi.get(first!.id)).value.current_assignment).toBeNull();

    await user.click(within(camera).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(browser.camera.tracks[0]!.stop).toHaveBeenCalled();
    const log = within(panel).getByTestId('scan-log');
    expect(log).toHaveTextContent(`${first!.asset_tag} checked in.`);
    expect(log).toHaveTextContent(`${second!.asset_tag} checked in.`);
  });
});

describe('stocktake counting', () => {
  it('counts a camera read like a typed one, and a label held in view only once', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const room = uid('location', 3);
    const created = await stocktakesApi.create({ location_id: room, name: 'Camera count' });
    window.history.pushState({}, '', `/stocktakes/view?id=${created.id}`);
    const data = registry();
    const tag = data.assets
      .filter(
        (a) =>
          a.location_id === room &&
          !a.archived_at &&
          !a.current_assignment &&
          data.statusLabels.find((s) => s.id === a.status_id)?.state_type === 'deployable',
      )
      .map((a) => a.asset_tag)
      .sort()[0]!;
    const user = userEvent.setup();
    renderApp(<StocktakeView />);
    await screen.findByRole('textbox', { name: 'Scan or type tag to confirm' });
    await user.click(screen.getByRole('button', { name: 'Scan with camera' }));
    const camera = await cameraDialog();
    browser.state.sees = tag;
    await waitFor(() =>
      expect(within(camera).getByTestId('camera-scan-status')).toHaveTextContent(`Found ${tag}`),
    );
    // held in view: the frames keep showing it, but it is sent once
    await new Promise((r) => setTimeout(r, 600));
    expect((await stocktakesApi.get(created.id)).counts).toMatchObject({ found: 1 });
    browser.state.sees = 'NO-SUCH-CODE';
    await waitFor(() =>
      expect(within(camera).getByTestId('camera-scan-status')).toHaveTextContent(
        'Unknown code: NO-SUCH-CODE',
      ),
    );
    expect((await stocktakesApi.get(created.id)).counts).toMatchObject({ found: 1, unknown: 1 });
    // the page's own result line says the same
    expect(screen.getByTestId('stocktake-scan-result')).toHaveTextContent(
      'Unknown code: NO-SUCH-CODE',
    );
  });
});

describe('loaner desk', () => {
  it('adds a device read by the camera to the list to lend', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    window.history.pushState({}, '', '/loaners/desk');
    const staff = (await loanersApi.pools()).data.find((p) => p.name.startsWith('Staff'))!;
    const tag = (await loanersApi.members(staff.id, { available: true })).data[0]!.asset!.asset_tag;
    const user = userEvent.setup();
    renderApp(<DeskScreen />, { workflows: true });
    await screen.findByLabelText('Device');
    await user.click(screen.getByRole('button', { name: 'Scan with camera' }));
    const camera = await cameraDialog();
    browser.state.sees = tag;
    await waitFor(() =>
      expect(within(camera).getByTestId('camera-scan-status')).toHaveTextContent(`Read ${tag}.`),
    );
    browser.state.sees = 'ZZ-NOTHING';
    await waitFor(() =>
      expect(within(camera).getByTestId('camera-scan-status')).toHaveTextContent('ZZ-NOTHING'),
    );
    await user.keyboard('{Escape}');
    const queue = await screen.findByRole('list', { name: 'Devices to lend' });
    expect(within(queue).getAllByRole('listitem')).toHaveLength(1);
    expect(queue).toHaveTextContent(tag);
  });
});
