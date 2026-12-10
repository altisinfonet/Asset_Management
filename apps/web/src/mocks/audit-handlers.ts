import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import { MOCK_LICENSE_IDS, licenseData } from './license-handlers';
import { readBody, validation } from './registry-handlers';
import { registry } from './registry-state';
import { auditRetentionOf } from './plan-handlers';
import { onMockReset } from './state';
import { rejectUnknown } from './w2-common';

/**
 * Mock handlers of the audit log (M5-AUD-01/02, ED-73) of docs/engineering/openapi.yaml: the
 * entries newest first with the list's filters and a cursor, the facets of the filter menus and the
 * organisation's audit retention (`ETag` / `If-Match`). The seeded entries name the mock registry's
 * users and records; the names are looked up when a page is read, like the API, so a record that
 * no longer exists has no name. Mirrored to `localStorage` like the other mock states.
 */
type S = components['schemas'];
type Entry = Omit<S['AuditEntry'], 'actor_name' | 'entity_name'> & {
  /** The name of a record that is not in the mock registry (department, export, settings...). */
  _name?: string | null;
  /** An API key actor's name (ED-75: the API names keys by their name). */
  _actor_name?: string | null;
};

interface AuditData {
  entries: Entry[];
  settings: { retention_months: number | null; version: number };
}

const KEY = 'at-mock-audit-v2';
const HOUR = 3_600_000;
/** The longest retention the (mock) service offers, like `AUDIT_LOG_RETENTION_MONTHS`. */
export const MOCK_AUDIT_MAX_MONTHS = 36;
/**
 * A record that was deleted for good after it was audited (a removed saved view): its entries have no name and no
 * link. An ARCHIVED record still exists and keeps its name and link (ED-73).
 */
export const MOCK_GONE_ENTITY_ID = '0190a6b2-0008-7000-8000-000000099999';
const KNOWN_FILTERS = [
  'actor_user_id',
  'actor_type',
  'entity_type',
  'entity_id',
  'action',
  'request_id',
  'from',
  'to',
] as const;

const entryId = (n: number) => `0190a6b2-00a1-7000-8000-${String(n).padStart(12, '0')}`;

