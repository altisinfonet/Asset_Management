import { Inject, Injectable } from '@nestjs/common';
import { type AuthContext, locationScopeFor, permits } from '../auth/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { CustodyService } from '../lifecycle/index.js';
import {
  ApiProblem,
  type FieldError,
  type IfMatch,
  type Page,
  assertIfMatch,
  problem,
} from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import {
  ASSET_SELECTION_KEYS,
  AssetsFacade,
  RegistryBase,
  ScanResolveThrottle,
  type TxScope,
  findAssetByCode,
  inSavepoint,
  invalidRef,
  parseAssetSelection,
  scanCandidates,
  selectAssetIds,
} from '../registry/index.js';
import {
  Prisma,
  TENANT_TODAY,
  TenancyService,
  isLocationScoped,
  locationInScope,
  locationScopeSql,
  runWithLocationScope,
  tenantToday,
  type Tx,
} from '../tenancy/index.js';
import {
  type CancelBody,
  type CompleteBody,
  type FlagBody,
  type ItemListQuery,
  type ItemResult,
  MAX_EXPECTED,
  type MarkBody,
  type Resolution,
  type ScanBody,
  type StocktakeCreate,
  type StocktakeListQuery,
  type StocktakeStatus,
  type UnexpectedReason,
} from './schemas.js';

// ======================================================================================= rows

interface StocktakeRow {
  id: string;
  name: string;
  status: StocktakeStatus;
  location_id: string | null;
  location_name: string | null;
  include_sublocations: boolean;
  category_id: string | null;
  category_name: string | null;
  saved_view_id: string | null;
  saved_view_name: string | null;
  filters: Record<string, unknown>;
  note: string | null;
  started_at: Date;
  started_by: string | null;
  started_by_name: string | null;
  completed_at: Date | null;
  completed_by: string | null;
  completed_by_name: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}

export interface StocktakeCounts {
  expected: number;
  found: number;
  missing: number;
  pending: number;
  unexpected: number;
  unknown: number;
  misplaced: number;
  /** Unexpected assets that are checked out to somebody (ED-54). */
  checked_out: number;
  flagged: number;
  /** Items that need attention: missing, pending, unexpected, unknown, misplaced or flagged (each once). */
  needs_attention: number;
}

interface CountRow {
  stocktake_id: string;
  expected: bigint;
  found: bigint;
  missing: bigint;
  pending: bigint;
  unexpected: bigint;
  unknown: bigint;
  misplaced: bigint;
  checked_out: bigint;
  flagged: bigint;
  needs_attention: bigint;
}

export interface ItemRow {
  id: string;
  stocktake_id: string;
  asset_id: string | null;
  asset_tag: string | null;
  asset_name: string | null;
  asset_status_name: string | null;
  asset_state_type: string | null;
  code: string | null;
  expected: boolean;
  expected_location_id: string | null;
  expected_location_name: string | null;
  result: Exclude<ItemResult, 'pending'> | null;
  method: 'scan' | 'manual' | null;
  scanned_location_id: string | null;
  scanned_location_name: string | null;
  misplaced: boolean;
  counted_at: Date | null;
  counted_by: string | null;
  counted_by_name: string | null;
  resolution: Resolution | null;
  resolution_status: 'applied' | 'failed' | null;
  resolution_error: string | null;
  resolved_at: Date | null;
  unexpected_reason: UnexpectedReason | null;
  holder_type: 'person' | 'location' | 'asset' | null;
  holder_id: string | null;
  holder_name: string | null;
  holder_due: Date | null;
  /** The holder's due date is before the organisation's today (ED-84). */
  holder_overdue: boolean;
  flagged_at: Date | null;
  flagged_by: string | null;
  flagged_by_name: string | null;
  k_sort: string;
}

// ======================================================================================= SQL

const STOCKTAKE_FROM = Prisma.sql`
  from app.stocktake s
  left join app.location l on l.tenant_id = s.tenant_id and l.id = s.location_id
  left join app.category c on c.tenant_id = s.tenant_id and c.id = s.category_id
  left join app.saved_view v on v.tenant_id = s.tenant_id and v.id = s.saved_view_id
  left join app.user_account su on su.tenant_id = s.tenant_id and su.id = s.started_by
  left join app.user_account cu on cu.tenant_id = s.tenant_id and cu.id = s.completed_by`;

/** A private view of somebody else is named to nobody but its owner (its id alone says nothing). */
const stocktakeColumns = (me: string) => Prisma.sql`
  s.id, s.name, s.status, s.location_id, l.name as location_name, s.include_sublocations,
  s.category_id, c.name as category_name, s.saved_view_id,
  case when v.archived_at is null and (v.is_shared or v.user_id = ${me}::uuid) then v.name end as saved_view_name,
  s.filters, s.note, s.started_at, s.started_by, su.display_name as started_by_name,
  s.completed_at, s.completed_by, cu.display_name as completed_by_name,
  s.cancelled_at, s.cancelled_by, s.created_at, s.updated_at, s.version`;

/**
 * M2-LOC-03 (ED-26): a stocktake is inside the caller's scope by its place; one without a place (a
 * filter or category over the whole organisation) is outside every scope.
 */
const stocktakeScopeSql = (): Prisma.Sql => locationScopeSql(Prisma.sql`s.location_id`);

/**
 * An item is visible when it has no asset (an unknown code) or its asset is inside the caller's scope
 * (an unexpected asset scanned by an organisation-wide user may be registered elsewhere).
 */
const itemScopeSql = (): Prisma.Sql =>
  isLocationScoped()
    ? Prisma.sql`(i.asset_id is null or ${locationScopeSql(Prisma.sql`a.location_id`)})`
    : Prisma.sql`true`;

/**
 * Found somewhere else: counted at a place that is neither where the asset is registered nor above
 * it (counting the building finds a room's asset in place; counting room 2 finds it misplaced).
 */
const MISPLACED = Prisma.sql`(i.result = 'found' and i.scanned_location_id is not null
  and not coalesce(i.scanned_location_id = any(el.ancestor_ids), false))`;

/**
 * The joins every item read needs besides the asset and the expected place: where the asset is
 * registered NOW (`al`) and, for an unexpected asset, its open custody period (`o`, at most one per
 * asset: `assignment_one_open_per_asset_uq`). ED-54: "checked out" is read here, not stored, so items
 * recorded before 0231 read the same way.
 */
const CUSTODY_JOINS = Prisma.sql`
  left join app.location al on al.tenant_id = a.tenant_id and al.id = a.location_id
  left join app.assignment o on o.tenant_id = i.tenant_id and o.asset_id = i.asset_id
        and o.checked_in_at is null and i.result = 'unexpected'`;

