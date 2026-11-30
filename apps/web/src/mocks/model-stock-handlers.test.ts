import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { getApi } from '@/lib/api';
import { labelsApi } from '@/lib/labels/api';
import { notificationsApi } from '@/lib/notifications/api';
import { assetsApi, modelsApi } from '@/lib/registry/api';
import { modelStockApi, receiptsApi } from '@/lib/stock/model-stock';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { uid } from './registry-fixtures';
import { mutateRegistry, registry } from './registry-state';

/**
 * Model stock and receiving (M2-REG-04, ED-42) in the mock, as the contract describes it: counts by
 * state from the assets, the low-stock flag and filter, the serial check, the all-or-nothing receipt
 * with automatic tags, `Idempotency-Key` replay, the `receipt_id` list and label filters, location
 * scoping (ED-26) and the low-stock alert once per crossing.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const errorsOf = (e: ApiError) =>
  (e.body as { errors?: Array<{ pointer: string; code?: string; message: string }> }).errors ?? [];

const CHROMEBOOK_3100 = uid('model', 1);
const LATITUDE = uid('model', 4);
const EB_X49 = uid('model', 9);
const MAIN_BUILDING = uid('location', 2);
const ROOM_101 = uid('location', 3);

/** The counts as the contract defines them, from the seed (scope: the locations to count). */
function expected(modelId: string, inside?: (locationId?: string | null) => boolean) {
  const data = registry();
  const state = (id: string) => data.statusLabels.find((s) => s.id === id)!.state_type;
  const mine = data.assets.filter(
    (a) => a.model_id === modelId && (!inside || inside(a.location_id)),
  );
  const live = mine.filter((a) => !a.archived_at);
  const of = (...types: string[]) => live.filter((a) => types.includes(state(a.status_id))).length;
  return {
    total: live.length,
    in_stock: of('deployable'),
    assigned: of('deployed'),
    not_deployable: of('undeployable', 'pending', 'archived'),
    lost: of('lost'),
    archived: mine.length - live.length,
  };
}

let serialN = 0;
const fresh = (n: number) =>
  Array.from({ length: n }, () => `RCV-${Date.now().toString(36)}-${(serialN += 1)}`);

