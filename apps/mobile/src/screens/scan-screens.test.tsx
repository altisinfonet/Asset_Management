/**
 * The scanner (MOB-02, M3-SCAN-01) and the asset card (MOB-03, M3-SCAN-02) with the camera of
 * jest.setup.js standing in for Expo Go's: what a read does, repeated reads, the permission states,
 * typing the tag, continuous scan, the torch, the card's states and the actions per role.
 */
import { ApiError } from '@assettracker/api-client';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking, RefreshControl } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { takeHandoff } from '@/lib/asset-card';
import { NetworkError } from '@/lib/auth-client';
import { ScanTimings } from '@/lib/scan-timings';
import { AssetCardScreen } from './AssetCardScreen';
import { ScanScreen } from './ScanScreen';

type CameraProps = {
  enableTorch?: boolean;
  barcodeScannerSettings?: { barcodeTypes: string[] };
  onBarcodeScanned?: unknown;
};
const camera = (
  jest.requireMock('expo-camera') as {
    __camera: {
      permission: Record<string, unknown>;
      props: CameraProps | null;
      scan: (data: string) => boolean;
    };
  }
).__camera;
const GRANTED = { granted: true, canAskAgain: true, status: 'granted', expires: 'never' };

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const asset = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  asset_tag: 'AT-00124',
  label_code: 'AB12CD34',
  name: 'Chromebook 3100',
  serial: '5CG1234XYZ',
  category_id: 'c1',
  status_id: 's1',
  custom_data: {},
  status: { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
  current_assignment: null,
  image_attachment_id: null,
  ...over,
});
const found = (a = asset(), allowed: string[] = ['checkout', 'transfer']) => ({
  match_type: 'label_code',
  entity_type: 'asset',
  asset: a,
  allowed_actions: allowed,
});

/** A fake typed client: resolve answers `resolve(code)`; the card's reads answer from `routes`. */
function fakeApi(resolve: (code: string) => unknown, routes: Record<string, unknown> = {}) {
  const GET = jest.fn(
    async (
      path: string,
      init?: { params?: { path?: { id?: string }; query?: { code?: string } } },
    ) => {
      if (path === '/v1/scan/resolve') {
        const answer = await resolve(init!.params!.query!.code!);
        if (answer instanceof Error) throw answer;
        return { data: answer };
      }
      const key = path.replace('{id}', init?.params?.path?.id ?? '');
      if (!(key in routes)) throw new ApiError('nope', 404);
      return { data: routes[key] };
    },
  );
  return { GET } as unknown as Parameters<typeof ScanScreen>[0]['api'] & { GET: typeof GET };
}

let t = 0;
const now = () => t;
const feedback = () => ({ found: jest.fn(), missed: jest.fn() });

beforeEach(() => {
  t = 1000;
  camera.permission = GRANTED;
});

async function read(data: string) {
  await act(async () => {
    camera.scan(data);
  });
}

