// Public facade of the auth module (M1-AUTH). Other modules import from here only.
//
// A domain controller declares ONE access rule per route:
//   @RequirePermission('asset:update')   a `resource:action` permission (the common case)
//   @Authenticated() / @SelfService()    any signed-in principal / any signed-in browser session
//   @Public()                            no credential (health probes, login...)
// and receives the caller with `@CurrentAuth() auth` (user, permissions, role grants) or just
// `@Principal() p` from the platform kernel ({tenantId, principalId}). A route without a rule is
// denied by the global AuthGuard and fails the route-rules test.
export {
  AllowLimitedSession,
  Authenticated,
  NoIdempotencyKey,
  OperatorOnly,
  Public,
  RequirePermission,
  SelfService,
  accessRuleOf,
  decideAccess,
  type AccessDecision,
  type AccessRule,
  type AccessSubject,
} from './access.js';
export { AuthModule } from './auth.module.js';
export { bucketKey, ThrottleService } from './throttle.service.js';
// M6 (ED-77, ED-78): the plan page reads the organisation's API rate limit; self-service sign-up accepts the new
// owner's invitation and logs to the security log.
export { RateLimitService } from './rate-limit.service.js';
export { AuthService, type FederatedLink, type TermsRecord } from './auth.service.js';
// ED-98: Sign in with Google / Microsoft; a sign-up made with one opens its ticket here
export { FederatedService, federatedProblem } from './federated.service.js';
export { SecurityLogService } from './security-log.service.js';
export { OrganisationSwitchService } from './organisation-switch.service.js';
export {
  SignupResumeHook,
  type CreateOrganisationStepDto,
  type SignupResumeStep,
  type SignupResumer,
} from './signup-resume.js';
// The operator console (src/operator, ED-58) verifies its own passwords and TOTP codes with the same code.
export { PasswordService } from './password.service.js';
export { base32Encode, generateTotpSecret, matchTotp, otpauthUri } from './totp.js';
export {
  Client,
  CurrentAuth,
  clientInfo,
  type AuthContext,
  type ClientInfo,
} from './auth-context.js';
export {
  ADMIN_MARKER_PERMISSIONS,
  BUILTIN_ROLES,
  BUILTIN_ROLE_KEYS,
  PERMISSIONS,
  ORG_ONLY_PERMISSIONS,
  WILDCARD,
  type BuiltinRole,
  type Permission,
} from './permissions.js';
export {
  PolicyService,
  grantPermissions,
  isSubset,
  locationScopeFor,
  permits,
  type GrantedRole,
  type PolicyResource,
  type PolicySubject,
} from './policy.service.js';
export { AUTH_PROBLEM_CODES, authProblem } from './problems.js';
// M6-TOPS-04 (ED-82): the support console
export {
  SUPPORT_DENIED_PERMISSIONS,
  SUPPORT_LEVELS,
  SUPPORT_SCOPES,
  supportVerdict,
  type SupportLevel,
  type SupportVerdict,
} from './support-policy.js';
export {
  SUPPORT_COOKIE,
  SUPPORT_COOKIE_INSECURE,
  SupportSessionService,
  endTenantSessions,
  supportCookieName,
  writeOperatorAuditFromIdentity,
  writeSupportAudit,
  type SupportEndReason,
} from './support-sessions.service.js';
export type { SupportPrincipal } from './auth-context.js';
export { SESSION_COOKIE, SESSION_COOKIE_INSECURE, sessionCookieName } from './session.service.js';
export {
  DEMO_OWNER_TOTP_SECRET,
  DEMO_PASSWORD,
  seedDemoLogins,
  type DemoLoginsResult,
} from './demo-credentials.js';
export {
  parseApiLimitSetting,
  setTenantApiLimit,
  type ApiLimitSetting,
} from './api-limit-admin.js';
