import { http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { etagOf, problem, requireSession } from './http';
import { closeAssignment, pushEvent, statusName } from './m2-handlers';
import type { MockAsset, RegistryData } from './registry-fixtures';
import { assetFilter, nowIso, readBody, validation, type FieldError } from './registry-handlers';
import { mutateRegistry, registry } from './registry-state';
import { inScope, type ScopedUser } from './scope';
import { SEED_USERS } from './state';
import {
  mutateStocktakes,
  newStocktakeId,
  stocktakeData,
  type MockStocktake,
  type MockStocktakeItem,
  type StocktakeData,
} from './stocktake-state';
import { isUuid, rejectUnknown } from './w2-common';
import { w2 } from './w2-state';

/**
 * Mock handlers of the Stocktakes tag of docs/engineering/openapi.yaml (M3-STK-01), following
 * `apps/api/src/stocktakes/stocktakes.service.ts`: the expected set snapshotted at the start (archived,
 * lost and checked-out-to-a-person-or-asset assets left out), the classification of a scan (found,
 * unexpected, unknown, `duplicate`), marks by hand, the counts with `misplaced`, why an unexpected
 * asset is unexpected (`checked_out` with the holder, `elsewhere`, `in_place`: ED-54), Flag for
 * review, completion with resolutions (mark lost, move or mark found, check in here, ignore;
 * `asset:update` / `asset:checkin` needed to change assets; never a move for a checked-out asset or
 * one registered at the counted place) and cancel. A location-limited user sees only stocktakes of a place inside their locations, and only
 * the items of assets inside them (ED-26).
 */
const MAX_EXPECTED = 10_000;
const STATUSES = ['open', 'in_progress', 'completed', 'cancelled'];
const RESULTS = ['pending', 'found', 'missing', 'unexpected', 'unknown'];
const ACTIONS = ['mark_lost', 'move', 'check_in', 'ignore'] as const;
type Action = (typeof ACTIONS)[number];

// ---- reads ---------------------------------------------------------------------------------------

const locationOf = (id: string | null | undefined) =>
  id ? registry().locations.find((l) => l.id === id) : undefined;
const assetOf = (id: string | null) =>
  id ? registry().assets.find((a) => a.id === id) : undefined;

function nameOf(userId: string | null): string | null {
  if (!userId) return null;
  return (
    registry().users.find((u) => u.id === userId)?.display_name ??
    Object.values(SEED_USERS).find((u) => u.id === userId)?.display_name ??
    null
  );
}

const visibleStocktake = (s: MockStocktake, scope: string[] | null) =>
  scope === null || (!!s.location_id && inScope(scope, s.location_id));

/** An unknown code, or an asset inside the caller's locations. */
const visibleItem = (item: MockStocktakeItem, scope: string[] | null) =>
  !item.asset_id || inScope(scope, assetOf(item.asset_id)?.location_id);

/** Found at a place that is neither where the asset is registered nor above it. */
function misplaced(item: MockStocktakeItem): boolean {
  if (item.result !== 'found' || !item.scanned_location_id) return false;
  const registered = locationOf(item.expected_location_id);
  return !(registered?.ancestor_ids ?? []).includes(item.scanned_location_id);
}

/**
 * Why an unexpected asset is unexpected, read from the asset as it is now (ED-54): `checked_out`
 * (an open custody period), `in_place` (registered at the counted place or below it), else
 * `elsewhere`. Null for the other results.
 */
function unexpectedReason(
  item: MockStocktakeItem,
): 'checked_out' | 'in_place' | 'elsewhere' | null {
  if (item.result !== 'unexpected') return null;
  const asset = assetOf(item.asset_id);
  if (asset?.current_assignment) return 'checked_out';
  return inPlace(item) ? 'in_place' : 'elsewhere';
}

/** The asset is registered now at the place where it was counted, or below it. */
function inPlace(item: MockStocktakeItem): boolean {
  const asset = assetOf(item.asset_id);
  if (!asset || !item.scanned_location_id) return false;
  return (locationOf(asset.location_id)?.ancestor_ids ?? []).includes(item.scanned_location_id);
}

/** Who holds a checked-out unexpected asset (`StocktakeItem.checked_out`). */
function holderOf(item: MockStocktakeItem) {
  if (unexpectedReason(item) !== 'checked_out') return null;
  const held = assetOf(item.asset_id)!.current_assignment!;
  const due = held.expected_return ?? null;
  return {
    holder_type: held.target_type,
    holder_id: held.target_id,
    holder_name: held.target_name ?? null,
    due_on: due,
    overdue: due !== null && due < todayText(),
  };
}

const isFlagged = (item: MockStocktakeItem) => !!item.flagged_at;

/** Moved "to where it was counted": unexpected or misplaced, never checked out or registered there. */
const movable = (item: MockStocktakeItem) =>
  !!item.asset_id &&
  !!item.scanned_location_id &&
  (item.result === 'unexpected' || misplaced(item)) &&
  !(item.result === 'unexpected' && !!assetOf(item.asset_id)?.current_assignment) &&
  !inPlace(item);

function countsOf(stocktakeId: string, scope: string[] | null) {
  const items = stocktakeData().items.filter(
    (i) => i.stocktake_id === stocktakeId && visibleItem(i, scope),
  );
  return {
    expected: items.filter((i) => i.expected).length,
    found: items.filter((i) => i.expected && i.result === 'found').length,
    missing: items.filter((i) => i.expected && i.result === 'missing').length,
    pending: items.filter((i) => i.expected && i.result === null).length,
    unexpected: items.filter((i) => i.result === 'unexpected').length,
    unknown: items.filter((i) => i.result === 'unknown').length,
    misplaced: items.filter(misplaced).length,
    checked_out: items.filter((i) => unexpectedReason(i) === 'checked_out').length,
    flagged: items.filter(isFlagged).length,
    needs_attention: items.filter(isVariance).length,
  };
}
type Counts = ReturnType<typeof countsOf>;

const progressOf = (c: Counts) =>
  c.expected === 0 ? 100 : Math.floor(((c.found + c.missing) * 100) / c.expected);

function stocktakeView(s: MockStocktake, user: ScopedUser) {
  const counts = countsOf(s.id, user.locationScope);
  const category = registry().categories.find((c) => c.id === s.category_id);
  const view = w2().savedViews.find((v) => v.id === s.saved_view_id);
  const canSeeView = !!view && (view.is_shared || view.owner.id === user.id);
  const { _v: _version, saved_view_name: savedName, ...rest } = s;
  return {
    ...rest,
    location_name: locationOf(s.location_id)?.name ?? null,
    category_name: category?.name ?? null,
    saved_view_name: canSeeView ? (view?.name ?? savedName) : null,
    counts,
    progress_percent: progressOf(counts),
    started_by_name: nameOf(s.started_by),
    completed_by_name: nameOf(s.completed_by),
  };
}

function itemView(item: MockStocktakeItem) {
  const asset = assetOf(item.asset_id);
  const status = asset ? registry().statusLabels.find((l) => l.id === asset.status_id) : undefined;
  return {
    id: item.id,
    stocktake_id: item.stocktake_id,
    asset_id: item.asset_id,
    asset_tag: asset?.asset_tag ?? null,
    asset_name: asset?.name ?? null,
    asset_status_name: status?.name ?? null,
    asset_state_type: status?.state_type ?? null,
    code: item.code,
    expected: item.expected,
    result: item.result ?? 'pending',
    method: item.method,
    expected_location_id: item.expected_location_id,
    expected_location_name: locationOf(item.expected_location_id)?.name ?? null,
    scanned_location_id: item.scanned_location_id,
    scanned_location_name: locationOf(item.scanned_location_id)?.name ?? null,
    misplaced: misplaced(item),
    counted_at: item.counted_at,
    counted_by: item.counted_by,
    counted_by_name: nameOf(item.counted_by),
    resolution: item.resolution,
    resolution_status: item.resolution_status,
    resolution_error: item.resolution_error,
    resolved_at: item.resolved_at,
    unexpected_reason: unexpectedReason(item),
    checked_out: holderOf(item),
    flagged: isFlagged(item),
    flagged_at: item.flagged_at ?? null,
    flagged_by: item.flagged_by ?? null,
    flagged_by_name: nameOf(item.flagged_by ?? null),
  };
}
type ItemView = ReturnType<typeof itemView>;

/** The item list's order: by asset tag (unknown codes by code), then id. */
const sortKey = (item: MockStocktakeItem) =>
  (assetOf(item.asset_id)?.asset_tag ?? item.code ?? '').toLowerCase();

function isVariance(item: MockStocktakeItem): boolean {
  return (
    (item.expected && (item.result === null || item.result === 'missing')) ||
    item.result === 'unexpected' ||
    item.result === 'unknown' ||
    misplaced(item) ||
    isFlagged(item)
  );
}

/** The items of `GET /v1/stocktakes/{id}/items` (and of the export) for these filters. */
function itemsFor(stocktakeId: string, scope: string[] | null, params: URLSearchParams) {
  const results = (params.get('result') ?? '').split(',').filter(Boolean);
  const variance = params.get('variance') === 'true';
  const onlyMisplaced = params.get('misplaced') === 'true';
  const onlyCheckedOut = params.get('checked_out') === 'true';
  const onlyFlagged = params.get('flagged') === 'true';
  const q = (params.get('q') ?? '').trim().toLowerCase();
  return stocktakeData()
    .items.filter((i) => i.stocktake_id === stocktakeId && visibleItem(i, scope))
    .filter(
      (i) =>
        results.length === 0 ||
        results.some((r) => (r === 'pending' ? i.expected && i.result === null : i.result === r)),
    )
    .filter((i) => !variance || isVariance(i))
    .filter((i) => !onlyMisplaced || misplaced(i))
    .filter((i) => !onlyCheckedOut || unexpectedReason(i) === 'checked_out')
    .filter((i) => !onlyFlagged || isFlagged(i))
    .filter((i) => {
      if (!q) return true;
      const asset = assetOf(i.asset_id);
      return [asset?.asset_tag, asset?.name, asset?.serial, i.code].some((v) =>
        v?.toLowerCase().includes(q),
      );
    })
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.id.localeCompare(b.id));
}

