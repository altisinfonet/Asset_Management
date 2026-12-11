import { http, HttpResponse, type HttpHandler } from 'msw';
import type { Me } from '@/lib/auth/types';
import { MOCK_OPERATOR } from './fixtures';
import { problem, requireSession } from './http';
import { extraSupportGrants, operatorState } from './operator-state';
import {
  SUPPORT_GRANTOR,
  SUPPORT_OPERATOR,
  SUPPORT_ORGANISATION,
  SUPPORT_PERMISSIONS,
  SUPPORT_SESSION_MINUTES,
  activeGrant,
  currentSupport,
  grantStatus,
  mutateSupport,
  recordActivity,
  supportId,
  supportState,
  type MockSupportGrant,
  type MockSupportSession,
} from './support-state';
import { loadState, updateState } from './state';

/**
 * Mock of the support console (M6-TOPS-04, ED-82): Settings > Support access (grant, revoke, the
 * sessions and their activity), the operator console's grants, Start support session, the sessions list
 * and End, and support mode itself: while this browser is in a support session every tenant request goes
 * through {@link supportGuard} first (recorded as activity; the deny-list answers `403 support-not-allowed`,
 * a write of a read-only session `403 support-read-only`), `GET /v1/auth/me` answers the support principal
 * ({@link supportMe}) and sign-out ends the session ({@link endCurrentSupport}). Mock-only.
 */

const DURATION_MS = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Paths a support session never reaches, whatever the method or level (personal settings, the deny-list). */
const NEVER: readonly RegExp[] = [
  /^\/v1\/auth\/(?!me$|logout$)/,
  /^\/v1\/notifications/,
  /^\/v1\/notification-preferences/,
  /^\/v1\/saved-views/,
  // ED-83: Contact support is a self-service route (a person's own message)
  /^\/v1\/support\//,
  /^\/v1\/settings\/(support-access|organisation|audit-log)/,
  /^\/v1\/audit-log/,
  /^\/v1\/api-keys/,
  /^\/v1\/webhooks/,
  /^\/v1\/integrations/,
  /^\/v1\/data-exports/,
  /^\/v1\/exports/,
  /^\/v1\/onboarding/,
  /^\/v1\/plan\//,
  /^\/v1\/licenses\/[^/]+\/reveal-key$/,
  /^\/v1\/people\/[^/]+\/link-user$/,
];
/** Writes the deny-list refuses (users and roles: `user:manage`). */
const NEVER_WRITE: readonly RegExp[] = [/^\/v1\/users/];

/** The support session's answer for a path and method, or null to let the request through. */
export function supportRefusal(
  method: string,
  path: string,
  level: 'read_only' | 'allow_changes',
): 'support-read-only' | 'support-not-allowed' | null {
  const write = !SAFE.has(method);
  if (write && level === 'read_only') return 'support-read-only';
  if (NEVER.some((re) => re.test(path))) return 'support-not-allowed';
  if (write && NEVER_WRITE.some((re) => re.test(path))) return 'support-not-allowed';
  return null;
}

/** `GET /v1/auth/me` of a support session: the operator, acting for the Administrator who granted access. */
export function supportMe(base: Me): Me | null {
  const current = currentSupport();
  if (!current) return null;
  return {
    ...base,
    user: {
      ...base.user,
      display_name: `${SUPPORT_OPERATOR.name} (support)`,
      email: SUPPORT_OPERATOR.email,
    },
    tenant: { ...base.tenant, name: SUPPORT_ORGANISATION.name },
    permissions: [...SUPPORT_PERMISSIONS],
    location_scope: null,
    auth: {
      method: 'support',
      mfa_verified: true,
      api_key_id: null,
      scopes: [...SUPPORT_PERMISSIONS],
    },
    mfa_enrolment_required: false,
    session: { idle_expires_at: current.expiresAt, absolute_expires_at: current.expiresAt },
    support: {
      session_id: current.sessionId,
      operator_name: SUPPORT_OPERATOR.name,
      operator_email: SUPPORT_OPERATOR.email,
      organisation_name: SUPPORT_ORGANISATION.name,
      level: current.level,
      reason: current.reason,
      expires_at: current.expiresAt,
    },
  };
}