describe('ScanScreen: a read', () => {
  it('reads QR, Code128 and DataMatrix; a label URL opens the card with the result handed over', async () => {
    const api = fakeApi(() => found());
    const onOpenAsset = jest.fn();
    const fb = feedback();
    await wrap(<ScanScreen api={api} active onOpenAsset={onOpenAsset} now={now} feedback={fb} />);
    expect(camera.props?.barcodeScannerSettings?.barcodeTypes).toEqual(
      expect.arrayContaining(['qr', 'code128', 'datamatrix']),
    );
    await read('http://192.168.1.101:3001/s/AB12CD34');
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('AB12CD34'));
    expect(api.GET).toHaveBeenCalledWith('/v1/scan/resolve', {
      params: { query: { code: 'AB12CD34' } },
    });
    expect(fb.found).toHaveBeenCalledTimes(1);
    expect(takeHandoff('AB12CD34')).toMatchObject({ startedAt: 1000, source: 'camera' });
    expect(screen.getByTestId('last-chip')).toHaveTextContent('Last: AT-00124  Chromebook 3100');
  });

  it('the same label held in view does not open the card twice; back on the scanner the next label is read', async () => {
    const api = fakeApi((code) => found(asset({ label_code: code, asset_tag: `T-${code}` })));
    const onOpenAsset = jest.fn();
    const ui = (active: boolean) => (
      <ScanScreen
        api={api}
        active={active}
        onOpenAsset={onOpenAsset}
        now={now}
        feedback={feedback()}
      />
    );
    const view = await wrap(ui(true));
    await read('AB12CD34');
    await read('AB12CD34');
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledTimes(1));
    // the card covers the scanner: no camera
    t = 5000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(false)}</SafeAreaProvider>);
    expect(camera.props).toBeNull();
    // back: the same label, still in view, waits 2 s; another label is read at once
    t = 30_000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(true)}</SafeAreaProvider>);
    await read('AB12CD34');
    expect(onOpenAsset).toHaveBeenCalledTimes(1);
    await read('CD34EF56');
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledTimes(2));
    expect(onOpenAsset).toHaveBeenLastCalledWith('CD34EF56');
    t = 33_000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(false)}</SafeAreaProvider>);
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(true)}</SafeAreaProvider>);
    t = 36_000;
    await read('AB12CD34');
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledTimes(3));
  });

  it('reads arriving while a lookup runs are dropped', async () => {
    let answer: (v: unknown) => void = () => undefined;
    const api = fakeApi(() => new Promise((r) => (answer = r)));
    const onOpenAsset = jest.fn();
    await wrap(
      <ScanScreen api={api} active onOpenAsset={onOpenAsset} now={now} feedback={feedback()} />,
    );
    await read('AB12CD34');
    expect(screen.getByText('Looking up…')).toBeTruthy();
    // the camera stops reporting while busy; a read that still arrives does nothing
    expect(camera.scan('CD34EF56')).toBe(false);
    await act(async () => answer(found()));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledTimes(1));
    expect(api.GET).toHaveBeenCalledTimes(1);
  });

  it('an unknown, foreign or out-of-scope code reads "No asset with that label"; Try again scans again', async () => {
    const api = fakeApi(() => new ApiError('not found', 404));
    const fb = feedback();
    const timings = new ScanTimings(() => undefined);
    const onOpenAsset = jest.fn();
    await wrap(
      <ScanScreen
        api={api}
        active
        onOpenAsset={onOpenAsset}
        now={now}
        feedback={fb}
        timings={timings}
      />,
    );
    t = 1000;
    await act(async () => {
      camera.scan('ZZ99ZZ99');
      t = 1250;
    });
    expect(await screen.findByText('No asset with that label')).toBeTruthy();
    expect(fb.missed).toHaveBeenCalledTimes(1);
    expect(timings.list()[0]).toMatchObject({ ms: 250, outcome: 'not-found', source: 'camera' });
    // while the answer is shown the camera does not look up again
    expect(camera.scan('ZZ99ZZ99')).toBe(false);
    expect(screen.getByRole('button', { name: 'Enter manually' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('try-again'));
    expect(screen.queryByText('No asset with that label')).toBeNull();
    t = 5000;
    await read('ZZ99ZZ99');
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    expect(onOpenAsset).not.toHaveBeenCalled();
  });

  it('back from Create asset (cancelled, or the new card opened): the old answer goes and the camera reads again (B.51)', async () => {
    let created = false;
    const api = fakeApi((code) =>
      created && code === 'AT-00950'
        ? found(asset({ label_code: 'NEWLABEL', asset_tag: 'AT-00950' }))
        : new ApiError('not found', 404),
    );
    const onOpenAsset = jest.fn();
    const onCreate = jest.fn();
    const ui = (active: boolean) => (
      <ScanScreen
        api={api}
        active={active}
        onOpenAsset={onOpenAsset}
        onCreate={onCreate}
        now={now}
        feedback={feedback()}
      />
    );
    const view = await wrap(ui(true));
    await read('AT-00950');
    expect(await screen.findByText('No asset with that label')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('create-asset'));
    expect(onCreate).toHaveBeenCalledWith('AT-00950');

    // the create sheet covers the scanner; Cancel brings it back
    t = 3000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(false)}</SafeAreaProvider>);
    t = 4000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(true)}</SafeAreaProvider>);
    expect(screen.queryByText('No asset with that label')).toBeNull();
    expect(screen.queryByTestId('scan-problem')).toBeNull();
    // the label still in view waits one repeat window; then it is read again
    await read('AT-00950');
    expect(api.GET).toHaveBeenCalledTimes(1);
    t = 6500;
    await read('AT-00950');
    await waitFor(() => expect(api.GET).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('No asset with that label')).toBeTruthy();

    // this time the asset is created and its card opened; back from the card: ready again
    await fireEvent.press(screen.getByTestId('create-asset'));
    created = true;
    t = 8000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(false)}</SafeAreaProvider>);
    t = 20_000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(true)}</SafeAreaProvider>);
    expect(screen.queryByText('No asset with that label')).toBeNull();
    t = 22_500;
    await read('AT-00950');
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('NEWLABEL'));
  });

  it('an answer on screen stays while the scanner stays in front (only Try again clears it)', async () => {
    const api = fakeApi(() => new ApiError('not found', 404));
    const ui = (subtitle: string) => (
      <ScanScreen
        api={api}
        active
        subtitle={subtitle}
        onOpenAsset={jest.fn()}
        now={now}
        feedback={feedback()}
      />
    );
    const view = await wrap(ui('Look up an asset'));
    await read('ZZ99ZZ99');
    expect(await screen.findByText('No asset with that label')).toBeTruthy();
    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        {ui('Scan the asset to check out')}
      </SafeAreaProvider>,
    );
    expect(screen.getByText('No asset with that label')).toBeTruthy();
  });

  it.each([
    [new ApiError('conflict', 409), 'Several assets have this serial number'],
    [new ApiError('slow down', 429, {}, 120), 'Too many lookups found nothing'],
    [new NetworkError(), 'No connection to the server'],
  ])('%s shows its own answer', async (error, title) => {
    const api = fakeApi(() => error);
    await wrap(
      <ScanScreen api={api} active onOpenAsset={jest.fn()} now={now} feedback={feedback()} />,
    );
    await read('5CG1234');
    expect(await screen.findByText(title)).toBeTruthy();
  });

  it('an accessory label says what it is and that the app shows assets only', async () => {
    const api = fakeApi(() => ({
      match_type: 'label_code',
      entity_type: 'accessory',
      accessory: { id: 'x', name: 'USB-C charger' },
      allowed_actions: [],
    }));
    await wrap(
      <ScanScreen api={api} active onOpenAsset={jest.fn()} now={now} feedback={feedback()} />,
    );
    await read('ACC12345');
    expect(await screen.findByText('Accessory: USB-C charger')).toBeTruthy();
  });
});

