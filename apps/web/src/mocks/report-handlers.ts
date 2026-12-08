import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { problem, requireSession } from './http';
import { licenseData } from './license-handlers';
import { nowIso } from './registry-handlers';
import { registry } from './registry-state';
import {
  parseFilters,
  reportRows,
  reportTotals,
  rowDto,
  sortRows,
  sortTerms,
  unknownParams,
} from './report-data';
import {
  REPORTS,
  definitionDto,
  mayRun,
  reportByKey,
  REPORT_PERMISSION,
} from './report-definitions';
import { inScope, type ScopedUser } from './scope';
import { w2 } from './w2-state';

/**
 * Mock handlers of the standard reports and the dashboard widgets (M5-RPT-01..03, ED-72), mirroring
 * apps/api/src/reports: the catalogue filtered to what the caller may run, one report page with its filters, sort,
 * cursor and per-currency totals (first page only), and the five widgets, each its own request inside the caller's
 * location scope with archived assets left out. Mock-only; never part of the production bundle.
 */
type S = components['schemas'];

const DAY = 86_400_000;
const today = () => nowIso().slice(0, 10);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const PAGING = ['limit', 'cursor', 'sort', 'include_total'];
const MAX_LIMIT = 200;

const badRequest = (
  detail: string,
  errors: Array<{ pointer: string; message: string; code: string }>,
) => problem(400, 'bad-request', 'Bad request', { detail, errors });

/** A short, stable fingerprint (the cursor is bound to the report, the sort and the filters). */
function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

// ================================================================================================ reports