/** Ends the support session of this browser (if any) and gives back the tenant session it shadowed. */
export function endCurrentSupport(reason: MockSupportSession['end_reason'] = 'ended'): boolean {
  const state = supportState();
  const current = state.current;
  if (!current) return false;
  endSession(current.sessionId, reason);
  mutateSupport((s) => {
    delete s.current;
  });
  updateState((tenant) => {
    if (current.previous) tenant.session = current.previous;
    else delete tenant.session;
  });
  return true;
}

function endSession(id: string, reason: MockSupportSession['end_reason']): void {
  const ended = mutateSupport((state) => {
    const session = state.sessions.find((s) => s.id === id);
    if (!session || session.ended_at) return false;
    session.ended_at = new Date().toISOString();
    session.end_reason = reason;
    session.status = 'ended';
    return true;
  });
  if (ended) recordActivity(id, { action: 'support.session.ended' });
}

function sessionView(session: MockSupportSession): MockSupportSession {
  if (session.status === 'active' && new Date(session.expires_at).getTime() <= Date.now()) {
    return { ...session, status: 'expired', end_reason: 'expired', ended_at: session.expires_at };
  }
  return session;
}

function grantView(grant: MockSupportGrant): MockSupportGrant {
  const status = grantStatus(grant);
  return status === grant.status
    ? grant
    : { ...grant, status, end_reason: 'expired', ended_at: grant.expires_at };
}

/** Every tenant request of a support session goes through here first. */
const supportGuard = http.all('/v1/*', ({ request }) => {
  const state = supportState();
  if (!state.current) return undefined;
  const path = new URL(request.url).pathname;
  if (path.startsWith('/v1/operator/')) return undefined;
  const method = request.method.toUpperCase();
  const current = currentSupport();
  if (!current) {
    // the session ended (its time, a revocation): only sign-out still works, which clears it
    if (path === '/v1/auth/logout' && method === 'POST') {
      endCurrentSupport('expired');
      return new HttpResponse(null, { status: 204 });
    }
    return problem(401, 'support-session-ended', 'Support session ended', {
      detail: 'The support session ended.',
    });
  }
  if (path === '/v1/auth/me' || path === '/v1/auth/logout') return undefined;
  const refusal = supportRefusal(method, path, current.level);
  recordActivity(current.sessionId, {
    action: 'support.request',
    method,
    path,
    status: refusal ? 403 : 200,
    refused: refusal,
  });
  if (refusal === 'support-read-only') {
    return problem(403, refusal, 'Support session is read-only', {
      detail: 'This support session has read-only access: nothing was changed.',
    });
  }
  if (refusal === 'support-not-allowed') {
    return problem(403, refusal, 'Not allowed in a support session', {
      detail: 'A support session may never do this.',
    });
  }
  return undefined;
});

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The operator console's own session check (the operator mock's cookie). */
function operatorGuard(request: Request, mutation = false): Response | null {
  const session = operatorState().session;
  if (!session) return problem(401, 'unauthorized', 'Authentication required');
  if (mutation && request.headers.get('x-csrf-token') !== session.csrf) {
    return problem(403, 'csrf-invalid', 'CSRF token missing or invalid');
  }
  return null;
}

function operatorSessionView(session: MockSupportSession, grant: MockSupportGrant | undefined) {
  const view = sessionView(session);
  return {
    id: view.id,
    organisation_id: SUPPORT_ORGANISATION.id,
    organisation_name: SUPPORT_ORGANISATION.name,
    operator_email: SUPPORT_OPERATOR.email,
    operator_name: view.operator_name,
    level: view.level,
    reason: view.reason,
    started_at: view.started_at,
    expires_at: view.expires_at,
    ended_at: view.ended_at,
    end_reason: view.end_reason,
    grant_expires_at: grant?.expires_at ?? view.expires_at,
    status: view.status,
  };
}

