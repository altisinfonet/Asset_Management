import type {
  ItemQuery,
  Resolution,
  Stocktake,
  StocktakeCompleteRequest,
  StocktakeCounts,
  StocktakeItem,
  StocktakeStatus,
} from './api';

/**
 * Pure rules of the stocktake screens (WEB-18), the same as the API's (M3-STK-01): which items need
 * attention, which resolution each may take, what completing does by default, and the body of
 * `POST /v1/stocktakes/{id}/complete`.
 */

/** The tabs of the item table; each is a filter of `GET /v1/stocktakes/{id}/items`. */
export const ITEM_TABS = [
  'expected',
  'pending',
  'found',
  'missing',
  'unexpected',
  'unknown',
  'misplaced',
  'variance',
] as const;
export type ItemTab = (typeof ITEM_TABS)[number];

export function isItemTab(value: string | null | undefined): value is ItemTab {
  return !!value && (ITEM_TABS as readonly string[]).includes(value);
}

/**
 * The query of a tab. The API has no `misplaced` filter: that tab reads the found items and keeps
 * the misplaced ones ({@link keepRow}).
 */
export function tabQuery(tab: ItemTab): ItemQuery {
  switch (tab) {
    case 'expected':
      return { result: ['pending', 'found', 'missing'] };
    case 'variance':
      return { variance: true };
    case 'misplaced':
      return { result: ['found'] };
    default:
      return { result: [tab] };
  }
}

/** Rows a tab shows out of what its query answered. */
export function keepRow(tab: ItemTab, item: StocktakeItem): boolean {
  return tab === 'misplaced' ? item.misplaced : true;
}

/** The count shown on a tab. */
export function tabCount(tab: ItemTab, counts: StocktakeCounts): number {
  switch (tab) {
    case 'expected':
      return counts.expected;
    case 'variance':
      return varianceCount(counts);
    default:
      return counts[tab];
  }
}

/** Items that need attention: missing + not counted + unexpected + unknown + misplaced. */
export const varianceCount = (c: StocktakeCounts): number =>
  c.missing + c.pending + c.unexpected + c.unknown + c.misplaced;

/** Still counting: scans and marks are taken, the page polls for other people's counts. */
export const isLive = (status: StocktakeStatus | undefined): boolean =>
  status === 'open' || status === 'in_progress';

/** How often the stocktake page reads the counts again while it is live. */
export const POLL_MS = 5_000;

/**
 * The refetch interval of a stocktake: every {@link POLL_MS} while it is open or in progress and
 * the page is visible; never once it is closed (or while the tab is hidden).
 */
export function pollInterval(
  stocktake: Pick<Stocktake, 'status'> | undefined,
  visible: boolean,
): number | false {
  return stocktake && isLive(stocktake.status) && visible ? POLL_MS : false;
}

/** An expected asset not counted as found (missing, or never counted): it may be marked lost. */
export const canMarkLost = (item: StocktakeItem): boolean =>
  item.expected && item.result !== 'found';

/** An asset counted at a place other than its own (unexpected or misplaced): it may be moved there. */
export const canMove = (item: StocktakeItem): boolean =>
  !!item.asset_id && (item.result === 'unexpected' || item.misplaced) && !!item.scanned_location_id;

/** The item needs attention when the stocktake is closed. */
export const isVariance = (item: StocktakeItem): boolean =>
  (item.expected && item.result !== 'found') ||
  item.result === 'unexpected' ||
  item.result === 'unknown' ||
  item.misplaced;

export interface FinishDefaults {
  missing: 'ignore' | 'mark_lost';
  unexpected: 'ignore' | 'move';
}

/** What completing does to an item nobody chose for (null: nothing, the item needs no attention). */
export function defaultAction(item: StocktakeItem, defaults: FinishDefaults): Resolution | null {
  if (item.expected && item.result !== 'found') return defaults.missing;
  if (item.result === 'unexpected' && item.scanned_location_id) return defaults.unexpected;
  return isVariance(item) ? 'ignore' : null;
}

/**
 * The resolutions an item may take, in menu order. Without `asset:update` (an Auditor) Mark lost and
 * Move are left out: completing may only ignore.
 */
export function allowedActions(item: StocktakeItem, canUpdateAssets: boolean): Resolution[] {
  if (!isVariance(item)) return [];
  const actions: Resolution[] = [];
  if (canUpdateAssets && canMarkLost(item)) actions.push('mark_lost');
  if (canUpdateAssets && canMove(item)) actions.push('move');
  actions.push('ignore');
  return actions;
}

/** The choices made on the page, per item id. */
export type ResolutionPlan = ReadonlyMap<string, Resolution>;

/** What completing will do to the item: the choice made for it, else the default. */
export function effectiveAction(
  item: StocktakeItem,
  plan: ResolutionPlan,
  defaults: FinishDefaults,
): Resolution | null {
  const chosen = plan.get(item.id);
  if (chosen && allowedActions(item, true).includes(chosen)) return chosen;
  return defaultAction(item, defaults);
}

