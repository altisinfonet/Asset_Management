# ADR 0012: Mobile authentication: authorization code + PKCE against the first-party sign-in, rotating refresh tokens, a phone is a session

Status: PROPOSED (Claude, 2026-12-01); implements M3-AUTH-01 and the token handling of M3-MOB-04; needs founder sign-off like every ADR.
Date: 2026-12-01. Stories: M3-AUTH-01, M3-MOB-04. Decision log: `docs/engineering/decisions.md` ED-04 (decided direction) and ED-44 (as built).
Inputs: architecture section 9 (mobile app), ED-04, ED-05 (identity schema), ED-26 (location scope), ED-30 (cookie names), migration 0010 (MFA challenge, throttle).

## Context

The Expo app needs to call every route the web calls, as the same person, with the same tenant isolation, permissions and
location scope, without cookies (no ambient credential on a phone, no browser). A lost phone must be signed out from the
web at once. The plan asks for an authorization code flow with PKCE, a short-lived access token and a rotating refresh
token whose reuse revokes the family. The only sign-in method today is first-party (password plus TOTP or a recovery
code); OIDC providers arrive later.

## Options considered

1. **Long-lived API keys per device.** Rejected (ED-04): keys are for integrations, have scopes instead of the person's
   roles, and would bypass MFA.
2. **The browser cookie inside a webview or with a cookie jar.** Rejected: CSRF and SameSite rules for a non-browser
   client, no refresh, a cookie the app cannot keep in the Keychain.
3. **Authorization code + PKCE in the system browser (`expo-auth-session`).** The right shape once OIDC exists; today it
   would mean a web sign-in page for a first-party password the app could take itself, and a redirect round trip that
   Expo Go handles with a proxy scheme.
4. **Authorization code + PKCE with the first-party sign-in in the app (chosen).** The app sends email and password (and
   then the code) to dedicated endpoints that run the browser login and return a single-use code bound to a PKCE
   challenge; the token endpoint is a standard OAuth shape. When OIDC arrives, option 3 plugs into the same token
   endpoint.

## Decision

- **Endpoints** (`/v1/auth/mobile/*`, public): `authorize` (email, password, optional `tenant_slug`, `client_id`,
  `redirect_uri`, `code_challenge`, `code_challenge_method=S256`, `device`), `authorize/mfa` (TOTP or recovery code),
  `token` (`grant_type` `authorization_code` with `code_verifier`, or `refresh_token`), `revoke`. Only S256.
- **The sign-in is the browser's**: `AuthService.login` with a mobile request: one throttle (per hashed email and per IP),
  one organisation choice, one MFA challenge. The MFA challenge row carries the mobile request so the code is bound to
  it; the two verify endpoints refuse each other's challenges.
- **A phone is an `identity.session`** (`client_kind='mobile'`, device id, name, platform; no cookie token) and the
  refresh-token family. Tokens (`identity.mobile_token`) are SHA-256 hashes; the access token lasts 15 minutes, the refresh
  token rotates on every use and lapses after 30 days unused, the sign-in ends after 90 days.
- **Reuse detection**: a spent refresh token (atomic `rotated_at`) or a redeemed code presented again revokes the session;
  a refresh token from another device id or client too.
- **Authentication**: `Bearer atm_…` resolves to the session and from there through exactly the cookie's path to an
  `AuthContext` with `method: 'mobile'` (tenant from the stored session, active-tenant and host checks, grants, MFA policy,
  location scope, `withTenantTx` under RLS). No CSRF for bearer tokens; cookie mutations keep requiring it. Self-service
  routes accept `session` and `mobile`, never `api_key`.
- **Revocation** is the session's: every existing path (self, administrator, sign out everywhere, password change, MFA
  reset, disabled user) applies, and every request checks the session, so it is immediate.
- **Problem codes**: `access-token-expired`, `device-signed-out`, `refresh-token-reused`, `invalid-grant`,
  `invalid-client`.

## Consequences

- Phones appear in the existing device lists without new UI paths beyond a label; their revocation needs no new code.
- One more pre-tenant lookup per bearer request (token hash to session), like the cookie's.
- The device id is a binding, not proof of possession; DPoP or attestation can be added later without changing the flow.
- ED-05 still applies: the identity tables move to the narrow role before M4; the new tables are in the same group.
- Tests: `apps/api/test/auth/mobile-auth.e2e.test.ts` (flow, rotation, replay, PKCE downgrade and wrong verifier, code
  reuse, wrong client, redirect and device, expired access token, revoked device by user and administrator, disabled
  user, throttling, organisation choice, MFA mixing, tenant isolation), the role matrix, the route replay and the scoped
  replay with bearer tokens.
