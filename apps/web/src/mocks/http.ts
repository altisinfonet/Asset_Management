import { HttpResponse } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { withScope, type ScopedUser } from './scope';
import { findUser, loadState } from './state';

/**
 * Helpers shared by every mock handler: RFC 9457 problem responses, the session / CSRF /
 * permission guard and ETag helpers. Mock-only; never part of the production bundle.
 */

export function requestId(): string {
  return `mock-${Math.random().toString(16).slice(2, 10)}`;
}

export interface ProblemExtra {
  errors?: Array<{ pointer: string; message: string; code?: string }>;
  headers?: Record<string, string>;
  detail?: string;
  /** RFC 9457 extension of a 409: what still references the record (`{ assets: 3 }`). */
  usage?: Record<string, number>;
  /** Other RFC 9457 extension members of the problem (`state` and `allowed` of `import-wrong-state`, `current_digest` ...). */
  extensions?: Record<string, unknown>;
}

/** The JSON body of a problem document (also used inside bulk results). */
export function problemBody(
  status: number,
  code: string,
  title: string,
  extra: ProblemExtra = {},
  id = requestId(),
) {
  return {
    type: `https://assettracker.test/problems/${code}`,
    title,
    status,
    code,
    request_id: id,
    ...(extra.detail ? { detail: extra.detail } : {}),
    ...(extra.errors ? { errors: extra.errors } : {}),
    ...(extra.usage ? { usage: extra.usage } : {}),
    ...(extra.extensions ?? {}),
  };
}

/** `403 tenant-inactive` with the real API's detail (ED-58). */
export function tenantInactive(csrfToken?: string) {
  return problem(403, 'tenant-inactive', 'Workspace not active', {
    detail: 'This workspace is not active. Contact your administrator.',
    // `GET /v1/auth/me` only: the session's CSRF token, so sign-out still works (like the real API)
    ...(csrfToken ? { extensions: { csrf_token: csrfToken } } : {}),
  });
}

export function problem(status: number, code: string, title: string, extra: ProblemExtra = {}) {
  const id = requestId();
  return HttpResponse.json(problemBody(status, code, title, extra, id), {
    status,
    headers: {
      'content-type': 'application/problem+json',
      'x-request-id': id,
      ...extra.headers,
    },
  });
}

export type Guard = { ok: true; user: ScopedUser } | { ok: false; response: Response };

/**
 * Session check shared by authenticated endpoints: 401, CSRF on mutations, limited sessions
 * (403 `mfa-enrolment-required`, except where `allowLimited`) and, when `permission` is given,
 * a 403 `forbidden` for principals that do not hold it (the API enforces what the UI hides).
 */
export function requireSession(
  request: Request,
  options: {
    mutation?: boolean;
    allowLimited?: boolean;
    /** Sign-out only (ED-58): a suspended organisation's session can still be ended. */
    allowInactive?: boolean;
    permission?: string;
  } = {},
): Guard {
  const session = loadState().session;
  const account = session ? findUser(session.email) : undefined;
  // M2-LOC-03: the effective permissions and location scope of the account's role assignments
  const user = account ? withScope(account) : undefined;
  if (!session || !user) {
    return { ok: false, response: problem(401, 'unauthorized', 'Authentication required') };
  }
  // ED-58: a suspended organisation refuses every request of its sessions (the real API checks it first)
  if (loadState().suspended && !options.allowInactive) {
    return { ok: false, response: tenantInactive() };
  }
  if (options.mutation && request.headers.get('x-csrf-token') !== session.csrf) {
    return { ok: false, response: problem(403, 'csrf-invalid', 'CSRF token missing or invalid') };
  }
  if (session.limited && !options.allowLimited) {
    return {
      ok: false,
      response: problem(403, 'mfa-enrolment-required', 'Two-step verification is required'),
    };
  }
  if (options.permission && !hasPermission(user.permissions, options.permission)) {
    return {
      ok: false,
      response: problem(403, 'forbidden', 'You do not have permission to do this'),
    };
  }
  return { ok: true, user };
}

/** `W/"<version>"`, the weak ETag the contract describes. */
export function etagOf(version: number): string {
  return `W/"${version}"`;
}

/** Check `If-Match` against the current version: 428 when absent, 412 when stale, else null. */
export function checkIfMatch(request: Request, version: number): Response | null {
  const header = request.headers.get('if-match');
  if (!header) return problem(428, 'precondition-required', 'If-Match is required');
  if (header !== etagOf(version)) {
    return problem(412, 'precondition-failed', 'The resource changed since you loaded it');
  }
  return null;
}
