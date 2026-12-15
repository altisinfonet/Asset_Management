import { describe, expect, it } from 'vitest';
import {
  warrantyBeforePurchase,
  changedKeys,
  discardedCustom,
  emptyAssetForm,
  formFromAsset,
  mergeEdits,
  parseMonths,
  pointerToKey,
  toCreateBody,
  toMinorUnits,
  toUpdateBody,
  validateAssetForm,
} from './asset-form';
import type { Asset, CustomFieldDef } from './types';

const field = (
  key: string,
  data_type: CustomFieldDef['data_type'],
  extra: Partial<CustomFieldDef> = {},
) =>
  ({
    id: `f-${key}`,
    key,
    label: key,
    data_type,
    required: false,
    position: 1,
    show_in_list: false,
    ...extra,
  }) as CustomFieldDef;

const FIELDS = [
  field('os_version', 'text', { required: true }),
  field('screen_size', 'number', { validation: { min: 5, max: 20 } }),
  field('managed', 'boolean'),
];

const ASSET = {
  id: 'a1',
  asset_tag: 'AT-00124',
  name: 'Chromebook 3100',
  serial: 'SN123',
  category_id: 'cat1',
  model_id: 'm1',
  status_id: 's1',
  location_id: 'l1',
  department_id: 'd1',
  vendor_id: 'v1',
  purchase_date: '2026-01-02',
  purchase_cost: { amount_minor: 28900, currency: 'USD' },
  order_number: 'PO-1',
  warranty_end: '2029-01-02',
  notes: 'cart 3',
  custom_data: { os_version: 'ChromeOS 126', screen_size: 11.6, managed: true, legacy: 'x' },
} as unknown as Asset;

describe('asset form state', () => {
  it('an edit loads every field including custom values', () => {
    const form = formFromAsset(ASSET, FIELDS);
    expect(form).toMatchObject({
      tagMode: 'manual',
      asset_tag: 'AT-00124',
      serial: 'SN123',
      cost: '289.00',
      custom: { os_version: 'ChromeOS 126', screen_size: '11.6', managed: true },
    });
  });

  it('a clone keeps everything except tag and serial, and numbers the tag automatically', () => {
    const form = formFromAsset(ASSET, FIELDS, { clone: true });
    expect(form).toMatchObject({
      tagMode: 'auto',
      asset_tag: '',
      serial: '',
      category_id: 'cat1',
      model_id: 'm1',
      location_id: 'l1',
      department_id: 'd1',
      vendor_id: 'v1',
      notes: 'cart 3',
      custom: { os_version: 'ChromeOS 126' },
    });
  });

  it('converts typed money to minor units in the regional format', () => {
    expect(toMinorUnits('289.00', 'USD', 'en-US')).toBe(28900);
    expect(toMinorUnits('1,289.00', 'USD', 'en-US')).toBe(128900);
    // 0.8.2: a German "289,00" is 289 euros, not 28,900
    expect(toMinorUnits('289,00', 'EUR', 'de-DE')).toBe(28900);
    expect(toMinorUnits('289,5', 'EUR', 'de-DE')).toBe(28950);
    expect(toMinorUnits('289,5', 'USD', 'en-US')).toBeNull(); // refused, not guessed
    expect(toMinorUnits('', 'USD', 'en-US')).toBeNull();
    expect(toMinorUnits('abc', 'USD', 'en-US')).toBeNull();
    expect(toMinorUnits('-1', 'USD', 'en-US')).toBeNull();
  });

  it('reads and writes the cost, residual value and number fields in the regional format', () => {
    const form = formFromAsset(
      {
        ...ASSET,
        purchase_cost: { amount_minor: 128950, currency: 'EUR' },
        residual_value: { amount_minor: 10050, currency: 'EUR' },
      },
      FIELDS,
      { locale: 'de-DE' },
    );
    expect(form.cost).toBe('1289,50');
    expect(form.residual_value).toBe('100,50');
    const body = toCreateBody({ ...form, cost: '1.289,50', residual_value: '100,5' }, FIELDS, {
      currency: 'EUR',
      locale: 'de-DE',
    });
    expect(body.purchase_cost).toEqual({ amount_minor: 128950, currency: 'EUR' });
    expect(body.residual_value).toEqual({ amount_minor: 10050, currency: 'EUR' });
    expect(
      validateAssetForm({ ...form, cost: '1,289.50' }, FIELDS, {
        currency: 'EUR',
        locale: 'de-DE',
      }),
    ).toEqual([{ key: 'cost', problem: 'cost' }]);
  });
});