/** An offset cursor bound to the filters that produced it (like the API's keyset cursor). */
function page<T>(request: Request, rows: T[], map: (row: T) => unknown) {
  const params = new URL(request.url).searchParams;
  const limit = Math.max(1, Math.min(200, Number(params.get('limit') ?? 50) || 50));
  const binding = [...params.entries()]
    .filter(([name]) => name !== 'cursor' && name !== 'limit')
    .map(([n, v]) => `${n}=${v}`)
    .sort()
    .join('&');
  let offset = 0;
  const cursor = params.get('cursor');
  if (cursor) {
    try {
      const decoded = JSON.parse(atob(cursor)) as { o: number; b: string };
      if (decoded.b !== binding || !Number.isInteger(decoded.o)) throw new Error('stale');
      offset = decoded.o;
    } catch {
      return problem(400, 'invalid-cursor', 'Invalid cursor', {
        detail: 'The cursor is not valid for this list. Start again without a cursor.',
      });
    }
  }
  const slice = rows.slice(offset, offset + limit);
  const more = offset + limit < rows.length;
  return HttpResponse.json({
    data: slice.map(map),
    page: {
      next_cursor: more ? btoa(JSON.stringify({ o: offset + limit, b: binding })) : null,
      has_more: more,
    },
  });
}