export const supportHandlers: HttpHandler[] = [
  supportGuard,

  // ---- Settings > Support access (organisation:manage)
  http.get('/v1/settings/support-access', ({ request }) => {
    const guard = requireSession(request, { permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const state = supportState();
    const active = activeGrant(state);
    return HttpResponse.json({
      active: active ? grantView(active) : null,
      grants: state.grants.slice(0, 20).map(grantView),
      sessions: state.sessions.slice(0, 50).map(sessionView),
      session_minutes: SUPPORT_SESSION_MINUTES,
    });
  }),

  http.post('/v1/settings/support-access', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const body = (await readJson(request)) ?? {};
    const duration = body.duration ?? '24h';
    const level = body.level ?? 'read_only';
    const note = typeof body.note === 'string' ? body.note.trim() : undefined;
    const unknown = Object.keys(body).filter((k) => !['duration', 'level', 'note'].includes(k));
    if (
      unknown.length > 0 ||
      !(duration === '1h' || duration === '24h' || duration === '7d') ||
      !(level === 'read_only' || level === 'allow_changes')
    ) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: `/${unknown[0] ?? 'duration'}`, message: 'Invalid input' }],
      });
    }
    if (note && note.length > 500) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/note', message: 'Too big: at most 500 characters' }],
      });
    }
    const now = new Date();
    const grant: MockSupportGrant = {
      id: supportId(),
      level,
      duration,
      note: note || null,
      granted_by: { id: SUPPORT_GRANTOR.id, display_name: guard.user.display_name },
      granted_at: now.toISOString(),
      expires_at: new Date(now.getTime() + DURATION_MS[duration]).toISOString(),
      ended_at: null,
      end_reason: null,
      ended_by: null,
      status: 'active',
    };
    const replaced = mutateSupport((state) => {
      const old = activeGrant(state);
      if (old) {
        old.status = 'replaced';
        old.end_reason = 'replaced';
        old.ended_at = now.toISOString();
        old.ended_by = { id: guard.user.id, display_name: guard.user.display_name };
      }
      state.grants.unshift(grant);
      return old;
    });
    if (replaced) {
      for (const s of supportState().sessions.filter((x) => x.grant_id === replaced.id)) {
        endSession(s.id, 'grant_replaced');
      }
    }
    return HttpResponse.json(grant, { status: 201 });
  }),

  http.delete('/v1/settings/support-access', ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const revoked = mutateSupport((state) => {
      const grant = activeGrant(state);
      if (!grant) return null;
      grant.status = 'revoked';
      grant.end_reason = 'revoked';
      grant.ended_at = new Date().toISOString();
      grant.ended_by = { id: guard.user.id, display_name: guard.user.display_name };
      return grant;
    });
    if (!revoked) return problem(404, 'not-found', 'No grant is in force.');
    for (const s of supportState().sessions.filter((x) => x.grant_id === revoked.id)) {
      endSession(s.id, 'grant_revoked');
    }
    return new HttpResponse(null, { status: 204 });
  }),

  http.get('/v1/settings/support-access/sessions/:id/activity', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const id = String(params.id);
    if (!supportState().sessions.some((s) => s.id === id)) {
      return problem(404, 'not-found', 'Not found');
    }
    const url = new URL(request.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
    const offset = Number(url.searchParams.get('cursor') ?? 0) || 0;
    const all = supportState().activity[id] ?? [];
    const data = all.slice(offset, offset + limit);
    const more = offset + limit < all.length;
    return HttpResponse.json({
      data,
      page: { next_cursor: more ? String(offset + limit) : null, has_more: more },
    });
  }),

  // ---- the operator console
  http.get('/v1/operator/support-grants', ({ request }) => {
    const denied = operatorGuard(request);
    if (denied) return denied;
    const grant = activeGrant();
    return HttpResponse.json({
      data: [
        ...(grant
          ? [
              {
                organisation_id: SUPPORT_ORGANISATION.id,
                grant_id: grant.id,
                level: grant.level,
                granted_at: grant.granted_at,
                expires_at: grant.expires_at,
                note: grant.note,
              },
            ]
          : []),
        // 0.6.7: the seed's grants of other organisations (operator side only)
        ...extraSupportGrants(),
      ],
    });
  }),

  http.post('/v1/operator/organisations/:id/support-sessions', async ({ request, params }) => {
    const denied = operatorGuard(request, true);
    if (denied) return denied;
    const id = String(params.id);
    if (!UUID.test(id)) return problem(404, 'not-found', 'Organisation not found.');
    const body = await readJson(request);
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    const code = typeof body?.code === 'string' ? body.code : '';
    if (!reason || reason.length > 500 || !/^\d{6}$/.test(code)) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: !reason ? '/reason' : '/code', message: 'Invalid input' }],
      });
    }
    if (code !== MOCK_OPERATOR.code) {
      return problem(422, 'mfa-invalid-code', 'Invalid code', {
        detail: 'The authenticator code is wrong or was already used.',
      });
    }
    const grant = id === SUPPORT_ORGANISATION.id ? activeGrant() : null;
    if (!grant) {
      return problem(403, 'support-access-not-granted', 'Support access not granted', {
        detail: 'The organisation has no support access grant in force.',
      });
    }
    const now = Date.now();
    const expiresAt = new Date(
      Math.min(now + SUPPORT_SESSION_MINUTES * 60_000, new Date(grant.expires_at).getTime()),
    ).toISOString();
    const session: MockSupportSession = {
      id: supportId(),
      grant_id: grant.id,
      operator_name: SUPPORT_OPERATOR.name,
      level: grant.level,
      reason,
      started_at: new Date(now).toISOString(),
      expires_at: expiresAt,
      ended_at: null,
      end_reason: null,
      status: 'active',
    };
    // a support session already open in this browser ends first (one support cookie per browser)
    endCurrentSupport('ended');
    const previous = loadState().session;
    mutateSupport((state) => {
      state.sessions.unshift(session);
      state.current = {
        sessionId: session.id,
        level: grant.level,
        reason,
        expiresAt,
        ...(previous && previous.id !== 'sess-support' ? { previous } : {}),
      };
    });
    recordActivity(session.id, { action: 'support.session.started' });
    // what the support cookie does on the real API: the tenant routes now act for the Administrator
    updateState((state) => {
      state.session = {
        id: 'sess-support',
        email: SUPPORT_GRANTOR.email,
        csrf: `csrf-support-${session.id.slice(-6)}`,
        mfaVerified: true,
        limited: false,
        createdAt: new Date(now).toISOString(),
      };
    });
    return HttpResponse.json(operatorSessionView(session, grant), { status: 201 });
  }),

  http.get('/v1/operator/support-sessions', ({ request }) => {
    const denied = operatorGuard(request);
    if (denied) return denied;
    const state = supportState();
    return HttpResponse.json({
      data: state.sessions.slice(0, 50).map((s) =>
        operatorSessionView(
          s,
          state.grants.find((g) => g.id === s.grant_id),
        ),
      ),
    });
  }),

  http.post('/v1/operator/support-sessions/:id/end', ({ request, params }) => {
    const denied = operatorGuard(request, true);
    if (denied) return denied;
    const id = String(params.id);
    const state = supportState();
    if (!state.sessions.some((s) => s.id === id)) return problem(404, 'not-found', 'Not found');
    if (state.current?.sessionId === id) endCurrentSupport('ended');
    else endSession(id, 'ended');
    return new HttpResponse(null, { status: 204 });
  }),
];