describe('warranty before purchase (AT-021)', () => {
  it('warns only when both dates are set and the warranty ends first', () => {
    const at = (purchase_date: string, warranty_end: string) =>
      warrantyBeforePurchase({ purchase_date, warranty_end });
    expect(at('2026-03-01', '2025-12-31')).toBe(true);
    expect(at('2026-03-01', '2026-03-01')).toBe(false);
    expect(at('2026-03-01', '2029-03-01')).toBe(false);
    expect(at('', '2025-12-31')).toBe(false);
    expect(at('2026-03-01', '')).toBe(false);
    expect(at('2026-3-1', '2025-12-31')).toBe(false);
  });
});

describe('client-side validation', () => {
  it('requires a category, a manual tag, valid money and dates, and custom fields', () => {
    const state = {
      ...emptyAssetForm(),
      tagMode: 'manual' as const,
      cost: 'x',
      warranty_end: '2026-99-99',
    };
    const keys = validateAssetForm(state, FIELDS).map((p) => p.key);
    expect(keys).toEqual(['category_id', 'asset_tag', 'cost', 'warranty_end', 'cf:os_version']);
  });

  it('passes a complete form and reports a failing custom field by key', () => {
    const ok = formFromAsset(ASSET, FIELDS);
    expect(validateAssetForm(ok, FIELDS)).toEqual([]);
    const bad = { ...ok, custom: { ...ok.custom, screen_size: '99' } };
    expect(validateAssetForm(bad, FIELDS)).toEqual([
      { key: 'cf:screen_size', problem: { key: 'max', max: 20 } },
    ]);
  });
});

describe('request bodies', () => {
  it('create: omits the tag in auto mode, defaults the name to the model, converts money', () => {
    const state = {
      ...emptyAssetForm('s1'),
      category_id: 'cat1',
      model_id: 'm1',
      cost: '289.00',
      custom: { os_version: 'ChromeOS 126', screen_size: '11.6', managed: false },
    };
    const body = toCreateBody(state, FIELDS, { currency: 'USD', modelName: 'Dell 3100' });
    expect(body).toEqual({
      category_id: 'cat1',
      model_id: 'm1',
      name: 'Dell 3100',
      status_id: 's1',
      purchase_cost: { amount_minor: 28900, currency: 'USD' },
      custom_data: { os_version: 'ChromeOS 126', screen_size: 11.6, managed: false },
    });
    expect(body).not.toHaveProperty('asset_tag');
    const manual = toCreateBody({ ...state, tagMode: 'manual', asset_tag: ' X-1 ' }, FIELDS, {
      currency: 'USD',
    });
    expect(manual.asset_tag).toBe('X-1');
  });

  it('the department goes on create when chosen, and is cleared with null on update', () => {
    const state = { ...emptyAssetForm('s1'), category_id: 'cat1', department_id: 'd1' };
    expect(toCreateBody(state, FIELDS, { currency: 'USD' }).department_id).toBe('d1');
    expect(
      toCreateBody({ ...state, department_id: '' }, FIELDS, { currency: 'USD' }),
    ).not.toHaveProperty('department_id');
    const edit = formFromAsset(ASSET, FIELDS);
    expect(toUpdateBody(edit, FIELDS, ASSET, { currency: 'USD' }).department_id).toBe('d1');
    expect(
      toUpdateBody({ ...edit, department_id: '' }, FIELDS, ASSET, { currency: 'USD' })
        .department_id,
    ).toBeNull();
  });

  it('update: clears emptied fields with null and removes custom keys that are gone', () => {
    const state = {
      ...formFromAsset(ASSET, FIELDS),
      serial: '',
      notes: '',
      cost: '',
      custom: { os_version: 'ChromeOS 127', screen_size: '', managed: true },
    };
    const body = toUpdateBody(state, FIELDS, ASSET, { currency: 'USD' });
    expect(body).toMatchObject({
      serial: null,
      notes: null,
      purchase_cost: null,
      custom_data: { os_version: 'ChromeOS 127', managed: true, screen_size: null, legacy: null },
    });
  });
});