// ---- guards --------------------------------------------------------------------------------------

const notFound = (detail = 'Stocktake not found.') =>
  problem(404, 'not-found', 'Not found', { detail });

const closed = (s: MockStocktake) =>
  problem(409, 'stocktake-closed', 'Stocktake closed', {
    detail:
      s.status === 'completed'
        ? 'The stocktake is completed: it takes no more scans or changes.'
        : 'The stocktake was cancelled: it takes no more scans or changes.',
  });

function findStocktake(id: string, user: ScopedUser): MockStocktake | undefined {
  const s = stocktakeData().stocktakes.find((x) => x.id === id);
  return s && visibleStocktake(s, user.locationScope) ? s : undefined;
}

/** `Idempotency-Key` required; the same key and body replay the first answer, another body is a 422. */
function idempotent(
  request: Request,
  signature: string,
  run: (data: StocktakeData) => { status: number; body: JsonBodyType } | Response,
): Response {
  const key = request.headers.get('idempotency-key');
  if (!key) {
    return problem(400, 'idempotency-key-required', 'Idempotency-Key required', {
      detail: 'This request needs an Idempotency-Key header.',
    });
  }
  const scoped = `${new URL(request.url).pathname}:${key}`;
  const known = stocktakeData().idempotency[scoped];
  if (known) {
    if (known.signature !== signature) {
      return problem(
        422,
        'idempotency-key-reuse',
        'Idempotency-Key reused with a different request',
      );
    }
    return HttpResponse.json(known.body, {
      status: known.status,
      headers: { 'Idempotent-Replayed': 'true' },
    });
  }
  return mutateStocktakes((data) => {
    const result = run(data);
    if (result instanceof Response) return result;
    data.idempotency[scoped] = { signature, status: result.status, body: result.body };
    return HttpResponse.json(result.body, { status: result.status });
  });
}

/** Where a count happened: the location sent (inside the place being counted and the caller's scope), else the stocktake's place. */
function countLocation(
  s: MockStocktake,
  requested: unknown,
  scope: string[] | null,
): string | null | Response {
  if (requested === undefined) return s.location_id;
  const loc = typeof requested === 'string' ? locationOf(requested) : undefined;
  const inside =
    !!loc &&
    !loc.archived_at &&
    inScope(scope, loc.id) &&
    (s.location_id === null ||
      loc.id === s.location_id ||
      (s.include_sublocations && (loc.ancestor_ids ?? []).includes(s.location_id)));
  if (!inside) {
    return validation([
      {
        pointer: '/location_id',
        message: 'No such location inside the place being counted.',
        code: 'not-found',
      },
    ]);
  }
  return loc.id;
}

/** The first count moves the stocktake from `open` to `in_progress`. */
function touch(s: MockStocktake) {
  if (s.status === 'open') s.status = 'in_progress';
  s.updated_at = nowIso();
  s._v += 1;
}

// ---- the asset a code names (as GET /v1/scan/resolve reads it) --------------------------------------

