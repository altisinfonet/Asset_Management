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
 * Pure rules of the stocktake screens (WEB-18), the same as the API's (M3-STK-01, ED-54): which
 * items need attention, which resolution each may take, what completing does by default, and the
 * body of `POST /v1/stocktakes/{id}/complete`.
 */

/** The tabs of the item table; each is a filter of `GET /v1/stocktakes/{id}/items`. */
export const ITEM_TABS = [
  'expected',
  'pending',
  'found',
  'missing',
  'unexpected',
  'checked_out',
  'unknown',
  'misplaced',
  'flagged',
  'variance',
] as const;
export type ItemTab = (typeof ITEM_TABS)[number];

export function isItemTab(value: string | null | undefined): value is ItemTab {
  return !!value && (ITEM_TABS as readonly string[]).includes(value);
}

/**
 * The query of a tab (Misplaced, Checked out and Flagged use the API's own filters, so every page
 * is full).
 */
export function tabQuery(tab: ItemTab): ItemQuery {
  switch (tab) {
    case 'expected':
      return { result: ['pending', 'found', 'missing'] };
    case 'variance':
      return { variance: true };
    case 'misplaced':
      return { misplaced: true };
    case 'checked_out':
      return { checked_out: true };
    case 'flagged':
      return { flagged: true };
    default:
      return { result: [tab] };
  }
}