function buildSeed(): AuditData {
  const reg = registry();
  const user = (email: string) => reg.users.find((u) => u.email === email)!;
  const alice = user('alice@example.org');
  const sam = user('manager@example.org');
  const priya = user('priya.patel@example.org');
  const assets = reg.assets.filter((a) => !a.archived_at).slice(0, 6);
  const people = reg.people.filter((p) => !p.archived_at).slice(0, 4);
  const places = reg.locations.filter((l) => !l.archived_at).slice(0, 3);
  const department = reg.departments[0];
  const ip = (n: number) => `192.0.2.${10 + (n % 40)}`;
  const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  const now = Date.now();
  const entries: Entry[] = [];
  let n = 0;
  const add = (e: Partial<Entry> & Pick<Entry, 'action' | 'entity_type'>) => {
    n += 1;
    const actor = e.actor_type ?? 'user';
    entries.push({
      id: entryId(n),
      at: new Date(now - n * 3.5 * HOUR).toISOString(),
      actor_type: actor,
      actor_user_id: actor === 'user' ? (e.actor_user_id ?? alice.id) : null,
      actor_ref: e.actor_ref ?? null,
      entity_id: e.entity_id ?? null,
      diff: e.diff ?? null,
      ip: actor === 'user' || actor === 'api_key' ? (e.ip ?? ip(n)) : null,
      user_agent: actor === 'user' ? (e.user_agent ?? UA) : null,
      request_id: e.request_id ?? `req-${String(n).padStart(6, '0')}`,
      ...e,
    } as Entry);
  };

  const first = assets[0]!;
  add({
    action: 'asset.checked_out',
    entity_type: 'asset',
    entity_id: first.id,
    actor_user_id: sam.id,
    diff: { after: { holder: people[0]?.display_name ?? 'Ana', expected_return: '2026-12-20' } },
  });
  add({
    action: 'license.updated',
    entity_type: 'license',
    entity_id: MOCK_LICENSE_IDS.office,
    // the API never sends a key; `license_key` here proves the screen hides it on its own as well
    diff: {
      before: { seats: 10, license_key: '[REDACTED]' },
      after: { seats: 12, license_key: 'MOCK-SECRET-KEY-0001' },
      meta: { key_changed: true },
    },
  });
  add({
    action: 'user.password_changed',
    entity_type: 'user',
    entity_id: priya.id,
    actor_user_id: priya.id,
    diff: { meta: { password_hash: '[REDACTED]', sessions_ended: 2 } },
  });
  add({
    action: 'audit_log.purged',
    entity_type: 'audit_log',
    actor_type: 'system',
    diff: { meta: { deleted: 1204, older_than: '2023-12-01', retention_months: 36 } },
  });
  const archivedAsset = reg.assets.find((a) => a.archived_at) ?? assets[0]!;
  add({
    action: 'asset.archived',
    entity_type: 'asset',
    entity_id: archivedAsset.id,
    actor_user_id: sam.id,
    diff: { before: { archived_at: null }, after: { archived_at: archivedAsset.archived_at } },
  });
  add({
    action: 'saved_view.deleted',
    entity_type: 'saved_view',
    entity_id: MOCK_GONE_ENTITY_ID,
    actor_user_id: sam.id,
    _name: null,
    diff: { before: { name: 'Old projectors' }, after: null },
  });
  add({
    action: 'export.requested',
    entity_type: 'export',
    entity_id: entryId(9001),
    _name: null,
    diff: { after: { resource: 'assets', format: 'csv' }, meta: { sensitive_read: true } },
  });
  add({
    action: 'asset.updated',
    entity_type: 'asset',
    entity_id: first.id,
    diff: {
      before: { name: 'Laptop', location: places[0]?.name ?? 'Room 101', notes: null },
      after: {
        name: first.name ?? 'Laptop 14"',
        location: places[1]?.name ?? 'Room 102',
        notes: 'New battery',
      },
    },
  });
  add({
    action: 'consumable.stock_moved',
    entity_type: 'consumable',
    actor_type: 'api_key',
    actor_ref: entryId(8001),
    entity_id: entryId(8002),
    _name: null,
    _actor_name: 'Stock kiosk',
    diff: { after: { quantity: -5, reason: 'issue' } },
  });
  add({
    action: 'asset.created',
    entity_type: 'asset',
    actor_type: 'integration',
    actor_ref: entryId(8003),
    entity_id: assets[1]?.id ?? first.id,
    diff: { after: { asset_tag: assets[1]?.asset_tag ?? 'AT-00002', source: 'snipeit' } },
  });
  add({
    action: 'tenant_settings.custody_updated',
    entity_type: 'tenant_settings',
    entity_id: entryId(8004),
    _name: null,
    diff: { before: { loan_reminder_days: 2 }, after: { loan_reminder_days: 3 } },
  });
  if (department) {
    add({
      action: 'department.updated',
      entity_type: 'department',
      entity_id: department.id,
      _name: department.name,
      diff: { before: { code: null }, after: { code: 'OPS' } },
    });
  }
  // the rest: ordinary day-to-day work, enough for a second page
  const kinds = ['asset.checked_in', 'asset.checked_out', 'person.updated', 'location.updated'];
  for (let i = 0; entries.length < 42; i++) {
    const kind = kinds[i % kinds.length]!;
    const by = [alice, sam, priya][i % 3]!;
    if (kind.startsWith('asset')) {
      const asset = assets[i % assets.length]!;
      add({
        action: kind,
        entity_type: 'asset',
        entity_id: asset.id,
        actor_user_id: by.id,
        diff: { after: { status: kind.endsWith('in') ? 'Ready to deploy' : 'Deployed' } },
      });
    } else if (kind.startsWith('person')) {
      const person = people[i % people.length]!;
      add({
        action: kind,
        entity_type: 'person',
        entity_id: person.id,
        actor_user_id: by.id,
        diff: { before: { job_title: 'Teacher' }, after: { job_title: 'Head of year' } },
      });
    } else {
      const place = places[i % places.length]!;
      add({
        action: kind,
        entity_type: 'location',
        entity_id: place.id,
        actor_user_id: by.id,
        diff: { before: { code: null }, after: { code: `R${100 + i}` } },
      });
    }
  }
  return { entries, settings: { retention_months: null, version: 1 } };
}

let memory: AuditData | undefined;
onMockReset(() => {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

function auditData(): AuditData {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as AuditData;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: fall back to the seed
  }
  memory = buildSeed();
  persist();
  return memory;
}

function persist() {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // storage unavailable or full: memory only
  }
}

