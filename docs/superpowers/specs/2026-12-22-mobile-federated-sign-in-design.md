# Sign in with Google and Microsoft in the phone app: design

Approved by the founder on 2026-12-22 ("okay start it"). Short design (a small project on top of ED-98).

## Intent

The website has "Continue with Google" and "Continue with Microsoft" since 0.8.7 (ED-98). The phone app keeps email
and password only (V1-REMAINING A8). Customers who sign in with Google or Microsoft on the website must be able to
sign in on the phone the same way, before version 1.

## Goals, non-goals

- Goal: the two buttons on the phone's sign-in screen, shown only when the operator configured the provider
  (`GET /v1/auth/federated/providers`), with exactly the server checks of the website (ED-98: PKCE, state, nonce,
  verified email only, the organisation's second factor still asked, the organisation choice).
- Goal: nothing new for the founder to register: the same Google and Microsoft app registrations and redirect
  addresses as the website (`https://app.<domain>/auth/callback/{google|microsoft}/`); the client secret stays on the
  server.
- Non-goal: sign-up with Google or Microsoft on the phone (the phone has no sign-up today); linking or unlinking a
  provider in the phone's account screen (stays on the website).
- Anti-goal: a provider SDK in the app, a client secret or a provider token in the app, a second set of checks.

## Approaches

1. **The system browser window plus our hand-off (chosen).** The app opens the provider's page in the system's
   secure browser window (`expo-web-browser` `openAuthSessionAsync`: ASWebAuthenticationSession on iOS, Custom Tabs
   on Android). The provider returns to our web callback page, which hands the provider's code to the app; the app
   finishes through the API and gets the phone's usual one-time code (redeemed with the app's own PKCE verifier).
   Same registrations, the secret on the server, one set of checks (RFC 8252, OAuth for native apps).
2. Native provider SDKs (Google Sign-In for iOS/Android, MSAL). Rejected: two more Google registrations (iOS, Android
   with the signing key's fingerprint) and a Microsoft mobile redirect, the API accepting several audiences, more for
   the founder to set up and more to audit.
3. `expo-auth-session` talking to the providers directly with a public client. Rejected for the same reasons as 2,
   and the provider token would live in the app.

## The design

- **Start (new, public):** `POST /v1/auth/mobile/federated/{provider}/start` with the phone's request (the fields
  of `MobileAuthorizeRequest` without email and password: `client_id`, `redirect_uri`, `code_challenge`,
  `code_challenge_method: S256`, `device`; optional `tenant_slug`). Same checks as `/federated/{provider}/start`
  (provider configured, rate limits) plus `assertClient`. It answers `{ authorization_url, flow, expires_in }`:
  `flow` is the sealed flow (the secret box, a new purpose such as `auth:oidc-flow-mobile`, 10 minutes) holding what
  the cookie holds for the browser plus the phone's request. No cookie. The `state` sent to the provider starts with
  a marker (`m.`) so the web callback page can tell a phone flow from a browser flow.
- **The web callback page** (`apps/web/src/app/auth/callback/federated-callback.tsx`): when `state` starts with
  `m.`, it does not call the API; it replaces the location with `assettracker://auth/federated?` plus `code` and
  `state` (or `error` and `error_description`) and shows "Return to the app" with that link. A fixed, shared constant
  (web and phone).
- **Finish (new, public):** `POST /v1/auth/mobile/federated/callback` with `{ flow, code, state }`. Same checks as
  the browser callback (state compared in constant time, provider, 10 minutes, one use, code exchange with the
  client secret and the flow's PKCE verifier, ID token verification, the linking rules). The sign-in goes through
  `AuthService.signInLogin(login, client, provider, mobile)`, so the answers are those of `POST
  /v1/auth/mobile/authorize`: `authorization_code`, `mfa_required` (then the existing `POST
  /v1/auth/mobile/authorize/mfa`), or the organisation choice. The organisation choice ticket carries the phone's
  request; `POST /v1/auth/federated/continue` (or a mobile twin, the builder's call) then answers the phone's statuses.
  One use of a flow: a replay is `400 federated-state-invalid` (a used-flow record, as the browser cookie's clearing
  cannot apply).
- **The app:** buttons under the password form (provider list from the API, hidden when empty or unreachable), the
  generated verifier and challenge as for the password sign-in, `openAuthSessionAsync(authorization_url,
  'assettracker://auth/federated')`, then the finish call, then the existing MFA / organisation / token steps.
  Cancelled window: back to the form, no message. Errors: the API problem's detail. New dependency: `expo-web-browser`
  (the SDK 58 version, at least two weeks old). Six languages.
- **Docs:** ED-105, the contract (gen.mjs) and everything generated from it, API.md, developer changelog, the user
  guide's phone sign-in page, FEATURES, VERSION "Unreleased (in 0.8.11)", AUDIT B.147, V1-REMAINING A8 locally.

## Left to the builder

The exact names of schemas and services, whether the organisation choice gets a mobile twin endpoint or a field on
the existing one, the used-flow record's storage (an existing replay table or a new one with a migration from 1040),
the button layout within the existing design system.
