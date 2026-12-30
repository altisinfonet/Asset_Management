import { defaultCurrency, initialCountry, isCountryCode } from '@assettracker/schemas';
import type { components } from '@axemtra/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { problem } from './http';
import {
  extraSupportGrants,
  MOCK_OPERATOR_ID,
  MOCK_OPERATOR_IP,
  MOCK_OPERATOR_UA,
  MOCK_ORGANISATIONS,
  mutateOperator,
  operatorState,
  type MockOperatorOrganisation,
  type MockOperatorPlan,
  type MockUnfinishedSignup,
  type OperatorAuditEvent,
} from './operator-state';
import { activeGrant, SUPPORT_ORGANISATION } from './support-state';
// M6-TOPS-03 (ED-96): the made-up usage of each organisation
import { mockUsageMatches, mockUsageSortValue, mockUsageSummary } from './operator-usage';

/**
 * Mock handlers of the operator console (contract tag Operator, M4-TOPS-01), mirroring
 * apps/api/src/operator: sign-in with email, password and authenticator code in one request (one
 * `401 invalid-credentials` for any wrong value, `429` for the locked address), its own session and
 * CSRF token, the organisations with counts only, create (`409 conflict` on a taken slug, `422` on bad
 * input), resend the owner invitation (`409` once accepted or while not active), suspend and
 * reactivate (`409` from the wrong state), and the audit log with a cursor. Every action, failed or
 * not, is appended to the audit log, as the API does.
 *
 * Mock credentials: `MOCK_OPERATOR` in fixtures.ts (operator@assettracker.test, code 123456).
 */
type Body = Record<string, unknown>;
type FieldError = { pointer: string; message: string; code?: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let sequence = 0;
/** 0.7.2: the idempotency key each mock refund was made with, and the credit notes issued. */
const refundKeys = new Map<string, string>();
let creditNotes = 0;
function newUuid(): string {
  sequence += 1;
  const hex = (Date.now().toString(16) + sequence.toString(16).padStart(6, '0')).slice(-12);
  return `0190a6b2-0000-7000-8000-${hex.padStart(12, '0')}`;
}

async function readBody(request: Request): Promise<Body | null> {
  const text = await request.text();
  if (!text) return {};
  try {
    const body = JSON.parse(text) as unknown;
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Body)
      : null;
  } catch {
    return null;
  }
}

const validation = (errors: FieldError[]) =>
  problem(422, 'validation', 'Validation failed', { errors });

function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : `${slug}-org`.replace(/^-/, '');
}

// ---- M6-BILL-05, M6-TOPS-01 (ED-77, ED-78): the Plan action, the funnel

const PLAN_NAMES = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
} as const;
type PlanKey = keyof typeof PLAN_NAMES;
const PLAN_ASSETS: Record<PlanKey, number | null> = {
  free: 250,
  starter: 500,
  pro: 2500,
  enterprise: 10000,
};
/** No plan set: Free (there is no exemption, ED-77). */
const DEFAULT_PLAN: MockOperatorPlan = {
  plan_key: 'free',
  payment: 'none',
  asset_limit: null,
  user_limit: null,
  addons: [],
  contract_start: null,
  contract_end: null,
  grace_days: null,
  note: null,
  signup_email: null,
  updated_at: null,
  updated_by: null,
  subscription: null,
};

function planOf(id: string): MockOperatorPlan {
  return operatorState().plans?.[id] ?? DEFAULT_PLAN;
}