describe('ScanScreen: continuous scan', () => {
  it('stays on the camera and shows each result in the Last line; tapping it opens the card', async () => {
    const api = fakeApi((code) =>
      code === 'ZZ99'
        ? new ApiError('nf', 404)
        : found(asset({ label_code: code, asset_tag: `T-${code}`, name: `Asset ${code}` })),
    );
    const onOpenAsset = jest.fn();
    const timings = new ScanTimings(() => undefined);
    await wrap(
      <ScanScreen
        api={api}
        active
        onOpenAsset={onOpenAsset}
        now={now}
        feedback={feedback()}
        timings={timings}
      />,
    );
    await fireEvent(screen.getByTestId('continuous'), 'valueChange', true);
    await read('AAAA1111');
    await waitFor(() =>
      expect(screen.getByTestId('last-chip')).toHaveTextContent('Last: T-AAAA1111  Asset AAAA1111'),
    );
    t = 1100;
    await read('BBBB2222');
    await waitFor(() => expect(screen.getByTestId('last-chip')).toHaveTextContent(/T-BBBB2222/));
    t = 1200;
    await read('ZZ99');
    await waitFor(() =>
      expect(screen.getByTestId('last-chip')).toHaveTextContent(
        'Last: ZZ99  No asset with that label',
      ),
    );
    // a miss in continuous mode does not stop the camera
    expect(screen.queryByTestId('try-again')).toBeNull();
    expect(onOpenAsset).not.toHaveBeenCalled();
    expect(timings.list().map((x) => x.outcome)).toEqual(['not-found', 'chip', 'chip']);

    t = 1300;
    await read('CCCC3333');
    await waitFor(() => expect(screen.getByTestId('last-chip')).toHaveTextContent(/T-CCCC3333/));
    await fireEvent.press(screen.getByTestId('last-chip'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('CCCC3333'));
  });

  it('back on the scanner (B.51): still continuous, the Last line kept, the next label read', async () => {
    const api = fakeApi((code) =>
      found(asset({ label_code: code, asset_tag: `T-${code}`, name: `Asset ${code}` })),
    );
    const onOpenAsset = jest.fn();
    const ui = (active: boolean) => (
      <ScanScreen
        api={api}
        active={active}
        onOpenAsset={onOpenAsset}
        now={now}
        feedback={feedback()}
      />
    );
    const view = await wrap(ui(true));
    await fireEvent(screen.getByTestId('continuous'), 'valueChange', true);
    await read('AAAA1111');
    await waitFor(() => expect(screen.getByTestId('last-chip')).toHaveTextContent(/T-AAAA1111/));
    t = 2000;
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(false)}</SafeAreaProvider>);
    await view.rerender(<SafeAreaProvider initialMetrics={metrics}>{ui(true)}</SafeAreaProvider>);
    expect(screen.getByTestId('last-chip')).toHaveTextContent(/T-AAAA1111/);
    expect(screen.getByTestId('continuous').props.value).toBe(true);
    t = 2100;
    await read('BBBB2222');
    await waitFor(() => expect(screen.getByTestId('last-chip')).toHaveTextContent(/T-BBBB2222/));
    expect(onOpenAsset).not.toHaveBeenCalled();
  });
});