/** An unexpected asset with an open custody period: "checked out, found here" (ED-54). */
const CHECKED_OUT = Prisma.sql`(i.result = 'unexpected' and o.id is not null)`;

/**
 * Registered (now) at the counted place or below it: moving it "to where it was counted" would move it
 * to where it already is (or up out of its room), so it is never moved (ED-54).
 */
const IN_PLACE = Prisma.sql`coalesce(i.scanned_location_id = any(al.ancestor_ids), false)`;

const UNEXPECTED_REASON = Prisma.sql`case when i.result = 'unexpected' then
  case when o.id is not null then 'checked_out' when ${IN_PLACE} then 'in_place' else 'elsewhere' end end`;

const ITEM_FROM = Prisma.sql`
  from app.stocktake_item i
  left join app.asset a on a.tenant_id = i.tenant_id and a.id = i.asset_id
  left join app.status_label st on st.tenant_id = a.tenant_id and st.id = a.status_id
  left join app.location el on el.tenant_id = i.tenant_id and el.id = i.expected_location_id
  left join app.location sl on sl.tenant_id = i.tenant_id and sl.id = i.scanned_location_id
  left join app.user_account u on u.tenant_id = i.tenant_id and u.id = i.counted_by
  left join app.user_account fu on fu.tenant_id = i.tenant_id and fu.id = i.flagged_by
  ${CUSTODY_JOINS}
  left join app.person hp on hp.tenant_id = o.tenant_id and hp.id = o.person_id
  left join app.location hl on hl.tenant_id = o.tenant_id and hl.id = o.location_id
  left join app.asset ha on ha.tenant_id = o.tenant_id and ha.id = o.target_asset_id`;

const ITEM_COLUMNS = Prisma.sql`
  i.id, i.stocktake_id, i.asset_id, a.asset_tag, a.name as asset_name,
  st.name as asset_status_name, st.state_type as asset_state_type, i.code, i.expected,
  i.expected_location_id, el.name as expected_location_name, i.result, i.method,
  i.scanned_location_id, sl.name as scanned_location_name, ${MISPLACED} as misplaced,
  i.counted_at, i.counted_by, u.display_name as counted_by_name,
  i.resolution, i.resolution_status, i.resolution_error, i.resolved_at,
  ${UNEXPECTED_REASON} as unexpected_reason,
  case when o.person_id is not null then 'person' when o.location_id is not null then 'location'
       when o.target_asset_id is not null then 'asset' end as holder_type,
  coalesce(o.person_id, o.location_id, o.target_asset_id) as holder_id,
  coalesce(hp.display_name, hl.name, nullif(concat_ws(' ', ha.asset_tag, ha.name), '')) as holder_name,
  o.expected_return as holder_due,
  coalesce(o.expected_return < ${TENANT_TODAY}, false) as holder_overdue,
  i.flagged_at, i.flagged_by, fu.display_name as flagged_by_name,
  coalesce(a.asset_tag_key, i.code_key, '') as k_sort`;

const RESULT_PREDICATE: Record<ItemResult, Prisma.Sql> = {
  pending: Prisma.sql`(i.expected and i.result is null)`,
  found: Prisma.sql`i.result = 'found'`,
  missing: Prisma.sql`i.result = 'missing'`,
  unexpected: Prisma.sql`i.result = 'unexpected'`,
  unknown: Prisma.sql`i.result = 'unknown'`,
};

const VARIANCE = Prisma.sql`((i.expected and (i.result is null or i.result = 'missing'))
  or i.result in ('unexpected', 'unknown') or ${MISPLACED} or i.flagged_at is not null)`;

/**
 * M5-RPT (ED-72): the stocktake variance report reads the same rules as the item list and the variance CSV. Aliases:
 * `s` the stocktake, `i` the item, `a` its asset, `el` its expected place.
 */
export const STOCKTAKE_SQL = {
  variance: VARIANCE,
  misplaced: MISPLACED,
  stocktakeScope: stocktakeScopeSql,
  itemScope: itemScopeSql,
} as const;

// ======================================================================================= DTOs

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
const isoDay = (d: Date | null): string | null => (d ? d.toISOString().slice(0, 10) : null);

function countsDto(row: CountRow | undefined): StocktakeCounts {
  const n = (v: bigint | undefined) => Number(v ?? 0n);
  return {
    expected: n(row?.expected),
    found: n(row?.found),
    missing: n(row?.missing),
    pending: n(row?.pending),
    unexpected: n(row?.unexpected),
    unknown: n(row?.unknown),
    misplaced: n(row?.misplaced),
    checked_out: n(row?.checked_out),
    flagged: n(row?.flagged),
    needs_attention: n(row?.needs_attention),
  };
}

/** Counted share of the expected set (found or marked missing), 0-100. */
export const progressOf = (c: StocktakeCounts): number =>
  c.expected === 0 ? 100 : Math.floor(((c.found + c.missing) * 100) / c.expected);

/** Schema `Stocktake`. */
function stocktakeDto(r: StocktakeRow, counts: StocktakeCounts) {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    location_id: r.location_id,
    location_name: r.location_name,
    include_sublocations: r.include_sublocations,
    category_id: r.category_id,
    category_name: r.category_name,
    saved_view_id: r.saved_view_id,
    saved_view_name: r.saved_view_name,
    filters: r.filters,
    note: r.note,
    counts,
    progress_percent: progressOf(counts),
    started_at: r.started_at.toISOString(),
    started_by: r.started_by,
    started_by_name: r.started_by_name,
    completed_at: iso(r.completed_at),
    completed_by: r.completed_by,
    completed_by_name: r.completed_by_name,
    cancelled_at: iso(r.cancelled_at),
    cancelled_by: r.cancelled_by,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}
export type StocktakeDto = ReturnType<typeof stocktakeDto>;