/** Defaults an Auditor can use: anything else changes assets. */
export function safeDefaults(defaults: FinishDefaults, canUpdateAssets: boolean): FinishDefaults {
  return canUpdateAssets ? defaults : { missing: 'ignore', unexpected: 'ignore' };
}

/**
 * The body of `POST /v1/stocktakes/{id}/complete`: the two defaults and one resolution per item
 * chosen on the page that the item may take (a choice the item can no longer take, because it was
 * counted meanwhile, is dropped rather than refused). Without `asset:update` everything is ignored.
 */
export function finishBody(
  items: readonly StocktakeItem[],
  plan: ResolutionPlan,
  defaults: FinishDefaults,
  canUpdateAssets: boolean,
  note?: string,
): StocktakeCompleteRequest {
  const safe = safeDefaults(defaults, canUpdateAssets);
  const byId = new Map(items.map((item) => [item.id, item]));
  const resolutions: NonNullable<StocktakeCompleteRequest['resolutions']> = [];
  for (const [itemId, action] of plan) {
    const item = byId.get(itemId);
    if (!item || !allowedActions(item, canUpdateAssets).includes(action)) continue;
    resolutions.push({ item_id: itemId, action });
  }
  const trimmed = note?.trim();
  return {
    missing_action: safe.missing,
    unexpected_action: safe.unexpected,
    resolutions,
    ...(trimmed ? { note: trimmed } : {}),
  };
}

export interface PlanSummary {
  mark_lost: number;
  move: number;
  ignore: number;
}

/** How many items completing will mark lost, move and ignore. */
export function planSummary(
  items: readonly StocktakeItem[],
  plan: ResolutionPlan,
  defaults: FinishDefaults,
  canUpdateAssets: boolean,
): PlanSummary {
  const body = finishBody(items, plan, defaults, canUpdateAssets);
  const explicit = new Map((body.resolutions ?? []).map((r) => [r.item_id, r.action]));
  const safe = safeDefaults(defaults, canUpdateAssets);
  const summary: PlanSummary = { mark_lost: 0, move: 0, ignore: 0 };
  for (const item of items) {
    const action = explicit.get(item.id) ?? defaultAction(item, safe);
    if (action) summary[action] += 1;
  }
  return summary;
}

/** Drop the choices an item can no longer take (it was counted meanwhile), and the ones of a list. */
export function prunePlan(
  plan: ResolutionPlan,
  items: readonly StocktakeItem[],
): Map<string, Resolution> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const next = new Map<string, Resolution>();
  for (const [id, action] of plan) {
    const item = byId.get(id);
    if (!item || allowedActions(item, true).includes(action)) next.set(id, action);
  }
  return next;
}

/** Apply one choice to the selected items that may take it; returns the new plan and how many were skipped. */
export function applyBulk(
  plan: ResolutionPlan,
  items: readonly StocktakeItem[],
  action: Resolution | 'default',
  canUpdateAssets: boolean,
): { plan: Map<string, Resolution>; applied: number; skipped: number } {
  const next = new Map(plan);
  let applied = 0;
  let skipped = 0;
  for (const item of items) {
    if (action === 'default') {
      if (next.delete(item.id)) applied += 1;
      continue;
    }
    if (allowedActions(item, canUpdateAssets).includes(action)) {
      next.set(item.id, action);
      applied += 1;
    } else skipped += 1;
  }
  return { plan: next, applied, skipped };
}

/** The plan as saved in session storage (a reload keeps the choices of an open stocktake). */
export function serializePlan(plan: ResolutionPlan): string {
  return JSON.stringify([...plan]);
}

export function parsePlan(text: string | null | undefined): Map<string, Resolution> {
  if (!text) return new Map();
  try {
    const entries = JSON.parse(text) as unknown;
    if (!Array.isArray(entries)) return new Map();
    return new Map(
      entries.filter(
        (e): e is [string, Resolution] =>
          Array.isArray(e) &&
          typeof e[0] === 'string' &&
          (e[1] === 'mark_lost' || e[1] === 'move' || e[1] === 'ignore'),
      ),
    );
  } catch {
    return new Map();
  }
}

/** Tone of the status badge of a stocktake. */
export function statusTone(status: StocktakeStatus): 'info' | 'success' | 'neutral' | 'primary' {
  switch (status) {
    case 'open':
      return 'primary';
    case 'in_progress':
      return 'info';
    case 'completed':
      return 'success';
    case 'cancelled':
      return 'neutral';
  }
}

/** Tone of an item's result. */
export function resultTone(
  item: Pick<StocktakeItem, 'result' | 'misplaced'>,
): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  if (item.result === 'found') return item.misplaced ? 'warning' : 'success';
  if (item.result === 'missing') return 'danger';
  if (item.result === 'unexpected') return 'info';
  if (item.result === 'unknown') return 'warning';
  return 'neutral';
}
