import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { problem } from '../platform/index.js';
import type { GrantedRole } from './policy.service.js';

/** Everything the guard established about the caller; set on `request.auth` next to `request.principal`. */
export interface AuthContext {
  /**
   * `session`: browser cookie; `mobile`: the Expo app's bearer access token (M3-AUTH-01, ED-44); `api_key`;
   * `support`: a support session of the Asset Tracker team (M6-TOPS-04, ED-82), see {@link SupportPrincipal}.
   */
  method: 'session' | 'mobile' | 'api_key' | 'support';
  tenantId: string;
  /** The tenant's slug (identity.tenant_directory), set by authentication; absent in job contexts. */
  tenantSlug?: string;
  /** The user (also for an API key: the user that created it). */
  userId: string;
  /** user id for sessions, api key id for keys: the idempotency scope and `app.actor_id`. */
  principalId: string;
  sessionId: string | null;
  apiKeyId: string | null;
  apiKeyScopes: readonly string[] | null;
  /** The raw cookie token of the current browser session (never logged, never returned); null for mobile and keys. */
  sessionToken: string | null;
  user: {
    id: string;
    email: string;
    displayName: string;
    status: string;
    locale: string | null;
    timezone: string | null;
    mfaEnabled: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    version: number;
  };
  grants: readonly GrantedRole[];
  /**
   * M2-LOC-03 (ED-26): root ids of the location subtrees THIS request is limited to (null = not
   * limited), set by the auth guard for the route's permission. Absent before the guard ran.
   */
  locationScope?: readonly string[] | null;
  /** Effective permissions (role union; for keys, the key scopes the creator still holds). */
  permissions: readonly string[];
  mfaVerified: boolean;
  /** The tenant requires MFA for this user and they have not enrolled: the session is limited. */
  mfaEnrolmentRequired: boolean;
  /**
   * ED-58 (B.60): the organisation is suspended. Only set on the routes marked `@AllowInactiveTenant()` (sign-out,
   * and `/auth/me`, which answers `403 tenant-inactive` with the CSRF token so the web can still sign out).
   */
  tenantInactive?: boolean;
  session: { idleExpiresAt: Date; absoluteExpiresAt: Date } | null;
  csrfToken: string | null;
  /** Only for `method: 'support'` (ED-82). */
  support?: SupportPrincipal;
}

/**
 * A support session (M6-TOPS-04, ED-82): its own principal (`principalId` and `sessionId` are the support session's
 * id, the audit actor type is `support`), acting for the Administrator who granted support access (`userId`, whose
 * role grants are the ceiling, intersected with the support scopes in `apiKeyScopes`). `user` names the operator.
 */
export interface SupportPrincipal {
  sessionId: string;
  grantId: string;
  operatorId: string;
  operatorName: string;
  operatorEmail: string;
  level: 'read_only' | 'allow_changes';
  reason: string;
  expiresAt: Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    /** ED-82: set by the auth guard as soon as a support session is authenticated (also when it is then refused). */
    support?: SupportPrincipal & { tenantId: string };
  }
}

/** `@CurrentAuth() auth: AuthContext` (401 when the route was reached without authentication). */
export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const auth = ctx.switchToHttp().getRequest<FastifyRequest>().auth;
  if (!auth) throw problem.unauthorized();
  return auth;
});

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
  /** The Host header (tenant hostname hint), if any. */
  host: string | null;
  /** ED-86: the browser's `Accept-Language` (a new organisation's defaults, the sign-up mail's language). */
  acceptLanguage?: string | null;
}

/** Client address as Fastify resolved it (trustProxy is on) and the user agent, truncated. */
export function clientInfo(request: FastifyRequest): ClientInfo {
  const ua = request.headers['user-agent'];
  const al = request.headers['accept-language'];
  return {
    ip: request.ip || null,
    userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null,
    host: request.headers.host ?? null,
    acceptLanguage: typeof al === 'string' ? al.slice(0, 200) : null,
  };
}

/** `@Client() info: ClientInfo`. */
export const Client = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  clientInfo(ctx.switchToHttp().getRequest<FastifyRequest>()),
);