function runReport(request: Request, key: string, user: ScopedUser): Response {
  const def = reportByKey(key);
  if (!def) return problem(404, 'not-found', 'Not found', { detail: 'No such report.' });
  if (!mayRun(user.permissions, def)) {
    return problem(403, 'forbidden', 'You do not have permission to do this', {
      detail: `The ${def.name} report needs the ${[REPORT_PERMISSION, ...def.requires].join(', ')} permissions.`,
    });
  }
  const params = new URL(request.url).searchParams;
  const flat: Record<string, string> = {};
  for (const name of new Set(params.keys())) {
    if (params.getAll(name).length > 1) {
      return badRequest(
        `Query parameter "${name}" must be given once (a list is comma-separated).`,
        [{ pointer: `query:${name}`, message: 'must be a single value', code: 'invalid' }],
      );
    }
    flat[name] = params.get(name)!;
  }
  const unknown = unknownParams(def, Object.keys(flat), true);
  if (unknown.length > 0) {
    return badRequest(
      `"${unknown[0]}" is not a filter of the ${def.name} report.`,
      unknown.map((k) => ({
        pointer: `query:${k}`,
        message: `is not a filter of the ${def.name} report`,
        code: 'unknown-filter',
      })),
    );
  }

  // paging
  let limit = 50;
  if (flat.limit !== undefined) {
    limit = Number(flat.limit);
    if (!/^\d+$/.test(flat.limit) || limit < 1 || limit > MAX_LIMIT) {
      return badRequest(`Query parameter "limit": must be a whole number from 1 to ${MAX_LIMIT}`, [
        { pointer: 'query:limit', message: `must be from 1 to ${MAX_LIMIT}`, code: 'invalid' },
      ]);
    }
  }
  if (flat.include_total !== undefined && !['true', 'false'].includes(flat.include_total)) {
    return badRequest('Query parameter "include_total": must be true or false', [
      { pointer: 'query:include_total', message: 'must be true or false', code: 'invalid' },
    ]);
  }
  if ((flat.sort?.length ?? 0) > 200 || (flat.cursor !== undefined && !flat.cursor)) {
    const name = flat.cursor === '' ? 'cursor' : 'sort';
    return badRequest(`Query parameter "${name}": invalid`, [
      { pointer: `query:${name}`, message: 'invalid', code: 'invalid' },
    ]);
  }

  // filters and sort
  const record = Object.fromEntries(Object.entries(flat).filter(([k]) => !PAGING.includes(k)));
  const parsed = parseFilters(def, record);
  if (!parsed.ok) {
    const first = parsed.errors[0]!;
    return badRequest(
      `Filter "${first.key}": ${first.message}`,
      parsed.errors.map((e) => ({
        pointer: `query:${e.key}`,
        message: e.message,
        code: 'invalid',
      })),
    );
  }
  const terms = sortTerms(def, flat.sort);
  if (!terms.ok) {
    return badRequest(
      `Query parameter "sort": "${terms.key}" is not sortable. Allowed: ${terms.allowed.join(', ')}.`,
      [
        {
          pointer: 'query:sort',
          message: `unknown sort key "${terms.key}"`,
          code: 'invalid_value',
        },
      ],
    );
  }

  // the cursor: an offset bound to the report, the sort and the filters
  const bound = fingerprint([
    def.key,
    terms.terms.map((t) => `${t.direction}:${t.col.key}`),
    Object.entries(parsed.filters).sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
  let offset = 0;
  if (flat.cursor) {
    try {
      const decoded = JSON.parse(atob(flat.cursor)) as { v: number; o: number; b: string };
      if (decoded.v !== 1 || decoded.b !== bound || !Number.isInteger(decoded.o) || decoded.o < 0) {
        throw new Error('stale');
      }
      offset = decoded.o;
    } catch {
      return problem(400, 'invalid-cursor', 'Invalid cursor', {
        detail: 'The cursor is not valid for this report. Start again without a cursor.',
        errors: [{ pointer: 'query:cursor', message: 'invalid cursor', code: 'invalid_cursor' }],
      });
    }
  }

  const all = reportRows(def, parsed.filters, user);
  const rows = sortRows(all, terms.terms);
  const slice = rows.slice(offset, offset + limit);
  const hasMore = offset + limit < rows.length;
  const page: S['PageInfo'] = {
    next_cursor: hasMore ? btoa(JSON.stringify({ v: 1, o: offset + limit, b: bound })) : null,
    has_more: hasMore,
    ...(flat.include_total === 'true' ? { total: rows.length } : {}),
  };
  const result: S['ReportResult'] = {
    report: def.key,
    as_of: nowIso(),
    data: slice.map((r) => rowDto(def, r)),
    page,
    // totals belong to the whole report, not the page: only on the first page
    totals: flat.cursor ? null : reportTotals(def, all),
  };
  return HttpResponse.json(result);
}

const reportEndpoints: HttpHandler[] = [
  http.get('/v1/reports', ({ request }) => {
    const guard = requireSession(request, { permission: REPORT_PERMISSION });
    if (!guard.ok) return guard.response;
    const data = REPORTS.filter((r) => mayRun(guard.user.permissions, r)).map(definitionDto);
    return HttpResponse.json({ data });
  }),

  http.get('/v1/reports/:key', ({ request, params }) => {
    const guard = requireSession(request, { permission: REPORT_PERMISSION });
    if (!guard.ok) return guard.response;
    const key = String(params.key);
    if (!/^[a-z_]{1,60}$/.test(key)) {
      return badRequest('Path parameter "key" is not valid.', [
        { pointer: 'params:key', message: 'invalid', code: 'invalid' },
      ]);
    }
    return runReport(request, key, guard.user);
  }),
];

// ================================================================================================ dashboard

/** How many entries a list widget shows; the rest is a count. */
const WIDGET_ITEMS = 8;
const ACTIVITY_DAYS = 30;
const ACTIVITY_ITEMS = 10;

/** The live (not archived) assets inside the caller's scope. */
const liveAssets = (user: ScopedUser) =>
  registry().assets.filter((a) => !a.archived_at && inScope(user.locationScope, a.location_id));

const byName = (a: string | null | undefined, b: string | null | undefined) => {
  if ((a ?? null) === null || (b ?? null) === null) return a ? -1 : b ? 1 : 0;
  return a!.localeCompare(b!, 'en');
};

function dashboardCounts(user: ScopedUser): S['DashboardCounts'] {
  const data = registry();
  const assets = liveAssets(user);
  const tally = (key: (a: (typeof assets)[number]) => string | null) => {
    const counts = new Map<string | null, number>();
    for (const a of assets) counts.set(key(a), (counts.get(key(a)) ?? 0) + 1);
    return counts;
  };
  const statuses = [...tally((a) => a.status_id).entries()]
    .flatMap(([id, count]) => {
      const st = data.statusLabels.find((s) => s.id === id);
      return st ? [{ st, count }] : [];
    })
    .sort((a, b) => (a.st.position ?? 0) - (b.st.position ?? 0) || byName(a.st.name, b.st.name));
  const categories = [...tally((a) => a.category_id).entries()]
    .map(([id, count]) => ({
      category_id: id!,
      name: data.categories.find((c) => c.id === id)?.name ?? '',
      count,
    }))
    .sort((a, b) => b.count - a.count || byName(a.name, b.name));
  const places = [...tally((a) => a.location_id ?? null).entries()]
    .map(([id, count]) => ({
      location_id: id,
      name: id ? (data.locations.find((l) => l.id === id)?.name ?? null) : null,
      count,
    }))
    .sort((a, b) => b.count - a.count || byName(a.name, b.name));
  const sum = (rows: Array<{ count: number }>) => rows.reduce((n, r) => n + r.count, 0);
  return {
    as_of: nowIso(),
    total: sum(statuses),
    by_status: statuses.map(({ st, count }) => ({
      status_id: st.id,
      name: st.name,
      color: st.color ?? null,
      state_type: st.state_type,
      count,
    })),
    by_category: categories.slice(0, WIDGET_ITEMS),
    by_location: places.slice(0, WIDGET_ITEMS),
    other: {
      categories: sum(categories.slice(WIDGET_ITEMS)),
      locations: sum(places.slice(WIDGET_ITEMS)),
    },
  };
}

function dashboardExpiring(user: ScopedUser, days: number): S['DashboardExpiring'] {
  const t = today();
  const until = addDays(t, days);
  const inWindow = (d: string | null | undefined): d is string => !!d && d >= t && d <= until;
  const warranties = liveAssets(user)
    .filter((a) => inWindow(a.warranty_end))
    .sort(
      (a, b) =>
        a.warranty_end!.localeCompare(b.warranty_end!) ||
        a.asset_tag.toLowerCase().localeCompare(b.asset_tag.toLowerCase()),
    );
  let licenses: S['DashboardExpiring']['licenses'] = null;
  if (hasPermission(user.permissions, 'license:read')) {
    const rows = licenseData()
      .licenses.filter((l) => !l.archived_at && inWindow(l.expiration_date))
      .sort(
        (a, b) => a.expiration_date!.localeCompare(b.expiration_date!) || byName(a.name, b.name),
      );
    licenses = {
      count: rows.length,
      items: rows.slice(0, WIDGET_ITEMS).map((l) => ({
        license_id: l.id,
        name: l.name,
        expiration_date: l.expiration_date!,
        days_left: daysBetween(t, l.expiration_date!),
        seats: l.seats,
      })),
    };
  }
  return {
    days,
    warranties: {
      count: warranties.length,
      items: warranties.slice(0, WIDGET_ITEMS).map((a) => ({
        asset_id: a.id,
        asset_tag: a.asset_tag,
        name: a.name ?? null,
        warranty_end: a.warranty_end!,
        days_left: daysBetween(t, a.warranty_end!),
      })),
    },
    licenses,
  };
}

function dashboardOverdue(user: ScopedUser): S['DashboardOverdue'] {
  const t = today();
  const rows = liveAssets(user)
    .filter((a) => {
      const due = a.current_assignment?.expected_return;
      return !!due && due < t;
    })
    .sort(
      (a, b) =>
        a.current_assignment!.expected_return!.localeCompare(
          b.current_assignment!.expected_return!,
        ) || a.asset_tag.toLowerCase().localeCompare(b.asset_tag.toLowerCase()),
    );
  return {
    count: rows.length,
    items: rows.slice(0, WIDGET_ITEMS).map((a) => {
      const c = a.current_assignment!;
      return {
        asset_id: a.id,
        asset_tag: a.asset_tag,
        name: a.name ?? null,
        holder_name: c.target_name ?? null,
        holder_type: c.target_type,
        expected_return: c.expected_return!,
        days_overdue: daysBetween(c.expected_return!, t),
        loan: !!c.loaner_pool_id,
      };
    }),
  };
}

function dashboardActivity(user: ScopedUser): S['DashboardActivity'] {
  const data = registry();
  const since = Date.now() - ACTIVITY_DAYS * DAY;
  const assets = new Map(data.assets.map((a) => [a.id, a]));
  const items = data.history
    .filter((h) => {
      const asset = assets.get(h.asset_id);
      return !!asset && Date.parse(h.at) >= since && inScope(user.locationScope, asset.location_id);
    })
    .sort((a, b) => b.at.localeCompare(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, ACTIVITY_ITEMS);
  return {
    items: items.map((h) => {
      const asset = assets.get(h.asset_id)!;
      return {
        id: h.id,
        at: new Date(h.at).toISOString(),
        event_type: h.event_type,
        summary: h.summary ?? null,
        asset_id: h.asset_id,
        asset_tag: asset.asset_tag,
        asset_name: asset.name ?? null,
        actor_name: h.actor_id
          ? (data.users.find((u) => u.id === h.actor_id)?.display_name ?? null)
          : null,
      };
    }),
  };
}

type LowRow = S['DashboardLowStock']['items'][number];

function dashboardLowStock(user: ScopedUser): S['DashboardLowStock'] {
  const data = registry();
  const rows: LowRow[] = [];
  // models: the minimum is organisation-wide, so a site-limited reader does not get this list
  if (user.locationScope === null) {
    const deployable = new Set(
      data.statusLabels.filter((s) => s.state_type === 'deployable').map((s) => s.id),
    );
    for (const m of data.models) {
      if (m.archived_at || m.min_in_stock === null || m.min_in_stock === undefined) continue;
      const quantity = data.assets.filter(
        (a) => a.model_id === m.id && !a.archived_at && deployable.has(a.status_id),
      ).length;
      if (quantity <= m.min_in_stock) {
        rows.push({ kind: 'model', id: m.id, name: m.name, quantity, minimum: m.min_in_stock });
      }
    }
  }
  const stock = w2();
  if (hasPermission(user.permissions, 'consumable:read')) {
    for (const c of stock.consumables) {
      const min = c.min_qty ?? 0;
      if (c.archived_at || min <= 0 || c.qty_on_hand > min) continue;
      if (!inScope(user.locationScope, c.location_id)) continue;
      rows.push({
        kind: 'consumable',
        id: c.id,
        name: c.name,
        quantity: c.qty_on_hand,
        minimum: min,
      });
    }
  }
  if (hasPermission(user.permissions, 'accessory:read')) {
    for (const x of stock.accessories) {
      const min = x.min_qty ?? 0;
      if (x.archived_at || min <= 0 || !inScope(user.locationScope, x.location_id)) continue;
      const out = stock.handouts
        .filter((h) => h.accessory_id === x.id && !h.checked_in_at)
        .reduce((n, h) => n + h.quantity - h.quantity_returned, 0);
      const available = x.qty_total - out;
      if (available <= min) {
        rows.push({ kind: 'accessory', id: x.id, name: x.name, quantity: available, minimum: min });
      }
    }
  }
  const sorted = [...rows].sort(
    (a, b) => a.quantity - a.minimum - (b.quantity - b.minimum) || byName(a.name, b.name),
  );
  return { count: rows.length, items: sorted.slice(0, WIDGET_ITEMS) };
}

const dashboardEndpoints: HttpHandler[] = [
  http.get('/v1/dashboard/counts', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(dashboardCounts(guard.user));
  }),

  http.get('/v1/dashboard/expiring', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    const raw = new URL(request.url).searchParams.get('days') || '30';
    const days = Number(raw);
    if (!/^\d+$/.test(raw) || days < 1 || days > 365) {
      return badRequest('Query parameter "days": must be a whole number from 1 to 365', [
        { pointer: 'query:days', message: 'must be from 1 to 365', code: 'invalid' },
      ]);
    }
    return HttpResponse.json(dashboardExpiring(guard.user, days));
  }),

  http.get('/v1/dashboard/overdue', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(dashboardOverdue(guard.user));
  }),

  http.get('/v1/dashboard/activity', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(dashboardActivity(guard.user));
  }),

  http.get('/v1/dashboard/low-stock', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(dashboardLowStock(guard.user));
  }),
];

/** Mock handlers of the standard reports and the dashboard widgets (M5-RPT-01..03, ED-72). */
export const reportHandlers: HttpHandler[] = [...reportEndpoints, ...dashboardEndpoints];