/** The grace ends `grace_days` (default 14) after the contract end; past it the Free limits apply. */
function effectiveOf(plan: MockOperatorPlan) {
  let graceEndsOn: string | null = null;
  let lapsed = false;
  if (plan.contract_end) {
    const end = new Date(`${plan.contract_end}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + (plan.grace_days ?? 14));
    graceEndsOn = end.toISOString().slice(0, 10);
    lapsed = end.getTime() + 86_400_000 <= Date.now();
  }
  const key: PlanKey = lapsed ? 'free' : plan.plan_key;
  return {
    plan: { key, name: PLAN_NAMES[key] },
    lapsed,
    grace_ends_on: graceEndsOn,
    limits: {
      assets: lapsed ? 250 : (plan.asset_limit ?? PLAN_ASSETS[key]),
      users: lapsed ? null : plan.user_limit,
      licenses: key === 'free' ? 25 : null,
    },
    features: {
      location_scoping: key !== 'free',
      chat_alerts: key !== 'free',
      saml: key === 'enterprise' || plan.addons.includes('saml'),
    },
  };
}

const GB = 1024 ** 3;
/** ED-81: the plan's storage and longest audit retention (src/control-plane/plans.ts of the API). */
const PLAN_STORAGE: Record<PlanKey, number> = {
  free: GB,
  starter: 10 * GB,
  pro: 50 * GB,
  enterprise: 250 * GB,
};
const PLAN_RETENTION: Record<PlanKey, number> = { free: 1, starter: 12, pro: 36, enterprise: 36 };
/** ED-81: MOCK DATA, the bytes of each organisation's stored files. */
const STORAGE_USED: Record<string, number> = { [MOCK_ORGANISATIONS.acme]: 7.4 * GB };

function planDetail(id: string) {
  const plan = planOf(id);
  const effective = effectiveOf(plan);
  const key = effective.plan.key;
  const storage = effective.lapsed
    ? PLAN_STORAGE.free
    : (plan.storage_limit_bytes ?? PLAN_STORAGE[key]);
  const retention = effective.lapsed
    ? PLAN_RETENTION.free
    : Math.min(plan.audit_retention_months ?? PLAN_RETENTION[key], 36);
  return {
    organisation_id: id,
    ...plan,
    payments: plan.payments ?? [],
    storage_limit_bytes: plan.storage_limit_bytes ?? null,
    audit_retention_months: plan.audit_retention_months ?? null,
    effective: {
      ...effective,
      limits: { ...effective.limits, storage_bytes: storage },
      storage_bytes: storage,
      audit_retention_months: retention,
    },
    usage: {
      storage_bytes: Math.round(STORAGE_USED[id] ?? 12 * 1024 * 1024),
      audit_retention_in_force_months: retention,
      audit_retention_pending: null,
    },
  };
}

/** ED-81: the seed of the paid but unfinished sign-ups (MOCK ids, never real ones). */
function seedUnfinished(): MockUnfinishedSignup[] {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return [
    {
      id: '0190a6b2-0000-7000-8000-00000000d001',
      subscription_id: 'sub_EXAMPLEonly0091',
      plan: 'starter',
      interval: 'monthly',
      source: 'signup',
      paid_at: ago(9).toISOString(),
      sweep_on: day(ago(2)),
      state: 'refund_to_do',
      cancelled_at: ago(2).toISOString(),
      refund_status: 'manual',
      refund_id: null,
      refund_note:
        'The refund failed (Razorpay could not be reached): refund it from the Razorpay dashboard.',
      resolved_at: null,
      resolved_by: null,
    },
    {
      id: '0190a6b2-0000-7000-8000-00000000d002',
      subscription_id: 'sub_EXAMPLEonly0092',
      plan: 'pro',
      interval: 'yearly',
      source: 'in_app',
      paid_at: ago(2).toISOString(),
      sweep_on: day(new Date(Date.now() + 5 * 86_400_000)),
      state: 'waiting',
      cancelled_at: null,
      refund_status: null,
      refund_id: null,
      refund_note: null,
      resolved_at: null,
      resolved_by: null,
    },
    {
      id: '0190a6b2-0000-7000-8000-00000000d003',
      subscription_id: 'sub_EXAMPLEonly0093',
      plan: 'starter',
      interval: 'monthly',
      source: 'signup',
      paid_at: ago(20).toISOString(),
      sweep_on: day(ago(13)),
      state: 'done',
      cancelled_at: ago(13).toISOString(),
      refund_status: 'refunded',
      refund_id: 'rfnd_EXAMPLEonly01',
      refund_note: 'Refunded in full through Razorpay.',
      resolved_at: null,
      resolved_by: null,
    },
  ];
}

function unfinished(): MockUnfinishedSignup[] {
  return operatorState().unfinished ?? seedUnfinished();
}

function unfinishedList() {
  const rows = [...unfinished()].sort(
    (a, b) =>
      Number(b.state === 'refund_to_do') - Number(a.state === 'refund_to_do') ||
      b.paid_at.localeCompare(a.paid_at),
  );
  return { sweep_after_days: 7, refund: 'auto' as const, data: rows };
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function view(org: MockOperatorOrganisation) {
  const plan = planOf(org.id);
  const effective = effectiveOf(plan);
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    plan: {
      key: plan.plan_key,
      name: PLAN_NAMES[plan.plan_key],
      payment: plan.payment,
      contract_end: plan.contract_end,
      lapsed: effective.lapsed,
    },
    active_assets: org.active_assets,
    users: org.users,
    owner_email: org.owner_email,
    owner_status: org.owner_status,
    // [ORG-INTL] ED-86
    country: org.country ?? null,
    paying_country: org.paying_country ?? null,
    created_at: org.created_at,
    counted_at: new Date().toISOString(),
    activation: org.activation ?? {
      first_asset_at: null,
      hundred_assets_at: null,
      first_label_printed_at: null,
    },
    setup_guide: org.setup_guide ?? {
      status: 'open' as const,
      started_at: null,
      completed_at: null,
      dismissed_at: null,
    },
    // M6-TOPS-02 (ED-94)
    cancellation: org.cancellation ?? null,
    legal_hold: org.legal_hold ?? null,
    demo: org.demo ?? null,
  };
}

// ---- 0.6.7 (founder 2026-12-11): the organisation list's search, filters, sort and pages, as the API

const LIST_VALUES = {
  status: ['active', 'suspended', 'pending_deletion'],
  plan: ['free', 'starter', 'pro', 'enterprise'],
  payment: ['card', 'invoiced', 'none'],
  owner: ['pending', 'joined'],
  setup_guide: ['not_offered', 'open', 'completed', 'dismissed'],
  // M6-TOPS-03 (ED-96)
  usage: ['server_errors', 'client_errors', 'throttled', 'active', 'idle'],
} as const;
const USAGE_SORTS = ['requests_24h', 'errors_24h', 'p95_24h', 'requests_7d', 'errors_7d', 'p95_7d'];
const LIST_SORTS = ['created_at', 'name', 'active_assets', 'users', ...USAGE_SORTS] as const;

/** The organisations with support access in force: Acme's own grant (the support mock) and the seed's others. */
function operatorGrants(): Array<{ organisation_id: string }> {
  const acme = activeGrant();
  return [...(acme ? [{ organisation_id: SUPPORT_ORGANISATION.id }] : []), ...extraSupportGrants()];
}

/** A support access grant in force for the organisation (and the organisation active), as the API's filter. */
function supportGranted(org: MockOperatorOrganisation): boolean {
  if (org.status !== 'active') return false;
  return operatorGrants().some((g) => g.organisation_id === org.id);
}

/** `GET /v1/operator/organisations`: the same parameters, checks and answers as apps/api/src/operator. */
function listOrganisations(params: URLSearchParams): Response {
  const bad = (name: string, message: string) =>
    problem(400, 'bad-request', 'Bad request', {
      detail: `Query parameter "${name}": ${message}`,
      errors: [{ pointer: `query:${name}`, message, code: 'invalid_value' }],
    });
  const lists: Partial<Record<keyof typeof LIST_VALUES, string[]>> = {};
  for (const key of Object.keys(LIST_VALUES) as Array<keyof typeof LIST_VALUES>) {
    const raw = params.getAll(key);
    if (raw.length === 0) continue;
    const values = raw
      .join(',')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    const allowed: readonly string[] = LIST_VALUES[key];
    if (values.length === 0 || values.some((v) => !allowed.includes(v))) {
      return bad(key, `one or more of ${allowed.join(', ')}`);
    }
    lists[key] = values;
  }
  const one = (name: string, allowed: readonly string[]) => {
    const v = params.get(name);
    return v === null
      ? { ok: true as const, value: undefined }
      : allowed.includes(v)
        ? { ok: true as const, value: v }
        : { ok: false as const, value: undefined };
  };
  const lapsed = one('lapsed', ['true', 'false']);
  if (!lapsed.ok) return bad('lapsed', 'true or false');
  const support = one('support', ['granted', 'none']);
  if (!support.ok) return bad('support', 'granted or none');
  const includeTotal = one('include_total', ['true', 'false']);
  if (!includeTotal.ok) return bad('include_total', 'true or false');
  const sortRaw = params.get('sort') ?? '-created_at';
  const sortKey = sortRaw.replace(/^-/, '');
  if (!(LIST_SORTS as readonly string[]).includes(sortKey)) {
    return bad('sort', `one of ${LIST_SORTS.join(', ')}, - for descending`);
  }
  const days: Record<'created_from' | 'created_to', string | undefined> = {
    created_from: undefined,
    created_to: undefined,
  };
  for (const name of ['created_from', 'created_to'] as const) {
    const v = params.get(name);
    if (v === null) continue;
    if (!ISO_DAY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
      return bad(name, 'a date YYYY-MM-DD');
    }
    days[name] = v;
  }
  if (days.created_from && days.created_to && days.created_from > days.created_to) {
    return bad('created_to', 'must not be before created_from');
  }
  // [ORG-INTL] ED-86: the organisation's country and the paying country (`none`: not entered)
  const countries: Record<'country' | 'paying_country', string[] | undefined> = {
    country: undefined,
    paying_country: undefined,
  };
  for (const name of ['country', 'paying_country'] as const) {
    const raw = params.getAll(name);
    if (raw.length === 0) continue;
    const values = raw
      .join(',')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    if (
      values.length === 0 ||
      values.some((v) => !(isCountryCode(v) || (name === 'paying_country' && v === 'none')))
    ) {
      return bad(name, 'ISO 3166-1 alpha-2 country codes in capitals');
    }
    countries[name] = values;
  }
  const limit = Number(params.get('limit') ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) return bad('limit', '1 to 200');
  const q = params.get('q')?.trim().toLowerCase();
  if (q !== undefined && (q.length === 0 || q.length > 200)) return bad('q', '1 to 200 characters');

  const binding = JSON.stringify([
    q ?? null,
    lists,
    lapsed.value ?? null,
    support.value ?? null,
    days,
    countries,
    sortRaw,
  ]);
  let offset = 0;
  const cursor = params.get('cursor');
  if (cursor) {
    try {
      const decoded = JSON.parse(atob(cursor)) as { o: number; b: string };
      if (decoded.b !== binding || !Number.isInteger(decoded.o) || decoded.o < 0) throw new Error();
      offset = decoded.o;
    } catch {
      return problem(400, 'invalid-cursor', 'Invalid cursor', {
        detail: 'The cursor is not valid for this list. Start again without a cursor.',
        errors: [{ pointer: 'query:cursor', message: 'invalid cursor', code: 'invalid_cursor' }],
      });
    }
  }

  const matches = (org: MockOperatorOrganisation) => {
    const plan = planOf(org.id);
    const guide = org.setup_guide?.status ?? 'open';
    const ownerState =
      org.owner_status === 'invited'
        ? 'pending'
        : org.owner_status === 'active' || org.owner_status === 'disabled'
          ? 'joined'
          : null;
    const day = org.created_at.slice(0, 10);
    return (
      (!q ||
        org.slug.includes(q) ||
        org.name.toLowerCase().includes(q) ||
        (org.owner_email ?? '').toLowerCase().includes(q)) &&
      (!lists.status || lists.status.includes(org.status)) &&
      (!lists.plan || lists.plan.includes(plan.plan_key)) &&
      (lapsed.value === undefined || effectiveOf(plan).lapsed === (lapsed.value === 'true')) &&
      (!lists.payment || lists.payment.includes(plan.payment)) &&
      (!lists.owner || (ownerState !== null && lists.owner.includes(ownerState))) &&
      (!lists.setup_guide || lists.setup_guide.includes(guide)) &&
      (support.value === undefined || supportGranted(org) === (support.value === 'granted')) &&
      (!days.created_from || day >= days.created_from) &&
      (!days.created_to || day <= days.created_to) &&
      (!countries.country || (!!org.country && countries.country.includes(org.country))) &&
      (!countries.paying_country ||
        countries.paying_country.includes(org.paying_country ?? 'none')) &&
      (!lists.usage || mockUsageMatches(org.id, lists.usage))
    );
  };
  const value = (org: MockOperatorOrganisation): string | number =>
    USAGE_SORTS.includes(sortKey)
      ? mockUsageSortValue(org.id, sortKey)
      : sortKey === 'name'
        ? org.name.toLowerCase()
        : sortKey === 'active_assets'
          ? org.active_assets
          : sortKey === 'users'
            ? org.users
            : org.created_at;
  const direction = sortRaw.startsWith('-') ? -1 : 1;
  const all = operatorState()
    .organisations.filter(matches)
    .sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      const by = x < y ? -1 : x > y ? 1 : 0;
      // the id breaks a tie, ascending both ways
      return by * direction || a.id.localeCompare(b.id);
    });
  const data = all.slice(offset, offset + limit);
  const hasMore = offset + limit < all.length;
  return HttpResponse.json({
    data: data.map((org) => ({ ...view(org), usage: mockUsageSummary(org.id) })),
    page: {
      next_cursor: hasMore ? btoa(JSON.stringify({ o: offset + limit, b: binding })) : null,
      has_more: hasMore,
      ...(includeTotal.value === 'true' ? { total: all.length } : {}),
    },
  });
}

export function audit(
  action: string,
  outcome: 'succeeded' | 'failed',
  organisation: MockOperatorOrganisation | null,
  detail: Record<string, unknown> = {},
  operator: { id: string | null; email: string | null } = {
    id: MOCK_OPERATOR_ID,
    email: MOCK_OPERATOR.email,
  },
): void {
  const event: OperatorAuditEvent = {
    id: newUuid(),
    at: new Date().toISOString(),
    operator_id: operator.id,
    operator_email: operator.email,
    action: action as OperatorAuditEvent['action'],
    outcome,
    organisation_id: organisation?.id ?? null,
    organisation_name: organisation?.name ?? null,
    ip: MOCK_OPERATOR_IP,
    user_agent: MOCK_OPERATOR_UA,
    request_id: `req-${newUuid().slice(-8)}`,
    detail,
    group: null,
  };
  mutateOperator((state) => {
    state.audit.unshift(event);
  });
}

function session() {
  return {
    operator: {
      id: MOCK_OPERATOR_ID,
      email: MOCK_OPERATOR.email,
      display_name: MOCK_OPERATOR.displayName,
      last_login_at: new Date().toISOString(),
    },
    csrf_token: operatorState().session?.csrf ?? '',
    session: {
      idle_expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      absolute_expires_at: new Date(Date.now() + 4 * 3_600_000).toISOString(),
    },
  };
}

/** 401 without an operator session; 403 `csrf-invalid` on a mutation without its token. */
const OUTCOMES = new Set(['succeeded', 'failed']);
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * The audit log filtered like `GET /v1/operator/audit-events` (organisation, operator, action, outcome, from, to,
 * support session), newest first; a `400` for a malformed filter.
 */
function filteredAudit(params: URLSearchParams): OperatorAuditEvent[] | Response {
  const organisation = params.get('organisation_id');
  const operator = params.get('operator_id');
  const session = params.get('support_session_id');
  for (const [name, value] of [
    ['organisation_id', organisation],
    ['operator_id', operator],
    ['support_session_id', session],
  ] as const) {
    if (value && !UUID.test(value)) return problem(400, 'bad-request', `${name} must be a UUID`);
  }
  const action = params.get('action');
  if (action && !/^operator\.[a-z_.]+$/.test(action)) {
    return problem(400, 'bad-request', 'Unknown action');
  }
  const outcome = params.get('outcome');
  if (outcome && !OUTCOMES.has(outcome)) return problem(400, 'bad-request', 'Unknown outcome');
  const from = params.get('from');
  const to = params.get('to');
  if ((from && !INSTANT.test(from)) || (to && !INSTANT.test(to))) {
    return problem(400, 'bad-request', 'from and to are date-times');
  }
  return operatorState().audit.filter(
    (e) =>
      (!organisation || e.organisation_id === organisation) &&
      (!operator || e.operator_id === operator) &&
      (!action || e.action === action) &&
      (!outcome || e.outcome === outcome) &&
      (!from || e.at >= new Date(from).toISOString()) &&
      (!to || e.at < new Date(to).toISOString()) &&
      (!session || (e.action.startsWith('operator.support.') && e.detail.session_id === session)),
  );
}

/** `group=support_session`: the requests of each session as one entry at its latest request (the API's grouping). */
function groupSupportRequests(events: OperatorAuditEvent[]): OperatorAuditEvent[] {
  const bySession = new Map<string, OperatorAuditEvent[]>();
  for (const e of events) {
    const session = e.detail.session_id;
    if (e.action === 'operator.support.request' && typeof session === 'string') {
      bySession.set(session, [...(bySession.get(session) ?? []), e]);
    }
  }
  const out: OperatorAuditEvent[] = [];
  for (const e of events) {
    const session = e.detail.session_id;
    if (e.action !== 'operator.support.request' || typeof session !== 'string') {
      out.push(e);
      continue;
    }
    const members = bySession.get(session)!;
    if (members[0] !== e) continue; // newest first: the first member stands for the session
    out.push({
      ...e,
      group: {
        kind: 'support_session',
        session_id: session,
        count: members.length,
        failed: members.filter((m) => m.outcome === 'failed').length,
        first_at: members[members.length - 1]!.at,
        last_at: e.at,
      },
    });
  }
  return out;
}

export function guard(request: Request, mutation = false): Response | null {
  const current = operatorState().session;
  if (!current) return problem(401, 'unauthorized', 'Authentication required');
  if (mutation && request.headers.get('x-csrf-token') !== current.csrf) {
    return problem(403, 'csrf-invalid', 'CSRF token missing or invalid');
  }
  return null;
}

function findOrganisation(id: string): MockOperatorOrganisation | undefined {
  return operatorState().organisations.find((o) => o.id === id);
}

const notFound = () => problem(404, 'not-found', 'Organisation not found.');

function statusChange(to: 'suspended' | 'active') {
  return async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const id = String(params.id);
    if (!UUID.test(id)) return validation([{ pointer: '/id', message: 'Invalid UUID' }]);
    const org = findOrganisation(id);
    if (!org) return notFound();
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const unknown = Object.keys(body).filter((k) => k !== 'reason');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : undefined;
    if (unknown.length > 0 || (body.reason !== undefined && typeof body.reason !== 'string')) {
      return validation([{ pointer: `/${unknown[0] ?? 'reason'}`, message: 'Invalid input' }]);
    }
    if (reason && reason.length > 500) {
      return validation([{ pointer: '/reason', message: 'Too big: at most 500 characters' }]);
    }
    const action =
      to === 'suspended' ? 'operator.organisation.suspend' : 'operator.organisation.reactivate';
    const detail = reason ? { reason } : {};
    const from = to === 'suspended' ? 'active' : 'suspended';
    if (org.status !== from || (to === 'active' && org.cancellation)) {
      audit(action, 'failed', org, { ...detail, error: 'conflict' });
      return problem(409, 'conflict', 'Conflict', {
        detail:
          to === 'suspended'
            ? 'The organisation is not active.'
            : org.cancellation
              ? 'The organisation is cancelled: use Undo cancel to bring it back.'
              : 'The organisation is not suspended.',
      });
    }
    const updated = mutateOperator((state) => {
      const target = state.organisations.find((o) => o.id === id)!;
      target.status = to;
      return target;
    });
    audit(action, 'succeeded', updated, detail);
    return HttpResponse.json(view(updated));
  };
}

/**
 * ED-110: the sales demo reset. As the API: the POST queues it (`202`, running); here the scheduler "finishes" at the
 * second status read after it.
 */
function requestDemoReset({
  request,
  params,
}: {
  request: Request;
  params: Record<string, unknown>;
}) {
  const denied = guard(request, true);
  if (denied) return denied;
  const org = findOrganisation(String(params.id));
  if (!org) return notFound();
  const action = 'operator.organisation.demo_reset_requested';
  const refusal =
    org.demo !== 'sales_demo'
      ? `${org.slug} is not the sales demo organisation: nothing was reset.`
      : operatorState().demoReset?.finished_at === null
        ? 'A reset of this organisation is already running.'
        : null;
  if (refusal) {
    audit(action, 'failed', org);
    return problem(409, 'conflict', 'Conflict', { detail: refusal });
  }
  mutateOperator((state) => {
    state.demoReset = { requested_at: new Date().toISOString(), finished_at: null, reads: 0 };
  });
  audit(action, 'succeeded', org);
  return HttpResponse.json(demoResetView(org), { status: 202 });
}

function demoResetStatus({
  request,
  params,
}: {
  request: Request;
  params: Record<string, unknown>;
}) {
  const denied = guard(request);
  if (denied) return denied;
  const org = findOrganisation(String(params.id));
  if (!org) return notFound();
  const current = org.demo === 'sales_demo' ? operatorState().demoReset : undefined;
  if (current && current.finished_at === null) {
    const reads = current.reads + 1;
    mutateOperator((state) => {
      state.demoReset!.reads = reads;
      if (reads >= 2) state.demoReset!.finished_at = new Date().toISOString();
    });
    if (reads >= 2) audit('operator.organisation.demo_reset', 'succeeded', org);
  }
  return HttpResponse.json(demoResetView(org));
}

function demoResetView(org: MockOperatorOrganisation): components['schemas']['OperatorDemoReset'] {
  const current = org.demo === 'sales_demo' ? operatorState().demoReset : undefined;
  const done = Boolean(current?.finished_at);
  return {
    state: !current ? 'none' : done ? 'succeeded' : 'running',
    requested_at: current?.requested_at ?? null,
    finished_at: current?.finished_at ?? null,
    written: done
      ? { records: 1240, assets: 210, people: 180, locations: 24, loans: 786, licences: 40 }
      : null,
    reason: null,
  };
}

/** M6-TOPS-02 (ED-94): the body of a lifecycle change, or the `422` / `400` it answers. */
async function lifecycleBody(
  request: Request,
  allowed: string[],
): Promise<Record<string, unknown> | Response> {
  const body = await readBody(request);
  if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
  const unknown = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unknown.length > 0)
    return validation([{ pointer: `/${unknown[0]}`, message: 'Invalid input' }]);
  if (body.reason !== undefined) {
    if (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.trim().length > 500) {
      return validation([{ pointer: '/reason', message: 'Invalid input' }]);
    }
    body.reason = body.reason.trim();
  }
  return body;
}

/** Cancel organisation... (ED-94): suspended, purged after the window (default 30 days). */
async function cancelOrganisation({
  request,
  params,
}: {
  request: Request;
  params: Record<string, unknown>;
}) {
  const denied = guard(request, true);
  if (denied) return denied;
  const org = findOrganisation(String(params.id));
  if (!org) return notFound();
  const body = await lifecycleBody(request, ['reason', 'retention_days']);
  if (body instanceof Response) return body;
  if (typeof body.reason !== 'string') {
    return validation([{ pointer: '/reason', message: 'Required' }]);
  }
  const days = body.retention_days ?? 30;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 30 || days > 365) {
    return validation([{ pointer: '/retention_days', message: 'Between 30 and 365' }]);
  }
  const action = 'operator.organisation.cancel';
  if (org.cancellation || org.status === 'pending_deletion') {
    audit(action, 'failed', org, { reason: body.reason, error: 'conflict' });
    return problem(409, 'conflict', 'Conflict', {
      detail: org.cancellation
        ? 'The organisation is already cancelled.'
        : 'The organisation is being deleted.',
    });
  }
  const now = new Date();
  const updated = mutateOperator((state) => {
    const target = state.organisations.find((o) => o.id === org.id)!;
    target.status = 'suspended';
    target.cancellation = {
      cancelled_at: now.toISOString(),
      purge_after: new Date(now.getTime() + days * 86_400_000).toISOString(),
      reason: body.reason as string,
      purge_notice_sent_at: null,
    };
    return target;
  });
  audit(action, 'succeeded', updated, { reason: body.reason, retention_days: days });
  return HttpResponse.json(view(updated));
}

/** Undo cancel... (ED-94): back to active (the mock does not remember an earlier suspension). */
async function undoCancel({
  request,
  params,
}: {
  request: Request;
  params: Record<string, unknown>;
}) {
  const denied = guard(request, true);
  if (denied) return denied;
  const org = findOrganisation(String(params.id));
  if (!org) return notFound();
  const body = await lifecycleBody(request, ['reason']);
  if (body instanceof Response) return body;
  const action = 'operator.organisation.cancel_undone';
  if (!org.cancellation || org.status === 'pending_deletion') {
    audit(action, 'failed', org, { error: 'conflict' });
    return problem(409, 'conflict', 'Conflict', {
      detail: org.cancellation
        ? 'The organisation is already being deleted.'
        : 'The organisation is not cancelled.',
    });
  }
  const updated = mutateOperator((state) => {
    const target = state.organisations.find((o) => o.id === org.id)!;
    target.status = 'active';
    target.cancellation = null;
    return target;
  });
  audit(action, 'succeeded', updated, body.reason ? { reason: body.reason } : {});
  return HttpResponse.json(view(updated));
}

/** Legal hold... / Lift legal hold... (ED-94). */
async function legalHold({
  request,
  params,
}: {
  request: Request;
  params: Record<string, unknown>;
}) {
  const denied = guard(request, true);
  if (denied) return denied;
  const org = findOrganisation(String(params.id));
  if (!org) return notFound();
  const body = await lifecycleBody(request, ['hold', 'reason']);
  if (body instanceof Response) return body;
  if (typeof body.hold !== 'boolean') {
    return validation([{ pointer: '/hold', message: 'Required' }]);
  }
  if (body.hold && typeof body.reason !== 'string') {
    return validation([{ pointer: '/reason', message: 'A reason is required for a legal hold.' }]);
  }
  const action = 'operator.organisation.legal_hold';
  if (org.status === 'pending_deletion') {
    audit(action, 'failed', org, { error: 'conflict' });
    return problem(409, 'conflict', 'Conflict', { detail: 'The organisation is being deleted.' });
  }
  const hold = body.hold;
  const updated = mutateOperator((state) => {
    const target = state.organisations.find((o) => o.id === org.id)!;
    target.legal_hold = hold
      ? { reason: (body.reason as string | undefined) ?? null, since: new Date().toISOString() }
      : null;
    return target;
  });
  audit(action, 'succeeded', updated, { hold, ...(body.reason ? { reason: body.reason } : {}) });
  return HttpResponse.json(view(updated));
}

export const operatorHandlers: HttpHandler[] = [
  http.post('/v1/operator/auth/login', async ({ request }) => {
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const errors: FieldError[] = [];
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (!EMAIL.test(email)) errors.push({ pointer: '/email', message: 'Invalid email address' });
    if (typeof body.password !== 'string' || !body.password) {
      errors.push({ pointer: '/password', message: 'Required' });
    }
    if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) {
      errors.push({ pointer: '/code', message: 'a 6-digit code' });
    }
    if (errors.length > 0) return validation(errors);
    if (email.toLowerCase() === MOCK_OPERATOR.lockedEmail) {
      audit('operator.login', 'failed', null, { error: 'account-locked' }, { id: null, email });
      return problem(429, 'account-locked', 'Too many sign-in attempts', {
        headers: { 'retry-after': '90' },
      });
    }
    const valid =
      email.toLowerCase() === MOCK_OPERATOR.email &&
      body.password === MOCK_OPERATOR.password &&
      body.code === MOCK_OPERATOR.code;
    if (!valid) {
      const known = email.toLowerCase() === MOCK_OPERATOR.email;
      audit(
        'operator.login',
        'failed',
        null,
        { error: 'invalid-credentials' },
        { id: known ? MOCK_OPERATOR_ID : null, email },
      );
      return problem(401, 'invalid-credentials', 'Invalid credentials');
    }
    mutateOperator((state) => {
      state.session = {
        id: newUuid(),
        csrf: `op-csrf-${Math.random().toString(16).slice(2, 10)}`,
        createdAt: new Date().toISOString(),
      };
    });
    audit('operator.login', 'succeeded', null);
    return HttpResponse.json(session());
  }),

  http.post('/v1/operator/auth/logout', ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    audit('operator.logout', 'succeeded', null);
    mutateOperator((state) => {
      delete state.session;
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('/v1/operator/auth/me', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json(session());
  }),

  http.get('/v1/operator/organisations', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return listOrganisations(new URL(request.url).searchParams);
  }),

  http.post('/v1/operator/organisations', async ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const allowed = [
      'name',
      'owner_email',
      'owner_name',
      'slug',
      'base_currency',
      'time_zone',
      'country',
    ];
    const errors: FieldError[] = Object.keys(body)
      .filter((k) => !allowed.includes(k))
      .map((k) => ({ pointer: `/${k}`, message: 'Unrecognized key', code: 'unrecognized_keys' }));
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 200) {
      errors.push({ pointer: '/name', message: 'Enter 1-200 characters', code: 'too_small' });
    }
    const ownerEmail = typeof body.owner_email === 'string' ? body.owner_email.trim() : '';
    if (!EMAIL.test(ownerEmail)) {
      errors.push({
        pointer: '/owner_email',
        message: 'Invalid email address',
        code: 'invalid_format',
      });
    }
    const ownerName = typeof body.owner_name === 'string' ? body.owner_name.trim() : undefined;
    if (body.owner_name !== undefined && (!ownerName || ownerName.length > 200)) {
      errors.push({ pointer: '/owner_name', message: 'Enter 1-200 characters' });
    }
    if (body.slug !== undefined && (typeof body.slug !== 'string' || !SLUG.test(body.slug))) {
      errors.push({
        pointer: '/slug',
        message: '3-40 characters of a-z, 0-9 and -',
        code: 'invalid_format',
      });
    }
    if (
      body.base_currency !== undefined &&
      (typeof body.base_currency !== 'string' || !/^[A-Z]{3}$/.test(body.base_currency))
    ) {
      errors.push({ pointer: '/base_currency', message: 'A three-letter ISO code' });
    }
    if (
      body.country !== undefined &&
      !(typeof body.country === 'string' && isCountryCode(body.country))
    ) {
      errors.push({ pointer: '/country', message: 'not an ISO 3166-1 alpha-2 country code' });
    }
    if (errors.length > 0) return validation(errors);

    const slug = typeof body.slug === 'string' ? body.slug : slugify(name);
    const detail = { name, slug, owner_email: ownerEmail.toLowerCase() };
    if (!SLUG.test(slug)) {
      audit('operator.organisation.create', 'failed', null, { ...detail, error: 'validation' });
      return problem(422, 'validation', 'Validation failed', {
        detail: 'No valid slug can be derived from this name.',
        errors: [
          {
            pointer: '/slug',
            message: 'Choose a slug: 3-40 characters of a-z, 0-9 and -.',
            code: 'pattern',
          },
        ],
      });
    }
    if (operatorState().organisations.some((o) => o.slug === slug)) {
      audit('operator.organisation.create', 'failed', null, { ...detail, error: 'conflict' });
      return problem(409, 'conflict', 'Conflict', {
        detail: `An organisation with the slug "${slug}" already exists.`,
      });
    }
    const created: MockOperatorOrganisation = {
      id: newUuid(),
      name,
      slug,
      status: 'active',
      active_assets: 0,
      users: 1,
      owner_email: ownerEmail.toLowerCase(),
      owner_status: 'invited',
      // ED-86: the country (else India) and its currency unless one is given
      base_currency:
        typeof body.base_currency === 'string'
          ? body.base_currency
          : defaultCurrency(initialCountry(typeof body.country === 'string' ? body.country : null)),
      country: initialCountry(typeof body.country === 'string' ? body.country : null),
      paying_country: null,
      created_at: new Date().toISOString(),
    };
    mutateOperator((state) => {
      state.organisations.push(created);
    });
    audit('operator.organisation.create', 'succeeded', created, detail);
    return HttpResponse.json(view(created), { status: 201 });
  }),

  http.post('/v1/operator/organisations/:id/resend-invitation', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const org = findOrganisation(String(params.id));
    if (!org) return notFound();
    const action = 'operator.organisation.resend_invitation';
    const refuse = (detail: string) => {
      audit(action, 'failed', org, { error: 'conflict' });
      return problem(409, 'conflict', 'Conflict', { detail });
    };
    if (org.status !== 'active')
      return refuse('The organisation is not active; reactivate it first.');
    if (!org.owner_email) return refuse('The organisation has no owner to invite.');
    if (org.owner_status !== 'invited') {
      return refuse('The owner has already accepted the invitation.');
    }
    audit(action, 'succeeded', org, { owner_email: org.owner_email });
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/operator/organisations/:id/suspend', statusChange('suspended')),
  http.post('/v1/operator/organisations/:id/reactivate', statusChange('active')),
  // M6-TOPS-02 (ED-94)
  http.post('/v1/operator/organisations/:id/cancel', cancelOrganisation),
  http.post('/v1/operator/organisations/:id/undo-cancel', undoCancel),
  http.put('/v1/operator/organisations/:id/legal-hold', legalHold),
  // ED-110
  http.post('/v1/operator/organisations/:id/demo-reset', requestDemoReset),
  http.get('/v1/operator/organisations/:id/demo-reset', demoResetStatus),

  http.get('/v1/operator/audit-events', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const limit = Number(params.get('limit') ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return problem(400, 'bad-request', 'limit must be 1-200');
    }
    const filtered = filteredAudit(params);
    if (filtered instanceof Response) return filtered;
    const group = params.get('group');
    if (group !== null && group !== 'support_session') {
      return problem(400, 'bad-request', 'group must be support_session');
    }
    let offset = 0;
    const cursor = params.get('cursor');
    if (cursor) {
      offset = Number(atob(cursor).replace(/^o:/, ''));
      if (!Number.isInteger(offset) || offset < 0) {
        return problem(400, 'bad-request', 'Invalid cursor');
      }
    }
    const all = group ? groupSupportRequests(filtered) : filtered;
    const data = all.slice(offset, offset + limit);
    const hasMore = offset + limit < all.length;
    return HttpResponse.json({
      data,
      page: { next_cursor: hasMore ? btoa(`o:${offset + limit}`) : null, has_more: hasMore },
    });
  }),

  // the filtered log as CSV, like the API (no grouping; secrets are never in the mock's details)
  http.get('/v1/operator/audit-events/export', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    const filtered = filteredAudit(new URL(request.url).searchParams);
    if (filtered instanceof Response) return filtered;
    const cell = (v: unknown) => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'number') return String(v);
      const text = /^[=+\-@\t\r]/.test(String(v)) ? `'${String(v)}` : String(v);
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [
      'Time (UTC),Operator,Operator id,Action,Outcome,Organisation,Organisation id,IP address,User agent,Request id,Support session,Method,Path,Status,Details',
      ...filtered.map((e) => {
        const support = e.action.startsWith('operator.support.');
        const { session_id, method, path, status, ...rest } = support ? e.detail : {};
        const details = support ? rest : e.detail;
        return [
          e.at,
          e.operator_email,
          e.operator_id,
          e.action,
          e.outcome,
          e.organisation_name,
          e.organisation_id,
          e.ip,
          e.user_agent,
          e.request_id,
          support ? session_id : null,
          method,
          path,
          status,
          Object.keys(details).length ? JSON.stringify(details) : null,
        ]
          .map(cell)
          .join(',');
      }),
    ];
    return new HttpResponse(`\uFEFF${lines.join('\r\n')}\r\n`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="operator-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }),

  http.get('/v1/operator/operators', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json({
      data: [
        {
          id: '0190a6b2-0000-7000-8000-00000000f002',
          email: 'priya@assettracker.test',
          display_name: 'Priya Support',
          last_login_at: new Date(Date.now() - 7 * 86_400_000).toISOString(),
        },
        {
          id: MOCK_OPERATOR_ID,
          email: MOCK_OPERATOR.email,
          display_name: MOCK_OPERATOR.displayName,
          last_login_at: new Date().toISOString(),
        },
      ],
    });
  }),
  http.get('/v1/operator/organisations/:id/plan', ({ request, params }) => {
    const denied = guard(request);
    if (denied) return denied;
    const id = String(params.id);
    if (!findOrganisation(id)) return notFound();
    return HttpResponse.json(planDetail(id));
  }),

  http.put('/v1/operator/organisations/:id/plan', async ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const id = String(params.id);
    const org = findOrganisation(id);
    if (!org) return notFound();
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const errors: FieldError[] = [];
    const planKey = body.plan_key as PlanKey;
    if (!(planKey in PLAN_NAMES))
      errors.push({ pointer: '/plan_key', message: 'Unknown plan', code: 'enum' });
    const payment = body.payment as MockOperatorPlan['payment'];
    if (!['card', 'invoiced', 'none'].includes(String(payment))) {
      errors.push({ pointer: '/payment', message: 'Unknown payment way', code: 'enum' });
    }
    const addons = Array.isArray(body.addons) ? (body.addons as Array<'saml'>) : [];
    if (addons.includes('saml') && planKey !== 'pro') {
      errors.push({
        pointer: '/addons',
        message: 'SAML is an add-on of Pro only.',
        code: 'not-allowed',
      });
    }
    if (payment === 'card' && planKey === 'enterprise') {
      errors.push({
        pointer: '/payment',
        message: 'Enterprise is invoiced, never paid by card.',
        code: 'not-allowed',
      });
    }
    const start = (body.contract_start as string | null | undefined) ?? null;
    const end = (body.contract_end as string | null | undefined) ?? null;
    if (start && !ISO_DAY.test(start))
      errors.push({ pointer: '/contract_start', message: 'Not a date', code: 'format' });
    if (end && !ISO_DAY.test(end))
      errors.push({ pointer: '/contract_end', message: 'Not a date', code: 'format' });
    if (start && end && end < start) {
      errors.push({
        pointer: '/contract_end',
        message: 'The end is before the start.',
        code: 'range',
      });
    }
    if (errors.length > 0) {
      audit('operator.organisation.plan_set', 'failed', org, { error: 'validation' });
      return validation(errors);
    }
    const next: MockOperatorPlan = {
      plan_key: planKey,
      payment,
      asset_limit: (body.asset_limit as number | null | undefined) ?? null,
      user_limit: (body.user_limit as number | null | undefined) ?? null,
      addons,
      contract_start: start,
      contract_end: end,
      grace_days: (body.grace_days as number | null | undefined) ?? null,
      note: (body.note as string | null | undefined) ?? null,
      storage_limit_bytes: (body.storage_limit_bytes as number | null | undefined) ?? null,
      audit_retention_months: (body.audit_retention_months as number | null | undefined) ?? null,
      signup_email: planOf(id).signup_email,
      updated_at: new Date().toISOString(),
      updated_by: MOCK_OPERATOR.email,
      // the console never changes the Razorpay subscription (ED-79)
      subscription: planOf(id).subscription ?? null,
      payments: planOf(id).payments ?? [],
    };
    const before = planOf(id);
    mutateOperator((state) => {
      state.plans = { ...(state.plans ?? {}), [id]: next };
    });
    audit('operator.organisation.plan_set', 'succeeded', org, {
      before: { plan_key: before.plan_key, payment: before.payment },
      after: { plan_key: next.plan_key, payment: next.payment },
    });
    return HttpResponse.json(planDetail(id));
  }),

  // 0.7.2: Refund... of a paid payment, as the API does it: the authenticator code again, never above what is left,
  // idempotent by `idempotency_key`, a credit note per refund, audited. A reason "provider refuses" makes the
  // provider refuse it (failed, 502); the plan is not changed.
  http.post(
    '/v1/operator/organisations/:id/payments/:paymentId/refund',
    async ({ request, params }) => {
      const denied = guard(request, true);
      if (denied) return denied;
      const id = String(params.id);
      const org = findOrganisation(id);
      if (!org) return notFound();
      const body = await readBody(request);
      if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
      const plan = planOf(id);
      const payment = (plan.payments ?? []).find((p) => p.id === String(params.paymentId));
      if (!payment)
        return problem(404, 'not-found', 'No payment with this id in this organisation.');
      const key = String(body.idempotency_key ?? '');
      const earlier = payment.refunds.find((r) => refundKeys.get(r.id) === key);
      if (earlier) return HttpResponse.json({ refund: earlier, payment, replayed: true });
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      const errors: FieldError[] = [];
      if (reason.length < 3)
        errors.push({ pointer: '/reason', message: 'Too short.', code: 'too_small' });
      if (!/^[A-Za-z0-9_-]{8,100}$/.test(key))
        errors.push({ pointer: '/idempotency_key', message: 'Invalid key.', code: 'invalid' });
      if (errors.length > 0) return validation(errors);
      if (body.code !== MOCK_OPERATOR.code) {
        audit('operator.billing.payment_refunded', 'failed', org, { reason: 'code' });
        return problem(422, 'mfa-invalid-code', 'Invalid code', {
          detail: 'The authenticator code is not right.',
        });
      }
      const left = payment.refundable_amount;
      if (left <= 0) {
        return problem(409, 'conflict', 'Conflict', {
          detail: 'This payment was already refunded in full.',
        });
      }
      const amount = typeof body.amount === 'number' ? body.amount : left;
      if (!Number.isInteger(amount) || amount < 1 || amount > left) {
        return validation([
          {
            pointer: '/amount',
            code: 'too-large',
            message: `At most ${(left / 100).toFixed(2)} ${payment.currency} of this payment can still be refunded.`,
          },
        ]);
      }
      const refused = /provider refuses/i.test(reason);
      const number = `CN/2627/${String(100 + ++creditNotes).padStart(5, '0')}`;
      const refund = {
        id: newUuid(),
        amount,
        currency: payment.currency,
        status: refused ? ('failed' as const) : ('processed' as const),
        reason,
        requested_by: MOCK_OPERATOR.email,
        created_at: new Date().toISOString(),
        processed_at: refused ? null : new Date().toISOString(),
        failure_reason: refused ? 'The provider refused the refund: test refusal.' : null,
        credit_note_number: refused ? null : number,
      };
      refundKeys.set(refund.id, key);
      const next = {
        ...payment,
        refunded_amount: payment.refunded_amount + (refused ? 0 : amount),
        refundable_amount: left - (refused ? 0 : amount),
        refunds: [...payment.refunds, refund],
      };
      mutateOperator((state) => {
        state.plans = {
          ...(state.plans ?? {}),
          [id]: {
            ...plan,
            payments: (plan.payments ?? []).map((p) => (p.id === payment.id ? next : p)),
          },
        };
      });
      if (refused) {
        audit('operator.billing.payment_refunded', 'failed', org, {
          payment_id: payment.id,
          amount,
          reason,
        });
        return problem(502, 'payment-provider-error', 'Payment provider error', {
          detail: 'The payment provider refused the refund: test refusal. Nothing was refunded.',
        });
      }
      audit('operator.billing.payment_refunded', 'succeeded', org, {
        payment_id: payment.id,
        refund_id: refund.id,
        amount,
        currency: payment.currency,
        reason,
        credit_note: number,
        full: amount === payment.amount,
      });
      return HttpResponse.json({ refund, payment: next, replayed: false });
    },
  ),

  // ED-81: paid but unfinished sign-ups
  http.get('/v1/operator/unfinished-signups', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    return HttpResponse.json(unfinishedList());
  }),

  http.post('/v1/operator/unfinished-signups/:id/resolve', ({ request, params }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const rows = unfinished();
    const row = rows.find((r) => r.id === params.id && r.cancelled_at !== null);
    if (!row) return problem(404, 'not-found', 'No swept sign-up with this id.');
    if (row.refund_status !== 'manual' || row.resolved_at !== null) {
      return problem(409, 'conflict', 'This sign-up has no refund left to do.');
    }
    const next = rows.map((r) =>
      r.id === row.id
        ? {
            ...r,
            state: 'done' as const,
            resolved_at: new Date().toISOString(),
            resolved_by: MOCK_OPERATOR.email,
          }
        : r,
    );
    mutateOperator((state) => {
      state.unfinished = next;
    });
    audit('operator.billing.unfinished_signup_resolved', 'succeeded', null, {
      subscription_id: row.subscription_id,
    });
    return HttpResponse.json(unfinishedList());
  }),

  http.get('/v1/operator/funnel', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    const days = Number(new URL(request.url).searchParams.get('days') ?? 30);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      return problem(400, 'bad-request', 'days must be 1-365');
    }
    return HttpResponse.json({
      days,
      since: new Date(Date.now() - days * 86_400_000).toISOString(),
      counts: {
        signup_started: 42,
        email_verified: 31,
        organisation_created: 27,
        checkout_completed: 3,
        first_asset: 19,
        hundred_assets: 6,
        first_label_printed: 9,
      },
      location_mismatches: { total: 2, refused: 1 },
    });
  }),
];
