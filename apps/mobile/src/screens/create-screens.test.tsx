/**
 * Quick-create from a scan (MOB-09, M3-FLOW-06; ED-50): an unknown code offers Create asset only to
 * roles with asset:create and never for an Asset Tracker label; the form suggests tag or serial,
 * needs a category, sends POST /v1/assets through the queue with its key, then uploads the photo
 * against the new asset, waits for the clean scan and sets it with the asset's ETag (ED-46), and
 * opens the new card.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NetworkError } from '@/lib/auth-client';
import { type Call, json, okUploader, queueFor, routedApi, wrap } from '@/test/routed';
import { QuickCreateScreen } from './QuickCreateScreen';
import { ScanScreen } from './ScanScreen';

const camera = jest.requireMock('expo-camera').__camera as {
  scan: (data: string) => boolean;
  permission: { granted: boolean };
};

beforeEach(() => {
  camera.permission.granted = true;
});

function api(opts: { on?: (c: Call) => Response | null | undefined; offline?: boolean } = {}) {
  return routedApi((c) => {
    if (opts.offline && c.method === 'POST') throw new NetworkError();
    const custom = opts.on?.(c);
    if (custom) return custom;
    switch (`${c.method} ${c.path}`) {
      case 'GET /v1/scan/resolve':
        return json(404, { code: 'not-found' });
      case 'GET /v1/categories':
        return json(200, {
          data: [
            { id: 'c-lap', name: 'Laptops', kind: 'asset', tag_prefix: 'LT' },
            { id: 'c-tab', name: 'Tablets', kind: 'asset', tag_prefix: 'TB' },
          ],
          page: {},
        });
      case 'GET /v1/settings/asset-tag-template':
        return json(200, { prefix: 'AT-', width: 5, use_category_prefix: false });
      case 'GET /v1/models':
        return json(200, {
          data: [
            { id: 'm-ipad', name: 'iPad 9th gen', category_id: 'c-tab', model_number: 'A2602' },
          ],
          page: {},
        });
      case 'GET /v1/locations':
        // 0.8.6: no main site unless a test says so
        if (c.query.get('main_site') === 'true') return json(200, { data: [], page: {} });
        return json(200, { data: [{ id: 'l-gym', name: 'Gym', code: null }], page: {} });
      case 'POST /v1/assets':
        return json(201, {
          id: 'n1',
          asset_tag: String(c.body!.asset_tag ?? 'AT-00951'),
          label_code: 'LNEW',
        });
      case 'POST /v1/attachments':
        return json(201, {
          attachment: { id: 'att-9', scan_status: 'pending' },
          upload: { method: 'PUT', url: 'http://minio:9000/b/k?sig', headers: {} },
        });
      case 'POST /v1/attachments/att-9/complete':
        return json(200, { id: 'att-9', scan_status: 'pending' });
      case 'GET /v1/attachments/att-9':
        return json(200, { id: 'att-9', scan_status: 'clean' });
      case 'GET /v1/assets/n1':
        return json(200, { id: 'n1', asset_tag: 'AT-00950' }, { etag: 'W/"1"' });
      case 'PATCH /v1/assets/n1':
        return json(200, { id: 'n1', image_attachment_id: 'att-9' }, { etag: 'W/"2"' });
      default:
        return null;
    }
  });
}

describe('the scanner offers Create asset (FLOW-06)', () => {
  async function typeCode(code: string, onCreate?: (raw: string) => void) {
    const f = api();
    await wrap(
      <ScanScreen
        api={f.api}
        active
        onOpenAsset={jest.fn()}
        feedback={{ found: jest.fn(), missed: jest.fn() }}
        {...(onCreate ? { onCreate } : {})}
      />,
    );
    await fireEvent.press(await screen.findByTestId('enter-manually'));
    await fireEvent.changeText(screen.getByTestId('manual-code'), code);
    await fireEvent.press(screen.getByTestId('manual-submit'));
    await screen.findByTestId('scan-problem');
  }

  it('an unknown Code128 tag: Create asset for a role with asset:create', async () => {
    const onCreate = jest.fn();
    await typeCode('AT-00950', onCreate);
    expect(screen.getByTestId('scan-problem')).toHaveTextContent(/No asset with that label/);
    await fireEvent.press(screen.getByTestId('create-asset'));
    expect(onCreate).toHaveBeenCalledWith('AT-00950');
  });

  it('a viewer or technician (no asset:create) keeps "No asset with that label" only', async () => {
    await typeCode('AT-00950');
    expect(screen.queryByTestId('create-asset')).toBeNull();
  });

  it('an Asset Tracker QR URL is never adopted: no Create asset, and why', async () => {
    await typeCode('https://assets.acme.example/s/0f3c9a7b2e4d4c1a9b8e7d6c5b4a3f21', jest.fn());
    expect(screen.queryByTestId('create-asset')).toBeNull();
    expect(screen.getByTestId('scan-label-not-creatable')).toHaveTextContent(
      /This label cannot start a new asset/,
    );
  });
});

describe('the quick-create sheet (MOB-09)', () => {
  async function open(
    f: ReturnType<typeof api>,
    code = 'AT-00950',
    extra: Record<string, unknown> = {},
  ) {
    const q = await queueFor(f.api);
    const onOpenAsset = jest.fn();
    await wrap(
      <QuickCreateScreen
        api={f.api}
        code={code}
        outbox={q.value}
        uploader={okUploader}
        onClose={jest.fn()}
        onOpenAsset={onOpenAsset}
        prepare={async () => ({
          uri: 'file:///doc/outbox/photos/p.jpg',
          size: 300,
          filename: 'photo.jpg',
          contentType: 'image/jpeg',
          createKey: 'ck-9',
          width: 1600,
          height: 1200,
        })}
        takePicture={async () => ({ uri: 'file:///cache/cam.jpg', width: 1200, height: 900 })}
        {...extra}
      />,
    );
    await screen.findByTestId('create-screen');
    return { q, onOpenAsset };
  }

  async function pickCategory(name: string) {
    await fireEvent.changeText(screen.getByTestId('create-category-search'), name.slice(0, 3));
    await fireEvent.press(await screen.findByLabelText(new RegExp(`^${name}`)));
  }

  it('the tag as scanned, a category, a model, a location, a photo: created, photo set, card opened', async () => {
    const f = api();
    const { onOpenAsset } = await open(f);
    expect(screen.getByTestId('create-code')).toHaveTextContent('AT-00950');
    await waitFor(() =>
      expect(screen.getByTestId('create-use-tag').props.accessibilityState.checked).toBe(true),
    );
    await fireEvent.press(screen.getByTestId('create-submit'));
    expect(await screen.findByText('Choose a category.')).toBeTruthy();
    await pickCategory('Tablets');
    await fireEvent.changeText(screen.getByTestId('create-model-search'), 'ipad');
    await fireEvent.press(await screen.findByLabelText(/^iPad 9th gen/));
    await fireEvent.changeText(screen.getByTestId('create-location-search'), 'gym');
    await fireEvent.press(await screen.findByLabelText(/^Gym/));
    await fireEvent.press(screen.getByTestId('photo-take'));
    await fireEvent.press(await screen.findByTestId('photo-shutter'));
    expect(await screen.findByTestId('photo-0-status')).toHaveTextContent(
      'Uploaded and set as the photo once the asset is created',
    );
    // nothing is uploaded before the asset exists
    expect(f.calls.some((c) => c.path === '/v1/attachments')).toBe(false);
    await fireEvent.press(screen.getByTestId('create-submit'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('LNEW'), { timeout: 5000 });
    const create = f.calls.find((c) => c.method === 'POST' && c.path === '/v1/assets')!;
    expect(create.headers.get('idempotency-key')).toBeTruthy();
    expect(create.body).toEqual({
      category_id: 'c-tab',
      asset_tag: 'AT-00950',
      model_id: 'm-ipad',
      location_id: 'l-gym',
    });
    const att = f.calls.find((c) => c.path === '/v1/attachments')!;
    expect(att.body).toMatchObject({ entity_type: 'asset', entity_id: 'n1' });
    const patch = f.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.headers.get('if-match')).toBe('W/"1"');
    expect(patch.body).toEqual({ image_attachment_id: 'att-9' });
  });

  it('the location starts at the main site (0.8.6, B.127); a choice of the user wins', async () => {
    const f = api({
      on: (c) =>
        c.method === 'GET' && c.path === '/v1/locations' && c.query.get('main_site') === 'true'
          ? json(200, { data: [{ id: 'l-hq', name: 'Head office', code: 'HQ' }], page: {} })
          : null,
    });
    const { onOpenAsset } = await open(f);
    expect(await screen.findByRole('button', { name: /^Remove Head office/ })).toBeTruthy();
    await pickCategory('Tablets');
    await fireEvent.press(screen.getByTestId('create-submit'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('LNEW'));
    const create = f.calls.find((c) => c.method === 'POST' && c.path === '/v1/assets')!;
    expect(create.body).toMatchObject({ location_id: 'l-hq' });
  });

  it('Remove empties the optional model and location (founder request 2026-12-04)', async () => {
    const f = api();
    const { onOpenAsset } = await open(f);
    await pickCategory('Tablets');
    await fireEvent.changeText(screen.getByTestId('create-model-search'), 'ipad');
    await fireEvent.press(await screen.findByLabelText(/^iPad 9th gen/));
    await fireEvent.changeText(screen.getByTestId('create-location-search'), 'gym');
    await fireEvent.press(await screen.findByLabelText(/^Gym/));
    expect(screen.queryByText('None')).toBeNull();
    expect(screen.queryByText('No model')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /^Remove iPad 9th gen/ }));
    await fireEvent.press(screen.getByRole('button', { name: /^Remove Gym/ }));
    expect(screen.getByTestId('create-location-search').props.placeholder).toBe('Search locations');
    expect(screen.getByTestId('create-model-search')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('create-submit'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('LNEW'));
    const create = f.calls.find((c) => c.method === 'POST' && c.path === '/v1/assets')!;
    expect(create.body).not.toHaveProperty('model_id');
    expect(create.body).not.toHaveProperty('location_id');
  });

  it('a manufacturer serial is suggested as the serial; the tag is then made by the server', async () => {
    const f = api();
    const { onOpenAsset } = await open(f, '5CG1234XYZ');
    await waitFor(() =>
      expect(screen.getByTestId('create-use-serial').props.accessibilityState.checked).toBe(true),
    );
    await pickCategory('Laptops');
    await fireEvent.press(screen.getByTestId('create-submit'));
    await waitFor(() => expect(onOpenAsset).toHaveBeenCalledWith('LNEW'));
    expect(f.calls.find((c) => c.method === 'POST')!.body).toEqual({
      category_id: 'c-lap',
      serial: '5CG1234XYZ',
    });
  });

  it('a taken tag is explained and a new key is used for the next try', async () => {
    let n = 0;
    const f = api({
      on: (c) =>
        c.method === 'POST' && c.path === '/v1/assets' && n++ === 0
          ? json(422, {
              code: 'validation',
              detail: 'Check the fields.',
              errors: [{ pointer: '/asset_tag', code: 'taken', message: 'is already used' }],
            })
          : null,
    });
    await open(f);
    await pickCategory('Tablets');
    await fireEvent.press(screen.getByTestId('create-submit'));
    expect(await screen.findByTestId('create-error')).toHaveTextContent(/This tag is taken/);
    await fireEvent.press(screen.getByTestId('create-use-serial'));
    await fireEvent.press(screen.getByTestId('create-submit'));
    await screen.findByTestId('create-done');
    const keys = f.calls
      .filter((c) => c.method === 'POST' && c.path === '/v1/assets')
      .map((c) => c.headers.get('idempotency-key'));
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('no answer: saved and created once later', async () => {
    const f = api({ offline: true });
    const { q } = await open(f);
    await pickCategory('Tablets');
    await act(async () => {
      fireEvent.press(screen.getByTestId('create-submit'));
    });
    expect(await screen.findByTestId('create-queued-banner')).toHaveTextContent(
      /Saved, will retry: Create an asset \(AT-00950\)/,
    );
    expect(q.value.snapshot.entries[0]!.kind).toBe('create');
  });

  it('an Asset Tracker label opened here says why it cannot be adopted', async () => {
    await open(api(), 'https://x.example/s/0f3c9a7b2e4d4c1a9b8e7d6c5b4a3f21');
    expect(screen.getByTestId('create-label')).toHaveTextContent(
      /This label cannot start a new asset/,
    );
  });
});