describe('412 merge', () => {
  const base = formFromAsset(ASSET, FIELDS);
  const fresh = { ...base, notes: 'changed by someone else', serial: 'SN-THEIRS' };

  it('keeps what I changed and takes everything else from the latest version', () => {
    const mine = {
      ...base,
      serial: 'SN-MINE',
      custom: { ...base.custom, os_version: 'ChromeOS 200' },
    };
    const merged = mergeEdits(base, mine, fresh);
    expect(merged.serial).toBe('SN-MINE'); // I changed it
    expect(merged.notes).toBe('changed by someone else'); // they changed it, I did not
    expect(merged.custom.os_version).toBe('ChromeOS 200');
    expect(merged.custom.screen_size).toBe('11.6');
  });

  it('lists the differing fields', () => {
    expect(changedKeys(base, fresh)).toEqual(['serial', 'notes']);
    expect(changedKeys(base, { ...base, custom: { ...base.custom, managed: false } })).toEqual([
      'cf:managed',
    ]);
  });
});

describe('category change and error pointers', () => {
  it('warns about typed values the new category would discard', () => {
    const state = formFromAsset(ASSET, FIELDS);
    const laptopFields = [field('ram_gb', 'number')];
    const dropped = discardedCustom(state, laptopFields, FIELDS);
    expect(dropped.map((d) => d.key)).toEqual(['os_version', 'screen_size']); // not the checkbox
  });

  it('maps API pointers to form keys', () => {
    expect(pointerToKey('/custom_data/os_version')).toBe('cf:os_version');
    expect(pointerToKey('/purchase_cost')).toBe('cost');
    expect(pointerToKey('/asset_tag')).toBe('asset_tag');
  });
});

describe('depreciation fields (M5-RPT-04, ED-72)', () => {
  it('reads whole months 0-1200 and a residual in the cost currency', () => {
    expect(parseMonths('')).toBeNull();
    expect(parseMonths(' 36 ')).toBe(36);
    expect(parseMonths('1201')).toBe('invalid');
    expect(parseMonths('3.5')).toBe('invalid');
    const state = { ...emptyAssetForm('s1'), category_id: 'cat1', cost: '100.00' };
    expect(validateAssetForm({ ...state, depreciation_months: 'x' }, [])).toEqual([
      { key: 'depreciation_months', problem: 'months' },
    ]);
    expect(validateAssetForm({ ...state, residual_value: '150' }, [])).toEqual([
      { key: 'residual_value', problem: 'residualAboveCost' },
    ]);
    expect(validateAssetForm({ ...state, cost: '', residual_value: '5' }, [])).toEqual([
      { key: 'residual_value', problem: 'residualNoCost' },
    ]);
    expect(validateAssetForm({ ...state, residual_value: '1.234' }, [])).toEqual([
      { key: 'residual_value', problem: 'residual' },
    ]);
  });

  it('sends the period and the residual on create, and clears them with null on update', () => {
    const state = {
      ...emptyAssetForm('s1'),
      category_id: 'cat1',
      cost: '100.00',
      depreciation_months: '36',
      residual_value: '10',
    };
    expect(toCreateBody(state, [], { currency: 'USD' })).toMatchObject({
      depreciation_months: 36,
      residual_value: { amount_minor: 1000, currency: 'USD' },
    });
    const owned = {
      ...ASSET,
      depreciation_months: 48,
      residual_value: { amount_minor: 2500, currency: 'USD' },
    } as Asset;
    const edit = formFromAsset(owned, FIELDS);
    expect(edit).toMatchObject({ depreciation_months: '48', residual_value: '25.00' });
    expect(
      toUpdateBody({ ...edit, depreciation_months: '', residual_value: '' }, FIELDS, owned, {
        currency: 'EUR',
      }),
    ).toMatchObject({ depreciation_months: null, residual_value: null });
    // the residual goes in the currency the cost was saved in, not the organisation's
    expect(toUpdateBody(edit, FIELDS, owned, { currency: 'EUR' }).residual_value).toEqual({
      amount_minor: 2500,
      currency: 'USD',
    });
  });
});
