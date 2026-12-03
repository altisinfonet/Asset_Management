import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_OPERATOR } from './fixtures';
import { problem } from './http';
import {
  MOCK_OPERATOR_ID,
  MOCK_OPERATOR_IP,
  mutateOperator,
  operatorState,
  type MockOperatorOrganisation,
  type OperatorAuditEvent,
} from './operator-state';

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

function view(org: MockOperatorOrganisation) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    status: org.status,
    plan: { key: 'beta', name: 'Beta' },
    active_assets: org.active_assets,
    users: org.users,
    owner_email: org.owner_email,
    owner_status: org.owner_status,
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
  };
}

function audit(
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
    action,
    outcome,
    organisation_id: organisation?.id ?? null,
    organisation_name: organisation?.name ?? null,
    ip: MOCK_OPERATOR_IP,
    detail,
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
function guard(request: Request, mutation = false): Response | null {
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
    if (org.status !== from) {
      audit(action, 'failed', org, { ...detail, error: 'conflict' });
      return problem(409, 'conflict', 'Conflict', {
        detail:
          to === 'suspended'
            ? 'The organisation is not active.'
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
    const q = new URL(request.url).searchParams.get('q')?.trim();
    const rows = operatorState()
      .organisations.filter(
        (o) =>
          !q || o.slug.includes(q.toLowerCase()) || o.name.toLowerCase().includes(q.toLowerCase()),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return HttpResponse.json({ data: rows.map(view) });
  }),

  http.post('/v1/operator/organisations', async ({ request }) => {
    const denied = guard(request, true);
    if (denied) return denied;
    const body = await readBody(request);
    if (body === null) return problem(400, 'bad-request', 'Malformed JSON');
    const allowed = ['name', 'owner_email', 'owner_name', 'slug', 'base_currency'];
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
      base_currency: typeof body.base_currency === 'string' ? body.base_currency : 'USD',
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

  http.get('/v1/operator/audit-events', ({ request }) => {
    const denied = guard(request);
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const limit = Number(params.get('limit') ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return problem(400, 'bad-request', 'limit must be 1-200');
    }
    const organisation = params.get('organisation_id');
    if (organisation && !UUID.test(organisation)) {
      return problem(400, 'bad-request', 'organisation_id must be a UUID');
    }
    let offset = 0;
    const cursor = params.get('cursor');
    if (cursor) {
      offset = Number(atob(cursor).replace(/^o:/, ''));
      if (!Number.isInteger(offset) || offset < 0) {
        return problem(400, 'bad-request', 'Invalid cursor');
      }
    }
    const all = operatorState().audit.filter(
      (e) => !organisation || e.organisation_id === organisation,
    );
    const data = all.slice(offset, offset + limit);
    const hasMore = offset + limit < all.length;
    return HttpResponse.json({
      data,
      page: { next_cursor: hasMore ? btoa(`o:${offset + limit}`) : null, has_more: hasMore },
    });
  }),
];