/** Rows a tab shows out of what its query answered. */
export function keepRow(tab: ItemTab, item: StocktakeItem): boolean {
  switch (tab) {
    case 'misplaced':
      return item.misplaced;
    case 'checked_out':
      return isCheckedOut(item);
    case 'flagged':
      return item.flagged;
    default:
      return true;
  }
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

/**
 * Items that need attention, each once (missing, not counted, unexpected, unknown, misplaced or
 * flagged): the API's `needs_attention`.
 */
export const varianceCount = (c: StocktakeCounts): number => c.needs_attention;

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

/** An unexpected asset found here although it is checked out (ED-54): it may be checked in here. */
export const isCheckedOut = (item: StocktakeItem): boolean =>
  item.result === 'unexpected' && item.unexpected_reason === 'checked_out';

/** An expected asset not counted as found (missing, or never counted): it may be marked lost. */
export const canMarkLost = (item: StocktakeItem): boolean =>
  item.expected && item.result !== 'found';

/**
 * An asset counted at a place other than its own may be moved there: an unexpected one registered
 * elsewhere (never one that is checked out, or already registered at the counted place or below
 * it: ED-54), or a misplaced one.
 */
export const canMove = (item: StocktakeItem): boolean =>
  !!item.asset_id &&
  !!item.scanned_location_id &&
  item.expected_location_id !== item.scanned_location_id &&
  ((item.result === 'unexpected' && item.unexpected_reason === 'elsewhere') ||
    (item.result === 'found' && item.misplaced));

/** A checked-out asset found here may be checked in here (at the place it was counted). */
export const canCheckIn = (item: StocktakeItem): boolean =>
  !!item.asset_id && !!item.scanned_location_id && isCheckedOut(item);

/** The item needs attention when the stocktake is closed. */
export const isVariance = (item: StocktakeItem): boolean =>
  (item.expected && item.result !== 'found') ||
  item.result === 'unexpected' ||
  item.result === 'unknown' ||
  item.misplaced ||
  item.flagged;

export interface FinishDefaults {
  missing: 'ignore' | 'mark_lost';
  unexpected: 'ignore' | 'move';
}

/** What the person finishing may change: assets (mark lost, move) and custody (check in). */
export interface AssetPerms {
  /** `asset:update`: Mark lost and Move here. */
  update: boolean;
  /** `asset:checkin`: Check in here. */
  checkin: boolean;
}

/** The permission a resolution needs (Ignore needs none). */
export function actionNeeds(action: Resolution): keyof AssetPerms | null {
  if (action === 'mark_lost' || action === 'move') return 'update';
  if (action === 'check_in') return 'checkin';
  return null;
}

/** The message that says what the person cannot do when finishing (null: they can do everything). */
export function permissionNote(
  perms: AssetPerms,
):
  | 'stocktakes.view.noAssetUpdate'
  | 'stocktakes.view.noAssetUpdateCanCheckIn'
  | 'stocktakes.view.noCheckIn'
  | null {
  if (!perms.update && !perms.checkin) return 'stocktakes.view.noAssetUpdate';
  if (!perms.update) return 'stocktakes.view.noAssetUpdateCanCheckIn';
  if (!perms.checkin) return 'stocktakes.view.noCheckIn';
  return null;
}

/**
 * What completing does to an item nobody chose for (null: nothing, the item needs no attention).
 * The unexpected default (Move) moves only assets registered elsewhere; a checked-out asset is
 * checked in only when that is chosen for it.
 */
export function defaultAction(item: StocktakeItem, defaults: FinishDefaults): Resolution | null {
  if (item.expected && item.result !== 'found') return defaults.missing;
  if (item.result === 'unexpected' && canMove(item)) return defaults.unexpected;
  // a found asset that is only flagged gets no resolution
  return item.result === 'unexpected' || item.result === 'unknown' || item.misplaced
    ? 'ignore'
    : null;
}

/** A resolution an item may take, and whether the person may choose it. */
export interface ActionChoice {
  action: Resolution;
  allowed: boolean;
  /** Why it is not allowed: the permission it needs. */
  needs?: keyof AssetPerms;
}

/**
 * The resolutions an item may take, in menu order, each with whether the person may choose it:
 * Mark lost (missing), Move here (registered elsewhere, or misplaced), Check in here (checked out),
 * Ignore.
 */
export function actionChoices(item: StocktakeItem, perms: AssetPerms): ActionChoice[] {
  if (!isVariance(item)) return [];
  const eligible: Resolution[] = [];
  if (canMarkLost(item)) eligible.push('mark_lost');
  if (canMove(item)) eligible.push('move');
  if (canCheckIn(item)) eligible.push('check_in');
  eligible.push('ignore');
  return eligible.map((action) => {
    const needs = actionNeeds(action);
    return needs && !perms[needs] ? { action, allowed: false, needs } : { action, allowed: true };
  });
}

/**
 * The resolutions an item may take that the person may choose, in menu order. Without
 * `asset:update` (an Auditor) Mark lost and Move are left out, without `asset:checkin` Check in here.
 */
export function allowedActions(item: StocktakeItem, perms: AssetPerms): Resolution[] {
  return actionChoices(item, perms)
    .filter((c) => c.allowed)
    .map((c) => c.action);
}

/** The choices made on the page, per item id. */
export type ResolutionPlan = ReadonlyMap<string, Resolution>;

/** Defaults someone who cannot edit assets can use: anything else changes assets. */
export function safeDefaults(defaults: FinishDefaults, perms: AssetPerms): FinishDefaults {
  return perms.update ? defaults : { missing: 'ignore', unexpected: 'ignore' };
}

/**
 * The body of `POST /v1/stocktakes/{id}/complete`: the two defaults and one resolution per item
 * chosen on the page that the item may take (a choice the item can no longer take, because it was
 * counted meanwhile, is dropped rather than refused). What the person may not do is never sent.
 */
export function finishBody(
  items: readonly StocktakeItem[],
  plan: ResolutionPlan,
  defaults: FinishDefaults,
  perms: AssetPerms,
  note?: string,
): StocktakeCompleteRequest {
  const safe = safeDefaults(defaults, perms);
  const byId = new Map(items.map((item) => [item.id, item]));
  const resolutions: NonNullable<StocktakeCompleteRequest['resolutions']> = [];
  for (const [itemId, action] of plan) {
    const item = byId.get(itemId);
    if (!item || !allowedActions(item, perms).includes(action)) continue;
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
  check_in: number;
  ignore: number;
  /**
   * Of `ignore`, the expected assets that were not found (Missing): the rest are unexpected assets and
   * unknown codes. The dialog says both, so "ignore 7" with 6 missing adds up on screen (AT-026).
   */
  ignore_missing: number;
}

/** How many items completing will mark lost, move, check in and ignore. */
export function planSummary(
  items: readonly StocktakeItem[],
  plan: ResolutionPlan,
  defaults: FinishDefaults,
  perms: AssetPerms,
): PlanSummary {
  const body = finishBody(items, plan, defaults, perms);
  const explicit = new Map((body.resolutions ?? []).map((r) => [r.item_id, r.action]));
  const safe = safeDefaults(defaults, perms);
  const summary: PlanSummary = { mark_lost: 0, move: 0, check_in: 0, ignore: 0, ignore_missing: 0 };
  for (const item of items) {
    const action = explicit.get(item.id) ?? defaultAction(item, safe);
    if (action) summary[action] += 1;
    if (action === 'ignore' && item.expected && item.result !== 'found')
      summary.ignore_missing += 1;
  }
  return summary;
}

/**
 * Apply one choice to the selected items that may take it (Check in here only to checked-out
 * assets, Move here only to assets registered elsewhere); returns the new plan and how many were
 * skipped.
 */
export function applyBulk(
  plan: ResolutionPlan,
  items: readonly StocktakeItem[],
  action: Resolution | 'default',
  perms: AssetPerms,
): { plan: Map<string, Resolution>; applied: number; skipped: number } {
  const next = new Map(plan);
  let applied = 0;
  let skipped = 0;
  for (const item of items) {
    if (action === 'default') {
      if (next.delete(item.id)) applied += 1;
      continue;
    }
    if (allowedActions(item, perms).includes(action)) {
      next.set(item.id, action);
      applied += 1;
    } else skipped += 1;
  }
  return { plan: next, applied, skipped };
}

const RESOLUTIONS: readonly unknown[] = ['mark_lost', 'move', 'check_in', 'ignore'];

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
          Array.isArray(e) && typeof e[0] === 'string' && RESOLUTIONS.includes(e[1]),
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
