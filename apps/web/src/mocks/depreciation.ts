import type { components } from '@assettracker/api-client';
import { financialYearOf } from '@assettracker/schemas';
import { currentOrganisationIntl } from './onboarding-handlers';
import { nowIso } from './registry-handlers';
import type { MockAsset, MockModel } from './registry-fixtures';

/**
 * Straight-line depreciation as the API computes it (M5-RPT-04, ED-72, view `v_asset_depreciation`):
 * the period is the asset's own `depreciation_months`, else its model's `default_depreciation_months`;
 * the residual is the asset's own `residual_value`, else the model's `residual_percent` of the cost
 * (rounded to minor units), else 0. Elapsed = whole months from the purchase date to today (UTC).
 * Book value = cost - round((cost - residual) x elapsed / months), the residual once elapsed >= months.
 * Mock-only; never part of the production bundle.
 */
type S = components['schemas'];
type Money = S['Money'];

/** Whole months from `from` (YYYY-MM-DD) to `to` (YYYY-MM-DD), like Postgres `age()`: never negative. */
export function wholeMonths(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return Math.max(0, months);
}

/** `date` plus `months` months (YYYY-MM-DD), the day clamped to the month's end. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

export interface MockDepreciation {
  asset_id: string;
  purchase_cost: Money | null;
  purchase_date: string | null;
  months: number | null;
  months_source: 'asset' | 'model' | null;
  residual_value: Money | null;
  elapsed_months: number | null;
  current_value: Money | null;
  depreciated: Money | null;
  fully_depreciated_on: string | null;
  fully_depreciated: boolean | null;
  /** ED-86: the start of the organisation's current financial year, and what the asset lost since. */
  financial_year_start: string | null;
  depreciated_this_financial_year: Money | null;
}

/** The `AssetDepreciation` of an asset today (`today` = YYYY-MM-DD, default the mock clock's UTC day). */
export function depreciationOf(
  asset: MockAsset,
  models: readonly MockModel[],
  today: string = nowIso().slice(0, 10),
  financialYearStartMonth: number = currentOrganisationIntl().financial_year_start_month,
): MockDepreciation {
  const fyStart = financialYearOf(today, financialYearStartMonth).start;
  const model = asset.model_id ? models.find((m) => m.id === asset.model_id) : undefined;
  const own = asset.depreciation_months ?? null;
  const fromModel = model?.default_depreciation_months ?? null;
  const months = own ?? fromModel;
  const source: 'asset' | 'model' | null =
    own !== null ? 'asset' : fromModel !== null ? 'model' : null;
  const cost = asset.purchase_cost ?? null;
  const date = asset.purchase_date ?? null;
  const schedule = months !== null && cost !== null && date !== null;
  if (!schedule) {
    return {
      asset_id: asset.id,
      purchase_cost: cost,
      purchase_date: date,
      months,
      months_source: source,
      residual_value: null,
      elapsed_months: null,
      current_value: null,
      depreciated: null,
      fully_depreciated_on: null,
      fully_depreciated: null,
      financial_year_start: fyStart,
      depreciated_this_financial_year: null,
    };
  }
  const residualMinor =
    asset.residual_value?.amount_minor ??
    (model?.residual_percent != null
      ? Math.round((cost.amount_minor * model.residual_percent) / 100)
      : 0);
  const valueAfter = (elapsedMonths: number) =>
    elapsedMonths >= months
      ? residualMinor
      : cost.amount_minor -
        Math.round(((cost.amount_minor - residualMinor) * elapsedMonths) / Math.max(months, 1));
  const elapsed = wholeMonths(date, today);
  const value = valueAfter(elapsed);
  // the value at the start of the financial year (the cost when bought later)
  const atYearStart = valueAfter(fyStart > date ? wholeMonths(date, fyStart) : 0);
  const money = (amount_minor: number): Money => ({ amount_minor, currency: cost.currency });
  return {
    asset_id: asset.id,
    purchase_cost: cost,
    purchase_date: date,
    months,
    months_source: source,
    residual_value: money(residualMinor),
    elapsed_months: elapsed,
    current_value: money(value),
    depreciated: money(cost.amount_minor - value),
    fully_depreciated_on: addMonths(date, months),
    fully_depreciated: elapsed >= months,
    financial_year_start: fyStart,
    depreciated_this_financial_year: money(atYearStart - value),
  };
}