/** Schema `StocktakeItem`. */
export function itemDto(r: ItemRow) {
  return {
    id: r.id,
    stocktake_id: r.stocktake_id,
    asset_id: r.asset_id,
    asset_tag: r.asset_tag,
    asset_name: r.asset_name,
    asset_status_name: r.asset_status_name,
    asset_state_type: r.asset_state_type,
    code: r.code,
    expected: r.expected,
    result: (r.result ?? 'pending') as ItemResult,
    method: r.method,
    expected_location_id: r.expected_location_id,
    expected_location_name: r.expected_location_name,
    scanned_location_id: r.scanned_location_id,
    scanned_location_name: r.scanned_location_name,
    misplaced: r.misplaced,
    counted_at: iso(r.counted_at),
    counted_by: r.counted_by,
    counted_by_name: r.counted_by_name,
    resolution: r.resolution,
    resolution_status: r.resolution_status,
    resolution_error: r.resolution_error,
    resolved_at: iso(r.resolved_at),
    unexpected_reason: r.unexpected_reason,
    checked_out:
      r.unexpected_reason === 'checked_out' && r.holder_type && r.holder_id
        ? {
            holder_type: r.holder_type,
            holder_id: r.holder_id,
            holder_name: r.holder_name,
            due_on: isoDay(r.holder_due),
            overdue: r.holder_overdue,
          }
        : null,
    flagged: r.flagged_at !== null,
    flagged_at: iso(r.flagged_at),
    flagged_by: r.flagged_by,
    flagged_by_name: r.flagged_by_name,
  };
}
export type StocktakeItemDto = ReturnType<typeof itemDto>;

// ================================================================================== problems

const closed = (status: StocktakeStatus): ApiProblem =>
  new ApiProblem({
    code: 'stocktake-closed',
    detail:
      status === 'completed'
        ? 'The stocktake is completed: it takes no more scans or changes.'
        : 'The stocktake was cancelled: it takes no more scans or changes.',
  });

const badCursor = (): ApiProblem =>
  new ApiProblem({
    code: 'invalid-cursor',
    detail: 'The cursor is not valid for this list. Start again without a cursor.',
    errors: [{ pointer: 'query:cursor', message: 'invalid cursor', code: 'invalid_cursor' }],
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `[sort key, id]` bound to the filters it was issued for (a cursor of another filter is refused). */
function encodeItemCursor(key: string, id: string, binding: string): string {
  return Buffer.from(JSON.stringify([key, id, binding]), 'utf8').toString('base64url');
}
function decodeItemCursor(cursor: string, binding: string): { key: string; id: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      UUID.test(parsed[1]) &&
      parsed[2] === binding
    ) {
      return { key: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw badCursor();
}
function encodeListCursor(at: Date, id: string, binding: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id, binding]), 'utf8').toString('base64url');
}
function decodeListCursor(cursor: string, binding: string): { at: string; id: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      typeof parsed[0] === 'string' &&
      !Number.isNaN(new Date(parsed[0]).getTime()) &&
      typeof parsed[1] === 'string' &&
      UUID.test(parsed[1]) &&
      parsed[2] === binding
    ) {
      return { at: parsed[0], id: parsed[1] };
    }
  } catch {
    // fall through
  }
  throw badCursor();
}

/**
 * The asset-list filters of a saved view (the web list's own state, ED-46 / M2-REG-01) as an asset
 * selection: the keys the selection language knows, without the empty ones. The list state calls the
 * holder filter `person_id`, the list API `assigned_person_id`; `assigned` is `yes`/`no` there.
 */
