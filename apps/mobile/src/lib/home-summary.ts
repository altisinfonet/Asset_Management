import type { components, TypedClient } from '@assettracker/api-client';
import { i18n } from '@/i18n';

export type AssetSummary = components['schemas']['AssetSummary'];

/**
 * The Home counts and trend line (0.3.6, ED-55): `GET /v1/assets/summary`, the assets in the person's
 * scope (total, Available, On loan, Overdue, Not deployable (AT-033: every undeployable status), each the total of an asset-list filter) and the
 * total at the end of each of the last 12 weeks. The last answer is kept in memory for the sign-in, so
 * when the server cannot be reached Home shows it (marked as such), and dashes before the first one.
 */
const remembered = new Map<string, AssetSummary>();

/** Forget every kept answer (sign-out, server change, tests). */
export function forgetSummaries(): void {
  remembered.clear();
}

function isSummary(v: unknown): v is AssetSummary {
  const s = v as AssetSummary | null;
  return (
    !!s &&
    typeof s.total === 'number' &&
    typeof s.available === 'number' &&
    typeof s.on_loan === 'number' &&
    typeof s.overdue === 'number' &&
    typeof s.in_repair === 'number' &&
    Array.isArray(s.trend?.points)
  );
}

export type SummaryState =
  | { kind: 'loading' }
  | { kind: 'fresh'; summary: AssetSummary }
  | { kind: 'stale'; summary: AssetSummary }
  | { kind: 'unavailable' };

/** The summary for `key` (the signed-in user and tenant): fresh, the kept one, or unavailable. */
export async function loadSummary(api: TypedClient, key: string): Promise<SummaryState> {
  try {
    const { data } = await api.GET('/v1/assets/summary');
    if (isSummary(data)) {
      remembered.set(key, data);
      return { kind: 'fresh', summary: data };
    }
  } catch {
    // offline: fall through to the kept answer
  }
  const kept = remembered.get(key);
  return kept ? { kind: 'stale', summary: kept } : { kind: 'unavailable' };
}

/** What Home shows before the first answer arrives (the kept one, if any). */
export function initialSummary(key: string): SummaryState {
  const kept = remembered.get(key);
  return kept ? { kind: 'stale', summary: kept } : { kind: 'loading' };
}

/** 1248 -> "1,248" (grouped as the person's regional format does: 12,34,567 in en-IN). */
export function formatCount(n: number): string {
  try {
    return i18n().formatNumber(Math.trunc(n));
  } catch {
    // an engine without Intl number formatting: the grouping of 0.3.6
    return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
}

/**
 * The trend as points of a `width` x `height` box (`x y` pairs for an SVG polyline): oldest at the
 * left, the highest week at the top; a flat series draws a line across the middle.
 */
export function trendPath(totals: readonly number[], width: number, height: number): string {
  if (totals.length === 0) return '';
  const max = Math.max(...totals);
  const min = Math.min(...totals);
  const span = max - min;
  const pad = 4;
  const step = totals.length > 1 ? width / (totals.length - 1) : 0;
  return totals
    .map((v, i) => {
      const y = span === 0 ? height / 2 : pad + (1 - (v - min) / span) * (height - 2 * pad);
      return `${(i * step).toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