/** The record's name as it is now (null when it is gone or has no name), like the API. */
function entityName(e: Entry): string | null {
  if (!e.entity_id) return null;
  const reg = registry();
  switch (e.entity_type) {
    case 'asset': {
      const a = reg.assets.find((x) => x.id === e.entity_id);
      return a ? [a.asset_tag, a.name].filter(Boolean).join(' - ') : null;
    }
    case 'person':
      return reg.people.find((x) => x.id === e.entity_id)?.display_name ?? null;
    case 'location':
      return reg.locations.find((x) => x.id === e.entity_id)?.name ?? null;
    case 'user': {
      const u = reg.users.find((x) => x.id === e.entity_id);
      return u ? u.display_name || u.email : null;
    }
    case 'license':
      return licenseData().licenses.find((x) => x.id === e.entity_id)?.name ?? null;
    default:
      return e._name ?? null;
  }
}

function actorName(e: Entry): string | null {
  if (e.actor_type === 'api_key') return e._actor_name ?? null;
  if (e.actor_type !== 'user' || !e.actor_user_id) return null;
  const u = registry().users.find((x) => x.id === e.actor_user_id);
  return u ? u.display_name || u.email : null;
}

/** An entry as the API answers it (names looked up now). */
function view(e: Entry): S['AuditEntry'] {
  const { _name: _ignored, _actor_name: _actorIgnored, ...rest } = e;
  return { ...rest, actor_name: actorName(e), entity_name: entityName(e) };
}

/** Entries matching the list's filters (query-string form), newest first. */
export function matchAudit(filters: Record<string, string | null | undefined>): Entry[] {
  const f = (key: string) => filters[key] || null;
  const from = f('from') ? Date.parse(f('from')!) : null;
  const to = f('to') ? Date.parse(f('to')!) : null;
  return auditData()
    .entries.filter((e) => !f('actor_user_id') || e.actor_user_id === f('actor_user_id'))
    .filter((e) => !f('actor_type') || e.actor_type === f('actor_type'))
    .filter((e) => !f('entity_type') || e.entity_type === f('entity_type'))
    .filter((e) => !f('entity_id') || e.entity_id === f('entity_id'))
    .filter((e) => !f('action') || e.action === f('action'))
    .filter((e) => !f('request_id') || e.request_id === f('request_id'))
    .filter((e) => from === null || Date.parse(e.at) >= from)
    .filter((e) => to === null || Date.parse(e.at) < to)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
}

/** The names of an audit export's filters the list does not know (`422 unknown-filter`). */
export function unknownAuditFilters(filters: Record<string, unknown>): string[] {
  return Object.keys(filters).filter((k) => !(KNOWN_FILTERS as readonly string[]).includes(k));
}

/** The header and rows of an audit log export (newest first, the changes as redacted JSON). */
export function auditExportTable(filters: Record<string, unknown>): {
  header: string[];
  rows: unknown[][];
} {
  const flat = Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, String(v)]));
  return {
    header: [
      'at',
      'actor',
      'actor_type',
      'action',
      'entity_type',
      'entity_id',
      'record',
      'ip',
      'user_agent',
      'request_id',
      'changes',
    ],
    rows: matchAudit(flat).map((e) => {
      const v = view(e);
      return [
        v.at,
        v.actor_name,
        v.actor_type,
        v.action,
        v.entity_type,
        v.entity_id,
        v.entity_name,
        v.ip,
        v.user_agent,
        v.request_id,
        v.diff ? JSON.stringify(v.diff).replace(/MOCK-SECRET-KEY-\d+/g, '[REDACTED]') : null,
      ];
    }),
  };
}

const firstOfMonth = (monthsBack: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1))
    .toISOString()
    .slice(0, 10);
};

const CHOICES = [1, 3, 6, 12, 24, 36];
const PLAN_ORDER = [
  { key: 'free', name: 'Free', months: 1 },
  { key: 'starter', name: 'Starter', months: 12 },
  { key: 'pro', name: 'Pro', months: 36 },
  { key: 'enterprise', name: 'Enterprise', months: 36 },
];

/** ED-81: the plan sets the longest retention; the organisation may choose less, never more. */
function settingsView(): S['AuditLogSettings'] {
  const { retention_months } = auditData().settings;
  const plan = auditRetentionOf();
  const max = Math.min(plan.maxMonths, MOCK_AUDIT_MAX_MONTHS);
  const effective = Math.min(retention_months ?? plan.inForce, plan.inForce);
  const rank = PLAN_ORDER.findIndex((p) => p.key === plan.plan.key);
  return {
    retention_months,
    effective_months: effective,
    max_months: max,
    service_max_months: MOCK_AUDIT_MAX_MONTHS,
    plan: plan.plan,
    in_force_months: plan.inForce,
    pending: plan.pending,
    options: [...new Set([...CHOICES, max])]
      .sort((a, b) => a - b)
      .map((months) => {
        const first = PLAN_ORDER.findIndex((p) => p.months >= months);
        return {
          months,
          available: months <= max,
          available_on: months <= max || first <= rank ? null : PLAN_ORDER[first]!.name,
        };
      }),
    keeps_from: firstOfMonth(effective),
  };
}