describe('mock model stock', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('lists the live models by name with their units by state and the low-stock flag', async () => {
    const page = await modelStockApi.list({ include_total: true });
    expect(page.page.total).toBe(registry().models.filter((m) => !m.archived_at).length);
    const names = page.data.map((m) => m.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const chromebook = page.data.find((m) => m.model_id === CHROMEBOOK_3100)!;
    expect(chromebook).toMatchObject({
      name: 'Chromebook 3100',
      model_number: '3100',
      category: { name: 'Chromebook' },
      manufacturer: { name: 'Dell' },
      min_in_stock: 10,
      counts: expected(CHROMEBOOK_3100),
      low_stock: false,
    });
    // total = every live unit = the sum of the states = the asset list of the model
    const { total, in_stock, assigned, not_deployable, lost } = chromebook.counts;
    expect(total).toBe(in_stock + assigned + not_deployable + lost);
    const listed = await assetsApi.list({ model_id: [CHROMEBOOK_3100], include_total: true });
    expect(listed.page.total).toBe(total);
    const projector = page.data.find((m) => m.model_id === EB_X49)!;
    expect(projector.min_in_stock).toBe(3);
    expect(projector.low_stock).toBe(projector.counts.in_stock <= 3);
    expect(projector.low_stock).toBe(true);
    expect(page.data.find((m) => m.model_id === LATITUDE)).toMatchObject({
      min_in_stock: null,
      low_stock: false,
    });
  });

  it('filters by low stock, search, category and manufacturer; one model has the same row', async () => {
    const low = await modelStockApi.list({ low_stock: true });
    expect(low.data.map((m) => m.model_id)).toEqual([EB_X49]);
    const others = await modelStockApi.list({ low_stock: false });
    expect(others.data.some((m) => m.model_id === EB_X49)).toBe(false);
    expect((await modelStockApi.list({ q: '5440' })).data.map((m) => m.name)).toEqual([
      'Latitude 5440',
    ]);
    const projectors = await modelStockApi.list({ category_id: registry().models[8]!.category_id });
    expect(projectors.data).toHaveLength(2);
    const one = await modelStockApi.get(EB_X49);
    expect(one).toEqual(low.data[0]);
    expect((await fails(modelStockApi.get(uid('model', 999)))).status).toBe(404);
  });

  it('counts only the assets inside the scope of a location-scoped principal', async () => {
    seedSession(MOCK_ACCOUNTS.scopedTechnician);
    const inRoom = (id?: string | null) =>
      !!registry()
        .locations.find((l) => l.id === id)
        ?.ancestor_ids?.includes(ROOM_101);
    expect((await modelStockApi.get(CHROMEBOOK_3100)).counts).toEqual(
      expected(CHROMEBOOK_3100, inRoom),
    );
  });

  it('checks serials: repeats after the first and serials a live asset already has', async () => {
    const taken = registry().assets.find((a) => !a.archived_at && a.serial)!;
    const archived = registry().assets.find((a) => a.archived_at && a.serial)!;
    const [a, b] = fresh(2);
    const problems = await receiptsApi.check([
      a!,
      taken.serial!,
      '',
      b!,
      a!.toLowerCase(),
      archived.serial!,
    ]);
    expect(problems).toEqual([
      {
        index: 1,
        serial: taken.serial,
        code: 'serial-taken',
        message: `Serial number ${taken.serial} is already used by ${taken.asset_tag}.`,
        asset_id: taken.id,
        asset_tag: taken.asset_tag,
      },
      {
        index: 4,
        serial: a!.toLowerCase(),
        code: 'duplicate',
        message: `Serial number ${a!.toLowerCase()} appears more than once in the list.`,
        asset_id: null,
        asset_tag: null,
      },
    ]);
  });

  it('receives N units in one go: next tags of the category, the default status, the shared details', async () => {
    const before = await modelStockApi.get(LATITUDE);
    const serials = fresh(3);
    const receipt = await receiptsApi.create(
      {
        model_id: LATITUDE,
        serials,
        location_id: MAIN_BUILDING,
        purchase_date: '2026-11-30',
        purchase_cost: { amount_minor: 74_900, currency: 'USD' },
        order_number: 'PO-2211',
      },
      'receipt-key-1',
    );
    expect(receipt).toMatchObject({ model_id: LATITUDE, location_id: MAIN_BUILDING, count: 3 });
    expect(receipt.assets.map((a) => a.serial)).toEqual(serials);
    expect(receipt.assets.map((a) => a.asset_tag)).toEqual(['LAP-00041', 'LAP-00042', 'LAP-00043']);
    const asset = (await assetsApi.get(receipt.assets[0]!.id)).value;
    expect(asset).toMatchObject({
      model_id: LATITUDE,
      order_number: 'PO-2211',
      purchase_cost: { amount_minor: 74_900, currency: 'USD' },
      status: { state_type: 'deployable' },
    });
    const after = await modelStockApi.get(LATITUDE);
    expect(after.counts.total).toBe(before.counts.total + 3);
    expect(after.counts.in_stock).toBe(before.counts.in_stock + 3);

    // the receipt's assets, and a label batch for exactly them
    const listed = await assetsApi.list({ receipt_id: receipt.id, include_total: true });
    expect(listed.page.total).toBe(3);
    const batch = await labelsApi.createBatch(
      { template_key: 'letter-30up-qr', filter: { receipt_id: receipt.id } },
      'labels-receipt-1',
    );
    expect(batch.asset_count).toBe(3);
  });

  it('replays a retry with the same Idempotency-Key and creates nothing more', async () => {
    const body = { model_id: LATITUDE, serials: fresh(2) };
    const first = await receiptsApi.create(body, 'receipt-replay');
    const again = await receiptsApi.create(body, 'receipt-replay');
    expect(again).toEqual(first);
    expect((await modelStockApi.get(LATITUDE)).counts.total).toBe(expected(LATITUDE).total);
    const other = await fails(receiptsApi.create({ ...body, serials: fresh(1) }, 'receipt-replay'));
    expect(other.status).toBe(422);
    expect((other.body as { code: string }).code).toBe('idempotency-key-reuse');
  });

  it('refuses the whole receipt for a repeated or taken serial, and writes nothing', async () => {
    const taken = registry().assets.find((a) => !a.archived_at && a.serial)!;
    const [a, b] = fresh(2);
    const count = registry().assets.length;
    const refused = await fails(
      receiptsApi.create({ model_id: LATITUDE, serials: [a!, taken.serial!, b!, a!] }, 'refused'),
    );
    expect(refused.status).toBe(422);
    expect(errorsOf(refused)).toEqual([
      { pointer: '/serials/0', code: 'duplicate', message: expect.stringContaining(a!) },
      {
        pointer: '/serials/1',
        code: 'serial-taken',
        message: `Serial number ${taken.serial} is already used by ${taken.asset_tag}.`,
      },
      { pointer: '/serials/3', code: 'duplicate', message: expect.stringContaining(a!) },
    ]);
    expect(registry().assets).toHaveLength(count);
    const deployed = registry().statusLabels.find((s) => s.state_type === 'deployed')!;
    const wrong = await fails(
      receiptsApi.create(
        { model_id: LATITUDE, serials: fresh(1), status_id: deployed.id },
        'refused-2',
      ),
    );
    expect(errorsOf(wrong).map((e) => e.pointer)).toEqual(['/status_id']);
    const none = await fails(receiptsApi.create({ model_id: LATITUDE, serials: [] }, 'refused-3'));
    expect(errorsOf(none).map((e) => e.pointer)).toEqual(['/serials']);
    const tooMany = await fails(
      receiptsApi.create({ model_id: LATITUDE, serials: fresh(501) }, 'refused-4'),
    );
    expect(errorsOf(tooMany)).toEqual([
      expect.objectContaining({ pointer: '/serials', code: 'too_big' }),
    ]);
  });

  it('requires the Idempotency-Key and asset:create', async () => {
    const http = getApi().http;
    const missingKey = await fails(
      http.POST('/v1/asset-receipts', {
        params: { header: { 'Idempotency-Key': '' } },
        body: { model_id: LATITUDE, serials: fresh(1) },
      }),
    );
    expect(missingKey.status).toBe(400);
    seedSession(MOCK_ACCOUNTS.viewer);
    expect((await fails(receiptsApi.check(['X']))).status).toBe(403);
    expect(
      (await fails(receiptsApi.create({ model_id: LATITUDE, serials: ['X'] }, 'k-viewer'))).status,
    ).toBe(403);
  });

  it('a location-scoped principal must give a location inside its scope', async () => {
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    const without = await fails(
      receiptsApi.create({ model_id: LATITUDE, serials: fresh(1) }, 'scoped-1'),
    );
    expect(errorsOf(without)).toEqual([
      expect.objectContaining({ pointer: '/location_id', code: 'required' }),
    ]);
    const inside = await receiptsApi.create(
      { model_id: LATITUDE, serials: fresh(1), location_id: ROOM_101 },
      'scoped-2',
    );
    expect(inside.count).toBe(1);
  });

  it('keeps min_in_stock on models and alerts once when a model falls to its minimum', async () => {
    // the seed's low model alerted before: reading the stock raises nothing new
    await modelStockApi.list();
    const unread = await notificationsApi.unreadCount();
    const model = (await modelsApi.get(LATITUDE)).value;
    expect(model.min_in_stock).toBeNull();
    const inStock = (await modelStockApi.get(LATITUDE)).counts.in_stock;
    const saved = await modelsApi.update(LATITUDE, { min_in_stock: inStock });
    expect(saved.min_in_stock).toBe(inStock);
    expect((await modelStockApi.get(LATITUDE)).low_stock).toBe(true);
    await modelStockApi.list();
    expect(await notificationsApi.unreadCount()).toBe(unread + 1);
    const alert = (await notificationsApi.list({ unread: true })).data.find(
      (n) => n.type === 'asset_model.low_stock',
    )!;
    expect(alert).toMatchObject({ entity_type: 'asset_model', entity_id: LATITUDE });
    // once per crossing: reading again raises nothing
    await modelStockApi.list();
    expect(await notificationsApi.unreadCount()).toBe(unread + 1);
    const bad = await fails(modelsApi.update(LATITUDE, { min_in_stock: -1 }));
    expect(errorsOf(bad).map((e) => e.pointer)).toEqual(['/min_in_stock']);
  });

  it('lists the new notification type in the preferences and the rules', async () => {
    const prefs = await notificationsApi.preferences();
    expect(prefs.find((p) => p.type === 'asset_model.low_stock')).toMatchObject({
      label: 'Low model stock',
      in_app: true,
      email: 'digest',
    });
    const rule = (await notificationsApi.rules()).find((r) => r.type === 'asset_model.low_stock');
    expect(rule).toMatchObject({ enabled: true, role_configurable: true });
  });
});

describe('mock model stock and archived assets', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('counts an archived asset under archived only, and frees its serial', async () => {
    const asset = registry().assets.find((a) => a.model_id === LATITUDE && !a.archived_at)!;
    const before = await modelStockApi.get(LATITUDE);
    mutateRegistry((data) => {
      data.assets.find((a) => a.id === asset.id)!.archived_at = new Date().toISOString();
    });
    const after = await modelStockApi.get(LATITUDE);
    expect(after.counts.archived).toBe(before.counts.archived + 1);
    expect(after.counts).toEqual(expected(LATITUDE));
    expect(await receiptsApi.check([asset.serial!])).toEqual([]);
  });
});