describe('ScanScreen: torch, inactive tab', () => {
  it('the torch button switches the light on and off', async () => {
    await wrap(<ScanScreen api={fakeApi(() => found())} active onOpenAsset={jest.fn()} />);
    expect(camera.props?.enableTorch).toBe(false);
    await fireEvent.press(screen.getByTestId('torch'));
    expect(camera.props?.enableTorch).toBe(true);
    expect(screen.getByText('Light on')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('torch'));
    expect(camera.props?.enableTorch).toBe(false);
  });

  it('no camera runs while another tab or the card is shown', async () => {
    await wrap(<ScanScreen api={fakeApi(() => found())} active={false} onOpenAsset={jest.fn()} />);
    expect(camera.props).toBeNull();
  });
});

describe('ScanScreen: typing the tag', () => {
  it('Enter tag manually looks the typed tag up and opens the card; a repeat of the same tag is allowed', async () => {
    const api = fakeApi(() => found());
    const onOpenAsset = jest.fn();
    const timings = new ScanTimings(() => undefined);
    await wrap(
      <ScanScreen
        api={api}
        active
        onOpenAsset={onOpenAsset}
        now={now}
        feedback={feedback()}
        timings={timings}
      />,
    );
    await fireEvent.press(screen.getByTestId('enter-manually'));
    expect(screen.getByTestId('scan-manual')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Look up' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.changeText(screen.getByLabelText('Asset tag or label code'), ' at-00124 ');
    await fireEvent.press(screen.getByTestId('manual-submit'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('AB12CD34'));
    expect(api.GET).toHaveBeenLastCalledWith('/v1/scan/resolve', {
      params: { query: { code: 'at-00124' } },
    });
    expect(takeHandoff('AB12CD34')).toMatchObject({ source: 'manual' });
    // the field is cleared for the next one
    expect(screen.getByLabelText('Asset tag or label code').props.value).toBe('');
  });

  it('a typed tag that matches nothing says so; Back to the camera returns to scanning', async () => {
    const api = fakeApi(() => new ApiError('nf', 404));
    await wrap(
      <ScanScreen api={api} active onOpenAsset={jest.fn()} now={now} feedback={feedback()} />,
    );
    await fireEvent.press(screen.getByTestId('enter-manually'));
    await fireEvent.changeText(screen.getByTestId('manual-code'), 'NOPE-1');
    await fireEvent(screen.getByTestId('manual-code'), 'submitEditing');
    expect(await screen.findByText('No asset with that label')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('manual-back'));
    expect(screen.getByTestId('scan-screen')).toBeTruthy();
  });
});

describe('ScanScreen: camera permission', () => {
  it('not asked yet: explains, asks, and offers manual entry', async () => {
    camera.permission = {
      granted: false,
      canAskAgain: true,
      status: 'undetermined',
      expires: 'never',
    };
    await wrap(<ScanScreen api={fakeApi(() => found())} active onOpenAsset={jest.fn()} />);
    expect(screen.getByTestId('scan-permission')).toBeTruthy();
    expect(screen.getByText(/The camera reads asset labels/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow camera' })).toBeTruthy();
    expect(screen.queryByText('Camera access was not allowed.')).toBeNull();
    await fireEvent.press(screen.getByTestId('enter-manually'));
    expect(screen.getByTestId('scan-manual')).toBeTruthy();
    // no camera to go back to
    expect(screen.queryByTestId('manual-back')).toBeNull();
  });

  it('refused once (can ask again): says so and asks again', async () => {
    camera.permission = { granted: false, canAskAgain: true, status: 'denied', expires: 'never' };
    await wrap(<ScanScreen api={fakeApi(() => found())} active onOpenAsset={jest.fn()} />);
    expect(screen.getByText('Camera access was not allowed.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Allow camera' })).toBeTruthy();
  });

  it('blocked or restricted: Open settings and Enter tag manually', async () => {
    camera.permission = { granted: false, canAskAgain: false, status: 'denied', expires: 'never' };
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await wrap(<ScanScreen api={fakeApi(() => found())} active onOpenAsset={jest.fn()} />);
    expect(screen.getByTestId('camera-blocked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow camera' })).toBeNull();
    await fireEvent.press(screen.getByTestId('open-settings'));
    expect(openSettings).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Enter tag manually' })).toBeTruthy();
    openSettings.mockRestore();
  });
});

// ------------------------------------------------------------------------------------ the card

const routesFor = (a: ReturnType<typeof asset>, extra: Record<string, unknown> = {}) => ({
  [`/v1/assets/${a.id}`]: {
    ...a,
    expanded: {
      model: { id: 'm1', name: 'Chromebook 3100', manufacturer_id: 'mf1' },
      category: { id: 'c1', name: 'Laptops' },
      location: { id: 'l2', name: 'Room 204', ancestor_ids: ['l1', 'l2'] },
    },
  },
  '/v1/manufacturers/mf1': { id: 'mf1', name: 'Dell' },
  '/v1/locations/l1': { id: 'l1', name: 'Main building' },
  ...extra,
});

describe('AssetCardScreen', () => {
  it('shows the scanned asset at once, records the scan-to-card time, then fills in the details', async () => {
    const a = asset();
    const api = fakeApi(() => found(a), routesFor(a));
    const timings = new ScanTimings(() => undefined);
    t = 1420;
    await wrap(
      <AssetCardScreen
        api={api}
        code="AB12CD34"
        handoff={{ result: found(a) as never, startedAt: 1000, source: 'camera' }}
        onBack={jest.fn()}
        now={now}
        timings={timings}
      />,
    );
    expect(screen.getByTestId('card-tag')).toHaveTextContent('AT-00124');
    expect(screen.getByTestId('card-title')).toHaveTextContent('Chromebook 3100');
    expect(screen.getByTestId('card-status')).toHaveTextContent('Ready to deploy');
    expect(timings.list()).toEqual([
      expect.objectContaining({ ms: 420, outcome: 'card', source: 'camera' }),
    ]);
    expect(await screen.findByText('Main building / Room 204')).toBeTruthy();
    expect(screen.getByText('Dell Chromebook 3100')).toBeTruthy();
    expect(screen.getByText('Laptops')).toBeTruthy();
    expect(screen.getByText('5CG1234XYZ')).toBeTruthy();
    expect(screen.getByLabelText('No photo')).toBeTruthy();
    expect(screen.queryByTestId('card-holder')).toBeNull();
    expect(screen.queryByTestId('card-due')).toBeNull();
    // the scan was handed over: no second lookup
    expect(api.GET).not.toHaveBeenCalledWith('/v1/scan/resolve', expect.anything());
  });

  it('checked out to a person and overdue: holder, due date and the Overdue badge', async () => {
    const a = asset({
      status: { id: 's2', name: 'Deployed', state_type: 'deployed' },
      current_assignment: {
        assignment_id: 'x',
        target_type: 'person',
        target_id: 'p',
        target_name: 'J. Okafor',
        checked_out_at: '2026-11-01T08:00:00Z',
        expected_return: '2026-11-20',
        overdue: true,
      },
    });
    const api = fakeApi(() => found(a, ['checkin', 'transfer']), routesFor(a));
    await wrap(
      <AssetCardScreen
        api={api}
        code="AB12CD34"
        handoff={{
          result: found(a, ['checkin', 'transfer']) as never,
          startedAt: 0,
          source: 'camera',
        }}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByTestId('card-holder')).toHaveTextContent('With J. Okafor');
    expect(screen.getByTestId('card-due')).toHaveTextContent('Due 20 Nov 2026');
    expect(screen.getByTestId('card-overdue')).toHaveTextContent('Overdue');
    expect(screen.getByTestId('card-status')).toHaveTextContent('Deployed');
    await screen.findByText('Main building / Room 204');
  });

  it('checked out to a location, due later, not overdue; with a photo', async () => {
    const a = asset({
      image_attachment_id: 'img1',
      current_assignment: {
        assignment_id: 'x',
        target_type: 'location',
        target_id: 'l',
        target_name: 'Library',
        checked_out_at: '2026-11-01T08:00:00Z',
        expected_return: '2027-01-15',
        overdue: false,
      },
    });
    const api = fakeApi(
      () => found(a),
      routesFor(a, {
        '/v1/attachments/img1': { id: 'img1', thumbnail_url: 'https://files.example/t.webp' },
      }),
    );
    await wrap(
      <AssetCardScreen
        api={api}
        code="AB12CD34"
        handoff={{ result: found(a) as never, startedAt: 0, source: 'camera' }}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByTestId('card-holder')).toHaveTextContent('Checked out to Library');
    expect(screen.getByTestId('card-due')).toHaveTextContent('Due 15 Jan 2027');
    expect(screen.queryByTestId('card-overdue')).toBeNull();
    const photo = await screen.findByTestId('card-photo');
    expect(photo.props.source).toEqual({ uri: 'https://files.example/t.webp' });
    expect(screen.getByLabelText('Photo of Chromebook 3100')).toBeTruthy();
  });

  it('a technician gets the allowed custody actions as buttons (0.3.3) and Log a repair (0.3.4)', async () => {
    const a = asset();
    const allowed = ['checkout', 'transfer', 'open_repair', 'update'];
    const onAction = jest.fn();
    const onLogRepair = jest.fn();
    await wrap(
      <AssetCardScreen
        api={fakeApi(() => found(a, allowed), routesFor(a))}
        code="AB12CD34"
        handoff={{ result: found(a, allowed) as never, startedAt: 0, source: 'camera' }}
        onBack={jest.fn()}
        onAction={onAction}
        onLogRepair={onLogRepair}
      />,
    );
    expect(screen.getByTestId('card-action-checkout')).toHaveTextContent('Check out');
    expect(screen.getByTestId('card-action-transfer')).toHaveTextContent('Transfer');
    expect(screen.getByTestId('card-action-open_repair')).toHaveTextContent('Log a repair');
    expect(screen.queryByTestId('card-action-checkin')).toBeNull();
    // the buttons: Back, the server's custody actions in the wireframe's order, Scan next
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
      'Back to the scanner',
      'Check out',
      'Transfer',
      'Log a repair',
      'Scan next',
    ]);
    await fireEvent.press(screen.getByTestId('card-action-open_repair'));
    expect(onLogRepair).toHaveBeenCalledWith(expect.objectContaining({ id: a.id }));
    await fireEvent.press(screen.getByTestId('card-action-transfer'));
    expect(onAction).toHaveBeenCalledWith('transfer', expect.objectContaining({ id: a.id }));
    await screen.findByText('Main building / Room 204');
  });

  it('a viewer sees no actions', async () => {
    const a = asset();
    await wrap(
      <AssetCardScreen
        api={fakeApi(() => found(a, []), routesFor(a))}
        code="AB12CD34"
        handoff={{ result: found(a, []) as never, startedAt: 0, source: 'camera' }}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByTestId('card-no-actions')).toBeTruthy();
    expect(screen.queryByTestId(/^card-action-/)).toBeNull();
    await screen.findByText('Main building / Room 204');
  });

  it('opened without a scan (a recent asset): looks the code up; pull to refresh reads it again', async () => {
    let name = 'Before';
    const a = () => asset({ name });
    const api = fakeApi(() => found(a()), routesFor(a()));
    await wrap(<AssetCardScreen api={api} code="AB12CD34" onBack={jest.fn()} />);
    expect(await screen.findByText('Before')).toBeTruthy();
    name = 'After';
    const routes = routesFor(a());
    api.GET.mockImplementation(
      async (path: string, init?: { params?: { path?: { id?: string } } }) => {
        if (path === '/v1/scan/resolve') return { data: found(a()) };
        const key = path.replace('{id}', init?.params?.path?.id ?? '');
        if (!(key in routes)) throw new ApiError('nope', 404);
        return { data: routes[key] };
      },
    );
    // React Native's RefreshControl stand-in keeps the last one mounted: pull down = its onRefresh
    const pull = (RefreshControl as unknown as { latestRef: { props: { onRefresh: () => void } } })
      .latestRef;
    await act(async () => pull.props.onRefresh());
    expect(await screen.findByText('After')).toBeTruthy();
  });

  it('a code that does not resolve (any more) reads "No asset with that label"; Back goes to the scanner', async () => {
    const onBack = jest.fn();
    await wrap(
      <AssetCardScreen api={fakeApi(() => new ApiError('nf', 404))} code="ZZ99" onBack={onBack} />,
    );
    expect(await screen.findByText('No asset with that label')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('card-scan-next'));
    expect(onBack).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('card-back'));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('an archived asset says so', async () => {
    const a = asset({ archived_at: '2026-11-30T10:00:00Z' });
    await wrap(
      <AssetCardScreen
        api={fakeApi(() => found(a, []), routesFor(a))}
        code="AB12CD34"
        handoff={{ result: found(a, []) as never, startedAt: 0, source: 'camera' }}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByTestId('card-archived')).toBeTruthy();
    await screen.findByText('Main building / Room 204');
  });
});
