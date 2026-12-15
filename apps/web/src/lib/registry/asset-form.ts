import {
  emptyRaw,
  isBlank,
  toApiValue,
  toRaw,
  validateRaw,
  type FieldProblem,
  type RawValue,
} from './custom-fields';
import { moneyInputValue, parseMoney, type Money } from '@/lib/money';
import type { Asset, AssetCreate, AssetUpdate, Attachment, CustomFieldDef } from './types';

/**
 * Form state of the asset create / edit screen, and its conversion to the API bodies. Pure
 * functions (no React) so the rules - what a clone copies, what a PATCH sends, how the 412 merge
 * keeps the user's edits - are unit-tested on their own.
 */
export interface AssetFormState {
  category_id: string;
  model_id: string;
  name: string;
  tagMode: 'auto' | 'manual';
  asset_tag: string;
  serial: string;
  status_id: string;
  location_id: string;
  /** The owning / cost-centre department (ED-17); where the asset is stays `location_id`. */
  department_id: string;
  purchase_date: string;
  /** Major units as typed ("289.00"); converted to minor units on save. */
  cost: string;
  vendor_id: string;
  order_number: string;
  warranty_end: string;
  /** M5-RPT-04 (ED-72): the asset's own period in whole months as typed; empty = the model's default. */
  depreciation_months: string;
  /** M5-RPT-04 (ED-72): the residual value in the purchase cost's currency as typed; empty = none. */
  residual_value: string;
  notes: string;
  custom: Record<string, RawValue>;
}

export const emptyAssetForm = (defaultStatusId = ''): AssetFormState => ({
  category_id: '',
  model_id: '',
  name: '',
  tagMode: 'auto',
  asset_tag: '',
  serial: '',
  status_id: defaultStatusId,
  location_id: '',
  department_id: '',
  purchase_date: '',
  cost: '',
  vendor_id: '',
  order_number: '',
  warranty_end: '',
  depreciation_months: '',
  residual_value: '',
  notes: '',
  custom: {},
});

/** Form state for an existing asset; a clone keeps everything except the tag and the serial. */
export function formFromAsset(
  asset: Asset,
  fields: readonly CustomFieldDef[],
  options: { clone?: boolean; locale?: string } = {},
): AssetFormState {
  const locale = options.locale ?? 'en';
  const custom: Record<string, RawValue> = {};
  for (const def of fields) custom[def.key] = toRaw(def, asset.custom_data?.[def.key], locale);
  return {
    category_id: asset.category_id,
    model_id: asset.model_id ?? '',
    name: asset.name ?? '',
    tagMode: options.clone ? 'auto' : 'manual',
    asset_tag: options.clone ? '' : asset.asset_tag,
    serial: options.clone ? '' : (asset.serial ?? ''),
    status_id: asset.status_id,
    location_id: asset.location_id ?? '',
    department_id: asset.department_id ?? '',
    purchase_date: asset.purchase_date ?? '',
    cost: moneyInputValue(asset.purchase_cost, locale),
    vendor_id: asset.vendor_id ?? '',
    order_number: asset.order_number ?? '',
    warranty_end: asset.warranty_end ?? '',
    depreciation_months: asset.depreciation_months?.toString() ?? '',
    residual_value: moneyInputValue(asset.residual_value, locale),
    notes: asset.notes ?? '',
    custom,
  };
}

/**
 * The typed purchase cost in minor units of `currency`, read in the person's regional format (`locale`, 0.8.2:
 * "289,00" in de-DE is 28900); null when empty or not an amount.
 */
export function toMinorUnits(text: string, currency: string, locale: string): number | null {
  const money = parseMoney(text, currency, locale);
  return money && money !== 'invalid' ? money.amount_minor : null;
}

export interface FormProblem {
  /** Form field key: a state key or `cf:<custom field key>`. */
  key: string;
  problem:
    | FieldProblem
    | 'required'
    | 'cost'
    | 'date'
    | 'months'
    | 'residual'
    | 'residualNoCost'
    | 'residualAboveCost';
}

/** The longest depreciation period the API accepts (registry/schemas.ts). */
export const MAX_DEPRECIATION_MONTHS = 1200;

/** The typed period as a number, null when empty, or `'invalid'` (not a whole number 0-1200). */
export function parseMonths(text: string): number | null | 'invalid' {
  const typed = text.trim();
  if (!typed) return null;
  if (!/^\d{1,4}$/.test(typed)) return 'invalid';
  const months = Number(typed);
  return months <= MAX_DEPRECIATION_MONTHS ? months : 'invalid';
}

/**
 * The typed residual value in the purchase cost's currency: null when empty, `'invalid'` when it is
 * not an amount. The currency is the one the cost is saved in (the asset keeps one currency).
 */
export function parseResidual(
  text: string,
  currency: string,
  locale: string,
): Money | null | 'invalid' {
  return parseMoney(text, currency, locale);
}

