import type { AccessRule } from './access.js';
import { PERMISSIONS } from './permissions.js';

/**
 * What a support session may do (M6-TOPS-04, ED-82). A support session is its own principal (`auth.method`
 * `support`), started by an operator of the Axemtra team while the organisation's Administrator has granted
 * support access. It acts for that Administrator (like an API key acts for its owner, ED-75: the Administrator's role
 * grants are the ceiling), intersected with {@link SUPPORT_SCOPES}; on top of that the auth guard refuses, before the
 * handler runs:
 *
 *  - every self-service route (a person's own password, two-factor, sessions, notifications, saved views, switching
 *    or creating an organisation, deleting an account): `403 support-not-allowed`;
 *  - every route whose permission is on the deny-list, at EVERY level, "allow changes" included: `403
 *    support-not-allowed`;
 *  - for a read-only grant, every POST, PUT, PATCH and DELETE (also the few POSTs that only check): `403
 *    support-read-only`; the one exception is ending the session itself (`POST /v1/auth/logout`).
 *
 * `authenticated` routes (`GET /v1/auth/me`, `POST /v1/auth/logout`, `GET /v1/plan`) stay reachable.
 */
export const SUPPORT_DENIED_PERMISSIONS: readonly string[] = [
  // API keys are credentials of the organisation
  'apikey:manage',
  // the audit log screen and its export: IP addresses, user agents, every change with personal data (the asset
  // history stays readable)
  'audit:read',
  // list exports and report files: support never takes data out of the organisation
  'export:run',
  // connections to outside systems hold organisation credentials (ED-71)
  'integration:manage',
  // licence keys are shown only on an audited reveal to the organisation's own people (ED-66)
  'license:reveal',
  // Slack and Teams channels send the organisation's alerts to outside addresses and hold a secret link (ED-108); the
  // notification rules go with them
  'notification:manage',
  // plan and billing, the organisation's name and currency, the set-up guide, the full data export, the audit
  // retention, and support access itself (a support session can never extend or widen its own grant)
  'organisation:manage',
  // users, roles, MFA resets, sessions of others, account deletions: no privilege can be created or taken away
  'user:manage',
  // webhook endpoints send data to outside addresses and hold signing secrets (ED-74)
  'webhook:manage',
];

/** The permissions a support session can ever hold: the catalogue without the deny-list (its key scopes). */
export const SUPPORT_SCOPES: readonly string[] = PERMISSIONS.filter(
  (p) => !SUPPORT_DENIED_PERMISSIONS.includes(p),
);

export type SupportLevel = 'read_only' | 'allow_changes';
export const SUPPORT_LEVELS: readonly SupportLevel[] = ['read_only', 'allow_changes'];

/** `allow`; `read-only`: a change in a read-only session; `not-allowed`: never for a support session. */
export type SupportVerdict = 'allow' | 'read-only' | 'not-allowed';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The support-specific decision for a route (pure: the role matrix and the policy tests call exactly what the guard
 * calls). `endsSession`: the route ends the caller's own session (`POST /v1/auth/logout`), allowed at every level.
 * Runs before the ordinary permission check, which still applies to what is allowed here.
 */
export function supportVerdict(
  rule: AccessRule,
  httpMethod: string,
  level: SupportLevel,
  opts: { endsSession?: boolean } = {},
): SupportVerdict {
  if (opts.endsSession) return 'allow';
  if (rule.kind === 'public') return 'allow';
  if (rule.kind === 'operator') return 'not-allowed';
  const write = !SAFE_METHODS.has(httpMethod.toUpperCase());
  if (write && level === 'read_only') return 'read-only';
  if (rule.kind === 'self-service') return 'not-allowed';
  if (rule.kind === 'authenticated') return write ? 'not-allowed' : 'allow';
  if (rule.kind === 'permission') {
    return SUPPORT_DENIED_PERMISSIONS.includes(rule.permission) ? 'not-allowed' : 'allow';
  }
  return 'not-allowed';
}