const invalidCursor = () =>
  problem(400, 'invalid-cursor', 'Invalid cursor', {
    detail: 'The cursor is not valid for this list. Start again without a cursor.',
    errors: [{ pointer: 'query:cursor', message: 'invalid cursor', code: 'invalid_cursor' }],
  });

export const auditHandlers: HttpHandler[] = [
  http.get('/v1/audit-log/facets', ({ request }) => {
    const guard = requireSession(request, { permission: 'audit:read' });
    if (!guard.ok) return guard.response;
    const entries = auditData().entries;
    return HttpResponse.json({
      entity_types: [...new Set(entries.map((e) => e.entity_type))].sort(),
      actions: [...new Set(entries.map((e) => e.action))].sort(),
    } satisfies S['AuditLogFacets']);
  }),

  http.get('/v1/audit-log', ({ request }) => {
    const guard = requireSession(request, { permission: 'audit:read' });
    if (!guard.ok) return guard.response;
    const params = new URL(request.url).searchParams;
    const filters = Object.fromEntries(KNOWN_FILTERS.map((k) => [k, params.get(k)]));
    const limit = Math.max(1, Math.min(200, Number(params.get('limit') ?? 50) || 50));
    // the cursor is bound to the filters, like the API's
    const binding = JSON.stringify(filters);
    let offset = 0;
    const cursor = params.get('cursor');
    if (cursor) {
      try {
        const decoded = JSON.parse(atob(cursor)) as { o: number; b: string };
        if (decoded.b !== binding || !Number.isInteger(decoded.o) || decoded.o < 0) {
          return invalidCursor();
        }
        offset = decoded.o;
      } catch {
        return invalidCursor();
      }
    }
    const all = matchAudit(filters);
    const page = all.slice(offset, offset + limit);
    const more = offset + limit < all.length;
    return HttpResponse.json({
      data: page.map(view),
      page: {
        next_cursor: more ? btoa(JSON.stringify({ o: offset + limit, b: binding })) : null,
        has_more: more,
      },
    } satisfies S['AuditEntryList']);
  }),

  http.get('/v1/settings/audit-log', ({ request }) => {
    const guard = requireSession(request, { permission: 'audit:read' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(settingsView(), {
      headers: { ETag: etagOf(auditData().settings.version) },
    });
  }),

  http.put('/v1/settings/audit-log', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const stale = checkIfMatch(request, auditData().settings.version);
    if (stale) return stale;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Bad request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, ['retention_months']);
    const months = body.retention_months;
    if (months === undefined) {
      errors.push({ pointer: '/retention_months', message: 'Required', code: 'invalid_type' });
    } else if (months !== null && (typeof months !== 'number' || !Number.isInteger(months))) {
      errors.push({
        pointer: '/retention_months',
        message: 'Invalid input: expected int',
        code: 'invalid_type',
      });
    } else if (typeof months === 'number' && months > settingsView().max_months) {
      errors.push({
        pointer: '/retention_months',
        message: `The ${auditRetentionOf().plan.name} plan keeps the audit log for at most ${settingsView().max_months} month(s).`,
        code: 'plan-maximum',
      });
    } else if (typeof months === 'number' && (months < 1 || months > MOCK_AUDIT_MAX_MONTHS)) {
      errors.push({
        pointer: '/retention_months',
        message: `must be between 1 and ${MOCK_AUDIT_MAX_MONTHS}`,
        code: 'too_big',
      });
    }
    if (errors.length > 0) return validation(errors);
    const data = auditData();
    const before = data.settings.retention_months;
    data.settings = {
      retention_months: months as number | null,
      version: data.settings.version + 1,
    };
    // the change is itself in the log
    data.entries.unshift({
      id: entryId(100_000 + data.settings.version),
      at: new Date().toISOString(),
      actor_type: 'user',
      actor_user_id: guard.user.id,
      actor_ref: null,
      action: 'tenant_settings.audit_log_updated',
      entity_type: 'tenant_settings',
      entity_id: entryId(8004),
      diff: { before: { retention_months: before }, after: { retention_months: months } },
      ip: '192.0.2.1',
      user_agent: request.headers.get('user-agent'),
      request_id: `req-${data.settings.version}`,
      _name: null,
    });
    persist();
    return HttpResponse.json(settingsView(), { headers: { ETag: etagOf(data.settings.version) } });
  }),
];