/** Client-side checks before a request is sent (the server re-validates everything). */
/**
 * The warranty ends before the purchase date (AT-021). A warning only, never a refusal: equipment
 * bought used can be past its maker's warranty, and the API accepts the dates as they are.
 */
export function warrantyBeforePurchase(
  state: Pick<AssetFormState, 'purchase_date' | 'warranty_end'>,
): boolean {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  return (
    iso.test(state.purchase_date) &&
    iso.test(state.warranty_end) &&
    state.warranty_end < state.purchase_date
  );
}

export function validateAssetForm(
  state: AssetFormState,
  fields: readonly CustomFieldDef[],
  options: { currency?: string; locale?: string } = {},
): FormProblem[] {
  const problems: FormProblem[] = [];
  const currency = options.currency ?? 'USD';
  const locale = options.locale ?? 'en';
  if (!state.category_id) problems.push({ key: 'category_id', problem: 'required' });
  if (state.tagMode === 'manual' && !state.asset_tag.trim()) {
    problems.push({ key: 'asset_tag', problem: 'required' });
  }
  if (state.cost.trim() && toMinorUnits(state.cost, currency, locale) === null) {
    problems.push({ key: 'cost', problem: 'cost' });
  }
  if (parseMonths(state.depreciation_months) === 'invalid') {
    problems.push({ key: 'depreciation_months', problem: 'months' });
  }
  // the API's rules (ED-72): needs a purchase cost, in its currency, never above it
  const residual = parseResidual(state.residual_value, currency, locale);
  if (residual === 'invalid') {
    problems.push({ key: 'residual_value', problem: 'residual' });
  } else if (residual) {
    const cost = toMinorUnits(state.cost, currency, locale);
    if (cost === null) {
      if (!state.cost.trim()) problems.push({ key: 'residual_value', problem: 'residualNoCost' });
    } else if (residual.amount_minor > cost) {
      problems.push({ key: 'residual_value', problem: 'residualAboveCost' });
    }
  }
  for (const key of ['purchase_date', 'warranty_end'] as const) {
    const value = state[key];
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))) {
      problems.push({ key, problem: 'date' });
    }
  }
  for (const def of fields) {
    const problem = validateRaw(def, state.custom[def.key], locale);
    if (problem) problems.push({ key: `cf:${def.key}`, problem });
  }
  return problems;
}

function customBody(
  state: AssetFormState,
  fields: readonly CustomFieldDef[],
  locale: string,
): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const def of fields) {
    const value = toApiValue(def, state.custom[def.key], locale);
    if (value !== undefined) out[def.key] = value;
  }
  return out;
}

/** `POST /v1/assets` body. An empty tag in auto mode is left out (the server numbers it). */
export function toCreateBody(
  state: AssetFormState,
  fields: readonly CustomFieldDef[],
  options: { currency: string; modelName?: string; locale?: string },
): AssetCreate {
  const locale = options.locale ?? 'en';
  const cost = toMinorUnits(state.cost, options.currency, locale);
  const months = parseMonths(state.depreciation_months);
  const residual = parseResidual(state.residual_value, options.currency, locale);
  const name = state.name.trim() || options.modelName || undefined;
  return {
    category_id: state.category_id,
    ...(state.model_id ? { model_id: state.model_id } : {}),
    ...(name ? { name } : {}),
    ...(state.tagMode === 'manual' && state.asset_tag.trim()
      ? { asset_tag: state.asset_tag.trim() }
      : {}),
    ...(state.serial.trim() ? { serial: state.serial.trim() } : {}),
    ...(state.status_id ? { status_id: state.status_id } : {}),
    ...(state.location_id ? { location_id: state.location_id } : {}),
    ...(state.department_id ? { department_id: state.department_id } : {}),
    ...(state.vendor_id ? { vendor_id: state.vendor_id } : {}),
    ...(state.purchase_date ? { purchase_date: state.purchase_date } : {}),
    ...(state.warranty_end ? { warranty_end: state.warranty_end } : {}),
    ...(cost !== null ? { purchase_cost: { amount_minor: cost, currency: options.currency } } : {}),
    ...(typeof months === 'number' ? { depreciation_months: months } : {}),
    ...(residual && residual !== 'invalid' ? { residual_value: residual } : {}),
    ...(state.order_number.trim() ? { order_number: state.order_number.trim() } : {}),
    ...(state.notes.trim() ? { notes: state.notes.trim() } : {}),
    custom_data: customBody(state, fields, locale),
  };
}

/**
 * `PATCH /v1/assets/{id}` body (merge semantics): every editable field is sent, a cleared nullable
 * field as `null`, and a custom value that was removed (cleared, or no longer applicable after a
 * category change) as `null` so the server drops the key.
 */
