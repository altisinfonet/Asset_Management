import { SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { PolicyService, type PolicySubject } from './policy.service.js';

/**
 * Declared access rule of a route (M1-AUTH-01). EVERY route must carry exactly one; the auth guard
 * denies a route that has none (fail closed) and `test/auth/route-rules.test.ts` fails the build
 * when a controller route has no rule or disagrees with the contract's `x-permission` /
 * `x-self-service` / `security: []`.
 *
 *  - public:        no credential (login, invitation lookup, password policy...)
 *  - authenticated: any signed-in principal, session or API key (`/auth/me`, `/auth/logout`)
 *  - self-service:  a signed-in PERSON (browser session or mobile app token, not an API key), no permission needed (`x-self-service: true`)
 *  - permission:    a `resource:action` permission (`x-permission`); `orPermission` (`x-or-permission`) also admits
 *  - operator:      an OPERATOR session of the operator console (`x-operator`, M4-TOPS-01, ED-58). No tenant
 *                   credential ever satisfies it: the auth guard leaves these routes to the operator module's
 *                   guard, which reads only the operator cookie.
 */
export type AccessRule =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | { kind: 'self-service' }
  | { kind: 'permission'; permission: string; orPermission?: string }
  | { kind: 'operator' };

export const ACCESS_RULE_KEY = 'auth:access-rule';
export const LIMITED_SESSION_KEY = 'auth:allow-limited-session';
export const INACTIVE_TENANT_KEY = 'auth:allow-inactive-tenant';
export const NO_IDEMPOTENCY_KEY = 'auth:no-idempotency-key';
export const ENDS_SUPPORT_SESSION_KEY = 'auth:ends-support-session';

export const Public = () => SetMetadata(ACCESS_RULE_KEY, { kind: 'public' } satisfies AccessRule);
export const Authenticated = () =>
  SetMetadata(ACCESS_RULE_KEY, { kind: 'authenticated' } satisfies AccessRule);
export const SelfService = () =>
  SetMetadata(ACCESS_RULE_KEY, { kind: 'self-service' } satisfies AccessRule);
/**
 * `@RequirePermission('asset:update')`: also what feeds the role matrix test. A second permission means either of
 * the two is enough (a read that another job needs too).
 */
export const RequirePermission = (permission: string, orPermission?: string) =>
  SetMetadata(ACCESS_RULE_KEY, {
    kind: 'permission',
    permission,
    ...(orPermission ? { orPermission } : {}),
  } satisfies AccessRule);
/** Operator console route (ED-58): authenticated by the operator guard, never by a tenant credential. */
export const OperatorOnly = () =>
  SetMetadata(ACCESS_RULE_KEY, { kind: 'operator' } satisfies AccessRule);
/** The route still works on a LIMITED session (MFA enrolment pending): `/auth/me`, logout, `/auth/mfa/enrol*`. */
export const AllowLimitedSession = () => SetMetadata(LIMITED_SESSION_KEY, true);
/**
 * The route still works for a browser session or phone of a SUSPENDED organisation (ED-58, B.60): sign-out only,
 * so a person who taps Sign out on "This workspace is not active" really ends the session (it would otherwise come
 * back to life on reactivation). Never for an API key; every other route answers `403 tenant-inactive`.
 */
export const AllowInactiveTenant = () => SetMetadata(INACTIVE_TENANT_KEY, true);
/**
 * ED-82: the route ends the caller's own session (`POST /v1/auth/logout`): a support session may call it at every
 * level, a read-only one included.
 */
export const EndsSupportSession = () => SetMetadata(ENDS_SUPPORT_SESSION_KEY, true);
/** The response carries secrets: an `Idempotency-Key` would store it for replay, so the header is rejected. */
export const NoIdempotencyKey = () => SetMetadata(NO_IDEMPOTENCY_KEY, true);

export function accessRuleOf(
  reflector: Reflector,
  targets: [handler: () => unknown, cls: abstract new (...args: never[]) => unknown],
): AccessRule | undefined {
  return reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE_KEY, targets);
}

export interface AccessSubject extends PolicySubject {
  method: 'session' | 'mobile' | 'api_key' | 'support';
}

export type AccessDecision = 'allow' | 'unauthorized' | 'forbidden';

const policy = new PolicyService();

/** The permission of the rule that the principal holds (the location scope comes from its grants), if any. */
export function permissionUsed(
  rule: Extract<AccessRule, { kind: 'permission' }>,
  subject: PolicySubject,
): string | undefined {
  return [rule.permission, rule.orPermission].find(
    (p): p is string => p !== undefined && policy.can(subject, p),
  );
}

/**
 * The decision the guard takes for a route rule and a principal (`null` = no credential). Pure, so
 * the role matrix test calls exactly what production calls.
 */
export function decideAccess(rule: AccessRule, subject: AccessSubject | null): AccessDecision {
  if (rule.kind === 'public') return 'allow';
  if (!subject) return 'unauthorized';
  switch (rule.kind) {
    case 'authenticated':
      return 'allow';
    case 'self-service':
      // A signed-in person: a browser session or the mobile app's bearer token (ED-44), never an API key nor a
      // support session (ED-82: a person's own settings are never support's).
      return subject.method === 'api_key' || subject.method === 'support' ? 'forbidden' : 'allow';
    case 'permission':
      return permissionUsed(rule, subject) ? 'allow' : 'forbidden';
    case 'operator':
      // A tenant principal (session, phone token, API key) is never an operator.
      return 'forbidden';
  }
}