export function viewSelection(filters: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [rawKey, value] of Object.entries(filters)) {
    const key = rawKey === 'person_id' ? 'assigned_person_id' : rawKey;
    if (!(ASSET_SELECTION_KEYS as readonly string[]).includes(key) || key === 'sort') continue;
    if (value === null || value === undefined || value === '' || value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (key === 'assigned') {
      if (value === 'yes' || value === true || value === 'true') out.assigned = true;
      else if (value === 'no' || value === 'false') out.assigned = false;
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * Whether completion may move an item's asset to where it was counted: an unexpected or misplaced
 * asset with a counted place, not checked out (that is a check-in, ED-54) and not already registered
 * at the counted place or below it (a move there would change nothing, or take it out of its room).
 */
function movable(item: {
  asset_id: string | null;
  result: string | null;
  scanned_location_id: string | null;
  misplaced: boolean;
  checked_out: boolean;
  in_place: boolean;
}): boolean {
  return (
    !!item.asset_id &&
    !!item.scanned_location_id &&
    (item.result === 'unexpected' || item.misplaced) &&
    !item.checked_out &&
    !item.in_place
  );
}

/** The outcome of one scan (schema `StocktakeScanResult`). */
export type ScanOutcome = 'found' | 'unexpected' | 'unknown';

/**
 * Stocktakes (M3-STK-01, ED-51): a counting session over a location subtree, a saved filter or a
 * category. The expected set is snapshotted when the session starts; scans and manual marks count it;
 * completing it applies the chosen resolutions through the asset services (mark lost, move), so the
 * asset's history and the audit log say what the stocktake changed.
 *
 * Concurrency: a scan holds the session row `FOR SHARE` (scans run side by side) and the item row
 * `FOR UPDATE`; complete and cancel take the session row `FOR UPDATE`, so they wait for running scans
 * and every later scan sees the closed status. The partial unique indexes on the items make the second
 * scan of an asset (or unknown code) by anyone a no-op: counts never double.
 */
@Injectable()
export class StocktakesService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    private readonly assets: AssetsFacade,
    private readonly scanThrottle: ScanResolveThrottle,
    private readonly custody: CustodyService,
  ) {
    super(tenancy, audit, outbox);
  }

  // =================================================================================== create

  /** `POST /v1/stocktakes`: the session and the snapshot of its expected set, in one transaction. */
  async create(auth: AuthContext, body: StocktakeCreate) {
    return this.tx(auth, async (trx) => {
      const errors: FieldError[] = [];
      if (!body.location_id && !body.saved_view_id && !body.category_id) {
        errors.push({
          pointer: '/location_id',
          message: 'say what to count: a location, a saved filter or a category',
          code: 'required',
        });
      } else if (!body.location_id && isLocationScoped()) {
        // M2-LOC-03 (ED-26): a stocktake without a place would be outside the caller's own scope
        errors.push({
          pointer: '/location_id',
          message: 'is required for a user limited to some locations',
          code: 'required',
        });
      }
      if (errors.length > 0) throw problem.validation(errors);

      let locationName: string | null = null;
      if (body.location_id) {
        const location = await trx.location.findUnique({
          where: { id: body.location_id },
          select: { name: true, archived_at: true },
        });
        if (!location || location.archived_at || !(await locationInScope(trx, body.location_id))) {
          errors.push(invalidRef('/location_id', 'No such location.'));
        } else locationName = location.name;
      }
      let categoryName: string | null = null;
      if (body.category_id) {
        const category = await trx.category.findUnique({
          where: { id: body.category_id },
          select: { name: true, archived_at: true },
        });
        if (!category || category.archived_at) {
          errors.push(invalidRef('/category_id', 'No such category.'));
        } else categoryName = category.name;
      }
      let viewFilters: Record<string, unknown> = {};
      let viewName: string | null = null;
      if (body.saved_view_id) {
        const view = await trx.saved_view.findFirst({
          where: {
            id: body.saved_view_id,
            archived_at: null,
            resource: 'assets',
            OR: [{ user_id: auth.userId }, { is_shared: true }],
          },
          select: { name: true, filters: true },
        });
        if (!view) errors.push(invalidRef('/saved_view_id', 'No such saved view.'));
        else {
          viewFilters = viewSelection((view.filters ?? {}) as Record<string, unknown>);
          viewName = view.name;
        }
      }
      if (errors.length > 0) throw problem.validation(errors);

      // The view's filters, narrowed by the place and the category asked for; archived assets never count.
      const filters: Record<string, unknown> = { ...viewFilters, archived: 'exclude' };
      if (body.location_id) {
        filters.location_id = body.location_id;
        filters.include_sublocations = body.include_sublocations;
      }
      if (body.category_id) filters.category_id = body.category_id;
      const parsed = parseAssetSelection(filters, '/saved_view_id');
      if (!parsed.ok) {
        throw problem.validation(
          parsed.errors.map((e) => ({
            ...e,
            message: `the saved view cannot be used: ${e.pointer.split('/').pop()} ${e.message}`,
            pointer: '/saved_view_id',
          })),
        );
      }
      const selected = await selectAssetIds(trx, parsed.query, MAX_EXPECTED);
      if (selected.more) {
        throw problem.validation([
          {
            pointer: body.location_id ? '/location_id' : '/saved_view_id',
            message: `selects more than ${MAX_EXPECTED.toLocaleString('en')} assets; count a smaller place or a narrower filter`,
            code: 'too-many',
          },
        ]);
      }

      const id = uuidv7();
      const name =
        body.name ??
        `${locationName ?? viewName ?? categoryName ?? 'Stocktake'} ${await tenantToday(trx)}`.slice(
          0,
          200,
        );
      await trx.stocktake.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          name,
          status: 'open',
          location_id: body.location_id ?? null,
          include_sublocations: body.include_sublocations,
          category_id: body.category_id ?? null,
          saved_view_id: body.saved_view_id ?? null,
          filters: filters as Prisma.InputJsonValue,
          note: body.note ?? null,
          started_by: auth.userId,
          created_by: auth.userId,
          updated_by: auth.userId,
        },
      });
      const expected = await this.snapshot(trx, auth.tenantId, id, selected.ids);
      const row = (await this.load(trx, auth, id))!;
      await this.record(trx, {
        entity: 'stocktake',
        verb: 'created',
        id,
        version: row.version,
        before: null,
        after: {
          name,
          location_id: row.location_id,
          include_sublocations: row.include_sublocations,
          category_id: row.category_id,
          saved_view_id: row.saved_view_id,
        },
        meta: { expected },
        refs: { locationId: row.location_id },
      });
      return { data: stocktakeDto(row, await this.counts(trx, id)), version: row.version };
    });
  }

  /**
   * The expected set: the selected assets that can be on the shelf. Marked lost (the stocktake would
   * only "find them missing" again) and checked out to a person or another asset (they are away by
   * design) are left out; checked out to a place they count. One INSERT ... SELECT over the ids.
   */
  private async snapshot(
    trx: Tx,
    tenantId: string,
    stocktakeId: string,
    assetIds: readonly string[],
  ): Promise<number> {
    if (assetIds.length === 0) return 0;
    const itemIds = assetIds.map(() => uuidv7());
    return trx.$executeRaw`
      insert into app.stocktake_item (id, tenant_id, stocktake_id, asset_id, expected, expected_location_id)
      select x.item_id, ${tenantId}::uuid, ${stocktakeId}::uuid, a.id, true, a.location_id
        from unnest(${itemIds}::uuid[], ${assetIds as string[]}::uuid[]) as x(item_id, asset_id)
        join app.asset a on a.id = x.asset_id
        join app.status_label sl on sl.tenant_id = a.tenant_id and sl.id = a.status_id
       where a.archived_at is null and sl.state_type <> 'lost'
         and not exists (select 1 from app.assignment o
                          where o.tenant_id = a.tenant_id and o.asset_id = a.id and o.checked_in_at is null
                            and (o.person_id is not null or o.target_asset_id is not null))`;
  }

  // ===================================================================================== reads

  async list(auth: TxScope & { userId: string }, query: StocktakeListQuery) {
    return this.tx(auth, async (trx) => {
      const binding = JSON.stringify([query.status ?? [], query.location_id ?? null]);
      const where: Prisma.Sql[] = [stocktakeScopeSql()];
      if (query.status?.length) where.push(Prisma.sql`s.status in (${Prisma.join(query.status)})`);
      if (query.location_id) {
        where.push(Prisma.sql`s.location_id in (select x.id from app.location x
          where x.ancestor_ids @> array[${query.location_id}::uuid])`);
      }
      if (query.cursor) {
        const c = decodeListCursor(query.cursor, binding);
        where.push(Prisma.sql`(s.started_at, s.id) < (${c.at}::timestamptz, ${c.id}::uuid)`);
      }
      const rows = await trx.$queryRaw<StocktakeRow[]>`
        select ${stocktakeColumns(auth.userId)} ${STOCKTAKE_FROM}
         where ${Prisma.join(where, ' and ')}
         order by s.started_at desc, s.id desc
         limit ${query.limit + 1}`;
      const hasMore = rows.length > query.limit;
      const data = hasMore ? rows.slice(0, query.limit) : rows;
      const counts = await this.countsOf(
        trx,
        data.map((r) => r.id),
      );
      const last = data.at(-1);
      const page: Page<StocktakeDto>['page'] = {
        next_cursor: hasMore && last ? encodeListCursor(last.started_at, last.id, binding) : null,
        has_more: hasMore,
      };
      return { data: data.map((r) => stocktakeDto(r, countsDto(counts.get(r.id)))), page };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, auth, id);
      if (!row) throw problem.notFound('Stocktake not found.');
      return { data: stocktakeDto(row, await this.counts(trx, id)), version: row.version };
    });
  }

  /**
   * Schema `Stocktake` of a session in the caller's transaction, with no user (M5-HOOK-01, ED-74: the `data` of a
   * webhook event, read by the outbox relay under the tenant only). A private saved view's name is left out.
   */
  async representation(trx: Tx, id: string): Promise<Record<string, unknown> | null> {
    const [row] = await trx.$queryRaw<StocktakeRow[]>`
      select ${stocktakeColumns('00000000-0000-0000-0000-000000000000')} ${STOCKTAKE_FROM}
       where s.id = ${id}::uuid`;
    return row ? stocktakeDto(row, await this.counts(trx, id)) : null;
  }

  /** `GET /v1/stocktakes/{id}/variance` (schema `StocktakeVariance`). */
  async variance(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, auth, id);
      if (!row) throw problem.notFound('Stocktake not found.');
      const counts = await this.counts(trx, id);
      const [res] = await trx.$queryRaw<
        Array<{ mark_lost: bigint; move: bigint; check_in: bigint; ignore: bigint; failed: bigint }>
      >`
        select count(*) filter (where i.resolution = 'mark_lost' and i.resolution_status = 'applied') as mark_lost,
               count(*) filter (where i.resolution = 'move' and i.resolution_status = 'applied') as move,
               count(*) filter (where i.resolution = 'check_in' and i.resolution_status = 'applied') as check_in,
               count(*) filter (where i.resolution = 'ignore') as ignore,
               count(*) filter (where i.resolution_status = 'failed') as failed
          ${ITEM_FROM}
         where i.stocktake_id = ${id}::uuid and ${itemScopeSql()}`;
      return {
        stocktake_id: id,
        status: row.status,
        counts,
        progress_percent: progressOf(counts),
        variance: counts.needs_attention,
        resolutions:
          row.status === 'completed'
            ? {
                marked_lost: Number(res!.mark_lost),
                moved: Number(res!.move),
                checked_in: Number(res!.check_in),
                ignored: Number(res!.ignore),
                failed: Number(res!.failed),
              }
            : null,
      };
    });
  }

  async listItems(auth: TxScope, id: string, query: ItemListQuery) {
    return this.tx(auth, async (trx) => {
      const exists = await trx.$queryRaw<Array<{ id: string }>>`
        select s.id from app.stocktake s where s.id = ${id}::uuid and ${stocktakeScopeSql()}`;
      if (exists.length === 0) throw problem.notFound('Stocktake not found.');
      return this.itemsPage(trx, id, query);
    });
  }

  /** One page of items (also the export's reader: same filters, same order). */
  async itemsPage(trx: Tx, id: string, query: ItemListQuery) {
    const binding = JSON.stringify([
      [...(query.result ?? [])].sort(),
      query.variance ?? null,
      query.misplaced ?? null,
      query.q ?? null,
      query.checked_out ?? null,
      query.flagged ?? null,
    ]);
    const where: Prisma.Sql[] = [Prisma.sql`i.stocktake_id = ${id}::uuid`, itemScopeSql()];
    if (query.result?.length) {
      where.push(
        Prisma.sql`(${Prisma.join(
          query.result.map((r) => RESULT_PREDICATE[r]),
          ' or ',
        )})`,
      );
    }
    if (query.variance) where.push(VARIANCE);
    if (query.misplaced) where.push(MISPLACED);
    if (query.checked_out) where.push(CHECKED_OUT);
    if (query.flagged) where.push(Prisma.sql`i.flagged_at is not null`);
    if (query.q) {
      where.push(
        Prisma.sql`position(lower(${query.q}) in lower(concat_ws(' ', a.asset_tag, a.name, a.serial, i.code))) > 0`,
      );
    }
    if (query.cursor) {
      const c = decodeItemCursor(query.cursor, binding);
      where.push(
        Prisma.sql`(coalesce(a.asset_tag_key, i.code_key, ''), i.id) > (${c.key}, ${c.id}::uuid)`,
      );
    }
    const rows = await trx.$queryRaw<ItemRow[]>`
      select ${ITEM_COLUMNS} ${ITEM_FROM}
       where ${Prisma.join(where, ' and ')}
       order by coalesce(a.asset_tag_key, i.code_key, ''), i.id
       limit ${query.limit + 1}`;
    const hasMore = rows.length > query.limit;
    const data = hasMore ? rows.slice(0, query.limit) : rows;
    const last = data.at(-1);
    return {
      data: data.map(itemDto),
      page: {
        next_cursor: hasMore && last ? encodeItemCursor(last.k_sort, last.id, binding) : null,
        has_more: hasMore,
      },
    };
  }

  // ===================================================================================== scans

  /**
   * `POST /v1/stocktakes/{id}/scans`: classify one scanned code. An expected asset is found (a second
   * scan of it, by anyone, changes nothing: `duplicate`); an asset the caller may see that is not
   * expected is unexpected (recorded once, with where it is registered); anything else, a code of no
   * asset, of another organisation or outside the caller's locations, is unknown, with the same
   * answer for all three (ED-26: out of scope looks like not found).
   */
  async scan(auth: AuthContext, id: string, body: ScanBody) {
    return this.tx(auth, async (trx) => {
      await this.scanThrottle.assertAllowed(auth);
      const session = await this.lockForCount(trx, auth, id);
      const at = await this.countLocation(trx, session, body.location_id);
      const hit = await findAssetByCode(trx, scanCandidates(body.code));
      let outcome: ScanOutcome;
      let duplicate = false;
      let itemId: string;
      if (!hit) {
        await this.scanThrottle.recordMiss(auth);
        outcome = 'unknown';
        const inserted = await trx.$queryRaw<Array<{ id: string }>>`
          insert into app.stocktake_item (id, tenant_id, stocktake_id, code, expected, result, method,
                                          scanned_location_id, counted_at, counted_by)
          values (${uuidv7()}::uuid, ${auth.tenantId}::uuid, ${id}::uuid, ${body.code}, false, 'unknown',
                  'scan', ${at}::uuid, now(), ${auth.userId}::uuid)
          on conflict (tenant_id, stocktake_id, code_key) where asset_id is null do nothing
          returning id`;
        if (inserted[0]) itemId = inserted[0].id;
        else {
          duplicate = true;
          const [existing] = await trx.$queryRaw<Array<{ id: string }>>`
            select id from app.stocktake_item
             where stocktake_id = ${id}::uuid and asset_id is null and code_key = lower(btrim(${body.code}))`;
          itemId = existing!.id;
        }
      } else {
        const asset = hit.row;
        const [item] = await trx.$queryRaw<
          Array<{ id: string; expected: boolean; result: string | null }>
        >`
          select id, expected, result from app.stocktake_item
           where stocktake_id = ${id}::uuid and asset_id = ${asset.id}::uuid
           for update`;
        if (item?.expected) {
          outcome = 'found';
          if (item.result === 'found') duplicate = true;
          else {
            await trx.$executeRaw`
              update app.stocktake_item
                 set result = 'found', method = 'scan', scanned_location_id = ${at}::uuid,
                     counted_at = now(), counted_by = ${auth.userId}::uuid
               where id = ${item.id}::uuid`;
          }
          itemId = item.id;
        } else if (item) {
          outcome = 'unexpected';
          duplicate = true;
          itemId = item.id;
        } else {
          outcome = 'unexpected';
          const inserted = await trx.$queryRaw<Array<{ id: string }>>`
            insert into app.stocktake_item (id, tenant_id, stocktake_id, asset_id, expected,
                                            expected_location_id, result, method, scanned_location_id,
                                            counted_at, counted_by)
            values (${uuidv7()}::uuid, ${auth.tenantId}::uuid, ${id}::uuid, ${asset.id}::uuid, false,
                    ${asset.location_id}::uuid, 'unexpected', 'scan', ${at}::uuid, now(), ${auth.userId}::uuid)
            on conflict (tenant_id, stocktake_id, asset_id) where asset_id is not null do nothing
            returning id`;
          if (inserted[0]) itemId = inserted[0].id;
          else {
            // a second phone recorded the same asset a moment ago
            duplicate = true;
            const [existing] = await trx.$queryRaw<Array<{ id: string }>>`
              select id from app.stocktake_item
               where stocktake_id = ${id}::uuid and asset_id = ${asset.id}::uuid`;
            itemId = existing!.id;
          }
        }
      }
      const item = (await this.itemById(trx, id, itemId))!;
      return {
        outcome,
        duplicate,
        item: itemDto(item),
        counts: await this.counts(trx, id),
      };
    });
  }

  /** `POST /v1/stocktakes/{id}/items/{item_id}/mark`: found or missing by hand, or back to not counted. */
  async mark(auth: AuthContext, id: string, itemId: string, body: MarkBody) {
    return this.tx(auth, async (trx) => {
      const session = await this.lockForCount(trx, auth, id);
      const [item] = await trx.$queryRaw<Array<{ id: string; expected: boolean }>>`
        select i.id, i.expected ${ITEM_FROM}
         where i.id = ${itemId}::uuid and i.stocktake_id = ${id}::uuid and ${itemScopeSql()}
         for update of i`;
      if (!item) throw problem.notFound('Stocktake item not found.');
      if (!item.expected) {
        throw problem.validation([
          {
            pointer: '/result',
            message: 'only an expected asset is marked found or missing',
            code: 'not-expected',
          },
        ]);
      }
      if (body.result === 'pending') {
        await trx.$executeRaw`
          update app.stocktake_item
             set result = null, method = null, scanned_location_id = null, counted_at = null, counted_by = null
           where id = ${itemId}::uuid`;
      } else {
        const at =
          body.result === 'found' ? await this.countLocation(trx, session, body.location_id) : null;
        await trx.$executeRaw`
          update app.stocktake_item
             set result = ${body.result}, method = 'manual', scanned_location_id = ${at}::uuid,
                 counted_at = now(), counted_by = ${auth.userId}::uuid
           where id = ${itemId}::uuid`;
      }
      const row = (await this.itemById(trx, id, itemId))!;
      return { item: itemDto(row), counts: await this.counts(trx, id) };
    });
  }

  /**
   * `POST /v1/stocktakes/{id}/items/{item_id}/flag`: Flag for review (ED-54), set or cleared, from the
   * phone's unexpected sheet or the web. Any item of an open stocktake; the first flagger is kept until
   * the flag is cleared. A flagged item needs attention. Setting what is already set changes nothing.
   */
  async flag(auth: AuthContext, id: string, itemId: string, body: FlagBody) {
    return this.tx(auth, async (trx) => {
      await this.lockForCount(trx, auth, id);
      const [item] = await trx.$queryRaw<Array<{ id: string }>>`
        select i.id ${ITEM_FROM}
         where i.id = ${itemId}::uuid and i.stocktake_id = ${id}::uuid and ${itemScopeSql()}
         for update of i`;
      if (!item) throw problem.notFound('Stocktake item not found.');
      if (body.flagged) {
        await trx.$executeRaw`
          update app.stocktake_item
             set flagged_at = coalesce(flagged_at, now()),
                 flagged_by = case when flagged_at is null then ${auth.userId}::uuid else flagged_by end
           where id = ${itemId}::uuid`;
      } else {
        await trx.$executeRaw`
          update app.stocktake_item set flagged_at = null, flagged_by = null where id = ${itemId}::uuid`;
      }
      const row = (await this.itemById(trx, id, itemId))!;
      return { item: itemDto(row), counts: await this.counts(trx, id) };
    });
  }

  // ============================================================================ complete, cancel

  /**
   * `POST /v1/stocktakes/{id}/complete`: every expected asset not counted becomes missing, then each
   * item's resolution is applied through the asset services in a savepoint of its own (a failing one,
   * for example an asset changed meanwhile, is recorded on the item and does not stop the others).
   * Marking lost and moving change assets, so they also need `asset:update`, and they act only on
   * assets inside that permission's scope (ED-26: a role bundle never widens what its holder changes).
   */
  async complete(auth: AuthContext, id: string, ifMatch: IfMatch, body: CompleteBody) {
    return this.tx(auth, async (trx) => {
      const session = await this.lockForClose(trx, auth, id, ifMatch);
      const items = await trx.$queryRaw<
        Array<{
          id: string;
          asset_id: string | null;
          expected: boolean;
          result: string | null;
          scanned_location_id: string | null;
          misplaced: boolean;
          checked_out: boolean;
          in_place: boolean;
        }>
      >`
        select i.id, i.asset_id, i.expected, i.result, i.scanned_location_id, ${MISPLACED} as misplaced,
               ${CHECKED_OUT} as checked_out, ${IN_PLACE} as in_place
          ${ITEM_FROM}
         where i.stocktake_id = ${id}::uuid and ${itemScopeSql()}
         order by coalesce(a.asset_tag_key, i.code_key, ''), i.id`;
      const byId = new Map(items.map((i) => [i.id, i]));

      // explicit resolutions first: they must name items of this stocktake and make sense for them
      const explicit = new Map<string, Resolution>();
      const errors: FieldError[] = [];
      body.resolutions.forEach((r, index) => {
        const item = byId.get(r.item_id);
        const pointer = `/resolutions/${index}`;
        if (!item) {
          errors.push({
            pointer: `${pointer}/item_id`,
            message: 'is not an item of this stocktake',
            code: 'not-found',
          });
          return;
        }
        if (explicit.has(r.item_id)) {
          errors.push({
            pointer: `${pointer}/item_id`,
            message: 'is listed twice',
            code: 'duplicate',
          });
          return;
        }
        const missing = item.expected && item.result !== 'found';
        if (r.action === 'mark_lost' && !missing) {
          errors.push({
            pointer: `${pointer}/action`,
            message: 'only a missing asset is marked lost',
            code: 'invalid',
          });
        } else if (r.action === 'move' && item.checked_out) {
          errors.push({
            pointer: `${pointer}/action`,
            message: 'the asset is checked out: check it in here instead of moving it',
            code: 'invalid',
          });
        } else if (r.action === 'move' && !movable(item)) {
          errors.push({
            pointer: `${pointer}/action`,
            message: item.in_place
              ? 'the asset is already registered at the place where it was counted'
              : 'only an asset found at a place other than its own is moved (to where it was counted)',
            code: 'invalid',
          });
        } else if (
          r.action === 'check_in' &&
          !(item.asset_id && item.checked_out && item.scanned_location_id)
        ) {
          errors.push({
            pointer: `${pointer}/action`,
            message:
              'only an unexpected asset that is checked out is checked in (at the place where it was counted)',
            code: 'invalid',
          });
        }
        explicit.set(r.item_id, r.action);
      });
      if (errors.length > 0) throw problem.validation(errors);

      const plan = new Map<string, Resolution>();
      for (const item of items) {
        const chosen = explicit.get(item.id);
        if (chosen) plan.set(item.id, chosen);
        else if (item.expected && item.result !== 'found') plan.set(item.id, body.missing_action);
        // ED-54: the default for unexpected assets moves only those registered elsewhere; a checked-out
        // asset is checked in only when somebody chose it for that item
        else if (item.result === 'unexpected' && movable(item)) {
          plan.set(item.id, body.unexpected_action);
        } else if (item.result === 'unexpected' || item.result === 'unknown' || item.misplaced) {
          plan.set(item.id, 'ignore');
        }
      }
      const actions = new Set(plan.values());
      if (
        (actions.has('mark_lost') || actions.has('move')) &&
        !permits(auth.permissions, 'asset:update')
      ) {
        throw problem.forbidden(
          'Marking assets lost or moving them needs the asset:update permission as well. Choose Ignore, or ask an asset manager to complete the stocktake.',
        );
      }
      if (actions.has('check_in') && !permits(auth.permissions, 'asset:checkin')) {
        throw problem.forbidden(
          'Checking assets in needs the asset:checkin permission as well. Choose Ignore, or ask somebody who checks assets in to complete the stocktake.',
        );
      }

      // the expected assets nobody counted are missing now
      await trx.$executeRaw`
        update app.stocktake_item
           set result = 'missing', counted_at = now(), counted_by = ${auth.userId}::uuid
         where stocktake_id = ${id}::uuid and expected and result is null`;

      const note = `Stocktake "${session.name}"`;
      let applied = 0;
      let failed = 0;
      let ignored = 0;
      const failures: Array<{ item_id: string; action: Resolution; detail: string }> = [];
      const assetScope = locationScopeFor(auth.grants, 'asset:update');
      const checkinScope = locationScopeFor(auth.grants, 'asset:checkin');
      for (const item of items) {
        const action = plan.get(item.id);
        if (!action) continue;
        if (action === 'ignore') {
          ignored += 1;
          await trx.$executeRaw`
            update app.stocktake_item
               set resolution = 'ignore', resolved_at = now(), resolved_by = ${auth.userId}::uuid
             where id = ${item.id}::uuid`;
          continue;
        }
        try {
          await inSavepoint(trx, () =>
            runWithLocationScope(action === 'check_in' ? checkinScope : assetScope, async () => {
              if (action === 'check_in') {
                // ED-54: a real check-in at the counted place (history `checked_in`, audit
                // `asset.checked_in`); no condition is recorded, the status is the default one
                await this.custody.checkin(
                  auth,
                  item.asset_id!,
                  { kind: 'absent' },
                  {
                    checkin_location_id: item.scanned_location_id,
                    note: `${note}: found here`,
                  },
                );
              } else if (action === 'mark_lost') {
                await this.assets.markLost(
                  auth,
                  item.asset_id!,
                  { kind: 'absent' },
                  {
                    note: `${note}: not found`,
                  },
                );
              } else {
                const current = await trx.$queryRaw<Array<{ state_type: string }>>`
                  select sl.state_type from app.asset a
                    join app.status_label sl on sl.tenant_id = a.tenant_id and sl.id = a.status_id
                   where a.id = ${item.asset_id}::uuid`;
                if (current[0]?.state_type === 'lost') {
                  await this.assets.markFound(
                    auth,
                    item.asset_id!,
                    { kind: 'absent' },
                    {
                      location_id: item.scanned_location_id,
                      note: `${note}: found here`,
                    },
                  );
                } else {
                  await this.assets.move(
                    auth,
                    item.asset_id!,
                    { kind: 'absent' },
                    {
                      location_id: item.scanned_location_id,
                      note: `${note}: found here`,
                    },
                  );
                }
              }
            }),
          );
          applied += 1;
          await trx.$executeRaw`
            update app.stocktake_item
               set resolution = ${action}, resolution_status = 'applied', resolution_error = null,
                   resolved_at = now(), resolved_by = ${auth.userId}::uuid
             where id = ${item.id}::uuid`;
        } catch (err) {
          if (!(err instanceof ApiProblem)) throw err;
          failed += 1;
          const detail = (err.detail ?? err.code).slice(0, 500);
          failures.push({ item_id: item.id, action, detail });
          await trx.$executeRaw`
            update app.stocktake_item
               set resolution = ${action}, resolution_status = 'failed', resolution_error = ${detail},
                   resolved_at = now(), resolved_by = ${auth.userId}::uuid
             where id = ${item.id}::uuid`;
        }
      }

      await trx.$executeRaw`
        update app.stocktake
           set status = 'completed', completed_at = now(), completed_by = ${auth.userId}::uuid,
               updated_by = ${auth.userId}::uuid,
               note = coalesce(${body.note ?? null}, note)
         where id = ${id}::uuid`;
      const row = (await this.load(trx, auth, id))!;
      const counts = await this.counts(trx, id);
      await this.record(trx, {
        entity: 'stocktake',
        verb: 'completed',
        id,
        version: row.version,
        before: { status: session.status },
        after: { status: 'completed' },
        meta: { counts, resolutions: { applied, failed, ignored } },
        refs: { locationId: row.location_id },
      });
      return {
        data: {
          stocktake: stocktakeDto(row, counts),
          summary: { applied, failed, ignored },
          failures,
        },
        version: row.version,
      };
    });
  }

  /** `POST /v1/stocktakes/{id}/cancel`: nothing is applied; the counts stay readable. */
  async cancel(auth: AuthContext, id: string, ifMatch: IfMatch, body: CancelBody) {
    return this.tx(auth, async (trx) => {
      const session = await this.lockForClose(trx, auth, id, ifMatch);
      await trx.$executeRaw`
        update app.stocktake
           set status = 'cancelled', cancelled_at = now(), cancelled_by = ${auth.userId}::uuid,
               updated_by = ${auth.userId}::uuid, note = coalesce(${body.note ?? null}, note)
         where id = ${id}::uuid`;
      const row = (await this.load(trx, auth, id))!;
      const counts = await this.counts(trx, id);
      await this.record(trx, {
        entity: 'stocktake',
        verb: 'cancelled',
        id,
        version: row.version,
        before: { status: session.status },
        after: { status: 'cancelled' },
        meta: { counts, ...(body.note ? { note: body.note } : {}) },
        refs: { locationId: row.location_id },
      });
      return { data: stocktakeDto(row, counts), version: row.version };
    });
  }

  // =================================================================================== helpers

  private async load(trx: Tx, auth: { userId: string }, id: string): Promise<StocktakeRow | null> {
    const [row] = await trx.$queryRaw<StocktakeRow[]>`
      select ${stocktakeColumns(auth.userId)} ${STOCKTAKE_FROM}
       where s.id = ${id}::uuid and ${stocktakeScopeSql()}`;
    return row ?? null;
  }

  /**
   * The session for a scan or a mark: moved from `open` to `in_progress` by the first count, then
   * held `FOR SHARE` (concurrent counts proceed; complete and cancel wait for them).
   */
  private async lockForCount(
    trx: Tx,
    auth: AuthContext,
    id: string,
  ): Promise<{
    id: string;
    status: StocktakeStatus;
    location_id: string | null;
    include_sublocations: boolean;
  }> {
    await trx.$executeRaw`
      update app.stocktake s set status = 'in_progress', updated_by = ${auth.userId}::uuid
       where s.id = ${id}::uuid and s.status = 'open' and ${stocktakeScopeSql()}`;
    const [row] = await trx.$queryRaw<
      Array<{
        id: string;
        status: StocktakeStatus;
        location_id: string | null;
        include_sublocations: boolean;
      }>
    >`
      select s.id, s.status, s.location_id, s.include_sublocations from app.stocktake s
       where s.id = ${id}::uuid and ${stocktakeScopeSql()}
       for share`;
    if (!row) throw problem.notFound('Stocktake not found.');
    if (row.status === 'completed' || row.status === 'cancelled') throw closed(row.status);
    return row;
  }

  private async lockForClose(trx: Tx, auth: AuthContext, id: string, ifMatch: IfMatch) {
    const [row] = await trx.$queryRaw<
      Array<{ id: string; name: string; status: StocktakeStatus; version: number }>
    >`
      select s.id, s.name, s.status, s.version from app.stocktake s
       where s.id = ${id}::uuid and ${stocktakeScopeSql()}
       for update`;
    if (!row) throw problem.notFound('Stocktake not found.');
    assertIfMatch(ifMatch, row.version);
    if (row.status === 'completed' || row.status === 'cancelled') throw closed(row.status);
    void auth;
    return row;
  }

  /**
   * Where a count happened: the location sent (inside the stocktake's place, and inside the caller's
   * scope), else the stocktake's own place (null for a filter or category without one).
   */
  private async countLocation(
    trx: Tx,
    session: { location_id: string | null; include_sublocations: boolean },
    requested: string | undefined,
  ): Promise<string | null> {
    if (!requested) return session.location_id;
    const [loc] = await trx.$queryRaw<Array<{ ancestor_ids: string[]; archived_at: Date | null }>>`
      select ancestor_ids, archived_at from app.location where id = ${requested}::uuid`;
    const inside =
      !!loc &&
      !loc.archived_at &&
      (await locationInScope(trx, requested)) &&
      (session.location_id === null ||
        requested === session.location_id ||
        (session.include_sublocations && loc.ancestor_ids.includes(session.location_id)));
    if (!inside) {
      throw problem.validation([
        invalidRef('/location_id', 'No such location inside the place being counted.'),
      ]);
    }
    return requested;
  }

  private async itemById(trx: Tx, stocktakeId: string, itemId: string): Promise<ItemRow | null> {
    const [row] = await trx.$queryRaw<ItemRow[]>`
      select ${ITEM_COLUMNS} ${ITEM_FROM}
       where i.id = ${itemId}::uuid and i.stocktake_id = ${stocktakeId}::uuid`;
    return row ?? null;
  }

  /** The counts of one stocktake inside the caller's scope. */
  async counts(trx: Tx, id: string): Promise<StocktakeCounts> {
    return countsDto((await this.countsOf(trx, [id])).get(id));
  }

  private async countsOf(trx: Tx, ids: readonly string[]): Promise<Map<string, CountRow>> {
    if (ids.length === 0) return new Map();
    const rows = await trx.$queryRaw<CountRow[]>`
      select i.stocktake_id,
             count(*) filter (where i.expected) as expected,
             count(*) filter (where i.expected and i.result = 'found') as found,
             count(*) filter (where i.expected and i.result = 'missing') as missing,
             count(*) filter (where i.expected and i.result is null) as pending,
             count(*) filter (where i.result = 'unexpected') as unexpected,
             count(*) filter (where i.result = 'unknown') as unknown,
             count(*) filter (where ${MISPLACED}) as misplaced,
             count(*) filter (where ${CHECKED_OUT}) as checked_out,
             count(*) filter (where i.flagged_at is not null) as flagged,
             count(*) filter (where ${VARIANCE}) as needs_attention
        from app.stocktake_item i
        left join app.asset a on a.tenant_id = i.tenant_id and a.id = i.asset_id
        left join app.location el on el.tenant_id = i.tenant_id and el.id = i.expected_location_id
        ${CUSTODY_JOINS}
       where i.stocktake_id = any(${ids as string[]}::uuid[]) and ${itemScopeSql()}
       group by i.stocktake_id`;
    return new Map(rows.map((r) => [r.stocktake_id, r]));
  }
}