export function toUpdateBody(
  state: AssetFormState,
  fields: readonly CustomFieldDef[],
  original: Asset,
  options: { currency: string; locale?: string },
): AssetUpdate {
  const locale = options.locale ?? 'en';
  // the cost and the residual value are in the currency the cost is saved in (the asset keeps one currency)
  const currency = original.purchase_cost?.currency ?? options.currency;
  const cost = toMinorUnits(state.cost, currency, locale);
  const months = parseMonths(state.depreciation_months);
  const residual = parseResidual(state.residual_value, currency, locale);
  const custom: Record<string, unknown> = customBody(state, fields, locale);
  for (const key of Object.keys(original.custom_data ?? {})) {
    if (!(key in custom)) custom[key] = null;
  }
  return {
    category_id: state.category_id,
    model_id: state.model_id || null,
    name: state.name.trim() || null,
    asset_tag: state.asset_tag.trim() || undefined,
    serial: state.serial.trim() || null,
    status_id: state.status_id || undefined,
    location_id: state.location_id || null,
    department_id: state.department_id || null,
    vendor_id: state.vendor_id || null,
    purchase_date: state.purchase_date || null,
    warranty_end: state.warranty_end || null,
    purchase_cost: cost !== null ? { amount_minor: cost, currency } : null,
    depreciation_months: typeof months === 'number' ? months : null,
    residual_value: residual && residual !== 'invalid' ? residual : null,
    order_number: state.order_number.trim() || null,
    notes: state.notes.trim() || null,
    custom_data: custom,
  };
}

const SIMPLE_KEYS = [
  'category_id',
  'model_id',
  'name',
  'tagMode',
  'asset_tag',
  'serial',
  'status_id',
  'location_id',
  'department_id',
  'purchase_date',
  'cost',
  'vendor_id',
  'order_number',
  'warranty_end',
  'depreciation_months',
  'residual_value',
  'notes',
] as const;

const sameRaw = (a: RawValue | undefined, b: RawValue | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Three-way merge after a `412` ("someone else saved first"): start from the freshly loaded
 * server version and re-apply only the fields this user changed relative to what they started
 * from, so their edits survive and nothing they did not touch is overwritten by stale data.
 */
export function mergeEdits(
  base: AssetFormState,
  mine: AssetFormState,
  fresh: AssetFormState,
): AssetFormState {
  const merged: AssetFormState = { ...fresh, custom: { ...fresh.custom } };
  for (const key of SIMPLE_KEYS) {
    if (mine[key] !== base[key]) (merged as unknown as Record<string, unknown>)[key] = mine[key];
  }
  for (const key of new Set([...Object.keys(base.custom), ...Object.keys(mine.custom)])) {
    if (!sameRaw(mine.custom[key], base.custom[key])) {
      merged.custom[key] = mine.custom[key] ?? emptyRaw({ data_type: 'text' });
    }
  }
  return merged;
}

/** The fields that differ between two form states (for the "what changed" list). */
export function changedKeys(a: AssetFormState, b: AssetFormState): string[] {
  const keys: string[] = SIMPLE_KEYS.filter((k) => a[k] !== b[k]);
  for (const key of new Set([...Object.keys(a.custom), ...Object.keys(b.custom)])) {
    if (!sameRaw(a.custom[key], b.custom[key])) keys.push(`cf:${key}`);
  }
  return keys;
}

/** Custom values the user typed that a new category would discard (fields that no longer apply). */
export function discardedCustom(
  state: AssetFormState,
  allowed: readonly CustomFieldDef[],
  allFields: readonly CustomFieldDef[],
): CustomFieldDef[] {
  const keep = new Set(allowed.map((d) => d.key));
  return allFields.filter(
    (def) =>
      !keep.has(def.key) && !isBlank(def, state.custom[def.key]) && def.data_type !== 'boolean',
  );
}

/** Map an API `errors[].pointer` to a form field key. */
export function pointerToKey(pointer: string): string {
  if (pointer.startsWith('/custom_data/')) return `cf:${pointer.slice('/custom_data/'.length)}`;
  if (pointer === '/purchase_cost') return 'cost';
  return pointer.replace(/^\//, '');
}

/**
 * What the form does with the asset's photo when it saves (ED-46):
 *  - `keep`: nothing (the saved photo, or none, stays);
 *  - `remove`: `image_attachment_id: null`;
 *  - `file`: a picked file of a NEW asset, uploaded against the asset once it exists, then set;
 *  - `uploaded`: a file already uploaded against this asset and scanned clean (edit), then set.
 */
export type PhotoChoice =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'file'; file: File }
  | { kind: 'uploaded'; attachment: Attachment; file: File };

/** The `image_attachment_id` part of a PATCH for the photo choice (nothing when it stays). */
export function photoUpdate(choice: PhotoChoice): Pick<AssetUpdate, 'image_attachment_id'> {
  if (choice.kind === 'remove') return { image_attachment_id: null };
  if (choice.kind === 'uploaded') return { image_attachment_id: choice.attachment.id };
  return {};
}