function assetByCode(raw: string): MockAsset | undefined {
  const code = raw.trim();
  const candidates = [code];
  if (/^(https?:\/\/|\/)/i.test(code)) {
    const last = code.split(/[?#]/)[0]!.split('/').filter(Boolean).pop();
    if (last && last !== code) candidates.push(last);
  }
  const assets = registry().assets;
  for (const c of candidates) {
    const lower = c.toLowerCase();
    const hit =
      assets.find((a) => a.label_code === c) ??
      assets.find((a) => a.asset_tag.toLowerCase() === lower);
    if (hit) return hit;
    const bySerial = assets.filter((a) => a.serial?.toLowerCase() === lower);
    if (bySerial.length === 1) return bySerial[0];
  }
  return undefined;
}

// ---- the expected set -------------------------------------------------------------------------------

const stateOf = (asset: MockAsset) =>
  registry().statusLabels.find((s) => s.id === asset.status_id)?.state_type;

/** The assets a stocktake expects: the filters' assets inside the scope that can be on the shelf. */
function expectedAssets(filters: Record<string, unknown>, scope: string[] | null): MockAsset[] {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '' || key === 'q' || key === 'cf')
      continue;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const q = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  return registry()
    .assets.filter((a) => !a.archived_at && stateOf(a) !== 'lost')
    .filter(
      (a) =>
        !a.current_assignment ||
        (a.current_assignment.target_type !== 'person' &&
          a.current_assignment.target_type !== 'asset'),
    )
    .filter((a) => inScope(scope, a.location_id))
    .filter((a) => !q || [a.asset_tag, a.name, a.serial].some((v) => v?.toLowerCase().includes(q)))
    .filter((a) => assetFilter(a, params));
}

// ---- resolutions (the asset services of the API) -------------------------------------------------

type Outcome = { ok: true } | { ok: false; detail: string };

function firstLabel(stateType: string, preferDefault = false) {
  const labels = registry()
    .statusLabels.filter((s) => s.state_type === stateType && !s.archived_at)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return (preferDefault ? labels.find((s) => s.is_default) : undefined) ?? labels[0];
}

function markLost(data: RegistryData, assetId: string, actorId: string, note: string): Outcome {
  const asset = data.assets.find((a) => a.id === assetId);
  if (!asset) return { ok: false, detail: 'Asset not found.' };
  if (asset.archived_at) return { ok: false, detail: 'The asset is archived. Restore it first.' };
  if (stateOf(asset) === 'lost') return { ok: false, detail: 'The asset is already marked lost.' };
  const label = firstLabel('lost');
  if (!label) return { ok: false, detail: 'The tenant has no active status label of type "lost".' };
  const from = { id: asset.status_id, name: statusName(asset.status_id) };
  asset.status_id = label.id;
  let assignmentId: string | null = null;
  if (asset.current_assignment) {
    const open = data.assignments.find((a) => a.asset_id === asset.id && !a.checked_in_at);
    if (open) {
      open.checked_in_at = nowIso();
      open.checked_in_by = actorId;
      open.quantity_returned = open.quantity;
      open.checkin_note = `Marked lost: ${note}`;
      open._v += 1;
      assignmentId = open.id;
    }
    asset.current_assignment = null;
  }
  asset.updated_at = nowIso();
  asset._v += 1;
  pushEvent(
    data,
    asset,
    'status_changed',
    `Marked lost: ${note}`,
    actorId,
    { assignmentId },
    {
      action: 'lost',
      from: from.id,
      to: label.id,
      from_name: from.name,
      to_name: label.name,
      note,
    },
  );
  return { ok: true };
}

function moveHere(
  data: RegistryData,
  assetId: string,
  locationId: string,
  actorId: string,
  note: string,
): Outcome {
  const asset = data.assets.find((a) => a.id === assetId);
  if (!asset) return { ok: false, detail: 'Asset not found.' };
  if (asset.archived_at) return { ok: false, detail: 'The asset is archived. Restore it first.' };
  const name = (id: string | null | undefined) =>
    id ? (data.locations.find((l) => l.id === id)?.name ?? 'unknown') : null;
  const before = asset.location_id ?? null;
  if (stateOf(asset) === 'lost') {
    // an asset marked lost and found here is marked found at this place
    const label = firstLabel('deployable', true);
    if (!label) return { ok: false, detail: 'The tenant has no deployable status label.' };
    const from = { id: asset.status_id, name: statusName(asset.status_id) };
    asset.status_id = label.id;
    asset.location_id = locationId;
    asset.updated_at = nowIso();
    asset._v += 1;
    pushEvent(
      data,
      asset,
      'status_changed',
      `Marked found: ${note}`,
      actorId,
      {},
      {
        action: 'found',
        from: from.id,
        to: label.id,
        from_name: from.name,
        to_name: label.name,
        note,
      },
    );
    return { ok: true };
  }
  if (before === locationId) return { ok: false, detail: 'The asset is already there.' };
  asset.location_id = locationId;
  asset.updated_at = nowIso();
  asset._v += 1;
  pushEvent(
    data,
    asset,
    'location_changed',
    `Moved from ${name(before) ?? 'no location'} to ${name(locationId)}`,
    actorId,
    {},
    { from: before, to: locationId, from_name: name(before), to_name: name(locationId), note },
  );
  return { ok: true };
}

/**
 * Check in here (ED-54), as the custody service does it: the open custody period is closed at the
 * counted place, the asset is registered there with the default deployable status, history
 * `checked_in` with the stocktake's note.
 */
function checkInHere(
  data: RegistryData,
  assetId: string,
  locationId: string,
  actorId: string,
  note: string,
): Outcome {
  const asset = data.assets.find((a) => a.id === assetId);
  if (!asset) return { ok: false, detail: 'Asset not found.' };
  if (asset.archived_at) return { ok: false, detail: 'The asset is archived. Restore it first.' };
  const holder = asset.current_assignment;
  const open = data.assignments.find((a) => a.asset_id === asset.id && !a.checked_in_at);
  if (!holder || !open) return { ok: false, detail: 'The asset is not checked out.' };
  const label = firstLabel('deployable', true);
  if (!label) return { ok: false, detail: 'The tenant has no deployable status label.' };
  closeAssignment(open, actorId, { locationId, note, attachmentIds: [], condition: null });
  const fromStatus = { id: asset.status_id, name: statusName(asset.status_id) };
  const fromLocation = asset.location_id ?? null;
  asset.current_assignment = null;
  asset.status_id = label.id;
  asset.location_id = locationId;
  asset.updated_at = nowIso();
  asset._v += 1;
  pushEvent(
    data,
    asset,
    'checked_in',
    `Checked in from ${holder.target_name ?? holder.target_type}`,
    actorId,
    { assignmentId: open.id },
    {
      assignment_id: open.id,
      target_type: holder.target_type,
      target_id: holder.target_id,
      target_name: holder.target_name ?? null,
      status: { from: fromStatus.name, to: label.name, from_id: fromStatus.id, to_id: label.id },
      ...(fromLocation !== locationId ? { location: { from: fromLocation, to: locationId } } : {}),
      note,
    },
  );
  return { ok: true };
}

// ---- export (POST /v1/exports with resource `stocktake_items`) --------------------------------------

/** The problems of the filters of a stocktake export (`stocktake_id` required and visible). */
export function stocktakeExportErrors(
  filters: Record<string, unknown>,
  user: ScopedUser,
): FieldError[] {
  const id = filters.stocktake_id;
  if (!isUuid(id)) {
    return [
      {
        pointer: '/filters/stocktake_id',
        message: 'is required (a stocktake id)',
        code: 'required',
      },
    ];
  }
  if (!findStocktake(id, user)) {
    return [{ pointer: '/filters/stocktake_id', message: 'No such stocktake.', code: 'not-found' }];
  }
  return [];
}

/** The header and rows of the CSV of a stocktake's items, like the API's export runner. */
export function stocktakeExportRows(
  filters: Record<string, unknown>,
  user: ScopedUser,
): { header: string[]; rows: unknown[][] } {
  const params = new URLSearchParams();
  for (const key of ['result', 'variance', 'misplaced', 'checked_out', 'flagged', 'q']) {
    const value = filters[key];
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
  }
  const items = itemsFor(String(filters.stocktake_id), user.locationScope, params).map(itemView);
  return {
    header: [
      'asset_tag',
      'asset_name',
      'code',
      'expected',
      'result',
      'method',
      'registered_location',
      'counted_location',
      'misplaced',
      'counted_at',
      'counted_by',
      'status',
      'resolution',
      'resolution_status',
      'resolution_error',
    ],
    rows: items.map((i: ItemView) => [
      i.asset_tag,
      i.asset_name,
      i.asset_id ? null : i.code,
      i.expected ? 'yes' : 'no',
      i.result,
      i.method,
      i.expected_location_name,
      i.scanned_location_name,
      i.misplaced ? 'yes' : 'no',
      i.counted_at,
      i.counted_by_name,
      i.asset_status_name,
      i.resolution,
      i.resolution_status,
      i.resolution_error,
    ]),
  };
}

// ---- handlers ------------------------------------------------------------------------------------

const todayText = () => nowIso().slice(0, 10);
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

export const stocktakeHandlers: HttpHandler[] = [
  http.get('/v1/stocktakes', ({ request }) => {
    const guard = requireSession(request, { permission: 'stocktake:read' });
    if (!guard.ok) return guard.response;
    const params = new URL(request.url).searchParams;
    const statuses = (params.get('status') ?? '').split(',').filter(Boolean);
    if (statuses.some((s) => !STATUSES.includes(s))) {
      return problem(400, 'bad-request', 'Bad request', { detail: 'Query parameter "status".' });
    }
    const under = params.get('location_id');
    const rows = stocktakeData()
      .stocktakes.filter((s) => visibleStocktake(s, guard.user.locationScope))
      .filter((s) => statuses.length === 0 || statuses.includes(s.status))
      .filter(
        (s) =>
          !under ||
          (!!s.location_id && (locationOf(s.location_id)?.ancestor_ids ?? []).includes(under)),
      )
      .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id));
    return page(request, rows, (s) => stocktakeView(s, guard.user));
  }),

  http.post('/v1/stocktakes', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Bad request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, [
      'name',
      'location_id',
      'include_sublocations',
      'category_id',
      'saved_view_id',
      'note',
    ]);
    for (const key of ['location_id', 'category_id', 'saved_view_id']) {
      if (body[key] !== undefined && !isUuid(body[key])) {
        errors.push({ pointer: `/${key}`, message: 'Invalid UUID', code: 'format' });
      }
    }
    if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
      errors.push({ pointer: '/name', message: 'Too small', code: 'too_small' });
    }
    if (errors.length > 0) return validation(errors);
    const locationId = body.location_id as string | undefined;
    const categoryId = body.category_id as string | undefined;
    const viewId = body.saved_view_id as string | undefined;
    const include = body.include_sublocations !== false;
    if (!locationId && !viewId && !categoryId) {
      return validation([
        {
          pointer: '/location_id',
          message: 'say what to count: a location, a saved filter or a category',
          code: 'required',
        },
      ]);
    }
    if (!locationId && user.locationScope !== null) {
      return validation([
        {
          pointer: '/location_id',
          message: 'is required for a user limited to some locations',
          code: 'required',
        },
      ]);
    }
    const location = locationOf(locationId);
    if (
      locationId &&
      (!location || location.archived_at || !inScope(user.locationScope, locationId))
    ) {
      errors.push({ pointer: '/location_id', message: 'No such location.', code: 'not-found' });
    }
    const category = registry().categories.find((c) => c.id === categoryId && !c.archived_at);
    if (categoryId && !category) {
      errors.push({ pointer: '/category_id', message: 'No such category.', code: 'not-found' });
    }
    const view = w2().savedViews.find(
      (v) => v.id === viewId && v.resource === 'assets' && (v.is_shared || v.owner.id === user.id),
    );
    if (viewId && !view) {
      errors.push({ pointer: '/saved_view_id', message: 'No such saved view.', code: 'not-found' });
    }
    if (errors.length > 0) return validation(errors);

    const filters: Record<string, unknown> = { ...(view?.filters ?? {}), archived: 'exclude' };
    delete filters.person_name;
    if (locationId) {
      filters.location_id = locationId;
      filters.include_sublocations = include;
    }
    if (categoryId) filters.category_id = categoryId;
    const assets = expectedAssets(filters, user.locationScope);
    if (assets.length > MAX_EXPECTED) {
      return validation([
        {
          pointer: locationId ? '/location_id' : '/saved_view_id',
          message: `selects more than ${MAX_EXPECTED.toLocaleString('en')} assets; count a smaller place or a narrower filter`,
          code: 'too-many',
        },
      ]);
    }
    const stamp = nowIso();
    const created = mutateStocktakes((data) => {
      const s: MockStocktake = {
        id: newStocktakeId('stocktake'),
        name:
          text(body.name)?.slice(0, 200) ??
          `${location?.name ?? view?.name ?? category?.name ?? 'Stocktake'} ${todayText()}`,
        status: 'open',
        location_id: locationId ?? null,
        include_sublocations: include,
        category_id: categoryId ?? null,
        saved_view_id: viewId ?? null,
        saved_view_name: view?.name ?? null,
        filters,
        note: text(body.note) ?? null,
        started_at: stamp,
        started_by: user.id,
        completed_at: null,
        completed_by: null,
        cancelled_at: null,
        cancelled_by: null,
        created_at: stamp,
        updated_at: stamp,
        _v: 1,
      };
      data.stocktakes.push(s);
      for (const asset of assets) {
        data.items.push({
          id: newStocktakeId('item'),
          stocktake_id: s.id,
          asset_id: asset.id,
          code: null,
          expected: true,
          result: null,
          method: null,
          expected_location_id: asset.location_id ?? null,
          scanned_location_id: null,
          counted_at: null,
          counted_by: null,
          resolution: null,
          resolution_status: null,
          resolution_error: null,
          resolved_at: null,
        });
      }
      return s;
    });
    return HttpResponse.json(stocktakeView(created, user), {
      status: 201,
      headers: { ETag: etagOf(created._v), Location: `/v1/stocktakes/${created.id}` },
    });
  }),

  http.get('/v1/stocktakes/:id', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'stocktake:read' });
    if (!guard.ok) return guard.response;
    const s = findStocktake(String(params.id), guard.user);
    if (!s) return notFound();
    return HttpResponse.json(stocktakeView(s, guard.user), { headers: { ETag: etagOf(s._v) } });
  }),

  http.get('/v1/stocktakes/:id/variance', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'stocktake:read' });
    if (!guard.ok) return guard.response;
    const s = findStocktake(String(params.id), guard.user);
    if (!s) return notFound();
    const counts = countsOf(s.id, guard.user.locationScope);
    const items = stocktakeData().items.filter(
      (i) => i.stocktake_id === s.id && visibleItem(i, guard.user.locationScope),
    );
    return HttpResponse.json({
      stocktake_id: s.id,
      status: s.status,
      counts,
      progress_percent: progressOf(counts),
      variance: counts.needs_attention,
      resolutions:
        s.status === 'completed'
          ? {
              marked_lost: items.filter(
                (i) => i.resolution === 'mark_lost' && i.resolution_status === 'applied',
              ).length,
              moved: items.filter(
                (i) => i.resolution === 'move' && i.resolution_status === 'applied',
              ).length,
              checked_in: items.filter(
                (i) => i.resolution === 'check_in' && i.resolution_status === 'applied',
              ).length,
              ignored: items.filter((i) => i.resolution === 'ignore').length,
              failed: items.filter((i) => i.resolution_status === 'failed').length,
            }
          : null,
    });
  }),

  http.get('/v1/stocktakes/:id/items', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'stocktake:read' });
    if (!guard.ok) return guard.response;
    const s = findStocktake(String(params.id), guard.user);
    if (!s) return notFound();
    const query = new URL(request.url).searchParams;
    const results = (query.get('result') ?? '').split(',').filter(Boolean);
    if (results.some((r) => !RESULTS.includes(r))) {
      return problem(400, 'bad-request', 'Bad request', { detail: 'Query parameter "result".' });
    }
    return page(request, itemsFor(s.id, guard.user.locationScope, query), itemView);
  }),

  http.post('/v1/stocktakes/:id/scans', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Bad request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, ['code', 'location_id']);
    if (typeof body.code !== 'string' || !body.code.trim() || body.code.length > 500) {
      errors.push({ pointer: '/code', message: 'Too small', code: 'too_small' });
    }
    if (errors.length > 0) return validation(errors);
    const s = findStocktake(String(params.id), user);
    if (!s) return notFound();
    return idempotent(request, JSON.stringify(body), (data) => {
      if (s.status === 'completed' || s.status === 'cancelled') return closed(s);
      const at = countLocation(s, body.location_id, user.locationScope);
      if (at instanceof Response) return at;
      const code = String(body.code).trim();
      const hit = assetByCode(code);
      const asset = hit && inScope(user.locationScope, hit.location_id) ? hit : undefined;
      const stamp = nowIso();
      const counted = {
        method: 'scan' as const,
        scanned_location_id: at,
        counted_at: stamp,
        counted_by: user.id,
      };
      let outcome: 'found' | 'unexpected' | 'unknown';
      let duplicate = false;
      let item: MockStocktakeItem;
      const blank = {
        expected: false,
        expected_location_id: null,
        resolution: null,
        resolution_status: null,
        resolution_error: null,
        resolved_at: null,
      };
      if (!asset) {
        outcome = 'unknown';
        const existing = data.items.find(
          (i) =>
            i.stocktake_id === s.id && !i.asset_id && i.code?.toLowerCase() === code.toLowerCase(),
        );
        if (existing) {
          duplicate = true;
          item = existing;
        } else {
          item = {
            ...blank,
            ...counted,
            id: newStocktakeId('item'),
            stocktake_id: s.id,
            asset_id: null,
            code,
            result: 'unknown',
          };
          data.items.push(item);
        }
      } else {
        const existing = data.items.find((i) => i.stocktake_id === s.id && i.asset_id === asset.id);
        if (existing?.expected) {
          outcome = 'found';
          if (existing.result === 'found') duplicate = true;
          else Object.assign(existing, { result: 'found', ...counted });
          item = existing;
        } else if (existing) {
          outcome = 'unexpected';
          duplicate = true;
          item = existing;
        } else {
          outcome = 'unexpected';
          item = {
            ...blank,
            ...counted,
            id: newStocktakeId('item'),
            stocktake_id: s.id,
            asset_id: asset.id,
            code,
            expected_location_id: asset.location_id ?? null,
            result: 'unexpected',
          };
          data.items.push(item);
        }
      }
      touch(s);
      return {
        status: 200,
        body: {
          outcome,
          duplicate,
          item: itemView(item),
          counts: countsOf(s.id, user.locationScope),
        } as JsonBodyType,
      };
    });
  }),

  http.post('/v1/stocktakes/:id/items/:itemId/mark', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Bad request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, ['result', 'location_id']);
    if (!['found', 'missing', 'pending'].includes(String(body.result))) {
      errors.push({ pointer: '/result', message: 'Invalid option', code: 'invalid_value' });
    }
    if (errors.length > 0) return validation(errors);
    const s = findStocktake(String(params.id), user);
    if (!s) return notFound();
    if (s.status === 'completed' || s.status === 'cancelled') return closed(s);
    const item = stocktakeData().items.find(
      (i) =>
        i.id === params.itemId && i.stocktake_id === s.id && visibleItem(i, user.locationScope),
    );
    if (!item) return notFound('Stocktake item not found.');
    if (!item.expected) {
      return validation([
        {
          pointer: '/result',
          message: 'only an expected asset is marked found or missing',
          code: 'not-expected',
        },
      ]);
    }
    const at =
      body.result === 'found' ? countLocation(s, body.location_id, user.locationScope) : null;
    if (at instanceof Response) return at;
    mutateStocktakes(() => {
      if (body.result === 'pending') {
        Object.assign(item, {
          result: null,
          method: null,
          scanned_location_id: null,
          counted_at: null,
          counted_by: null,
        });
      } else {
        Object.assign(item, {
          result: body.result,
          method: 'manual',
          scanned_location_id: at,
          counted_at: nowIso(),
          counted_by: user.id,
        });
      }
      touch(s);
    });
    return HttpResponse.json({ item: itemView(item), counts: countsOf(s.id, user.locationScope) });
  }),

  // Flag for review (ED-54): any item of an open stocktake; setting a set flag keeps the first
  // flagger, clearing an unset one changes nothing (both naturally idempotent, so the optional
  // Idempotency-Key needs no store here)
  http.post('/v1/stocktakes/:id/items/:itemId/flag', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Bad request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, ['flagged']);
    if (typeof body.flagged !== 'boolean') {
      errors.push({
        pointer: '/flagged',
        message: 'Invalid input: expected boolean',
        code: 'invalid_type',
      });
    }
    if (errors.length > 0) return validation(errors);
    const s = findStocktake(String(params.id), user);
    if (!s) return notFound();
    if (s.status === 'completed' || s.status === 'cancelled') return closed(s);
    const item = stocktakeData().items.find(
      (i) =>
        i.id === params.itemId && i.stocktake_id === s.id && visibleItem(i, user.locationScope),
    );
    if (!item) return notFound('Stocktake item not found.');
    mutateStocktakes(() => {
      if (body.flagged === true) {
        if (!item.flagged_at) Object.assign(item, { flagged_at: nowIso(), flagged_by: user.id });
      } else {
        Object.assign(item, { flagged_at: null, flagged_by: null });
      }
    });
    return HttpResponse.json({ item: itemView(item), counts: countsOf(s.id, user.locationScope) });
  }),

  http.post('/v1/stocktakes/:id/complete', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const body = (await readBody(request)) ?? {};
    const errors = rejectUnknown(body, [
      'missing_action',
      'unexpected_action',
      'resolutions',
      'note',
    ]);
    const missingAction = (body.missing_action ?? 'ignore') as Action;
    const unexpectedAction = (body.unexpected_action ?? 'ignore') as Action;
    if (!['ignore', 'mark_lost'].includes(missingAction)) {
      errors.push({ pointer: '/missing_action', message: 'Invalid option', code: 'invalid_value' });
    }
    if (!['ignore', 'move'].includes(unexpectedAction)) {
      errors.push({
        pointer: '/unexpected_action',
        message: 'Invalid option',
        code: 'invalid_value',
      });
    }
    const resolutions = (body.resolutions ?? []) as Array<{ item_id?: unknown; action?: unknown }>;
    if (!Array.isArray(resolutions)) {
      errors.push({ pointer: '/resolutions', message: 'Expected array', code: 'invalid_type' });
    } else {
      resolutions.forEach((r, i) => {
        if (!isUuid(r?.item_id)) {
          errors.push({
            pointer: `/resolutions/${i}/item_id`,
            message: 'Invalid UUID',
            code: 'format',
          });
        }
        if (!ACTIONS.includes(r?.action as Action)) {
          errors.push({
            pointer: `/resolutions/${i}/action`,
            message: 'Invalid option',
            code: 'invalid_value',
          });
        }
      });
    }
    if (errors.length > 0) return validation(errors);
    const s = findStocktake(String(params.id), user);
    if (!s) return notFound();
    const ifMatch = request.headers.get('if-match');
    if (ifMatch && ifMatch !== etagOf(s._v)) {
      return problem(412, 'precondition-failed', 'Precondition failed', {
        detail: `The resource has changed (current ETag ${etagOf(s._v)}). Re-read it and retry.`,
      });
    }
    return idempotent(request, JSON.stringify(body), (data) => {
      if (s.status === 'completed' || s.status === 'cancelled') return closed(s);
      const items = itemsFor(s.id, user.locationScope, new URLSearchParams());
      const byId = new Map(items.map((i) => [i.id, i]));
      const explicit = new Map<string, Action>();
      const problems: FieldError[] = [];
      resolutions.forEach((r, index) => {
        const pointer = `/resolutions/${index}`;
        const item = byId.get(String(r.item_id));
        if (!item) {
          problems.push({
            pointer: `${pointer}/item_id`,
            message: 'is not an item of this stocktake',
            code: 'not-found',
          });
          return;
        }
        if (explicit.has(item.id)) {
          problems.push({
            pointer: `${pointer}/item_id`,
            message: 'is listed twice',
            code: 'duplicate',
          });
          return;
        }
        const action = r.action as Action;
        const missingItem = item.expected && item.result !== 'found';
        if (action === 'mark_lost' && !missingItem) {
          problems.push({
            pointer: `${pointer}/action`,
            message: 'only a missing asset is marked lost',
            code: 'invalid',
          });
        } else if (action === 'move' && unexpectedReason(item) === 'checked_out') {
          problems.push({
            pointer: `${pointer}/action`,
            message: 'the asset is checked out: check it in here instead of moving it',
            code: 'invalid',
          });
        } else if (action === 'move' && !movable(item)) {
          problems.push({
            pointer: `${pointer}/action`,
            message: inPlace(item)
              ? 'the asset is already registered at the place where it was counted'
              : 'only an asset found at a place other than its own is moved (to where it was counted)',
            code: 'invalid',
          });
        } else if (
          action === 'check_in' &&
          !(item.asset_id && unexpectedReason(item) === 'checked_out' && item.scanned_location_id)
        ) {
          problems.push({
            pointer: `${pointer}/action`,
            message:
              'only an unexpected asset that is checked out is checked in (at the place where it was counted)',
            code: 'invalid',
          });
        }
        explicit.set(item.id, action);
      });
      if (problems.length > 0) return validation(problems);

      const plan = new Map<string, Action>();
      for (const item of items) {
        const chosen = explicit.get(item.id);
        if (chosen) plan.set(item.id, chosen);
        else if (item.expected && item.result !== 'found') plan.set(item.id, missingAction);
        // ED-54: the default moves only assets registered elsewhere; a checked-out asset is
        // checked in only when chosen for it
        else if (item.result === 'unexpected' && movable(item)) {
          plan.set(item.id, unexpectedAction);
        } else if (item.result === 'unexpected' || item.result === 'unknown' || misplaced(item)) {
          plan.set(item.id, 'ignore');
        }
      }
      const actions = new Set(plan.values());
      if (
        (actions.has('mark_lost') || actions.has('move')) &&
        !hasPermission(user.permissions, 'asset:update')
      ) {
        return problem(403, 'forbidden', 'Forbidden', {
          detail:
            'Marking assets lost or moving them needs the asset:update permission as well. Choose Ignore, or ask an asset manager to complete the stocktake.',
        });
      }
      if (actions.has('check_in') && !hasPermission(user.permissions, 'asset:checkin')) {
        return problem(403, 'forbidden', 'Forbidden', {
          detail:
            'Checking assets in needs the asset:checkin permission as well. Choose Ignore, or ask somebody who checks assets in to complete the stocktake.',
        });
      }

      const stamp = nowIso();
      for (const item of items) {
        if (item.expected && item.result === null) {
          Object.assign(item, { result: 'missing', counted_at: stamp, counted_by: user.id });
        }
      }
      const note = `Stocktake "${s.name}"`;
      let applied = 0;
      let failed = 0;
      let ignored = 0;
      const failures: Array<{ item_id: string; action: Action; detail: string }> = [];
      for (const item of items) {
        const action = plan.get(item.id);
        if (!action) continue;
        const resolved = { resolution: action, resolved_at: stamp };
        if (action === 'ignore') {
          ignored += 1;
          Object.assign(item, resolved);
          continue;
        }
        const asset = assetOf(item.asset_id);
        const outcome: Outcome =
          !asset || !inScope(user.locationScope, asset.location_id)
            ? { ok: false, detail: 'Asset not found.' }
            : mutateRegistry((reg) =>
                action === 'mark_lost'
                  ? markLost(reg, asset.id, user.id, `${note}: not found`)
                  : action === 'check_in'
                    ? checkInHere(
                        reg,
                        asset.id,
                        item.scanned_location_id!,
                        user.id,
                        `${note}: found here`,
                      )
                    : moveHere(
                        reg,
                        asset.id,
                        item.scanned_location_id!,
                        user.id,
                        `${note}: found here`,
                      ),
              );
        if (outcome.ok) {
          applied += 1;
          Object.assign(item, {
            ...resolved,
            resolution_status: 'applied',
            resolution_error: null,
          });
        } else {
          failed += 1;
          failures.push({ item_id: item.id, action, detail: outcome.detail });
          Object.assign(item, {
            ...resolved,
            resolution_status: 'failed',
            resolution_error: outcome.detail,
          });
        }
      }
      Object.assign(s, {
        status: 'completed',
        completed_at: stamp,
        completed_by: user.id,
        note: text(body.note) ?? s.note,
        updated_at: stamp,
        _v: s._v + 1,
      });
      void data;
      return {
        status: 200,
        body: {
          stocktake: stocktakeView(s, user),
          summary: { applied, failed, ignored },
          failures,
        } as JsonBodyType,
      };
    });
  }),

  http.post('/v1/stocktakes/:id/cancel', async ({ request, params }) => {
    const guard = requireSession(request, { mutation: true, permission: 'stocktake:manage' });
    if (!guard.ok) return guard.response;
    const body = (await readBody(request)) ?? {};
    const errors = rejectUnknown(body, ['note']);
    if (errors.length > 0) return validation(errors);
    const s = findStocktake(String(params.id), guard.user);
    if (!s) return notFound();
    const ifMatch = request.headers.get('if-match');
    if (ifMatch && ifMatch !== etagOf(s._v)) {
      return problem(412, 'precondition-failed', 'Precondition failed');
    }
    if (s.status === 'completed' || s.status === 'cancelled') return closed(s);
    mutateStocktakes(() => {
      const stamp = nowIso();
      Object.assign(s, {
        status: 'cancelled',
        cancelled_at: stamp,
        cancelled_by: guard.user.id,
        note: text(body.note) ?? s.note,
        updated_at: stamp,
        _v: s._v + 1,
      });
    });
    return HttpResponse.json(stocktakeView(s, guard.user), { headers: { ETag: etagOf(s._v) } });
  }),
];
