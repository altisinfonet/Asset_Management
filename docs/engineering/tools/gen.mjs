// Generates docs/engineering/openapi.yaml (OpenAPI 3.1) from a compact definition.
import YAML from 'yaml';
import fs from 'fs';
import { createHash } from 'crypto';

const OUT = process.argv[2];

// ---------------------------------------------------------------- small helpers
const S = (n) => ({ $ref: `#/components/schemas/${n}` });
const P = (n) => ({ $ref: `#/components/parameters/${n}` });
const R = (n) => ({ $ref: `#/components/responses/${n}` });
const H = (n) => ({ $ref: `#/components/headers/${n}` });
const uuid = (description) => ({ type: 'string', format: 'uuid', ...(description ? { description } : {}) });
const nuuid = (description) => ({ type: ['string', 'null'], format: 'uuid', ...(description ? { description } : {}) });
const str = (o = {}) => ({ type: 'string', ...o });
const nstr = (o = {}) => ({ type: ['string', 'null'], ...o });
const int = (o = {}) => ({ type: 'integer', ...o });
const bool = (o = {}) => ({ type: 'boolean', ...o });
const date = (o = {}) => ({ type: 'string', format: 'date', ...o });
const ndate = (o = {}) => ({ type: ['string', 'null'], format: 'date', ...o });
const dt = (o = {}) => ({ type: 'string', format: 'date-time', ...o });
const ndt = (o = {}) => ({ type: ['string', 'null'], format: 'date-time', ...o });
const ro = (schema) => ({ ...schema, readOnly: true });
const arr = (items, o = {}) => ({ type: 'array', items, ...o });
const en = (values, o = {}) => ({ type: 'string', enum: values, ...o });
const obj = (properties, required = [], o = {}) => ({ type: 'object', properties, ...(required.length ? { required } : {}), ...o });
const nref = (name) => ({ oneOf: [S(name), { type: 'null' }] });

const jsonBody = (schema, required = true, example) => ({
  required,
  content: { 'application/json': { schema, ...(example ? { example } : {}) } },
});

// ---------------------------------------------------------------- document skeleton
const doc = {
  openapi: '3.1.0',
  info: {
    title: 'Axemtra API',
    version: '1.0.0-m2',
    summary: 'REST API for Axemtra (milestones M1 and M2).',
    description: [
      'Axemtra REST API, milestones **M1** (tenancy, users, auth, asset registry, audit log, attachments) and **M2** (locations, people, check-out/in, transfers, accessories, consumables, loaner pools, repairs, labels, imports).',
      '',
      '## Authentication',
      '- **Browser / web app:** server-side session in the `__Host-at_session` cookie (HttpOnly, Secure, SameSite=Lax). Mutating requests made with the cookie must send the `X-CSRF-Token` header (value returned by login and `GET /v1/auth/me`).',
      '- **Integrations / scripts / mobile:** `Authorization: Bearer <api key>`. Keys are scoped (`resource:action`), can expire and are stored hashed. A key can never exceed the permissions of the role that created it.',
      '- The tenant is derived **only** from the credential, never from a header or body field. A resource id that belongs to another tenant returns `404`, exactly like a missing id.',
      '- **Session lifetime:** every cookie session has an idle timeout and an absolute timeout (`GET /v1/auth/me` returns `session.idle_expires_at` and `session.absolute_expires_at`). A request on an expired or revoked session returns `401` with code `session-expired`.',
      '- **Operator console** (`/v1/operator/*`, tag Operator, M4-TOPS-01, ED-58): our own staff, never a tenant login. Its own accounts (created by the CLI only), its own sign-in (email, password and an authenticator code, always), its own short session in the `__Host-at_operator` cookie (`at_operator` when `SESSION_COOKIE_SECURE=false`) with its own CSRF token, and its own database role that cannot read tenant data. A tenant session or API key is never accepted on an operator route, and an operator session is never accepted on a tenant route (`401`). Operations marked `x-operator: true` need the operator session.',
      '- **Unauthenticated endpoints** (login, MFA verify, password forgot/reset, password policy, invitation lookup/accept) take no cookie and no CSRF header, and are throttled per IP and per account (`429`, `Retry-After`). Invitation accept and password reset tokens are single-use and stored hashed.',
      '',
      '## Account security',
      '- **Password policy:** minimum 12 and maximum 128 characters, no composition rules, Unicode NFKC-normalised, and a breached-password check (bundled offline list always on; an optional online k-anonymity provider can be enabled). A rejected password returns `422` with an `errors[]` entry at pointer `/password` (code `too-short`, `too-long` or `breached`). Clients read the live limits from `GET /v1/auth/password-policy` instead of hardcoding them (schema `PasswordPolicy`).',
      '- **MFA enrolment enforcement:** when the tenant requires MFA for the user\'s role and the user has not enrolled, the session is *limited*: `GET /v1/auth/me` returns `mfa_enrolment_required: true` and every other endpoint except `/v1/auth/logout` and `/v1/auth/mfa/enrol*` answers `403` with code `mfa-enrolment-required`. Completing `POST /v1/auth/mfa/enrol/confirm` lifts the limit.',
      '- **Re-authentication:** regenerating recovery codes and disabling MFA need the current password or a current TOTP code in the body (`ReauthRequest`); a wrong value returns `403` `reauth-failed` (never `401`, which clients treat as "session gone").',
      '- **Self-service endpoints** (`/v1/auth/sessions`, `/v1/auth/mfa/*`) need a browser session, not an API key, and no permission beyond being signed in (marked `x-self-service: true`).',
      '',
      '## Permissions',
      'Each operation lists the permission it needs in `x-permission` (`resource:action`). Built-in roles: `tenant_admin` (`*`), `asset_manager`, `technician`, `auditor`, `viewer`. Role assignments can be scoped to the tenant, a company or a location subtree; reads and writes outside the scope behave as `404`.',
      '',
      '## Idempotency',
      'Every mutating request (POST, PATCH, DELETE) accepts an `Idempotency-Key` header (8-255 chars, client-generated, unique per principal). It is **required** on check-out, check-in, transfer, loaner check-out, stock movements and import commit. A retry with the same key and the same body replays the stored response and sets `Idempotent-Replayed: true`; the same key with a different body returns `422` (`idempotency-key-reuse`); a retry while the first request is still running returns `409` (`idempotency-key-in-flight`). Keys expire after 24 hours.',
      '',
      '## Optimistic concurrency',
      'Single-resource GET and every create/update response carry an `ETag` (`W/"<version>"`). `PATCH` and `DELETE` require `If-Match` (`428` if missing, `412` if stale). Check-out, check-in and transfer accept `If-Match` on the asset but also serialise server-side, so a lost race returns `409`. Their responses return the **updated asset** (body and `ETag`) together with the assignment (and the transfer record), so a client can chain the next call without a re-fetch.',
      '',
      '## Pagination, sorting, filtering',
      'List endpoints use **cursor pagination**: `limit` (1-200, default 50) and an opaque `cursor`; the response carries `page.next_cursor` and `page.has_more`. `page.total` is only returned with `include_total=true` (it costs a count). Cursors are bound to the `sort` and filters that produced them. `sort` is a comma-separated list, `-` prefix for descending. Filters are plain query parameters; array filters are comma-separated; custom fields filter with `cf[<key>]=<value>`.',
      '',
      '## Errors',
      'Errors are RFC 9457 `application/problem+json` with a stable machine `code`, the `request_id` (also in the `X-Request-Id` header) and, for validation failures, an `errors[]` array of JSON-pointer + message. The catalogue of codes is the `x-problem-codes` extension at the root of this document (code, HTTP status, meaning) and the `ProblemCode` schema; every error response lists the codes it can carry in its own `x-problem-codes` array. The set grows over time: clients must branch on `code` for the ones they know and fall back to the HTTP status for the rest.',
      '',
      '## Mobile app version',
      'The mobile app sends its own version in an `X-App-Version` header (`a.b.c`) on every request (ED-56). A response to such a request carries `X-App-Min-Version` (the oldest app version the server serves, `MOBILE_MIN_APP_VERSION`) and, when the server knows a newer release, `X-App-Latest-Version` (`MOBILE_LATEST_APP_VERSION`), so a signed-in app learns of a raised minimum on its next request. A request whose `X-App-Version` is below the minimum is refused with `426` (`app-update-required`; the problem document also carries `min_app_version`) before authentication, for every operation except `GET /v1/capabilities`, `/v1/health` and `/v1/version`; nothing is read or written. Requests without the header (the web app, scripts, integrations) are never checked. `GET /v1/capabilities` returns the same two versions for the Connect screen.',
      '',
      '## Rate limits',
      'Per tenant by plan tier. Responses carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`; `429` adds `Retry-After`.',
      '',
      '## Money and dates',
      'Money is `{ amount_minor, currency }` (integer minor units, ISO 4217). Timestamps are RFC 3339 UTC; dates are `YYYY-MM-DD`.',
    ].join('\n'),
    license: { name: 'Proprietary', identifier: 'LicenseRef-Proprietary' },
    contact: { name: 'Axemtra engineering' },
  },
  servers: [
    { url: 'https://{host}', description: 'Cloud edition or a self-hosted install', variables: { host: { default: 'app.axemtra.com', description: 'API host: app.axemtra.com on Axemtra Cloud, your own address when self-hosted. Paths already include the /v1 prefix.' } } },
  ],
  security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
  tags: [],
  paths: {},
  components: {
    securitySchemes: {
      sessionCookie: { type: 'apiKey', in: 'cookie', name: '__Host-at_session', description: 'Browser session cookie issued by `POST /v1/auth/login`. Mutations also need the `X-CSRF-Token` header.' },
      operatorSession: { type: 'apiKey', in: 'cookie', name: '__Host-at_operator', description: 'Operator console session cookie issued by `POST /v1/operator/auth/login` (M4-TOPS-01, ED-58). Never a tenant credential. Mutations also need the `X-CSRF-Token` header (the operator session\'s own token).' },
      bearerApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'at_<prefix>.<secret>', description: 'Scoped API key (also used by the mobile app after login). Send as `Authorization: Bearer <key>`.' },
    },
    parameters: {}, headers: {}, responses: {}, schemas: {},
  },
};
const C = doc.components;

const tagDefs = {
  Auth: 'Login, MFA enrolment and verification, password reset, invitation acceptance, browser sessions, password policy and the current principal.',
  System: 'Liveness/health and build version; no credential needed.',
  Search: 'Global search across registry entities, filtered by the caller\'s permissions.',
  Access: 'Users, roles, companies and API keys.',
  Assets: 'The asset registry: CRUD, search, scan resolution and history.',
  Custody: 'Check-out, check-in and transfer of assets.',
  Categories: 'Asset, accessory and consumable categories.',
  Manufacturers: 'Manufacturer catalogue.',
  Models: 'Asset models (make/model templates).',
  'Custom fields': 'Custom field definitions; values live in `asset.custom_data`.',
  'Status labels': 'Configurable status labels mapped to fixed state types.',
  Vendors: 'Suppliers and repair vendors.',
  Locations: 'Hierarchical locations.',
  People: 'Assignable people (employees, students, contractors), with or without a login.',
  Departments: 'Managed departments (ED-17): the list people and assets are assigned to, instead of free text.',
  Accessories: 'Quantity-tracked items that are checked out and returned.',
  Consumables: 'Quantity-tracked items that are used up, with a stock ledger.',
  Licenses: 'Software licences (M5-LIC, ED-66): records with an encrypted key, seats held by people or assets, expiry and warranty alerts.',
  Loaners: 'Loaner pools: spare devices with quick check-out, due dates and overdue tracking.',
  Repairs: 'Repair and maintenance log.',
  Stocktakes: 'Physical audits: counting sessions over a location, a saved filter or a category, scanned by the phone, with variance and resolutions (M3-STK, ED-51).',
  Labels: 'Fixed label templates and PDF label sheets.',
  Imports: 'CSV/XLSX imports (assets, people, locations, departments, licences and licence seats; Google Admin ChromeOS preset) with a mandatory dry run.',
  Integrations: 'Connections to outside systems with encrypted credentials, and the Snipe-IT importer (M5-SNIPE, ED-71): URL and API token, connection test, a dry run of the whole migration through the import machinery, progress, resume and a reconciliation report. Administrators only (`integration:manage`).',
  Attachments: 'File metadata and presigned upload/download.',
  Audit: 'Append-only audit log.',
  Organisation: 'The organisation\'s own name and currency, and its first-run set-up guide with the activation events of the beta metrics (M4-TOPS-03, ED-60). Administrators only (`organisation:manage`).',
  Operator: 'Operator console (M4-TOPS-01, ED-58): our own staff sign in separately (never a tenant login, MFA always), list organisations with aggregate counts only, create an organisation and invite its first owner, resend that invitation, suspend and reactivate, and read the operator audit log. No access to tenant data.',
};
doc.tags = Object.entries(tagDefs).map(([name, description]) => ({ name, description }));

// ---------------------------------------------------------------- shared components
C.headers = {
  ETag: { description: 'Weak entity tag of the resource version, `W/"<version>"`. Send it back in `If-Match`.', schema: str({ examples: ['W/"7"'] }) },
  Location: { description: 'URL of the created or queued resource.', schema: str({ format: 'uri-reference' }) },
  RequestId: { description: 'Server-generated request id; quote it in support requests.', schema: str() },
  RateLimitLimit: { description: 'Requests allowed in the current window.', schema: int() },
  RateLimitRemaining: { description: 'Requests left in the current window.', schema: int() },
  RateLimitReset: { description: 'Seconds until the window resets.', schema: int() },
  RetryAfter: { description: 'Seconds to wait before retrying.', schema: int() },
  IdempotentReplayed: { description: '`true` when the response is a replay of an earlier request with the same Idempotency-Key.', schema: bool() },
  SetCookie: { description: 'Session cookie `__Host-at_session` (a sign-in may also set the device cookie `__Host-at_device`, ED-93).', schema: str() },
  AppMinVersion: { description: 'Oldest mobile app version the server serves (`a.b.c`); only on responses to requests that sent `X-App-Version` (ED-56).', schema: str({ pattern: '^\\d+\\.\\d+\\.\\d+$' }) },
  AppLatestVersion: { description: 'Newest mobile app release the server knows of; only with `X-App-Min-Version` and only when configured (ED-56).', schema: str({ pattern: '^\\d+\\.\\d+\\.\\d+$' }) },
};

C.parameters = {
  Id: { name: 'id', in: 'path', required: true, description: 'Resource id (UUIDv7).', schema: uuid() },
  AssetIdPath: { name: 'asset_id', in: 'path', required: true, description: 'Asset id.', schema: uuid() },
  Cursor: { name: 'cursor', in: 'query', description: 'Opaque cursor from `page.next_cursor` of the previous page.', schema: str({ maxLength: 1024 }) },
  Limit: { name: 'limit', in: 'query', description: 'Page size.', schema: int({ minimum: 1, maximum: 200, default: 50 }) },
  IncludeTotal: { name: 'include_total', in: 'query', description: 'Also return `page.total` (an extra count query; avoid on large lists).', schema: bool({ default: false }) },
  Archived: { name: 'archived', in: 'query', description: 'Archived (soft-deleted) records: `exclude` (default), `include` or `only`.', schema: en(['exclude', 'include', 'only'], { default: 'exclude' }) },
  Q: { name: 'q', in: 'query', description: 'Free-text search (trigram / prefix match).', schema: str({ minLength: 1, maxLength: 200 }) },
  IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, description: 'Client-generated key making the request safely retryable (8-255 chars). Optional here; recommended for mobile and scripts.', schema: str({ minLength: 8, maxLength: 255 }) },
  IdempotencyKeyRequired: { name: 'Idempotency-Key', in: 'header', required: true, description: 'Client-generated key (8-255 chars) so the operation can be retried without being applied twice. Required.', schema: str({ minLength: 8, maxLength: 255 }) },
  IfMatch: { name: 'If-Match', in: 'header', required: true, description: 'ETag of the version being modified. `428` if absent, `412` if stale.', schema: str({ examples: ['W/"7"'] }) },
  IfMatchOptional: { name: 'If-Match', in: 'header', required: false, description: 'ETag of the asset the client acted on; if it changed, the request fails with `412` and the client should refresh.', schema: str({ examples: ['W/"7"'] }) },
  CsrfToken: { name: 'X-CSRF-Token', in: 'header', required: false, description: 'Required for mutating requests authenticated with the session cookie; ignored for API keys.', schema: str() },
};

// Catalogue of problem `code` values: code -> [HTTP statuses, meaning]. Published as the root `x-problem-codes`
// extension and as the `ProblemCode` schema; each response lists the subset it can carry in its own `x-problem-codes`.
const PROBLEM_CODES = {
  'bad-request': [[400], 'Malformed request: bad JSON, bad query parameter.'],
  'invalid-cursor': [[400], 'The cursor is not valid for this list: it is garbled, or it was issued for a different sort or filter. Start again without a cursor.'],
  'idempotency-key-required': [[400], 'The operation needs an Idempotency-Key header and none was sent.'],
  'idempotency-key-invalid': [[400], 'The Idempotency-Key header is not 8-255 visible ASCII characters.'],
  unauthorized: [[401], 'No credential, or the credential is not valid (generic).'],
  'invalid-credentials': [[401], 'Wrong email or password. Never reveals which one, or whether the account exists.'],
  'mfa-invalid-code': [[401, 422], 'The TOTP or recovery code is wrong, already used, or outside its window. 401 on the login challenge, 422 when confirming an enrolment.'],
  'mfa-challenge-expired': [[401], 'The MFA challenge from login is expired or already consumed; sign in again.'],
  'session-expired': [[401], 'The session hit its idle or absolute timeout, or was revoked; sign in again.'],
  // [M3-AUTH-01, ED-44] mobile sign-in and bearer tokens
  'invalid-grant': [[400], 'Mobile token endpoint: the authorization code or refresh token is unknown, expired or already used, or the PKCE verifier, client, redirect URI or device does not match. Sign in again.'],
  'invalid-client': [[400], 'Mobile sign-in: unknown `client_id`, or a `redirect_uri` the client did not register.'],
  'access-token-expired': [[401], 'The mobile access token has expired; refresh it with `POST /v1/auth/mobile/token` (`grant_type=refresh_token`) and retry.'],
  'device-signed-out': [[401], 'The mobile sign-in behind the token ended: signed out, revoked (Security page or an administrator), expired, or the account was disabled. Delete the stored tokens and sign in again.'],
  'refresh-token-reused': [[401], 'A refresh token was presented again after it had been used (replay). The whole sign-in of that device was revoked; sign in again.'],
  forbidden: [[403], 'Authenticated, but the principal lacks the required permission (or the request needs a browser session).'],
  'csrf-invalid': [[403], 'A cookie-authenticated mutation is missing a valid X-CSRF-Token.'],
  'mfa-enrolment-required': [[403], 'The tenant requires MFA and the user has not enrolled; only enrolment endpoints and logout work until then.'],
  'mfa-required-by-policy': [[403], 'The action (disabling MFA) is not allowed because tenant policy enforces MFA for this user.'],
  'reauth-failed': [[403], 'The password or TOTP code sent to re-authenticate a sensitive action is wrong.'],
  // [M6-PLANS] ED-77, ED-78: plans, entitlements and self-service sign-up
  'plan-limit-reached': [[403], "The organisation's plan allows no more of this: active assets (retired, disposed and archived assets never count), login accounts or software licences. Nothing was created. Extension members: `limit_type` (`assets`, `users`, `licenses`), `limit`, `current`, `plan` and `upgrade_url`. Reading, exporting, checking in, retiring and archiving always work at the limit."],
  'plan-feature': [[403], "The organisation's plan does not include this module or feature (extension members `feature` and `plan`); for example limiting a person to a site needs Starter or higher."],
  // [M6-LIMITS] ED-81: per-plan storage
  'storage-limit-reached': [[403], "The organisation's plan storage is full: the bytes of its stored files (attachments, photos and import files) plus this upload would be more than the plan includes (Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement). Nothing was created. Extension members: `limit_type` = `storage`, `limit` and `current` in bytes, `plan`, `upgrade_url`. Downloading and deleting files and every export always work."],
  'checkout-unavailable': [[403], "Online checkout is not available: the organisation's plan is managed by its account manager (invoiced), this server has no payment provider, or no price is set yet for the plan (\"Prices are not set yet\")."],
  // [M6-RAZORPAY] ED-79: Razorpay payments
  'payment-verification-failed': [[400], 'A payment (Razorpay Checkout\'s `razorpay_signature`) or a webhook (`X-Razorpay-Signature`) could not be verified: the subscription is not one this server created for the caller, the HMAC-SHA256 signature does not match, or Razorpay does not report it paid on the configured plan. Nothing was changed; the attempt is in the security log.'],
  // [PAY-LOCATION] 0.8.3, ED-88 amendment: the evidence places the customer in India, the payment is not in INR
  'payment-location-mismatch': [[409], "The payment's evidence places the customer in India (the card or UPI was issued in India: `reason` `card_issued_in_india`; or the provider did not say and the billing or client address's country is India: `located_in_india`) and the payment is not in INR. A customer in India pays in rupees with GST, so the payment was refunded in full and nothing was activated or invoiced. Extension members: `reason`, `currency`."],
  'payment-provider-error': [[502], 'The payment provider (Razorpay) could not be reached, did not answer in time, or refused the request. Nothing was changed.'],
  // [M6-PAYMENTS] ED-85: payment providers managed by the operator
  'settings-not-ready': [[409], 'The change needs a step before it: a mail or storage account must be saved before it is tested, and pass its test unchanged before it is switched on; and a change of the storage is refused while files are missing in the new one.'],
  'provider-in-use': [[409], 'The payment provider is still used: a subscription, a saved payment method (mandate) or a pending payment names it. Extension members: `subscriptions`, `mandates`, `pending_payments` (counts). Disable it instead: it takes no new checkout and the renewals already on it continue.'],
  'provider-not-available': [[422], 'This kind of payment provider is not built yet (Stripe comes in phase 2, ED-85), or the fake provider in production.'],
  'signup-disabled': [[403], 'Self-service sign-up is switched off on this server (`SIGNUP_ENABLED`, or the operator console\'s Settings).'],
  // [ED-98] Sign in with Google / Microsoft
  'federated-state-invalid': [[400], 'Sign in with Google or Microsoft (ED-98): the callback does not belong to a sign-in this browser started (no flow cookie, another `state`, another provider), the 10 minutes at the provider ran out, or a ticket expired or is not ours. The phone app (ED-105): the flow is not ours, was already used, or has another `state`. Start again.'],
  'federated-token-invalid': [[401], 'Sign in with Google or Microsoft (ED-98): the provider refused the code (used, expired, another browser) or its ID token did not verify (signature, issuer, audience, expiry or nonce). Nothing was signed in.'],
  'federated-not-linked': [[401], 'Sign in with Google or Microsoft (ED-98): no login here is linked to this provider account, and its email cannot link one (the provider did not verify it: Google `email_verified` false, Microsoft without `xms_edov`; or the organisation named has no such login). Extension member: `provider`.'],
  'federated-email-unverified': [[403], 'Sign up with Google or Microsoft (ED-98): the provider did not verify the account\'s email, so it cannot replace the email check. Extension member: `provider`.'],
  'federated-already-linked': [[409], 'Account > Security (ED-98): this provider account is already linked to another login of the organisation, or another account of the same provider is linked to yours.'],
  'federated-provider-error': [[502], 'Sign in with Google or Microsoft (ED-98): the provider could not be reached or answered an error (its token endpoint or its keys). Nothing was signed in.'],
  'signup-password-required': [[403], 'The password a sign-up holds is used only once the holder of the link in the mail confirmed it (`POST /v1/signup/password`) or set a new one (`POST /v1/signup/password/new`): anybody can sign up with any email (ED-78, 2026-12-09).'],
  'signup-unfinished': [[403], 'The mobile sign-in got the email and password of a sign-up that is not finished yet (no login matched them; ED-78, 2026-12-09): the email is not confirmed or no organisation was created or joined. The phone cannot finish a sign-up.'],
  'second-free-organisation': [[403], 'This verified email already created a Free organisation (one Free organisation per person, plan decision 30), by sign-up or by Create an organisation in the app: the new one needs a paid plan. Extension members: `email`, `organisation_name`, `checkout_available`, and `approval_requested` (deprecated, always `false` since 0.6.7).'],
  'tenant-inactive': [[403], 'The organisation is suspended or being deleted (ED-58): a sign-in whose password was right, and every request of a session, API key or phone token of it (the credential is kept; a reactivation lets it in again). Only sign-out (`POST /v1/auth/logout`) still works for a browser session or phone, and `GET /v1/auth/me` of a browser session adds the extension member `csrf_token` (the session\'s CSRF token, which sign-out needs). Detail: "This workspace is not active. Contact your administrator."'],
  // [M6-TOPS-04] ED-82: the support console
  'support-read-only': [[403], 'A support session (ED-82) whose organisation granted read-only access tried to change something (any POST, PUT, PATCH or DELETE but ending the session). Nothing was changed; the attempt is in the organisation\'s audit log.'],
  'support-not-allowed': [[403], 'A support session (ED-82) may never do this, whatever access the organisation granted: personal and sign-in settings (password, two-factor, sessions, notifications, saved views, switching or creating organisations, deleting an account), API keys, webhooks, Slack and Teams channels and connections to other systems, the notification rules, plan and billing, the data export and list exports, the audit log, licence keys, users and roles, the organisation\'s settings and support access itself. Nothing was changed; the attempt is in the organisation\'s audit log.'],
  'support-session-ended': [[401], 'The support session (ED-82) ended: its time (at most an hour, never past the grant) ran out, it was ended, the organisation revoked or replaced its support access, the Administrator who granted it is no longer one, or the operator signed out of the console.'],
  'support-access-not-granted': [[403], 'Operator console (ED-82): the organisation has no active support access grant, so no support session can start. Only the organisation\'s Administrator can grant it.'],
  'not-found': [[404], 'The resource does not exist, belongs to another tenant, or is outside the caller\'s scope.'],
  'token-invalid': [[404], 'The password-reset token is unknown or already used. Also: a local-storage file link (`/v1/files/{token}`) that is malformed, forged or of the wrong kind, and an e-mailed link to confirm a hand-over (`/v1/receipt-links/*`) that is unknown or was replaced by a newer one.'],
  'invitation-not-found': [[404], 'The invitation token is unknown, already accepted or revoked.'],
  'method-not-allowed': [[405], 'The path exists but not for this HTTP method.'],
  conflict: [[409], 'State conflict: uniqueness violation, or the resource is in the wrong state for this action.'],
  'idempotency-key-in-flight': [[409], 'A request with the same Idempotency-Key is still running.'],
  'cannot-revoke-current': [[409], 'The current session cannot be revoked here; use sign out.'],
  'mfa-already-enrolled': [[409], 'The user already has an active TOTP factor; disable it first.'],
  // [M6-MOBL-02] ED-80: "Delete my account"
  'last-administrator': [[409], "The login is the organisation's only active Administrator (an organisation-wide Administrator role, status active), so its account cannot be deleted: the organisation would be left without anyone to manage it. Nothing was changed."],
  'asset-already-checked-out': [[409], 'The asset is already checked out.'],
  'asset-not-checked-out': [[409], 'The asset has no open check-out to return.'],
  // [M2-USR-03, ED-22] link a person and a login account
  'person-already-linked': [[409], 'The person is already linked to a login account (the same or another one). Unlink it first.'],
  'login-already-linked': [[409], 'The login account is already linked to a person that somebody chose (not the placeholder the system made for it). Unlink that person first.'],
  'login-person-in-use': [[409], 'The login account\'s own person record still holds assets, so it cannot be replaced by the person being linked: check them in or transfer them first (`usage.open_assignments`).'],
  // [M2-UX-02, ED-23] undo of a custody action
  'undo-expired': [[409], 'More than five minutes have passed since the custody action, so it can no longer be undone.'],
  'undo-asset-changed': [[409], 'The asset changed after the action (another custody action, an edit, a move...), so it can no longer be undone.'],
  'undo-not-possible': [[409], 'The action cannot be undone: it was already undone, the previous holder or status is no longer available, or it is loaner custody.'],
  // [M2-W1 locations, people, custody]
  'asset-not-deployable': [[409], 'The asset\'s status does not allow this custody action: check-out (and a transfer out of stock) need a `deployable` state, so lost, archived, in-repair and pending assets cannot be checked out.'],
  'insufficient-stock': [[409], 'Not enough quantity on hand.'],
  // [AT-034] ED-67 amendment 2026-12-07
  'stock-on-hand': [[409], 'A consumable or accessory cannot be archived while stock is on hand: record a correction (consumable) or set `qty_total` (accessory) to 0 first. `qty_on_hand` says how much is left.'],
  // [M5-LIC] ED-66
  // [M5-SNIPE] ED-71
  'integration-connection-missing': [[409], 'The run has no connection any more (it was deleted, or the one-off connection of a finished or long-failed run was purged): start a new run with the URL and token.'],
  'no-free-seat': [[409], 'Every seat of the licence is in use (or the licence is over-assigned): unassign a seat or raise the number of seats first.'],
  'no-loaner-available': [[409], 'The loaner pool has no available member.'],
  'import-stale-dry-run': [[409], 'The dry run being committed is not the one reviewed: the file, mapping, options or value mapping changed after it, or a newer dry run exists.'],
  'import-wrong-state': [[409], 'The import is not in a state that allows this action (for example a commit before a dry run, or editing a running import). `state` and `allowed` say which.'],
  'import-quota-exceeded': [[429], 'The organisation already runs as many imports at once as its plan allows (Free 1, Starter 2, Pro 3, Enterprise 4; ED-81); retry after the time in `Retry-After`. Extension members `limit`, `current`, `plan`.'],
  'export-quota-exceeded': [[429], 'The organisation already has as many list exports waiting or being written as its plan allows (Free 3, Starter 5, Pro 8, Enterprise 12; ED-81); retry after the time in `Retry-After`. Extension members `limit`, `current`, `plan`.'],
  // [LOAN] ED-20 loaner pools
  'loan-limit-reached': [[409], 'The borrower already holds the most open loans the pool allows (`max_loans_per_person`).'],
  'loaner-pool-inactive': [[409], 'The loaner pool is switched off (`is_active = false`): it lends nothing until it is switched on again.'],
  // [STK] M3-STK-01 stocktakes
  'stocktake-closed': [[409], 'The stocktake is completed or cancelled: it takes no more scans, marks or changes.'],
  // M2 wave 1b (files): BEGIN
  'upload-missing': [[409], 'The upload was not found in object storage: PUT the bytes to the presigned URL before calling complete.'],
  // M2 wave 1b (files): END
  'token-expired': [[410], 'The password-reset token has expired; request a new one. Also: a local-storage file link (`/v1/files/{token}`) whose lifetime ended.'],
  // [V1.1-RECEIPT] ED-109
  'receipt-link-closed': [[410], 'The e-mailed link to confirm a hand-over (`/v1/receipt-links/*`) is real but no longer works. Extension members: `reason` (`expired`: older than 14 days; `used`: it gave its answer already; `ended`: the hand-over is over, or the organisation is not active; `answered`: the hand-over was answered another way, or the report was sorted) and `ask` (the name of who handed the asset over, else of the organisation).'],
  'invitation-expired': [[410], 'The invitation has expired; ask an administrator to resend it.'],
  'precondition-failed': [[412], '`If-Match` does not match the current version.'],
  'payload-too-large': [[413], 'The request body exceeds the size limit. For attachments: the file is larger than the organisation\'s upload cap (see `GET /v1/settings/files`) or than the size declared when the upload was started.'],
  'unsupported-media-type': [[415], 'The Content-Type is not supported. For attachments: the file type is not on the allow-list (images, PDF, Office documents, CSV; never SVG or HTML), or its content does not match the declared type or extension.'],
  validation: [[422], 'Validation failed; see errors[] (JSON pointer + message + field code).'],
  'idempotency-key-reuse': [[422], 'The Idempotency-Key was already used with a different request body.'],
  // [M3-QA-03, ED-56] minimum mobile app version
  'app-update-required': [[426], 'The request\'s `X-App-Version` is older than the oldest app version this server serves (`min_app_version` in the problem and in `GET /v1/capabilities`). Nothing was done: update the app, then send the request again.'],
  'precondition-required': [[428], '`If-Match` is required for this operation.'],
  'account-locked': [[429], 'Too many failed sign-in or re-authentication attempts; locked until Retry-After elapses.'],
  'too-many-requests': [[429], 'Rate limit exceeded; wait for Retry-After.'],
  internal: [[500], 'Unexpected server error; quote request_id.'],
  unavailable: [[503], 'A dependency is down or the service is starting.'],
};
doc['x-problem-codes'] = Object.fromEntries(Object.entries(PROBLEM_CODES).map(([code, [status, description]]) => [code, { status, description }]));
const codeList = (codes) => codes.map((c) => `\`${c}\``).join(', ');

const problemResponse = (description, example, codes = []) => ({
  description: codes.length ? `${description} Codes: ${codeList(codes)}.` : description,
  headers: { 'X-Request-Id': H('RequestId') },
  content: { 'application/problem+json': { schema: S('Problem'), ...(example ? { example } : {}) } },
  ...(codes.length ? { 'x-problem-codes': codes } : {}),
});
C.responses = {
  BadRequest: problemResponse('Malformed request (bad JSON, bad query parameter, invalid cursor).', { type: 'https://api.assettracker.test/problems/bad-request', title: 'Bad request', status: 400, code: 'bad-request', detail: 'Query parameter "limit" must be between 1 and 200.', request_id: '01JABCDEF0123456789' }, ['bad-request', 'idempotency-key-required', 'idempotency-key-invalid']),
  Unauthorized: { ...problemResponse('Missing, invalid or expired credentials.', undefined, ['unauthorized', 'session-expired']), headers: { 'X-Request-Id': H('RequestId'), 'WWW-Authenticate': { description: 'Authentication scheme.', schema: str() } } },
  Forbidden: problemResponse('Authenticated, but the principal lacks the required permission (or MFA enrolment is required), or the credential\'s organisation is suspended (`tenant-inactive`).', undefined, ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive']),
  NotFound: problemResponse('The resource does not exist **or belongs to another tenant or is outside the caller\'s scope**.', undefined, ['not-found']),
  Conflict: problemResponse('State conflict: uniqueness violation, asset already checked out, insufficient stock, or an Idempotency-Key request still in flight.', undefined, ['conflict', 'idempotency-key-in-flight']),
  PreconditionFailed: problemResponse('`If-Match` does not match the current version; re-read and retry.', undefined, ['precondition-failed']),
  PreconditionRequired: problemResponse('`If-Match` header is required for this operation.', undefined, ['precondition-required']),
  Unprocessable: problemResponse('Validation failed (see `errors[]`), or an Idempotency-Key was reused with a different body.', { type: 'https://api.assettracker.test/problems/validation', title: 'Validation failed', status: 422, code: 'validation', errors: [{ pointer: '/asset_tag', message: 'must not contain whitespace', code: 'pattern' }], request_id: '01JABCDEF0123456789' }, ['validation', 'idempotency-key-reuse']),
  AppUpdateRequired: { ...problemResponse('The mobile app that sent `X-App-Version` is older than the server serves; nothing was done (ED-56).', { type: 'https://api.assettracker.test/problems/app-update-required', title: 'Update the app', status: 426, code: 'app-update-required', detail: 'This server needs version 0.4.0 or newer of the app; this app is 0.3.6. Update the app.', min_app_version: '0.4.0', request_id: '01JABCDEF0123456789' }, ['app-update-required']), headers: { 'X-Request-Id': H('RequestId'), 'X-App-Min-Version': H('AppMinVersion'), 'X-App-Latest-Version': H('AppLatestVersion') } },
  TooManyRequests: { ...problemResponse('Rate limit exceeded.', undefined, ['too-many-requests']), headers: { 'X-Request-Id': H('RequestId'), 'Retry-After': H('RetryAfter'), 'RateLimit-Limit': H('RateLimitLimit'), 'RateLimit-Remaining': H('RateLimitRemaining'), 'RateLimit-Reset': H('RateLimitReset') } },
};

// Specific problem responses for one operation: `problems: { 401: ['invalid-credentials'], ... }` in addOp. The description
// and `x-problem-codes` list exactly the codes that status can carry there.
const STATUS_TEXT = { 400: 'Malformed request.', 401: 'Not authenticated.', 403: 'Forbidden.', 404: 'Not found.', 409: 'Conflict.', 410: 'Gone.', 422: 'Validation failed.', 429: 'Throttled; see Retry-After.' };
function specificProblem(status, codes, text) {
  const first = codes[0];
  const base = status === '429' ? C.responses.TooManyRequests : status === '401' ? C.responses.Unauthorized : { headers: { 'X-Request-Id': H('RequestId') } };
  return {
    description: `${text ?? STATUS_TEXT[status]} Codes: ${codeList(codes)}.`,
    headers: base.headers,
    content: { 'application/problem+json': { schema: S('Problem'), example: { type: `https://api.assettracker.test/problems/${first}`, title: first.replace(/-/g, ' '), status: Number(status), code: first, request_id: '01JABCDEF0123456789' } } },
    'x-problem-codes': codes,
  };
}

// ---------------------------------------------------------------- common schemas
const S_ = C.schemas;
// Registry additions (M1-REG-06 / M1-REG-09); listed first to keep the published schema order stable.
const BULK_MAX = 100;
const bulkIds = () => arr({ type: 'string', format: 'uuid' }, { minItems: 1, maxItems: BULK_MAX });
S_.AssetCloneRequest = obj({
  count: int({ minimum: 1, maximum: 100, default: 1 }),
  copy_fields: arr(en(['name', 'model_id', 'status_id', 'vendor_id', 'location_id', 'department_id', 'parent_asset_id', 'purchase_date', 'purchase_cost', 'order_number', 'warranty_end', 'notes', 'custom_data']), { description: 'Fields to copy from the source. Default - all of them.' }),
  asset_tags: arr(str({ minLength: 1, maxLength: 64, pattern: '^\\S+$' }), { description: 'One explicit tag per copy; omit to generate them from the numbering template.' }),
}, [], { additionalProperties: false });
S_.AssetCloneResult = obj({ data: arr(S('Asset')) }, ['data']);
S_.BulkAssetIds = obj({ ids: bulkIds() }, ['ids'], { additionalProperties: false });
S_.BulkAssetUpdate = obj({
  ids: bulkIds(),
  changes: obj({
    status_id: uuid(),
    category_id: uuid(),
    model_id: nuuid(),
    vendor_id: nuuid(),
    department_id: nuuid('[ED-17] Department for every listed asset; `null` clears it.'),
    custom_data: S('CustomData'),
  }, [], { description: 'At least one of these. `custom_data` merges per key (`null` removes a key).', additionalProperties: false }),
}, ['ids', 'changes'], { additionalProperties: false });
S_.BulkAssetResult = obj({
  results: arr(obj({
    index: int(),
    status: int({ description: 'HTTP status the single-asset operation would have returned.' }),
    data: S('Asset'),
    error: S('Problem'),
  }, ['index', 'status'])),
  summary: obj({ total: int(), succeeded: int(), failed: int() }, ['total', 'succeeded', 'failed']),
}, ['results', 'summary']);
S_.AssetTagTemplate = obj({
  prefix: str({ pattern: '^[A-Z0-9-]{0,12}$', default: '' }),
  width: int({ minimum: 1, maximum: 12, default: 5, description: 'Zero-padded width of the counter.' }),
  use_category_prefix: bool({ default: true }),
  example: str({ readOnly: true, description: 'A sample tag produced by the template (counter 42).' }),
}, [], { additionalProperties: false });
S_.HealthResponse = obj({
  status: en(['ok', 'degraded']),
  checks: obj({
    db: obj({
      status: en(['ok', 'error']),
      latencyMs: { type: 'number', minimum: 0, description: 'Round trip of the database probe (only when `ok`).' },
      error: str({ description: 'Why the probe failed (only when `error`).' }),
    }, ['status']),
  }, ['db']),
  uptimeSeconds: { type: 'number', minimum: 0 },
}, ['status', 'checks', 'uptimeSeconds'], { description: 'Health of the API process and its database. `200` when `ok`, `503` (same shape) when `degraded`.' });
S_.VersionResponse = obj({
  name: str({ description: 'Package name of the API build.' }),
  version: str({ description: 'Semantic version of the build.' }),
  commit: str({ description: 'Git commit the image was built from (`dev` for local runs).' }),
  role: str({ description: 'Process role: `api`, `worker`, `scheduler` or `migrate`.' }),
}, ['name', 'version', 'commit', 'role']);
S_.Problem = obj({
  type: str({ format: 'uri-reference', description: 'Problem type URI.' }),
  title: str(),
  status: int({ minimum: 400, maximum: 599 }),
  detail: str(),
  instance: str({ format: 'uri-reference' }),
  code: S('ProblemCode'),
  request_id: str(),
  errors: arr(S('FieldError')),
  usage: { type: 'object', description: 'Extension member of a `409` that refuses to delete or change something still in use: what references it (for example `{"assets": 12, "models": 3}`).', additionalProperties: int() },
  min_app_version: str({ description: 'Extension member of `426 app-update-required` (ED-56): the oldest app version the server serves.' }),
  latest_app_version: str({ description: 'Extension member of `426 app-update-required`, when the server knows the newest release.' }),
}, ['type', 'title', 'status'], { description: 'RFC 9457 problem details.' });
S_.ProblemCode = str({
  description: 'Stable machine-readable problem code. The set is open (new codes may appear): branch on codes you know and fall back to the HTTP status. The full catalogue (code, HTTP status, meaning) is the root `x-problem-codes` extension of this document; each error response lists its own subset in `x-problem-codes`.',
  examples: ['validation', 'invalid-credentials', 'mfa-enrolment-required', 'asset-already-checked-out'],
  'x-known-values': Object.keys(PROBLEM_CODES),
});
S_.FieldError = obj({
  pointer: str({ description: 'JSON pointer into the request body, or `query:<name>`.' }),
  message: str(),
  code: str({ description: 'Per-field code, e.g. `pattern`, `required`; for passwords `too-short`, `too-long`, `breached`.' }),
}, ['pointer', 'message']);
S_.PageInfo = obj({
  next_cursor: nstr({ description: 'Pass as `cursor` to get the next page; null on the last page.' }),
  has_more: bool(),
  total: { type: ['integer', 'null'], description: 'Only with `include_total=true`.' },
}, ['next_cursor', 'has_more']);
S_.Money = obj({ amount_minor: int({ format: 'int64', minimum: 0, description: 'Integer minor units (cents).' }), currency: str({ pattern: '^[A-Z]{3}$', description: 'ISO 4217.' }) }, ['amount_minor', 'currency']);
S_.CustomData = { type: 'object', additionalProperties: true, description: 'Custom field values keyed by `custom_field_def.key`; validated against the definitions.' };
S_.Address = obj({ line1: nstr(), line2: nstr(), city: nstr(), region: nstr(), postal_code: nstr(), country: nstr({ description: 'ISO 3166-1 alpha-2: exactly two letters, stored upper-case (`no` is saved as `NO`); anything else is a 422 on `/address/country`.', pattern: '^[A-Za-z]{2}$' }) });
S_.AssignmentTarget = {
  type: 'object',
  description: 'Exactly one target: a person, a location, or another asset.',
  properties: { person_id: uuid(), location_id: uuid(), target_asset_id: uuid() },
  oneOf: [{ required: ['person_id'] }, { required: ['location_id'] }, { required: ['target_asset_id'] }],
};

const baseRead = (archivable = true) => ({
  id: ro(uuid()),
  created_at: ro(dt()),
  updated_at: ro(dt()),
  ...(archivable ? { archived_at: ro(ndt()) } : {}),
});

// ---------------------------------------------------------------- resource schema generator
// props: writable properties. readOnly: extra read-only props. required: required on create.
function defineResource(name, { props, required = [], readOnly = {}, createOnly = {}, archivable = true, description }) {
  S_[name] = obj({ ...baseRead(archivable), ...props, ...readOnly }, ['id', ...required.filter((r) => !(r in createOnly))], description ? { description } : {});
  S_[`${name}Create`] = obj({ ...props, ...createOnly }, required, { additionalProperties: false });
  S_[`${name}Update`] = obj({ ...props }, [], { additionalProperties: false, description: 'Partial update (RFC 7396 merge semantics): omitted fields are unchanged, `null` clears a nullable field.' });
  S_[`${name}List`] = obj({ data: arr(S(name)), page: S('PageInfo') }, ['data', 'page']);
}

// ---------------------------------------------------------------- catalogue resources
defineResource('Category', {
  props: {
    name: str({ minLength: 1, maxLength: 100 }),
    kind: en(['asset', 'accessory', 'consumable', 'component', 'license'], { default: 'asset', description: 'Fixed at creation; assets, models, accessories and consumables only accept categories of their own kind.' }),
    tag_prefix: nstr({ pattern: '^[A-Z0-9-]{1,12}$', description: 'Prefix for generated asset tags, e.g. `LAP-`.' }),
    description: nstr(),
  },
  required: ['name'],
});
defineResource('Manufacturer', {
  props: { name: str({ minLength: 1, maxLength: 200 }), url: nstr({ format: 'uri' }), support_url: nstr({ format: 'uri' }), support_email: nstr({ format: 'email' }), support_phone: nstr(), notes: nstr() },
  required: ['name'],
});
defineResource('Vendor', {
  props: { name: str({ minLength: 1, maxLength: 200 }), contact_name: nstr(), contact_email: nstr({ format: 'email' }), phone: nstr(), url: nstr({ format: 'uri' }), address: nstr(), notes: nstr() },
  required: ['name'],
});
defineResource('AssetModel', {
  props: {
    category_id: uuid('An asset-kind category.'),
    manufacturer_id: nuuid(),
    name: str({ minLength: 1, maxLength: 200 }),
    model_number: nstr(),
    default_depreciation_months: { type: ['integer', 'null'], minimum: 0 },
    eol_date: ndate(),
    notes: nstr(),
    min_in_stock: { type: ['integer', 'null'], minimum: 0, maximum: 100000, description: '[M2-REG-04, ED-42] Minimum number of units in stock (assets of this model, not archived, in a status of state type `deployable`). When the count falls to or below it, the users who add assets for the whole organisation are told once (notification `asset_model.low_stock`); it re-arms when the count rises above it. `null` (default) = no minimum; `0` = tell me when none is left.' },
  },
  required: ['category_id', 'name'],
});
// M2 wave 1b (files): BEGIN - the picture of a model (M2-FILE-03). An image attachment whose owner is the model.
{
  const modelImage = nuuid('Primary picture: an image attachment (`entity_type=asset_model`) of this model. Upload it with `POST /v1/attachments`, then set its id here; `null` clears it.');
  S_.AssetModel.properties.image_attachment_id = modelImage;
  S_.AssetModelUpdate.properties.image_attachment_id = modelImage;
}
// M2 wave 1b (files): END
defineResource('StatusLabel', {
  props: {
    name: str({ minLength: 1, maxLength: 100 }),
    state_type: en(['deployable', 'deployed', 'pending', 'undeployable', 'archived', 'lost'], { description: 'Fixed state types; labels are configurable.' }),
    color: nstr({ pattern: '^#[0-9a-fA-F]{6}$' }),
    description: nstr(),
    position: int({ default: 0 }),
    is_default: bool({ default: false, description: 'Status given to newly created assets; exactly one non-archived label is the default.' }),
  },
  required: ['name', 'state_type'],
});
defineResource('CustomFieldDef', {
  props: {
    category_id: nuuid('Null = applies to every asset category.'),
    key: str({ pattern: '^[a-z][a-z0-9_]{0,62}$', description: 'Key inside `custom_data`; immutable after creation.' }),
    label: str({ minLength: 1, maxLength: 100 }),
    data_type: en(['text', 'long_text', 'number', 'boolean', 'date', 'select', 'multiselect', 'url', 'email']),
    required: bool({ default: false }),
    options: { type: ['array', 'null'], items: obj({ value: str(), label: str() }, ['value']), description: 'Required for select / multiselect.' },
    validation: { type: ['object', 'null'], additionalProperties: true, description: 'e.g. `{"min":0,"max":100}` or `{"pattern":"^[A-Z]{2}-\\\\d+$"}`.' },
    help_text: nstr(),
    position: int({ default: 0 }),
    show_in_list: bool({ default: false }),
  },
  required: ['key', 'label', 'data_type'],
});

// ---------------------------------------------------------------- M2 base resources
defineResource('Location', {
  props: {
    parent_id: nuuid('Parent location; null = root. Moving a location re-parents its subtree.'),
    company_id: uuid('Defaults to the tenant default company.'),
    name: str({ minLength: 1, maxLength: 200 }),
    kind: en(['site', 'building', 'floor', 'room', 'storage', 'vehicle', 'other'], { default: 'other' }),
    code: nstr(),
    address: { oneOf: [S('Address'), { type: 'null' }] },
    latitude: { type: ['number', 'null'], minimum: -90, maximum: 90 },
    longitude: { type: ['number', 'null'], minimum: -180, maximum: 180 },
    notes: nstr(),
    // 0.8.6 (AUDIT B.127): the main site (head office)
    is_main_site: bool({ default: false, description: '0.8.6: the organisation\'s **main site** (head office): at most one location of an organisation, never an archived one. The web form and the phone app preselect it as the location of a new asset; the API itself never fills a location in. Setting `true` moves the mark from the previous main site (that location is updated too, with its own audit entry); `false` leaves the organisation without one. Archiving the main site clears it. Refused with `403 forbidden` to a principal limited to some locations (M2-LOC-03): the main site is organisation-wide.' }),
  },
  required: ['name'],
  readOnly: {
    depth: ro(int({ description: 'Distance from the root (a root has depth 0). The hierarchy is limited to depth 9, i.e. ten levels.' })),
    ancestor_ids: ro(arr(uuid(), { description: 'Root..self.' })),
    // [M2-W1] counts, computed per request
    asset_count: ro(int({ minimum: 0, description: 'Live (not archived) assets located here **or in any descendant** location.' })),
    direct_asset_count: ro(int({ minimum: 0, description: 'Live assets located exactly here.' })),
    child_count: ro(int({ minimum: 0, description: 'Live direct child locations.' })),
  },
});
defineResource('Person', {
  props: {
    kind: en(['employee', 'student', 'contractor', 'external'], { default: 'employee' }),
    display_name: str({ minLength: 1, maxLength: 200 }),
    first_name: nstr(),
    last_name: nstr(),
    email: nstr({ format: 'email' }),
    phone: nstr(),
    employee_ref: nstr({ description: 'Unique per tenant when set (employee / student number).' }),
    department_id: nuuid('[ED-17] A managed department (`POST /v1/departments`); `null` = none. Replaces the free-text department.'),
    job_title: nstr(),
    location_id: nuuid('Primary or home location.'),
    company_id: uuid(),
    status: en(['active', 'inactive'], { default: 'active' }),
    notes: nstr(),
  },
  required: ['display_name'],
  readOnly: {
    user_id: ro(nuuid('Linked login account, if this person can sign in.')),
    department: ro(nstr({ description: '[ED-17] The NAME of the linked department (read-only; write `department_id`). Kept so readers of the old free-text field keep working.' })),
    // [M2-W1] computed per request
    assets_held: ro(int({ minimum: 0, description: 'Number of assets currently checked out to this person.' })),
    // [ED-33] the login's own automatic record (v0.2.8)
    is_login_placeholder: ro(bool({ description: "[ED-33] True for the login account's own automatic person record: the one the system made when the login was created (ED-15) or after an unlink, never chosen by anybody (`user_id` set, no `created_by` and no `updated_by`: a person that was linked to the login, or edited, is not). Such a record cannot be unlinked (409); link the login to a real person instead (`POST /v1/people/{id}/link-user`)." })),
  },
});
// [M2-W1] Deactivating a person who still holds assets is refused (409 with `usage.open_assignments`) unless
// the update says `force: true` together with a `reason` (recorded in the audit trail). Not stored on the person.
S_.PersonUpdate.properties.force = bool({ default: false, description: 'With `status: "inactive"`: deactivate even though the person still holds assets. Needs `reason`. Not stored on the person.' });
S_.PersonUpdate.properties.reason = str({ minLength: 1, maxLength: 500, description: 'Why a forced deactivation is justified (audit trail). Ignored without `force`.' });
// [DEPT] BEGIN - managed departments (ED-17; founder request 2026-11-24)
defineResource('Department', {
  description: 'A managed department: chosen from a list instead of typed, so the same department is never spelled three ways. People and assets reference it by id.',
  props: {
    name: str({ minLength: 1, maxLength: 200, description: 'Unique among the live departments of the tenant, ignoring case and surrounding spaces (409 `conflict`, pointer `/name`).' }),
    code: nstr({ maxLength: 50, description: 'Short code or cost-centre number; unique among live departments when set (409, pointer `/code`). An empty string means none.' }),
    description: nstr({ maxLength: 2000 }),
    manager_person_id: nuuid('The head of the department: a live person (422 on `/manager_person_id` otherwise).'),
  },
  required: ['name'],
  readOnly: {
    manager_name: ro(nstr({ description: 'Display name of the manager.' })),
    person_count: ro(int({ minimum: 0, description: 'Live (not archived) people in this department. Present on the department endpoints only.' })),
    asset_count: ro(int({ minimum: 0, description: 'Live (not archived) assets owned by this department. Present on the department endpoints only.' })),
  },
});
// [DEPT] END
defineResource('Accessory', {
  props: {
    category_id: uuid('An accessory-kind category.'),
    name: str({ minLength: 1, maxLength: 200 }),
    manufacturer_id: nuuid(),
    vendor_id: nuuid(),
    location_id: nuuid(),
    company_id: uuid(),
    model_number: nstr(),
    qty_total: int({ minimum: 0 }),
    min_qty: int({ minimum: 0, default: 0, description: 'Low-stock alert threshold on available quantity.' }),
    purchase_date: ndate(),
    purchase_cost: { oneOf: [S('Money'), { type: 'null' }], description: 'Per-unit or total cost; unit semantics are tenant convention.' },
    notes: nstr(),
  },
  required: ['category_id', 'name', 'qty_total'],
  // [M2-W2 ACC] units out and available are computed per request from the open assignments (never stored)
  readOnly: {
    qty_checked_out: ro(int({ minimum: 0, description: 'Units still out: the sum of `quantity - quantity_returned` over the open assignments.' })),
    qty_available: ro(int({ description: '`qty_total - qty_checked_out`: what can be checked out right now.' })),
    low_stock: ro(bool({ description: 'True while `min_qty > 0` and `qty_available <= min_qty`.' })),
    label_code: ro(str({ description: 'Opaque QR payload of the label: `GET /v1/scan/resolve?code=` answers it with `entity_type: accessory`.' })),
  },
});
// [M2-W2 ACC] the computed members are always present in a response
S_.Accessory.required.push('qty_checked_out', 'qty_available', 'low_stock', 'label_code');
defineResource('Consumable', {
  props: {
    category_id: uuid('A consumable-kind category.'),
    name: str({ minLength: 1, maxLength: 200 }),
    manufacturer_id: nuuid(),
    vendor_id: nuuid(),
    location_id: nuuid(),
    company_id: uuid(),
    model_number: nstr(),
    unit: str({ default: 'each' }),
    min_qty: int({ minimum: 0, default: 0, description: 'Low-stock alert threshold.' }),
    unit_cost: { oneOf: [S('Money'), { type: 'null' }] },
    notes: nstr(),
  },
  required: ['category_id', 'name'],
  createOnly: { initial_qty: int({ minimum: 0, default: 0, description: 'Creates an initial `receive` stock movement.' }) },
  // [M2-W2 ACC] `qty_on_hand` is the balance of the ledger: only stock movements change it
  readOnly: {
    qty_on_hand: ro(int({ minimum: 0, description: 'Changed only through stock movements; always the sum of the ledger.' })),
    low_stock: ro(bool({ description: 'True while `min_qty > 0` and `qty_on_hand <= min_qty`.' })),
    label_code: ro(str({ description: 'Opaque QR payload of the label: `GET /v1/scan/resolve?code=` answers it with `entity_type: consumable`.' })),
  },
});
S_.Consumable.required.push('qty_on_hand', 'low_stock', 'label_code');
defineResource('LoanerPool', {
  description: 'A loaner pool (ED-20): a named set of spare devices (a Chromebook cart, a laptop trolley) with loan rules. An asset belongs to at most one pool.',
  props: {
    name: str({ minLength: 1, maxLength: 200, description: 'Unique among the live pools of the tenant, ignoring case and surrounding spaces (409 `conflict`, pointer `/name`).' }),
    description: nstr(),
    home_location_id: nuuid('Where returned devices go back to: a quick return moves the asset here unless the request names another location.'),
    default_loan_days: { type: ['integer', 'null'], minimum: 1, description: 'Length of a loan when the request has no `expected_return`: today (UTC) + this many days. null (the default) = the organisation\'s `default_expected_return_days` (`GET /v1/settings/custody`), else 7 (ED-24); the result is never longer than `max_loan_days`.' },
    max_loan_days: { type: ['integer', 'null'], minimum: 1, description: 'Longest a loan may run, counted from the day it started (also bounds an extension). Must be >= default_loan_days when that is set; null = no limit.' },
    max_loans_per_person: { type: ['integer', 'null'], minimum: 1, description: 'Most open loans one person may hold from this pool at once (409 `loan-limit-reached`); null = no limit.' },
    eligible_person_kinds: { type: ['array', 'null'], items: en(['employee', 'student', 'contractor', 'external']), minItems: 1, uniqueItems: true, description: 'Kinds of people who may borrow from the pool (422 `not-eligible` otherwise); null = every kind.' },
    owner_user_id: nuuid('The user told about overdue loans of this pool in addition to the borrower; without one the users who hold `loaner:manage` are told.'),
    is_active: bool({ default: true, description: 'false = the pool lends nothing (409 `loaner-pool-inactive`) but keeps its members and open loans.' }),
    email_borrowers_without_login: { type: ['boolean', 'null'], description: 'Whether a borrower who has no login account but has an e-mail address gets the due-soon and overdue e-mails (no in-app notification, there is no account). null (the default) = automatic: every kind of person except students; true = every borrower with an address; false = nobody (ED-24). Overdue loans are always also reported to the pool owner or the loaner managers.' },
  },
  required: ['name'],
  readOnly: {
    effective_default_loan_days: ro(int({ minimum: 1, description: 'The loan length a request without `expected_return` gets right now: `default_loan_days`, else the organisation\'s `default_expected_return_days`, else 7, cut to `max_loan_days` (ED-24). What the loaner desk pre-fills.' })),
    member_count: ro(int({ minimum: 0, description: 'Live (not archived) assets in the pool.' })),
    available_count: ro(int({ minimum: 0, description: 'Members that can be lent right now: not archived, in a `deployable` state and not checked out.' })),
    checked_out_count: ro(int({ minimum: 0, description: 'Members that are checked out (a loan from the pool or a regular check-out).' })),
    overdue_count: ro(int({ minimum: 0, description: 'Checked-out members whose `expected_return` is before today (UTC).' })),
    due_today_count: ro(int({ minimum: 0, description: 'Checked-out members whose `expected_return` is today (UTC).' })),
  },
});
S_.LoanerPool.required.push('effective_default_loan_days', 'email_borrowers_without_login', 'member_count', 'available_count', 'checked_out_count', 'overdue_count', 'due_today_count');
defineResource('Repair', {
  description: 'Repair / maintenance log entry (table `maintenance_record`).',
  props: {
    asset_id: uuid(),
    kind: en(['repair', 'maintenance', 'inspection', 'upgrade'], { default: 'repair' }),
    title: str({ minLength: 1, maxLength: 200 }),
    description: nstr(),
    reported_at: dt(),
    started_at: ndt(),
    vendor_id: nuuid(),
    performed_by_person_id: nuuid(),
    ticket_ref: nstr(),
    cost: { oneOf: [S('Money'), { type: 'null' }] },
    restore_status_id: nuuid('Asset status restored on completion. Defaults to the asset status before the repair opened.'),
    status: en(['open', 'in_progress', 'cancelled'], { default: 'open', description: 'Completion happens through `POST /v1/repairs/{id}/complete`.' }),
  },
  required: ['asset_id', 'title'],
  createOnly: { set_status_id: uuid('Status label to put the asset in while the repair is open (typically an undeployable label such as "In repair").') },
  readOnly: { completed_at: ro(ndt()), resolution_notes: ro(nstr()) },
});
// repair status on read also includes "completed"
S_.Repair.properties.status = en(['open', 'in_progress', 'completed', 'cancelled']);

// ---------------------------------------------------------------- assets
const assetProps = {
  asset_tag: str({ minLength: 1, maxLength: 64, pattern: '^\\S+$', description: 'Unique per tenant (case-insensitive). If omitted on create, generated from the category `tag_prefix`.' }),
  name: nstr({ maxLength: 200 }),
  serial: nstr(),
  category_id: uuid('An asset-kind category. Must equal the model\'s category when a model is set.'),
  model_id: nuuid(),
  status_id: uuid('Defaults to the tenant default status label.'),
  location_id: nuuid(),
  department_id: nuuid('[ED-17] The owning / cost-centre department (optional); where the asset is stays `location_id`.'),
  company_id: uuid('Defaults to the tenant default company.'),
  vendor_id: nuuid(),
  parent_asset_id: nuuid('Parent asset (e.g. a laptop in a cart).'),
  purchase_date: ndate(),
  purchase_cost: { oneOf: [S('Money'), { type: 'null' }] },
  order_number: nstr(),
  warranty_end: ndate(),
  notes: nstr(),
  custom_data: S('CustomData'),
  external_source: nstr({ description: 'Origin system, e.g. `snipe_it`, `google_admin`. Set together with `external_id`.' }),
  external_id: nstr(),
};
S_.AssignmentSummary = obj({
  assignment_id: uuid(),
  target_type: en(['person', 'location', 'asset']),
  target_id: uuid(),
  target_name: nstr(),
  checked_out_at: dt(),
  expected_return: ndate(),
  overdue: bool({ description: '[M2-W1] Computed: the assignment is open and `expected_return` is before today (UTC).' }),
  loaner_pool_id: nuuid(),
}, ['assignment_id', 'target_type', 'target_id', 'checked_out_at']);
S_.AssetDisposal = obj({
  disposed_on: date(),
  reason: en(['sold', 'donated', 'recycled', 'scrapped', 'stolen', 'returned_to_vendor', 'other']),
  note: nstr(),
}, ['disposed_on', 'reason'], { description: '[M2-W1] Why and when the asset left the inventory.' });
S_.Asset = obj({
  ...baseRead(true),
  ...assetProps,
  label_code: ro(str({ description: 'Opaque, unguessable code encoded in the QR label URL.' })),
  current_assignment: ro({ oneOf: [S('AssignmentSummary'), { type: 'null' }], description: 'Open custody period, or null when in stock.' }),
  // [M2-W1] disposal (M2-LIFE-05)
  disposal: ro({ oneOf: [S('AssetDisposal'), { type: 'null' }], description: 'Set once the asset was disposed of (`POST /v1/assets/{id}/dispose`); null otherwise.' }),
  status: ro(obj({ id: uuid(), name: str(), state_type: str() }, ['id', 'name', 'state_type'])),
  expanded: ro(obj({}, [], { additionalProperties: true, description: 'Related objects requested through `expand` (model, category, location, vendor, department).' })),
}, ['id', 'asset_tag', 'category_id', 'status_id', 'custom_data']);
S_.AssetCreate = obj({ ...assetProps, asset_tag: { ...assetProps.asset_tag, description: assetProps.asset_tag.description } }, ['category_id'], { additionalProperties: false });
S_.AssetUpdate = obj({ ...assetProps }, [], { additionalProperties: false, description: 'Partial update (merge semantics). `custom_data` is merged per key; set a key to null to remove it. Changing status or location writes history events.' });
S_.AssetList = obj({ data: arr(S('Asset')), page: S('PageInfo') }, ['data', 'page']);
// M2 wave 1b (files): BEGIN - the primary picture of an asset (M2-FILE-03). Not on create: an attachment needs its owner to exist.
{
  const assetImage = nuuid('Primary picture: an image attachment (`entity_type=asset`) of this asset. Upload it with `POST /v1/attachments`, then set its id here; `null` clears it. Not accepted on create.');
  S_.Asset.properties.image_attachment_id = assetImage;
  S_.AssetUpdate.properties.image_attachment_id = assetImage;
}
// M2 wave 1b (files): END

S_.ScanResolveResult = obj({
  // [M2-INT] `serial`: the exact device serial number is accepted too
  match_type: en(['label_code', 'asset_tag', 'serial'], { description: 'What the code was: the opaque `label_code` of the label, the `asset_tag`, or the device `serial` (checked in that order).' }),
  asset: S('Asset'),
  allowed_actions: arr(en(['checkout', 'checkin', 'transfer', 'update', 'open_repair']), { description: 'Actions valid for the asset in its current state and for the caller.' }),
  // M2 wave 1b (scan codes): BEGIN
  entity_type: en(['asset'], { description: 'Kind of record the code identifies: always `asset` in this result. Accessories and consumables are answered with their own results (`ScanResolveAccessoryResult`, `ScanResolveConsumableResult`; see `ScanResolveResponse`), so branch on this field.' }),
  // M2 wave 1b (scan codes): END
}, ['match_type', 'entity_type', 'asset', 'allowed_actions']);

// [M2-W2 ACC]: BEGIN - scan resolve answers accessories and consumables too (their own `entity_type`).
// `ScanResolveResult` above stays the answer for an asset; the 200 response of `resolveScan` is a oneOf of the
// three results, told apart by `entity_type`.
S_.ScanResolveAccessoryResult = obj({
  match_type: en(['label_code'], { description: 'Accessories are found by their `label_code` only.' }),
  entity_type: en(['accessory']),
  accessory: S('Accessory'),
  allowed_actions: arr(en(['checkout', 'checkin', 'update']), { description: '`checkout`: the caller may check units out and some are available. `checkin`: the caller may return units and some are out. `update`: the caller may edit the accessory.' }),
}, ['match_type', 'entity_type', 'accessory', 'allowed_actions'], { description: 'A scanned accessory label.' });
S_.ScanResolveConsumableResult = obj({
  match_type: en(['label_code']),
  entity_type: en(['consumable']),
  consumable: S('Consumable'),
  allowed_actions: arr(en(['issue', 'receive', 'adjust', 'update']), { description: '`issue` (consume) needs stock on hand; `receive` and `adjust` need `consumable:adjust`; `update` needs `consumable:manage`.' }),
}, ['match_type', 'entity_type', 'consumable', 'allowed_actions'], { description: 'A scanned consumable label.' });
S_.ScanResolveResponse = {
  description: 'What a scanned code identifies. Branch on `entity_type`.',
  oneOf: [S('ScanResolveResult'), S('ScanResolveAccessoryResult'), S('ScanResolveConsumableResult')],
  discriminator: { propertyName: 'entity_type', mapping: { asset: '#/components/schemas/ScanResolveResult', accessory: '#/components/schemas/ScanResolveAccessoryResult', consumable: '#/components/schemas/ScanResolveConsumableResult' } },
};
// [M2-W2 ACC]: END

// ---------------------------------------------------------------- custody
S_.Assignment = obj({
  id: ro(uuid()),
  asset_id: nuuid(),
  accessory_id: nuuid(),
  person_id: nuuid(),
  location_id: nuuid(),
  target_asset_id: nuuid(),
  quantity: int({ minimum: 1 }),
  quantity_returned: int({ minimum: 0, description: 'Units already returned. Always 0 while an asset is out and 1 once it is checked in; for accessories it grows with each partial return. `0 <= quantity_returned <= quantity`, and the assignment is closed (`checked_in_at` set) exactly when `quantity_returned = quantity`. Outstanding units = `quantity - quantity_returned`.' }),
  loaner_pool_id: nuuid(),
  checked_out_at: dt(),
  checked_out_by: nuuid(),
  expected_return: ndate(),
  checked_in_at: ndt(),
  checked_in_by: nuuid(),
  checkin_location_id: nuuid(),
  acceptance_state: en(['not_required', 'pending', 'accepted', 'declined']),
  note: nstr(),
  checkin_note: nstr(),
  // [M2-INT] condition recorded at check-in
  checkin_condition: { type: ['string', 'null'], enum: ['good', 'fair', 'poor', 'damaged', null], description: 'Condition of the asset when it came back (`CheckinRequest.condition`); `null` while the assignment is open or when none was stated.' },
  // [M2-W1]
  attachment_ids: arr(uuid(), { description: 'Photos / signatures linked at check-out (ids only; the attachments service owns the files).' }),
  checkin_attachment_ids: arr(uuid(), { description: 'Photos linked at check-in.' }),
  overdue: bool({ description: 'Computed: the assignment is open and `expected_return` is before today (UTC).' }),
  asset_tag: nstr({ description: 'Tag of the asset; present in the assignment lists of a person and of an asset.' }),
  asset_name: nstr({ description: 'Name of the asset; present together with `asset_tag`.' }),
  // [M2-W2 ACC] accessory assignments
  accessory_name: nstr({ description: 'Name of the accessory; present in the assignment lists of a person and of an accessory (accessory assignments only).' }),
  target_name: nstr({ description: 'Display name of the person, location or asset the units are with; present in the assignment list of an accessory.' }),
}, ['id', 'quantity', 'quantity_returned', 'checked_out_at', 'acceptance_state'], { description: 'One custody period. Exactly one of asset_id / accessory_id and exactly one of person_id / location_id / target_asset_id is set.' });
S_.AssignmentList = obj({ data: arr(S('Assignment')), page: S('PageInfo') }, ['data', 'page']);
S_.CheckoutRequest = {
  allOf: [S('AssignmentTarget'), obj({
    expected_return: date({ description: 'Required for loaner pool check-outs.' }),
    note: str({ maxLength: 2000 }),
    acceptance_required: bool({ default: false, description: 'Creates the assignment with `acceptance_state=pending`.' }),
    attachment_ids: arr(uuid(), { description: 'Photos/signatures uploaded against the asset beforehand (`POST /v1/attachments` with `entity_type=asset`; `pending` or `clean`). They are linked to the new assignment and then list under it (`entity_type=assignment`). `422` with the pointer `/attachment_ids/<index>` when an id is unknown, belongs to another asset or organisation, or was rejected (infected, error).', maxItems: 10 }),
    // [M2-INT]
    status_label_id: uuid('Status to give the asset: a non-archived label of type `deployed`. Default: the organisation\'s first deployed label.'),
  })],
  description: 'Check an asset out to a person, location or another asset.',
};
S_.CheckinRequest = obj({
  checkin_location_id: nuuid('Where the asset is now; also updates the asset location.'),
  status_id: nuuid('Status to set on check-in (default: the tenant default deployable status).'),
  // [M2-INT]
  condition: en(['good', 'fair', 'poor', 'damaged'], { description: 'Condition of the asset as it comes back; stored on the assignment (`checkin_condition`) and shown in the history.' }),
  note: str({ maxLength: 2000 }),
  attachment_ids: arr(uuid(), { maxItems: 10, description: 'Photos uploaded against the asset beforehand (`pending` or `clean`); linked to the closed assignment, same rules and `422` pointers as at check-out.' }),
});
S_.TransferRequest = {
  allOf: [S('AssignmentTarget'), obj({
    to_location_id: nuuid('Physical destination, if different from the new assignee\'s location.'),
    expected_return: date(),
    reason: str({ maxLength: 500 }),
    note: str({ maxLength: 2000 }),
    attachment_ids: arr(uuid(), { maxItems: 10, description: 'Photos uploaded against the asset beforehand; linked to the new assignment (same rules and `422` pointers as at check-out).' }),
  })],
  description: 'Atomic hand-over: closes the current assignment (if any) and opens a new one to the given target.',
};
S_.Transfer = obj({
  id: ro(uuid()),
  asset_id: uuid(),
  from_assignment_id: nuuid(),
  to_assignment_id: uuid(),
  from_location_id: nuuid(),
  to_location_id: nuuid(),
  reason: nstr(),
  note: nstr(),
  transferred_at: dt(),
  transferred_by: nuuid(),
}, ['id', 'asset_id', 'to_assignment_id', 'transferred_at']);
S_.CustodyResult = obj({
  asset: S('Asset'),
  assignment: S('Assignment'),
}, ['asset', 'assignment'], { description: 'Result of a check-out or check-in: the **updated asset** (status, location and `current_assignment` reflect the change; its new `ETag` is also in the response header) and the assignment that was opened (check-out) or closed (check-in).' });
S_.TransferResult = obj({
  asset: S('Asset'),
  transfer: S('Transfer'),
  assignment: S('Assignment'),
}, ['asset', 'transfer', 'assignment'], { description: 'Result of a transfer: the **updated asset** (new `ETag` also in the header), the `Transfer` record and the newly opened assignment.' });
S_.HistoryEvent = obj({
  id: uuid(),
  asset_id: uuid(),
  at: dt(),
  event_type: en(['created', 'updated', 'status_changed', 'location_changed', 'checked_out', 'checked_in', 'transferred', 'repair_opened', 'repair_completed', 'archived', 'restored', 'label_printed', 'imported', 'custody_undone', 'receipt_confirmed', 'receipt_reported', 'receipt_sorted']),
  actor_type: en(['user', 'api_key', 'integration', 'system']),
  actor_id: nuuid(),
  actor: { oneOf: [obj({ id: uuid(), display_name: str() }, ['id', 'display_name']), { type: 'null' }], description: 'Who did it, resolved for display (the user, or the API key name for `actor_type: api_key`); null for system events or when the user no longer exists.' },
  asset_tag: nstr({ description: '[M2-W1] Tag of the asset, so a per-person timeline can label its entries.' }),
  assignment_id: nuuid(),
  transfer_id: nuuid(),
  summary: nstr(),
  // [M2-INT] payload shapes per event type
  payload: { type: 'object', additionalProperties: true, description: [
    'Event details; the keys depend on `event_type` (all ids are uuids, names are display strings, optional keys are absent when empty):',
    '',
    '- `created`: `{status_id, location_id, cloned_from?}`',
    '- `updated`: `{fields: string[]}`, the names of the fields that changed',
    '- `status_changed`: `{from, to, from_name, to_name}` (status label ids and names); a lost/found mark adds `action: "lost" | "found"` and `note?`',
    '- `location_changed`: `{from, to, from_name, to_name, note?}` (location ids, `null` when unknown)',
    '- `checked_out`: `{assignment_id, target_type: "person"|"location"|"asset", target_id, target_name, expected_return, status: {from, to, from_id, to_id}, note?, attachment_ids?}`',
    '- `checked_in`: `{assignment_id, target_type, target_id, target_name, status: {from, to, from_id, to_id}, location?: {from, to}, condition?: "good"|"fair"|"poor"|"damaged", note?, attachment_ids?}`',
    '- `transferred`: `{from: {type, id, name} | null, to: {type, id, name}, from_assignment_id, to_assignment_id, status?: {from, to, from_id, to_id} (only for a transfer out of stock), location?: {from, to}, reason?, note?, attachment_ids?}`',
    '- `custody_undone` ([M2-UX-02, ED-23]): written by `POST /v1/assets/{id}/undo-custody` next to (never instead of) the event it reverses: `{undone: "checkout"|"checkin"|"transfer", undone_event_type, undone_assignment_id, assignment_id?, target_type?, target_id?, target_name?, status: {from, to}, location?: {from, to}}`',
    '- `receipt_confirmed`, `receipt_reported` (V1.1-6, ED-109): the receiver confirmed the hand-over, or said it is not right: `{assignment_id, via: "email"|"on_the_spot", device?: "web"|"phone"}`; an answer from the e-mailed link has `actor_type: system`. The typed name and the words are on the assignment only (`GET /v1/assignments/{id}/receipt`)',
    '- `receipt_sorted` (V1.1-6, ED-109): a reported hand-over was marked as sorted: `{assignment_id}`',
    '- `archived`: `{}`; when the asset was disposed of: `{disposal: {disposed_on, reason, note}, from, to, from_name, to_name}`',
    '- `restored`: `{}` or `{was_disposed: true}`',
    '- `label_printed` ([M2-W2 LABELS]): `{batch_id, template_key, copies}`; the actor is the user (or API key) that requested the label batch',
    '- `repair_opened`, `repair_completed`, `imported`: reserved for later milestones (an empty object until then)',
  ].join('\n') },
}, ['id', 'asset_id', 'at', 'event_type', 'actor_type']);
S_.HistoryEventList = obj({ data: arr(S('HistoryEvent')), page: S('PageInfo') }, ['data', 'page']);
S_.AccessoryCheckoutRequest = {
  allOf: [S('AssignmentTarget'), obj({
    quantity: int({ minimum: 1, default: 1 }),
    expected_return: date(),
    note: str({ maxLength: 2000 }),
  })],
};
S_.AccessoryCheckinRequest = obj({
  assignment_id: uuid('The open assignment being returned.'),
  quantity: int({ minimum: 1, description: 'Units being returned now; defaults to everything still outstanding (`quantity - quantity_returned`). A partial return adds to `quantity_returned` and leaves the assignment open; the return that brings `quantity_returned` up to `quantity` closes it. More than the outstanding units is rejected with 422.' }),
  note: str({ maxLength: 2000 }),
}, ['assignment_id']);

// consumables
S_.StockMovement = obj({
  id: ro(uuid()),
  consumable_id: uuid(),
  qty_delta: int({ description: 'Non-zero; negative = stock leaves.' }),
  reason: en(['receive', 'issue', 'return', 'adjust', 'correction']),
  person_id: nuuid(),
  note: nstr(),
  balance_after: int({ minimum: 0, description: 'Stock on hand right after this movement.' }),
  by_user_id: nuuid(),
  at: dt(),
  // [M2-W2 ACC] display names, present in the stock lists
  consumable_name: nstr({ description: 'Name of the consumable; present in the lists.' }),
  person_name: nstr({ description: 'Name of the person the stock was issued to / returned by; present in the lists.' }),
}, ['id', 'consumable_id', 'qty_delta', 'reason', 'balance_after', 'at']);
S_.StockMovementCreate = obj({
  qty_delta: { type: 'integer', not: { const: 0 }, description: 'Non-zero. The sign must match the reason: `receive` and `return` are positive, `issue` is negative, `adjust` and `correction` either way (422 `validation` otherwise). Rejected with 409 `insufficient-stock` if it would make stock negative.' },
  reason: en(['receive', 'issue', 'return', 'adjust', 'correction'], { description: '`receive`: stock arrives. `issue`: stock is consumed (optionally by a person). `return`: unused stock comes back. `adjust` / `correction`: the count differs from the ledger; these two need a `note` saying why.' }),
  person_id: nuuid('Who it was issued to / returned by.'),
  note: str({ maxLength: 2000, description: 'Required (non-blank) for `adjust` and `correction`.' }),
}, ['qty_delta', 'reason'], { additionalProperties: false });
S_.StockMovementList = obj({ data: arr(S('StockMovement')), page: S('PageInfo') }, ['data', 'page']);

// loaners
// [LOAN] BEGIN - loaner pools, quick loans, overdue, dashboard (ED-20, ED-21, ADR 0011)
S_.LoanerPoolMember = obj({ asset_id: uuid(), loaner_pool_id: uuid(), added_at: dt(), available: bool({ description: 'Can be lent right now: not archived, in a `deployable` state and not checked out.' }), asset: S('Asset') }, ['asset_id', 'loaner_pool_id', 'added_at', 'available']);
S_.LoanerPoolMemberList = obj({ data: arr(S('LoanerPoolMember')), page: S('PageInfo') }, ['data', 'page']);
S_.LoanerPoolMembersBulk = obj({ ids: bulkIds() }, ['ids'], { additionalProperties: false, description: 'Asset ids (at most 100).' });
S_.LoanerPoolMemberBulkResult = obj({
  results: arr(obj({
    index: int(),
    status: int({ description: 'HTTP status the single-asset operation would have returned (201 added, 204 removed).' }),
    data: S('LoanerPoolMember'),
    error: S('Problem'),
  }, ['index', 'status'])),
  summary: obj({ total: int(), succeeded: int(), failed: int() }, ['total', 'succeeded', 'failed']),
}, ['results', 'summary']);
S_.LoanerCheckoutRequest = obj({
  person_id: uuid(),
  asset_id: uuid('A specific pool member. If omitted, the next available member is chosen (ED-24: the member idle the longest, a device never lent first, ties by the lowest asset tag; the answer names it).'),
  expected_return: date({ description: 'Defaults to today (UTC) + the pool\'s `default_loan_days`, else + the organisation\'s `default_expected_return_days`, else + 7 days (ED-24), cut to `max_loan_days`; an explicit date must not exceed the start day + pool.max_loan_days.' }),
  note: str({ maxLength: 2000 }),
}, ['person_id'], { additionalProperties: false });
S_.PersonBrief = obj({
  id: uuid(),
  display_name: str(),
  kind: en(['employee', 'student', 'contractor', 'external']),
  email: nstr(),
  employee_ref: nstr(),
}, ['id', 'display_name', 'kind'], { description: 'The borrower a scan resolved to.' });
S_.QuickLoanRequest = obj({
  person_id: uuid('The borrower by id. Exactly one of `person_id` and `borrower`.'),
  borrower: str({ minLength: 1, maxLength: 254, description: 'The borrower as scanned or typed: the exact email address or the exact `employee_ref` (the badge / student number), matched case-insensitively. Exactly one of `person_id` and `borrower`. 422 (pointer `/borrower`, code `not-found`) when nobody matches, 409 `conflict` when the text matches two different people.' }),
  codes: arr(str({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 50, description: 'The devices: the opaque QR `label_code` (or the whole label URL), the asset tag or the exact serial number, as `GET /v1/scan/resolve` accepts them. Several devices per borrower in one request.' }),
  expected_return: date({ description: 'One due date for every device. Defaults like `LoanerCheckoutRequest.expected_return` (pool default, organisation default, 7 days); must not exceed the start day + pool.max_loan_days.' }),
  note: str({ maxLength: 2000 }),
}, ['codes'], {
  additionalProperties: false,
  oneOf: [{ required: ['person_id'] }, { required: ['borrower'] }],
  description: 'Quick check-out by scanning: one borrower, one or more devices.',
});
S_.QuickLoanResult = obj({
  person: S('PersonBrief'),
  loaner_pool_id: uuid(),
  expected_return: date({ description: 'The due date that applied (the request\'s, or the pool default).' }),
  results: arr(obj({
    index: int({ description: 'Position of the code in the request.' }),
    code: str({ description: 'The code as sent.' }),
    status: int({ description: '201 when the loan was opened, otherwise the status of the problem.' }),
    data: S('CustodyResult'),
    error: S('Problem'),
  }, ['index', 'code', 'status'])),
  summary: obj({ total: int(), succeeded: int(), failed: int() }, ['total', 'succeeded', 'failed']),
}, ['person', 'loaner_pool_id', 'expected_return', 'results', 'summary'], { description: 'Per-device outcome of a quick check-out, in request order. A device that fails (unknown code, not in this pool, already out, borrower at the pool\'s limit...) does not stop the others.' });
S_.LoanReturnRequest = obj({
  codes: arr(str({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 100, description: 'The returned devices (label code or URL, asset tag or serial), as for a quick check-out.' }),
  loaner_pool_id: uuid('Only accept devices of this pool (422 `not-in-pool` for others).'),
  checkin_location_id: nuuid('Where the devices are now; default the pool\'s `home_location_id`.'),
  status_id: nuuid('Status to set on every device (default: the tenant default deployable status).'),
  condition: en(['good', 'fair', 'poor', 'damaged']),
  note: str({ maxLength: 2000 }),
}, ['codes'], { additionalProperties: false, description: 'Return by scanning: one or many devices, any borrowers.' });
S_.LoanReturnResult = obj({
  results: arr(obj({
    index: int({ description: 'Position of the code in the request.' }),
    code: str({ description: 'The code as sent.' }),
    status: int({ description: '200 when the device was checked in, otherwise the status of the problem.' }),
    data: S('CustodyResult'),
    error: S('Problem'),
  }, ['index', 'code', 'status'])),
  summary: obj({ total: int(), succeeded: int(), failed: int() }, ['total', 'succeeded', 'failed']),
}, ['results', 'summary'], { description: 'Per-device outcome of a quick return, in request order (the per-scan feedback of the bulk check-in screen). Returning a device that is not out is a per-item `409 asset-not-checked-out`.' });
S_.Loan = obj({
  id: uuid('The assignment id.'),
  asset_id: uuid(),
  asset_tag: str(),
  asset_name: nstr(),
  loaner_pool_id: uuid(),
  pool_name: str(),
  person_id: nuuid(),
  person_name: nstr(),
  person_email: nstr(),
  person_ref: nstr({ description: 'The borrower\'s `employee_ref` (badge, student number).' }),
  checked_out_at: dt(),
  expected_return: date(),
  returned_at: ndt({ description: 'When the device came back; null while it is out.' }),
  state: en(['on_loan', 'due_today', 'overdue', 'returned'], { description: '`on_loan` = out and due after today, `due_today`, `overdue` = out and due before today, `returned`. "Today" is the UTC date.' }),
  days_overdue: int({ minimum: 0, description: 'Whole days past the due date while `overdue`; 0 otherwise.' }),
  note: nstr(),
}, ['id', 'asset_id', 'asset_tag', 'loaner_pool_id', 'pool_name', 'checked_out_at', 'expected_return', 'state', 'days_overdue'], { description: 'A loan: one device out of a pool (an assignment with `loaner_pool_id`).' });
S_.LoanList = obj({ data: arr(S('Loan')), page: S('PageInfo') }, ['data', 'page']);
S_.LoanExtendRequest = obj({
  expected_return: date({ description: 'The new due date: later than the current one, not before today (UTC) and within the pool\'s `max_loan_days` counted from the day the loan started.' }),
  note: str({ maxLength: 500, description: 'Why (audit trail and history).' }),
}, ['expected_return'], { additionalProperties: false });
S_.OverdueCheckout = obj({
  assignment_id: uuid(),
  asset_id: uuid(),
  asset_tag: str(),
  asset_name: nstr(),
  person_id: nuuid(),
  location_id: nuuid(),
  target_asset_id: nuuid(),
  holder_name: nstr({ description: 'Display name of the person, location or asset the device is with.' }),
  loaner_pool_id: nuuid(),
  pool_name: nstr(),
  expected_return: date(),
  days_overdue: int({ minimum: 1 }),
}, ['assignment_id', 'asset_id', 'asset_tag', 'expected_return', 'days_overdue']);
S_.OverdueCheckoutList = obj({ data: arr(S('OverdueCheckout')), page: S('PageInfo') }, ['data', 'page']);
S_.LoanerDashboardPool = obj({
  id: uuid(),
  name: str(),
  is_active: bool(),
  member_count: int({ minimum: 0 }),
  available_count: int({ minimum: 0 }),
  checked_out_count: int({ minimum: 0, description: 'Members that are checked out (includes the overdue ones and those due today).' }),
  overdue_count: int({ minimum: 0 }),
  due_today_count: int({ minimum: 0 }),
  due_soon_count: int({ minimum: 0, description: 'Checked-out members due after today but within the tenant\'s `loan_reminder_days`.' }),
}, ['id', 'name', 'is_active', 'member_count', 'available_count', 'checked_out_count', 'overdue_count', 'due_today_count', 'due_soon_count']);
S_.LoanerActivity = obj({
  at: dt(),
  kind: en(['checked_out', 'checked_in']),
  assignment_id: uuid(),
  asset_id: uuid(),
  asset_tag: str(),
  asset_name: nstr(),
  person_id: nuuid(),
  person_name: nstr(),
  loaner_pool_id: uuid(),
  pool_name: str(),
  expected_return: date(),
}, ['at', 'kind', 'assignment_id', 'asset_id', 'asset_tag', 'loaner_pool_id', 'pool_name', 'expected_return']);
S_.LoanerDashboard = obj({
  as_of: date({ description: 'The UTC date the counts are for.' }),
  totals: obj({
    pools: int({ minimum: 0 }),
    members: int({ minimum: 0 }),
    available: int({ minimum: 0 }),
    checked_out: int({ minimum: 0 }),
    overdue: int({ minimum: 0 }),
    due_today: int({ minimum: 0 }),
    due_soon: int({ minimum: 0 }),
  }, ['pools', 'members', 'available', 'checked_out', 'overdue', 'due_today', 'due_soon']),
  pools: arr(S('LoanerDashboardPool')),
  recent: arr(S('LoanerActivity'), { maxItems: 20, description: 'The latest check-outs and returns of loans from the pools, newest first (at most 20).' }),
}, ['as_of', 'totals', 'pools', 'recent'], { description: 'Everything the loaner dashboard page shows, in one call. Each count has a list behind it: `GET /v1/loans` (`loaner_pool_id`, `state`) for out / overdue / due today, `GET /v1/loaner-pools/{id}/members?available=true` for available.' });
S_.CustodySettings = obj({
  default_expected_return_days: { type: ['integer', 'null'], minimum: 1, maximum: 366, description: 'Pre-fill for the expected return of a check-out or transfer: today + this many days; null = none. A hint for clients: the API never applies it to an ordinary check-out (one without `expected_return` stays open-ended); a loaner loan whose pool has no `default_loan_days` takes it (ED-24).' },
  loan_reminder_days: int({ minimum: 0, maximum: 30, default: 2, description: 'How many days before the due date a borrower of a loaner pool gets the "due soon" reminder; 0 = no reminder.' }),
}, ['default_expected_return_days', 'loan_reminder_days']);
S_.CustodySettingsUpdate = obj({
  default_expected_return_days: { type: ['integer', 'null'], minimum: 1, maximum: 366 },
  loan_reminder_days: int({ minimum: 0, maximum: 30 }),
}, [], { additionalProperties: false, description: 'Replaces the settings; an omitted member is reset to its default (`null` / 2).' });
// [LOAN] END

// repairs
S_.RepairCompleteRequest = obj({
  completed_at: dt({ description: 'Defaults to now.' }),
  resolution_notes: str({ maxLength: 4000 }),
  cost: { oneOf: [S('Money'), { type: 'null' }] },
  restore_status_id: nuuid('Overrides the repair\'s `restore_status_id`.'),
}, [], { additionalProperties: false });

// labels
// [M2-W2 LABELS] BEGIN - M2-TAG-02: fixed templates (read, calibrate) and asynchronous label batches (replaces the first
// draft's synchronous `POST /v1/labels/render`).
const LABEL_FIELD_VALUES = ['asset_tag', 'name', 'serial', 'location', 'model', 'organisation'];
S_.LabelTemplate = obj({
  id: uuid(),
  key: str({ description: 'Stable key, the `template_key` of a batch.' }),
  name: str(),
  page_size: en(['letter', 'a4', 'custom']),
  page_width_mm: { type: 'number' }, page_height_mm: { type: 'number' },
  label_width_mm: { type: 'number' }, label_height_mm: { type: 'number' },
  cols: int(), rows: int(),
  slots: int({ description: 'Labels per sheet (`cols` x `rows`): the upper bound of a batch\'s `start_position`.' }),
  margin_top_mm: { type: 'number' }, margin_left_mm: { type: 'number' },
  gap_x_mm: { type: 'number', description: 'Space between two columns of labels.' }, gap_y_mm: { type: 'number', description: 'Space between two rows of labels.' },
  offset_x_mm: { type: 'number', minimum: -10, maximum: 10, description: 'Calibration: shifts the whole sheet to the right (negative: left). Change it with `PATCH` after a test print (M2-TAG-04).' },
  offset_y_mm: { type: 'number', minimum: -10, maximum: 10, description: 'Calibration: shifts the whole sheet down (negative: up).' },
  code_type: en(['qr', 'code128', 'qr_and_code128'], { description: 'The codes the template draws unless a batch says otherwise.' }),
  fields: arr(en(LABEL_FIELD_VALUES), { description: 'The text lines the template prints unless a batch says otherwise, first line first.' }),
  is_system: bool({ description: 'System templates are fixed in the MVP (the editor arrives in v1.1): only the two calibration offsets can change.' }),
}, ['id', 'key', 'name', 'page_size', 'page_width_mm', 'page_height_mm', 'label_width_mm', 'label_height_mm', 'cols', 'rows', 'slots', 'offset_x_mm', 'offset_y_mm', 'code_type', 'fields', 'is_system']);
S_.LabelTemplateList = obj({ data: arr(S('LabelTemplate')) }, ['data']);
S_.LabelTemplateUpdate = obj({
  offset_x_mm: { type: 'number', minimum: -10, maximum: 10, multipleOf: 0.01 },
  offset_y_mm: { type: 'number', minimum: -10, maximum: 10, multipleOf: 0.01 },
}, [], { additionalProperties: false, minProperties: 1, description: 'Calibration of a fixed template. At least one offset.' });
S_.LabelAssetFilter = obj({
  q: str({ minLength: 1, maxLength: 200 }),
  archived: en(['exclude', 'include', 'only'], { default: 'exclude' }),
  tag: str(), serial: str(),
  status_id: arr(uuid(), { maxItems: 200 }),
  state_type: arr(en(['deployable', 'deployed', 'pending', 'undeployable', 'archived', 'lost'])),
  category_id: arr(uuid(), { maxItems: 200 }),
  model_id: arr(uuid(), { maxItems: 200 }),
  manufacturer_id: uuid(),
  location_id: uuid(),
  include_sublocations: bool({ default: true }),
  assigned: bool(), assigned_person_id: uuid(), overdue: bool(),
  company_id: uuid(), vendor_id: uuid(), parent_asset_id: uuid(),
  import_job_id: uuid('[ED-38] The assets this import created ("Print labels for the new assets").'),
  receipt_id: uuid('[ED-42] The assets received together by this receipt (`POST /v1/asset-receipts`, "Print labels for these assets").'),
  warranty_end_before: date(), warranty_end_after: date(),
  purchase_date_from: date(), purchase_date_to: date(),
  updated_since: dt(),
  sort: str({ description: 'As the `sort` of `GET /v1/assets` (`asset_tag` by default here, so a sheet reads in tag order).', maxLength: 200 }),
}, [], { additionalProperties: false, description: 'The filters of `GET /v1/assets` that narrow the set (no paging, no `cf[...]` custom-field filters), as JSON: lists are arrays, flags are booleans.' });
S_.LabelBatchCreate = obj({
  template_key: str({ description: 'Key from `GET /v1/labels/templates`.' }),
  asset_ids: arr(uuid(), { minItems: 1, maxItems: 2000, uniqueItems: true, description: 'The assets, printed in this order. Send this or `filter`.' }),
  filter: S('LabelAssetFilter'),
  start_position: int({ minimum: 1, maximum: 1000, default: 1, description: '1-based slot of the first label on the first sheet (re-use a partly used sheet); at most the template\'s `slots`. Slots are numbered row by row, left to right.' }),
  copies: int({ minimum: 1, maximum: 10, default: 1, description: 'Labels per asset, printed next to each other.' }),
  codes: arr(en(['qr', 'code128']), { maxItems: 2, uniqueItems: true, description: 'Which codes to draw; default: the template\'s `code_type`. The QR encodes `<web base url>/s/<label_code>` (an opaque code, never an internal id), the Code128 encodes the asset tag (printable ASCII only). An empty list prints text only.' }),
  fields: arr(en(LABEL_FIELD_VALUES), { maxItems: 6, uniqueItems: true, description: 'The text lines to print, first line first and largest; default: the template\'s `fields`. Text shrinks to fit and ends with an ellipsis when it still does not.' }),
  logo_attachment_id: nuuid('Optional logo: a clean PNG or JPEG attachment of your organisation (at most 2 MiB), printed small above the text.'),
  outlines: bool({ default: false, description: 'Draw a hairline around every label: for calibration prints on plain paper.' }),
}, ['template_key'], { additionalProperties: false, description: 'Exactly one of `asset_ids` and `filter`. At most 2000 assets and 2000 labels (assets x copies) per batch.' });
S_.LabelBatch = obj({
  id: ro(uuid()),
  status: ro(en(['queued', 'ready', 'failed', 'expired'], { description: '`queued` until the worker has rendered the PDF, then `ready` (download it), `failed` (see `error`) or, after `expires_at`, `expired` (the file is deleted).' })),
  template_key: str(),
  source: en(['asset_ids', 'filter']),
  asset_count: int(), copies: int(), label_count: int({ description: 'Labels printed: `asset_count` x `copies`.' }),
  start_position: int(),
  codes: arr(en(['qr', 'code128'])),
  fields: arr(en(LABEL_FIELD_VALUES)),
  outlines: bool(),
  logo_attachment_id: nuuid(),
  page_count: { type: ['integer', 'null'], description: 'Sheets in the PDF, once rendered.' },
  filename: nstr({ description: 'Suggested file name, once ready.' }),
  size_bytes: { type: ['integer', 'null'], format: 'int64' },
  created_at: ro(dt()),
  rendered_at: ro(ndt()),
  expires_at: ro(dt({ description: 'After this moment the file is deleted and the batch becomes `expired`.' })),
  download_url: ro({ type: ['string', 'null'], format: 'uri', description: 'A short-lived presigned URL of the PDF; only when `ready`. A fresh one comes with every read.' }),
  download_expires_at: ro(ndt()),
  error: ro({ oneOf: [obj({ code: str({ description: 'e.g. `logo-invalid`, `render-failed`.' }), detail: str() }, ['code', 'detail']), { type: 'null' }], description: 'Why the batch failed; `null` otherwise.' }),
}, ['id', 'status', 'template_key', 'source', 'asset_count', 'copies', 'label_count', 'start_position', 'codes', 'fields', 'outlines', 'page_count', 'created_at', 'expires_at', 'download_url', 'error'], { description: 'One request to print labels. Visible to the user (or API key) that made it, nobody else.' });
S_.LabelBatchList = obj({ data: arr(S('LabelBatch')), page: S('PageInfo') }, ['data', 'page']);
// [M2-W2 LABELS] END

// attachments
S_.Attachment = obj({
  id: ro(uuid()),
  entity_type: en(['asset', 'asset_model', 'accessory', 'consumable', 'location', 'person', 'maintenance_record', 'assignment', 'import_job']),
  entity_id: uuid(),
  kind: en(['photo', 'document', 'signature', 'import_file', 'other']),
  filename: str(),
  content_type: str(),
  size_bytes: int({ format: 'int64', minimum: 0 }),
  sha256: nstr({ pattern: '^[0-9a-f]{64}$' }),
  scan_status: ro(en(['pending', 'clean', 'infected', 'error'])),
  uploaded_at: ro(ndt()),
  created_at: ro(dt()),
  // M2 wave 1b (files): BEGIN
  scan_detail: ro(nstr({ description: 'Why the status is what it is: the signature name when `infected`, a short reason when `error` (`size-mismatch`, `content-mismatch`, `upload-abandoned`...), `scan-disabled` when the deployment runs without a scanner.' })),
  width: ro({ type: ['integer', 'null'], description: 'Pixel width of an image, once its thumbnail exists.' }),
  height: ro({ type: ['integer', 'null'], description: 'Pixel height of an image, once its thumbnail exists.' }),
  thumbnail_url: ro({ type: ['string', 'null'], format: 'uri', description: 'Short-lived URL of the metadata-free WebP thumbnail (images only, once generated, and only when `scan_status=clean`). Present on list and get.' }),
  // M2 wave 1b (files): END
  download_url: ro({ type: ['string', 'null'], format: 'uri', description: 'Short-lived signed URL, only when `scan_status=clean`; present on the list and on `GET /v1/attachments/{id}` alike (no per-item request needed). Images are served inline, everything else as an attachment download.' }),
}, ['id', 'entity_type', 'entity_id', 'kind', 'filename', 'content_type', 'size_bytes', 'scan_status', 'created_at']);
S_.AttachmentCreate = obj({
  entity_type: en(['asset', 'asset_model', 'accessory', 'consumable', 'location', 'person', 'maintenance_record', 'assignment', 'import_job']),
  entity_id: uuid(),
  kind: en(['photo', 'document', 'signature', 'import_file', 'other'], { default: 'document' }),
  // AT-011 (bug report 2026-12-04): stored sanitised
  filename: str({ minLength: 1, maxLength: 255, description: 'The original file name. It is stored the way downloads send it: control characters, path separators (slash and backslash), `:*?"<>|` and bidi overrides become `_` and leading dots are removed (`../../a.pdf` is kept as `_.._a.pdf`); the answer carries the stored name.' }),
  content_type: str(),
  size_bytes: int({ format: 'int64', minimum: 0 }),
  sha256: str({ pattern: '^[0-9a-f]{64}$' }),
  purpose: en(['picture'], { description: 'ED-48: `picture` when the file is uploaded by a Photo field to become the picture (`image_attachment_id`) of its asset or model once the form is saved. Only for `kind: photo` of an `asset` or `asset_model` (`422` at `/purpose` otherwise). Until the record is saved with it as its picture the file is a *pending picture*: the attachment sweep deletes it (and its stored file) once it is 24 hours old. Omit it for any other file (Attachments tab, custody photos, imports), which the sweep never touches.' }),
}, ['entity_type', 'entity_id', 'filename', 'content_type', 'size_bytes'], { additionalProperties: false });
S_.AttachmentUpload = obj({
  attachment: S('Attachment'),
  upload: obj({
    method: en(['PUT']),
    url: str({ format: 'uri', description: 'Presigned URL with size and content-type conditions; PUT the bytes here.' }),
    headers: { type: 'object', additionalProperties: str(), description: 'Headers that must accompany the PUT.' },
    expires_at: dt(),
  }, ['method', 'url', 'expires_at']),
}, ['attachment', 'upload']);
S_.AttachmentList = obj({ data: arr(S('Attachment')), page: S('PageInfo') }, ['data', 'page']);
// M2 wave 1b (files): BEGIN
S_.FilesSettings = obj({
  strip_exif_original: bool({ description: 'Re-encode every uploaded image without EXIF/GPS metadata (the stored original is replaced). Thumbnails are always metadata-free.' }),
  max_upload_bytes: { type: ['integer', 'null'], minimum: 1024, description: 'Lower the upload cap below the tier default; `null` = the tier default. It can never raise the cap above the tier.' },
  effective_max_upload_bytes: ro(int({ description: 'The cap that applies: the smaller of the override (or tier default) and the deployment ceiling.' })),
  tier_max_upload_bytes: ro(int({ description: 'The cap of the organisation\'s plan.' })),
}, ['strip_exif_original', 'max_upload_bytes']);
S_.FilesSettingsUpdate = obj({
  strip_exif_original: bool(),
  max_upload_bytes: { type: ['integer', 'null'], minimum: 1024 },
}, ['strip_exif_original', 'max_upload_bytes'], { additionalProperties: false });
// M2 wave 1b (files): END

// audit
S_.AuditEntry = obj({
  id: uuid(),
  at: dt(),
  actor_type: en(['user', 'api_key', 'integration', 'system']),
  actor_user_id: nuuid(),
  actor_ref: nuuid(),
  action: str({ examples: ['asset.checkout'] }),
  entity_type: str(),
  entity_id: nuuid(),
  diff: { type: ['object', 'null'], additionalProperties: true, description: '`{before, after}` with sensitive fields redacted.' },
  ip: nstr(),
  user_agent: nstr(),
  request_id: nstr(),
  // M5-AUD-01 (ED-73): names for the screen, looked up when the page is read
  actor_name: nstr({ description: 'The acting user\'s name (or email) as it is now; `null` for the system, an API key or a deleted user.' }),
  entity_name: nstr({ description: 'A readable name of the record as it is now (an asset\'s tag and name, a person\'s or a licence\'s name...); `null` when the record no longer exists or has no name.' }),
}, ['id', 'at', 'actor_type', 'action', 'entity_type', 'actor_name', 'entity_name']);
S_.AuditEntryList = obj({ data: arr(S('AuditEntry')), page: S('PageInfo') }, ['data', 'page']);

// ---------------------------------------------------------------- auth / access schemas
S_.LoginRequest = obj({
  email: str({ format: 'email' }),
  password: str({ format: 'password', minLength: 1, maxLength: 1024 }),
  tenant_slug: str({ pattern: '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', description: 'Needed when the email exists in several tenants (or when using a tenant vanity host).' }),
}, ['email', 'password'], { additionalProperties: false });
S_.TenantChoice = obj({ slug: str(), name: str() }, ['slug', 'name']);
S_.LoginSignup = obj({
  email: str({ format: 'email', description: 'The email of the sign-up (lower case).' }),
  email_verified: bool({ description: '`false` (`signup_verification_required`): the holder of the link in the mail has not confirmed this password yet (open the link and confirm it, or set a new one there) (`POST /v1/signup/resend` sends a new link; the old one stops working). Signing in never confirms the email. `true` (`signup_organisation_required`): the step follows.' }),
  token: str({ minLength: 16, maxLength: 1000, description: 'For `signup_organisation_required`: authorises the second step for this sign-up only. Send it as `token` to `POST /v1/signup/organisation`, `/join`, `/checkout` (or `/verify` to read the step again) exactly like the token of the link. It works for 30 minutes (never past the time to finish), and stops working once the sign-up is finished or a new password is set from the link. It is not a session: nothing is signed in until an organisation is created or joined.' }),
  token_expires_at: dt({ description: 'For `signup_organisation_required`: when `token` stops working; sign in again for a new one.' }),
  step: S('CreateOrganisationStep'),
}, ['email', 'email_verified'], { description: 'For `signup_verification_required` and `signup_organisation_required` (ED-78, 2026-12-09): the email and password of a sign-up that is not finished (no login matched them).' });
S_.FederatedTicket = obj({
  provider: en(['google', 'microsoft']),
  ticket: str({ minLength: 16, maxLength: 4000, example: 'fx.example-only-sealed-ticket-0000000000000000', description: 'The verified identity, sealed by the server (opaque). `tenant_selection_required`: send it with the chosen organisation to `POST /v1/auth/federated/continue` (10 minutes; the phone app: `POST /v1/auth/mobile/federated/continue`, ED-105). `signup_details_required`: send it to `POST /v1/signup/federated` (30 minutes). It is not a session.' }),
  ticket_expires_at: dt(),
  email: nstr({ description: 'The email the provider gave (lower case); for the sign-up form.' }),
  display_name: nstr({ description: 'The name the provider gave; a suggestion for the sign-up form.' }),
}, ['provider', 'ticket', 'ticket_expires_at', 'email', 'display_name'], { description: '[ED-98] A sign-in with Google or Microsoft that needs one more step.' });
S_.LoginResponse = obj({
  status: en(['authenticated', 'mfa_required', 'tenant_selection_required', 'signup_verification_required', 'signup_organisation_required', 'signup_details_required'], { description: '`signup_verification_required` / `signup_organisation_required` (ED-78, 2026-12-09): the email and password are those of a sign-up that is not finished yet, see `signup`; no session is created. `signup_details_required` (ED-98, only `POST /v1/auth/federated/callback`): the provider verified the email and no account has it: the sign-up form (name, password, Terms) with `federated.ticket`.' }),
  csrf_token: str({ description: 'For `authenticated`: send as `X-CSRF-Token` on cookie-authenticated mutations.' }),
  mfa: obj({ challenge_id: str(), methods: arr(en(['totp', 'webauthn', 'recovery_code'])) }, ['challenge_id', 'methods'], { description: 'For `mfa_required`.' }),
  tenants: arr(S('TenantChoice'), { description: 'For `tenant_selection_required`.' }),
  user: S('User'),
  signup: S('LoginSignup'),
  federated: S('FederatedTicket'),
}, ['status']);
S_.MfaVerifyRequest = obj({
  challenge_id: str(),
  method: en(['totp', 'webauthn', 'recovery_code']),
  code: str({ description: 'TOTP code, recovery code, or the WebAuthn assertion (JSON string).' }),
}, ['challenge_id', 'method', 'code'], { additionalProperties: false });
S_.Me = obj({
  user: S('User'),
  tenant: obj({
    id: uuid(), name: str(), plan: str(), base_currency: str(), cell: str(),
    time_zone: str({ examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] The organisation\'s IANA time zone: its day ("today", overdue, due today, the days of reports and date filters) and the hour (08:00) of its daily mails. Settings > Organisation (`GET`/`PUT /v1/settings/organisation`).' }),
    branding: obj({
      logo_url: nstr({ format: 'uri', description: 'Absolute URL of the tenant logo. Always null until tenant branding ships (M4+).' }),
      accent_color: nstr({ pattern: '^#[0-9a-fA-F]{6}$', description: 'Accent colour as `#rrggbb`. Always null until tenant branding ships (M4+).' }),
    }, ['logo_url', 'accent_color'], { description: 'Tenant branding for the web shell. Always present; both fields are null in M1-M3 (clients use the default theme).' }),
  }, ['id', 'name', 'base_currency', 'time_zone', 'branding']),
  default_company_id: uuid(),
  effective_time_zone: str({ examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] The zone the apps show times in for this person: their own (`user.timezone`, set with `PATCH /v1/auth/me`), else the organisation\'s (`tenant.time_zone`); the organisation\'s for a support session. Dates without a time (a due date) are calendar days and are shown as they are.' }),
  permissions: arr(str(), { description: 'Effective permissions of the principal (role permissions, or the API key scopes).' }),
  role_assignments: arr(S('RoleAssignment')),
  auth: obj({ method: en(['session', 'api_key']), mfa_verified: bool(), api_key_id: nuuid(), scopes: arr(str()) }, ['method']),
  mfa_enrolment_required: bool({ description: 'True when tenant policy requires MFA for this user and the user has not enrolled yet. The session is then *limited*: every endpoint except `/v1/auth/me`, `/v1/auth/logout` and `/v1/auth/mfa/enrol*` returns 403 `mfa-enrolment-required`. Always false for API keys.' }),
  session: {
    oneOf: [S('SessionExpiry'), { type: 'null' }],
    description: 'Lifetime of the current browser session; null when authenticated with an API key.',
  },
  csrf_token: str({ description: 'Only for cookie sessions.' }),
}, ['user', 'tenant', 'effective_time_zone', 'permissions', 'auth', 'mfa_enrolment_required', 'session']);
S_.SessionExpiry = obj({
  idle_expires_at: dt({ description: 'The session ends at this time unless there is activity before it; each authenticated request pushes it forward, never beyond `absolute_expires_at`.' }),
  absolute_expires_at: dt({ description: 'Hard end of the session regardless of activity.' }),
}, ['idle_expires_at', 'absolute_expires_at']);
S_.PasswordPolicy = obj({
  min_length: int({ description: 'Minimum length in Unicode code points after NFKC normalisation.', examples: [12] }),
  max_length: int({ description: 'Maximum length in Unicode code points (bounds hashing cost).', examples: [128] }),
  composition_rules: bool({ description: 'Always false: no required character classes. Length and the breach check are the policy.' }),
  breached_check: obj({
    enabled: bool(),
    sources: arr(en(['local_list', 'online_k_anonymity']), { description: 'Always includes `local_list` (bundled, works offline and in self-hosted installs). `online_k_anonymity` is present only when the operator enabled the optional provider; only a hash prefix ever leaves the server.' }),
  }, ['enabled', 'sources']),
  rejection_codes: arr(en(['too-short', 'too-long', 'breached']), { description: 'Field codes returned in `errors[].code` at pointer `/password` on a 422.' }),
}, ['min_length', 'max_length', 'composition_rules', 'breached_check'], { description: 'The password rules enforced by `POST /v1/auth/password/reset` and `POST /v1/auth/invitations/accept`. Defaults: min 12, max 128, breached-password check on (bundled local list; optional online k-anonymity provider). Clients read this instead of hardcoding limits.' });
S_.Password = str({ format: 'password', minLength: 12, maxLength: 128, description: 'New password. Policy: 12-128 characters, no composition rules, NFKC-normalised, rejected if found in the breached-password list. A violation returns 422 with `errors[]` pointer `/password` and code `too-short`, `too-long` or `breached`. Live limits: `GET /v1/auth/password-policy`.' });
S_.ForgotPasswordRequest = obj({ email: str({ format: 'email' }) }, ['email'], { additionalProperties: false });
S_.ResetPasswordRequest = obj({
  token: str({ description: 'Single-use token from the reset email link.' }),
  password: S('Password'),
}, ['token', 'password'], { additionalProperties: false });
S_.InvitationInfo = obj({
  email: str({ format: 'email' }),
  display_name: str({ description: 'Name the administrator entered; the invitee may change it on accept.' }),
  tenant_name: str(),
  role_name: str({ description: 'Display name of the invited role (for example "Asset Manager").' }),
  expires_at: dt(),
  mfa_enrolment_required: bool({ description: 'The tenant requires MFA for this role: after accepting, the new session is limited until the user enrols (see `Me.mfa_enrolment_required`).' }),
}, ['email', 'display_name', 'tenant_name', 'expires_at', 'mfa_enrolment_required'], { description: 'What the accept-invitation screen shows before the user picks a password. Contains no secret.' });
S_.AcceptInvitationRequest = obj({
  token: str({ description: 'Single-use invitation token from the email link.' }),
  password: S('Password'),
  display_name: str({ minLength: 1, maxLength: 200 }),
  accept_terms: bool({ const: true, description: '[0.8.6, lawyer brief F-6] "I agree to the Terms of Service and the Privacy policy", as at sign-up: must be `true` (`422` at `/accept_terms` otherwise). The time and the version of the texts (`LEGAL_TERMS_VERSION`) are kept on the login (exported with the organisation\'s data, Users file) and the version in the `invitation.accepted` audit entry.' }),
}, ['token', 'password', 'display_name', 'accept_terms'], { additionalProperties: false });
S_.MfaEnrolment = obj({
  secret: str({ description: 'Base32 TOTP shared secret, for manual entry.' }),
  provisioning_uri: str({ description: '`otpauth://totp/...` URI that the QR code encodes.' }),
}, ['secret', 'provisioning_uri'], { description: 'A pending (not yet active) TOTP factor. It becomes active only after `POST /v1/auth/mfa/enrol/confirm`. Calling enrol again before confirming replaces the pending secret.' });
S_.MfaConfirmRequest = obj({ code: str({ pattern: '^[0-9 ]{6,8}$', description: 'Current 6-digit TOTP code (spaces ignored).' }) }, ['code'], { additionalProperties: false });
const RECOVERY_CODES = arr(str(), { minItems: 10, maxItems: 10, description: 'Ten single-use recovery codes. Shown **once**; only their hashes are stored. Any earlier set is invalidated.' });
S_.MfaRecoveryCodes = obj({ recovery_codes: RECOVERY_CODES }, ['recovery_codes']);
S_.MfaEnrolmentConfirmed = obj({
  recovery_codes: RECOVERY_CODES,
  csrf_token: str({ description: 'The session is rotated on activation, so the CSRF token changes: store this one and send it as `X-CSRF-Token` on the next cookie-authenticated mutation.' }),
}, ['recovery_codes', 'csrf_token']);
S_.ReauthRequest = {
  type: 'object',
  description: 'Proof of a recent sign-in for a sensitive action. Send the current password **or** a current TOTP code. A wrong value returns 403 `reauth-failed` and counts toward the account lockout.',
  properties: {
    password: str({ format: 'password', maxLength: 1024 }),
    totp_code: str({ pattern: '^[0-9 ]{6,8}$' }),
  },
  anyOf: [{ required: ['password'] }, { required: ['totp_code'] }],
  additionalProperties: false,
};
S_.SessionInfo = obj({
  id: uuid('Session id (not the cookie token).'),
  created_at: dt(),
  last_seen_at: dt(),
  ip: nstr({ description: 'IP address the session was last seen from.' }),
  user_agent: nstr({ description: 'Raw or summarised user agent.' }),
  current: bool({ description: 'True for the session making this request.' }),
}, ['id', 'created_at', 'last_seen_at', 'ip', 'user_agent', 'current']);
S_.SessionInfoList = obj({ data: arr(S('SessionInfo')) }, ['data']);
S_.SearchResult = obj({
  type: en(['asset', 'model', 'category', 'person', 'location']),
  id: uuid(),
  label: str({ description: 'Primary text, e.g. asset tag + name, model name, category name.' }),
  sublabel: nstr({ description: 'Secondary text, e.g. serial number or model; null if none.' }),
  href_hint: str({ description: 'App-relative path the web client may navigate to (for example `/assets/view?id=<uuid>`). A hint only: clients own routing and may build the URL from `type` and `id`.' }),
}, ['type', 'id', 'label', 'sublabel', 'href_hint']);
S_.SearchResultList = obj({ data: arr(S('SearchResult'), { description: 'Grouped by type in the order of the `types` parameter (default: asset, model, category, person, location), best match first within a group; at most `limit` per type.' }) }, ['data']);
S_.RoleAssignment = obj({
  id: ro(uuid()),
  role_id: uuid(),
  scope_type: en(['tenant', 'company', 'location'], { default: 'tenant' }),
  company_id: nuuid('Required when scope_type=company.'),
  location_id: nuuid('Required when scope_type=location; the grant covers the location subtree.'),
}, ['role_id']);
defineResource('User', {
  description: 'Login-capable account. People who only receive assets are `Person` records.',
  props: {
    email: str({ format: 'email' }),
    display_name: str({ minLength: 1, maxLength: 200 }),
    status: en(['invited', 'active', 'disabled']),
    locale: nstr(),
    timezone: nstr({ maxLength: 64, examples: ['Europe/London'], description: '[ED-84] The person\'s own time zone for how times are shown to them (the apps and their mails); `null` = the organisation\'s. ' + 'An IANA name of the shared list; an older name or another letter case is stored under the current name; anything else is `422` (since 0.6.9; before, any text was taken).' }),
    role_assignments: arr(S('RoleAssignment'), { minItems: 1 }),
  },
  required: ['email', 'display_name', 'role_assignments'],
  createOnly: { send_invite: bool({ default: true }) },
  readOnly: { mfa_enabled: ro(bool()), last_login_at: ro(ndt()), person_id: ro(nuuid('[M2-USR-03] The person record of this login account (every login has exactly one; see `POST /v1/people/{id}/link-user`). Filled by `/v1/users` and `/v1/me`; null in login responses.')) },
});
S_.Role = obj({ id: uuid(), key: str(), name: str(), description: nstr(), permissions: arr(str()), is_builtin: bool() }, ['id', 'key', 'name', 'permissions', 'is_builtin']);
S_.RoleList = obj({ data: arr(S('Role')) }, ['data']);
S_.Company = obj({ id: uuid(), name: str(), code: nstr(), is_default: bool() }, ['id', 'name', 'is_default']);
S_.CompanyList = obj({ data: arr(S('Company')) }, ['data']);
S_.ApiKey = obj({
  id: ro(uuid()),
  name: str({ minLength: 1, maxLength: 100 }),
  key_prefix: ro(str()),
  scopes: arr(str(), { description: '`resource:action` strings; a subset of the creator\'s permissions.' }),
  expires_at: ndt(),
  last_used_at: ro(ndt()),
  revoked_at: ro(ndt()),
  created_at: ro(dt()),
  created_by: ro(nuuid()),
}, ['id', 'name', 'key_prefix', 'scopes']);
S_.ApiKeyCreate = obj({ name: str({ minLength: 1, maxLength: 100 }), scopes: arr(str(), { minItems: 1 }), expires_at: ndt() }, ['name', 'scopes'], { additionalProperties: false });
S_.ApiKeyCreated = { allOf: [S('ApiKey'), obj({ secret: str({ description: 'The full key (`<prefix>.<secret>`). Shown **once**; only its hash is stored.' }) }, ['secret'])] };
S_.ApiKeyList = obj({ data: arr(S('ApiKey')), page: S('PageInfo') }, ['data', 'page']);

// ---------------------------------------------------------------- path builders
function addTagIfMissing() {}

function okResp(status, description, schema, { etag = false, location = false, replay = true, content } = {}) {
  const headers = { 'X-Request-Id': H('RequestId'), 'RateLimit-Limit': H('RateLimitLimit'), 'RateLimit-Remaining': H('RateLimitRemaining'), 'RateLimit-Reset': H('RateLimitReset') };
  if (etag) headers.ETag = H('ETag');
  if (location) headers.Location = H('Location');
  if (replay) headers['Idempotent-Replayed'] = H('IdempotentReplayed');
  const r = { description, headers };
  if (content) r.content = content;
  else if (schema) r.content = { 'application/json': { schema } };
  return r;
}

function addOp(path, method, o) {
  const {
    tag, id, summary, description, perm, params = [], body, success, mutate = method !== 'get',
    ifMatch = false, ifMatchOptional = false, idem = null, hasId = /\{/.test(path), anon = false, extraErrors = [], conflict = mutate,
    problems = {}, noAuthError = false, selfService = false, extensions = {},
  } = o;
  const parameters = [...params];
  if (mutate && !anon) {
    parameters.push(P('CsrfToken'));
    if (idem === 'required') parameters.push(P('IdempotencyKeyRequired'));
    else if (idem !== 'none') parameters.push(P('IdempotencyKey'));
  }
  if (ifMatch) parameters.push(P('IfMatch'));
  if (ifMatchOptional) parameters.push(P('IfMatchOptional'));
  const hasQuery = params.some((p) => p.in === 'query' || (p.$ref && /Cursor|Limit|Archived|Q$/.test(p.$ref)));
  const responses = { ...success };
  if (body || hasQuery) responses['400'] = R('BadRequest');
  if (!anon) { responses['401'] = R('Unauthorized'); responses['403'] = R('Forbidden'); }
  else { responses['401'] = R('Unauthorized'); }
  if (hasId) responses['404'] = R('NotFound');
  if (conflict) responses['409'] = R('Conflict');
  if (ifMatch) { responses['412'] = R('PreconditionFailed'); responses['428'] = R('PreconditionRequired'); }
  if (ifMatchOptional) responses['412'] = R('PreconditionFailed');
  if (body) responses['422'] = R('Unprocessable');
  for (const e of extraErrors) responses[String(e)] = R({ 404: 'NotFound', 409: 'Conflict', 422: 'Unprocessable' }[e]);
  responses['426'] = R('AppUpdateRequired');
  responses['429'] = R('TooManyRequests');
  if (noAuthError) delete responses['401'];
  for (const [st, spec] of Object.entries(problems)) {
    const { codes, text } = Array.isArray(spec) ? { codes: spec } : spec;
    responses[st] = specificProblem(st, codes, text);
  }
  const operation = {
    tags: [tag],
    operationId: id,
    summary,
    description: [description, perm ? `Requires permission \`${perm}\`.` : null].filter(Boolean).join('\n\n'),
    ...(anon ? { security: [] } : {}),
    ...(perm ? { 'x-permission': perm } : {}),
    ...(selfService ? { 'x-self-service': true } : {}),
    ...extensions,
    parameters: parameters.length ? parameters : undefined,
    requestBody: body,
    responses: Object.fromEntries(Object.entries(responses).sort(([a], [b]) => a.localeCompare(b))),
  };
  Object.keys(operation).forEach((k) => operation[k] === undefined && delete operation[k]);
  (doc.paths[path] ??= {})[method] = operation;
}

const THROTTLED = { codes: ['account-locked', 'too-many-requests'], text: 'Throttled: too many attempts for this account or IP (`account-locked`) or the general rate limit. See `Retry-After`.' };
const ANON = { 400: ['bad-request'], 422: ['validation'], 429: THROTTLED };
const qp = (name, schema, description) => ({ name, in: 'query', description, schema });
const arrQ = (name, itemSchema, description) => ({ name, in: 'query', description, style: 'form', explode: false, schema: arr(itemSchema) });
const sortParam = (fields, def) => ({
  name: 'sort', in: 'query', style: 'form', explode: false,
  description: `Comma-separated sort keys, \`-\` prefix = descending. Allowed: ${fields.join(', ')}. A unique tiebreaker (\`id\`) is always appended.`,
  schema: arr(en(fields.flatMap((f) => [f, `-${f}`])), { default: def }),
});
const listParams = (extra = [], { archived = true, q = true } = {}) => [P('Cursor'), P('Limit'), P('IncludeTotal'), ...(q ? [P('Q')] : []), ...(archived ? [P('Archived')] : []), ...extra];

const ID = P('Id');

// generic CRUD
function crud({ tag, base, name, plural, singular, permBase, readPerm, writePerm, filters = [], sorts, defSort, supportsQ = true, archivable = true, noDelete = false, createExtraErr = [] }) {
  const L = `/v1/${base}`;
  const I = `/v1/${base}/{id}`;
  addOp(L, 'get', {
    tag, id: `list${plural}`, summary: `List ${plural.replace(/([A-Z])/g, ' $1').trim().toLowerCase()}`,
    description: 'Cursor-paginated list.', perm: readPerm,
    params: listParams([...filters, sortParam(sorts, defSort)], { archived: archivable, q: supportsQ }),
    success: { 200: okResp(200, 'A page of results.', S(`${name}List`), { replay: false }) },
  });
  addOp(L, 'post', {
    tag, id: `create${name}`, summary: `Create ${singular}`, perm: writePerm,
    body: jsonBody(S(`${name}Create`)),
    success: { 201: okResp(201, `${name} created.`, S(name), { etag: true, location: true }) },
    extraErrors: createExtraErr,
  });
  addOp(I, 'get', {
    tag, id: `get${name}`, summary: `Get ${singular}`, perm: readPerm, params: [ID],
    success: { 200: okResp(200, `The ${singular}.`, S(name), { etag: true, replay: false }) },
  });
  addOp(I, 'patch', {
    tag, id: `update${name}`, summary: `Update ${singular}`, perm: writePerm, params: [ID], ifMatch: true,
    body: jsonBody(S(`${name}Update`)),
    success: { 200: okResp(200, `Updated ${singular}.`, S(name), { etag: true }) },
  });
  if (!noDelete) {
    addOp(I, 'delete', {
      tag, id: `archive${name}`, summary: `Archive ${singular}`,
      description: 'Soft delete (`archived_at`). Fails with 409 while the record is still referenced by active records where that would break integrity.',
      perm: writePerm, params: [ID], ifMatch: true,
      success: { 204: okResp(204, 'Archived.') },
    });
  }
}

// ---------------------------------------------------------------- AUTH
addOp('/v1/auth/login', 'post', {
  tag: 'Auth', id: 'login', summary: 'Sign in with email and password', anon: true, mutate: true, idem: 'none', conflict: false,
  description: 'Creates a server-side session and sets the `__Host-at_session` cookie. If the account has MFA the response is `mfa_required` and no session is created until `POST /v1/auth/mfa/verify`. Throttled per email and per IP. **A sign-up not finished yet** (ED-78, 2026-12-09): only when no login matches the email and password, the newest sign-up of the email that still waits (not expired, not finished) is checked with the same password check; when it matches the answer is `signup_verification_required` (confirm the email first: the link of the mail) or `signup_organisation_required` (the "Create your organisation" step and a 30-minute `signup.token` for it), and no session is created. Sign-up switched off, an organisation named (`tenant_slug` or its hostname), a wrong password, an expired sign-up or no sign-up: the same `401 invalid-credentials`, at the same cost and counted by the same lockout as any wrong password. **New sign-in email** (0.8.5, ED-93): a sign-in from a browser not seen for the login in the last 90 days (its device cookie `__Host-at_device`, set by the first sign-in of a browser: a random id, 400 days, `HttpOnly`) mails the person "New sign-in" (time, browser and system; no IP address, no place); not for the first sign-ins of an account, at most 3 such mails a person an hour.',
  problems: { 401: { codes: ['invalid-credentials'], text: 'Wrong email or password (same answer for an unknown account, and for a sign-up with a wrong password or one that expired).' }, 403: { codes: ['tenant-inactive', 'forbidden'], text: 'The password was right, but the organisation is suspended or being deleted (`tenant-inactive`, detail "This workspace is not active. Contact your administrator."), or the hostname names another organisation (`forbidden`).' }, 429: THROTTLED },
  body: jsonBody(S('LoginRequest'), true, { email: 'alice@example.org', password: 'correct horse battery staple' }),
  success: { 200: { description: 'Authenticated, or a next step is required.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('LoginResponse') } } } },
});
addOp('/v1/auth/mfa/verify', 'post', {
  tag: 'Auth', id: 'verifyMfa', summary: 'Complete an MFA challenge', anon: true, mutate: true, idem: 'none', conflict: false,
  description: 'Exchanges a pending MFA challenge for a session (TOTP, WebAuthn/passkey or a one-time recovery code). **New sign-in email** (0.8.5, ED-93): after the second factor, a sign-in from a browser not seen for the login in the last 90 days (its device cookie `__Host-at_device`, set by the first sign-in of a browser: a random id, 400 days, `HttpOnly`) mails the person "New sign-in" (time, browser and system; no IP address, no place); not for the first sign-ins of an account, at most 3 such mails a person an hour.',
  problems: { 401: { codes: ['mfa-invalid-code', 'mfa-challenge-expired'], text: 'The code is wrong (also: a TOTP code replayed inside its window) or the challenge is gone.' }, 429: THROTTLED },
  body: jsonBody(S('MfaVerifyRequest')),
  success: { 200: { description: 'Session created.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('LoginResponse') } } } },
});
addOp('/v1/auth/logout', 'post', {
  tag: 'Auth', id: 'logout', summary: 'Sign out', idem: 'none', conflict: false, hasId: false,
  description: 'Revokes the current session and clears the cookie. For API keys this is a no-op `204`.',
  success: { 204: okResp(204, 'Signed out.', null, { replay: false }) },
});
addOp('/v1/auth/me', 'get', {
  tag: 'Auth', id: 'getMe', summary: 'Current principal', hasId: false,
  description: 'The authenticated user (or the user that owns the API key), tenant (with branding), effective permissions and role scopes, plus, for cookie sessions, the session lifetime (`session`) and whether the user must still enrol in MFA (`mfa_enrolment_required`). This is one of the few endpoints that still works on a *limited* session (MFA enrolment pending), so the web app calls it first to decide where to route.',
  problems: { 401: { codes: ['unauthorized', 'session-expired'], text: 'No session, or it expired or was revoked.' }, 403: { codes: ['tenant-inactive', 'forbidden'], text: 'The organisation is suspended (`tenant-inactive`, ED-58; for a browser session the problem carries `csrf_token`, so the client can still sign out), or the hostname names another organisation (`forbidden`).' } },
  success: { 200: okResp(200, 'The principal.', S('Me'), { replay: false }) },
});

// [ED-84] BEGIN - the person's own time zone (0.6.9)
S_.MeUpdate = obj({
  timezone: nstr({ maxLength: 64, examples: ['Europe/London'], description: 'Your own time zone for how times are shown to you; `null` = the organisation\'s. ' + 'An IANA name of the shared list (`@assettracker/schemas` `TIME_ZONES`); an older name or another letter case is stored under the current name; anything else is `422` at `/timezone`.' }),
}, [], { additionalProperties: false, description: 'Your own preferences. Leave a field out to keep it.' });
addOp('/v1/auth/me', 'patch', {
  tag: 'Auth', id: 'updateMe', summary: 'Change your own preferences (time zone)', selfService: true, idem: 'none', conflict: false, hasId: false,
  description: '[ED-84, 0.6.9] The signed-in person\'s own preferences: the time zone the web and the phone app show times in, and the mails to them use (`null`: the organisation\'s). A browser session (with `X-CSRF-Token`) or the phone app only: an API key or a support session gets `403 forbidden`. Audited (`user.updated`, the change of `timezone`). Answers the new `Me` (with `effective_time_zone`).',
  body: jsonBody(S('MeUpdate'), true, { timezone: 'Europe/London' }),
  problems: { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Not a browser session or the phone app (an API key, a support session), or a bad CSRF token.' }, 422: { codes: ['validation'], text: 'Not a time zone of the list (`/timezone`).' } },
  success: { 200: okResp(200, 'The principal, with the new preferences.', S('Me'), { replay: false }) },
});
// [ED-84] END

// ---- password policy, reset, invitations (unauthenticated)
addOp('/v1/auth/password-policy', 'get', {
  tag: 'Auth', id: 'getPasswordPolicy', summary: 'Password policy', anon: true, noAuthError: true, hasId: false,
  description: 'Public. The rules the server enforces for new passwords (minimum 12, maximum 128, breached-password check), so clients and forms do not hardcode them. The values can differ per deployment (self-hosted operators may enable the online breach provider).',
  problems: { 429: THROTTLED },
  success: { 200: okResp(200, 'The policy.', S('PasswordPolicy'), { replay: false }) },
});
addOp('/v1/auth/password/forgot', 'post', {
  tag: 'Auth', id: 'forgotPassword', summary: 'Request a password-reset email', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
  description: 'Always answers `202`, whether or not an account exists for the email, so it cannot be used to discover accounts; the response time does not depend on it either. If an active account matches, a single-use reset link (token stored hashed, short expiry) is emailed. Throttled per IP and per email. `422` only for a malformed email.',
  body: jsonBody(S('ForgotPasswordRequest'), true, { email: 'alice@example.org' }),
  problems: ANON,
  success: { 202: okResp(202, 'Accepted. If the account exists an email is on its way.', null, { replay: false }) },
});
addOp('/v1/auth/password/reset', 'post', {
  tag: 'Auth', id: 'resetPassword', summary: 'Set a new password with a reset token', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
  description: 'Consumes a single-use reset token and sets the new password (policy: see `PasswordPolicy` and `GET /v1/auth/password-policy`). On success **every session of the user is revoked** and no session is created: the user signs in again. Failure modes: `404 token-invalid` (unknown or already used), `410 token-expired`, `422` with `errors[]` at pointer `/password` (code `too-short`, `too-long` or `breached`); a rejected password does not consume the token.',
  body: jsonBody(S('ResetPasswordRequest')),
  problems: { ...ANON, 404: { codes: ['token-invalid'], text: 'The reset token is unknown or was already used.' }, 410: { codes: ['token-expired'], text: 'The reset token has expired; request a new link.' }, 422: { codes: ['validation'], text: 'Password rejected: `errors[]` pointer `/password`, code `too-short`, `too-long` or `breached`.' } },
  success: { 204: okResp(204, 'Password changed; all sessions revoked.', null, { replay: false }) },
});
addOp('/v1/auth/invitations/{token}', 'get', {
  tag: 'Auth', id: 'getInvitation', summary: 'Look up an invitation', anon: true, noAuthError: true,
  description: 'Shows what an invitation link is for, before the invitee chooses a password. Does not consume the token. Throttled per IP.',
  params: [{ name: 'token', in: 'path', required: true, description: 'Invitation token from the email link.', schema: str({ minLength: 16, maxLength: 256 }) }],
  problems: { 404: { codes: ['invitation-not-found'], text: 'Unknown token, or the invitation was already accepted or revoked.' }, 410: { codes: ['invitation-expired'], text: 'The invitation expired; an administrator can resend it.' }, 429: THROTTLED },
  success: { 200: okResp(200, 'The invitation.', S('InvitationInfo'), { replay: false }) },
});
addOp('/v1/auth/invitations/accept', 'post', {
  tag: 'Auth', id: 'acceptInvitation', summary: 'Accept an invitation and set a password', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
  description: 'Consumes the single-use invitation token, activates the account with the chosen password and display name, and signs the user in (cookie + `csrf_token`, same as login, `status` is `authenticated`). If the tenant requires MFA for the role (`InvitationInfo.mfa_enrolment_required`) the new session is *limited* until MFA enrolment is confirmed (`Me.mfa_enrolment_required`). A rejected password does not consume the token. Since 0.8.6 the invitee must agree to the Terms of Service and the Privacy policy (`accept_terms: true`, lawyer brief F-6); the invitation email links both.',
  body: jsonBody(S('AcceptInvitationRequest')),
  problems: { ...ANON, 404: { codes: ['invitation-not-found'], text: 'Unknown token, or the invitation was already accepted or revoked.' }, 410: { codes: ['invitation-expired'], text: 'The invitation expired; an administrator can resend it.' }, 422: { codes: ['validation'], text: 'Password rejected: `errors[]` pointer `/password`, code `too-short`, `too-long` or `breached`; or the Terms of Service and Privacy policy not accepted: pointer `/accept_terms`.' } },
  success: { 200: { description: 'Account activated and signed in.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('LoginResponse') } } } },
});

// ---- MFA (TOTP) self-service
const SELF_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'Needs a browser session (not an API key) with a valid `X-CSRF-Token`.' };
const SECRET_NOTE = ' The response contains secrets and is never stored for idempotent replay, so no `Idempotency-Key` is accepted.';
addOp('/v1/auth/mfa/enrol', 'post', {
  tag: 'Auth', id: 'startMfaEnrolment', summary: 'Start TOTP enrolment', selfService: true, idem: 'none', hasId: false,
  description: 'Creates a pending TOTP factor (secret stored envelope-encrypted) and returns the secret and the `otpauth://` URI for the QR code. Works on a *limited* session (MFA enrolment pending). Not active until `POST /v1/auth/mfa/enrol/confirm`; calling it again replaces the pending secret.' + SECRET_NOTE,
  problems: { 403: SELF_403, 409: { codes: ['mfa-already-enrolled'], text: 'A TOTP factor is already active; disable it first.' } },
  success: { 200: okResp(200, 'Pending factor.', S('MfaEnrolment'), { replay: false }) },
});
addOp('/v1/auth/mfa/enrol/confirm', 'post', {
  tag: 'Auth', id: 'confirmMfaEnrolment', summary: 'Confirm TOTP enrolment', selfService: true, idem: 'none', hasId: false,
  description: 'Verify-then-activate: a valid current code activates the factor, generates ten single-use recovery codes (stored hashed) and returns them **once**. If the session was limited it becomes a full session and `mfa_verified` is true. The session id is rotated (new cookie) and the response carries the new `csrf_token`. Works on a limited session. Attempts are throttled.' + SECRET_NOTE,
  body: jsonBody(S('MfaConfirmRequest')),
  problems: { 403: SELF_403, 409: { codes: ['conflict', 'mfa-already-enrolled'], text: 'No enrolment is pending (call enrol first) or a factor is already active.' }, 422: { codes: ['mfa-invalid-code', 'validation'], text: 'The code does not match. `errors[]` pointer `/code`.' }, 429: THROTTLED },
  success: { 200: okResp(200, 'Factor active; recovery codes and the new CSRF token.', S('MfaEnrolmentConfirmed'), { replay: false }) },
});
addOp('/v1/auth/mfa/recovery-codes/regenerate', 'post', {
  tag: 'Auth', id: 'regenerateRecoveryCodes', summary: 'Regenerate recovery codes', selfService: true, idem: 'none', hasId: false,
  description: 'Replaces all recovery codes with ten new ones (the old ones stop working) and returns them once. Requires recent re-authentication: the current password or a current TOTP code in the body.' + SECRET_NOTE,
  body: jsonBody(S('ReauthRequest')),
  problems: { 403: { codes: ['forbidden', 'csrf-invalid', 'reauth-failed'], text: 'Not a browser session, bad CSRF token, or the re-authentication value is wrong.' }, 409: { codes: ['conflict'], text: 'MFA is not enabled for this user.' }, 422: { codes: ['validation'], text: 'Neither `password` nor `totp_code` was sent.' }, 429: THROTTLED },
  success: { 200: okResp(200, 'New recovery codes.', S('MfaRecoveryCodes'), { replay: false }) },
});
addOp('/v1/auth/mfa', 'delete', {
  tag: 'Auth', id: 'disableMfa', summary: 'Disable MFA', selfService: true, hasId: false,
  description: "Removes the user's own TOTP factor and recovery codes. Requires re-authentication (password or current TOTP code in the body) and revokes all the user's **other** sessions. Forbidden while tenant policy enforces MFA for this user (`403 mfa-required-by-policy`); an administrator can reset a lost factor with `DELETE /v1/users/{id}/mfa`.",
  body: jsonBody(S('ReauthRequest')),
  problems: { 403: { codes: ['mfa-required-by-policy', 'reauth-failed', 'forbidden', 'csrf-invalid'], text: 'Tenant policy enforces MFA for this user, the re-authentication value is wrong, or the request is not a valid browser-session mutation.' }, 409: { codes: ['conflict'], text: 'MFA is not enabled for this user.' }, 422: { codes: ['validation'], text: 'Neither `password` nor `totp_code` was sent.' }, 429: THROTTLED },
  success: { 204: okResp(204, 'MFA disabled.') },
});

// ---- browser sessions (devices)
addOp('/v1/auth/sessions', 'get', {
  tag: 'Auth', id: 'listMySessions', summary: 'List my active sessions', selfService: true, hasId: false,
  description: "The caller's unrevoked, unexpired browser sessions (devices), newest activity first, with the current one flagged. Not paginated (a user has few live sessions).",
  problems: { 403: { codes: ['forbidden'], text: 'Needs a browser session, not an API key.' } },
  success: { 200: okResp(200, 'Active sessions.', S('SessionInfoList'), { replay: false }) },
});
addOp('/v1/auth/sessions', 'delete', {
  tag: 'Auth', id: 'revokeOtherSessions', summary: 'Sign out everywhere else', selfService: true, hasId: false,
  description: 'Revokes every session of the caller except the current one. Revoked sessions fail on their next request with `401 session-expired`.',
  problems: { 403: SELF_403 },
  success: { 204: okResp(204, 'Other sessions revoked.') },
});
addOp('/v1/auth/sessions/{id}', 'delete', {
  tag: 'Auth', id: 'revokeMySession', summary: 'Revoke one of my sessions', selfService: true, params: [ID],
  description: "Revokes one of the caller's own sessions. The current session cannot be revoked here (use `POST /v1/auth/logout`). An unknown id, or one that belongs to another user, is `404`.",
  problems: { 403: SELF_403, 404: ['not-found'], 409: { codes: ['cannot-revoke-current'], text: 'That is the current session; use sign out.' } },
  success: { 204: okResp(204, 'Revoked.') },
});

// ---------------------------------------------------------------- SEARCH
addOp('/v1/search', 'get', {
  tag: 'Search', id: 'search', summary: 'Search across the registry', perm: 'search:read', hasId: false,
  description: "One box, several entity types. Results are filtered by the caller's permissions *per type* (and by location scope): a type the caller may not read is silently left out, never a `403`. `search:read` is granted to every built-in role; the per-type permissions are in `x-permission-by-type`.\n\n**Availability:** `asset`, `model`, `category`, `person` (name, email, employee number) and `location` (name, code) results. Matching is a case-insensitive prefix / trigram match on tag, serial, name and code. Archived records are excluded.",
  params: [
    { name: 'q', in: 'query', required: true, description: 'Search text (1-200 characters).', schema: str({ minLength: 1, maxLength: 200 }) },
    arrQ('types', en(['asset', 'model', 'category', 'person', 'location']), 'Comma-separated entity types to search. Default: every type available in this release.'),
    { name: 'limit', in: 'query', description: 'Maximum results **per type**.', schema: int({ minimum: 1, maximum: 50, default: 5 }) },
  ],
  extensions: { 'x-permission-by-type': { asset: 'asset:read', model: 'catalog:read', category: 'catalog:read', person: 'person:read', location: 'location:read' } },
  success: { 200: okResp(200, 'Grouped results (empty array when nothing matches).', S('SearchResultList'), { replay: false }) },
});

// ---------------------------------------------------------------- ACCESS
addOp('/v1/users', 'get', {
  tag: 'Access', id: 'listUsers', summary: 'List users', perm: 'user:read',
  params: listParams([qp('status', en(['invited', 'active', 'disabled']), 'Filter by status.'), qp('role_id', uuid(), 'Users holding this role.'), sortParam(['display_name', 'email', 'created_at', 'last_login_at'], ['display_name'])]),
  success: { 200: okResp(200, 'A page of users.', S('UserList'), { replay: false }) },
});
addOp('/v1/users', 'post', {
  tag: 'Access', id: 'createUser', summary: 'Create or invite a user', perm: 'user:manage',
  description: 'Creates an account in status `invited` and (with `send_invite`) emails a single-use invitation link. A matching `Person` record is created automatically.',
  body: jsonBody(S('UserCreate')),
  success: { 201: okResp(201, 'User created.', S('User'), { etag: true, location: true }) },
});
addOp('/v1/users/{id}', 'get', { tag: 'Access', id: 'getUser', summary: 'Get a user', perm: 'user:read', params: [ID], success: { 200: okResp(200, 'The user.', S('User'), { etag: true, replay: false }) } });
addOp('/v1/users/{id}', 'patch', {
  tag: 'Access', id: 'updateUser', summary: 'Update a user and role assignments', perm: 'user:manage', params: [ID], ifMatch: true,
  description: '`role_assignments`, when present, replaces the full set. The last active `tenant_admin` cannot be removed or disabled (409).',
  body: jsonBody(S('UserUpdate')),
  success: { 200: okResp(200, 'Updated user.', S('User'), { etag: true }) },
});
addOp('/v1/users/{id}', 'delete', {
  tag: 'Access', id: 'archiveUser', summary: 'Disable and archive a user', perm: 'user:manage', params: [ID], ifMatch: true,
  description: 'Revokes all sessions, disables login and archives the account; the linked `Person` and the audit trail are kept.',
  success: { 204: okResp(204, 'Archived.') },
});
addOp('/v1/users/{id}/invitation/resend', 'post', {
  tag: 'Access', id: 'resendUserInvitation', summary: "Resend a user's invitation", perm: 'user:manage', params: [ID],
  description: 'For a user still in status `invited`: invalidates the previous link, issues a fresh single-use token with a new expiry and emails it. Also the way to recover from `410 invitation-expired`. `409 conflict` if the user has no pending or expired invitation (already active or disabled).',
  success: { 204: okResp(204, 'New invitation sent.') },
});
addOp('/v1/users/{id}/invitation', 'delete', {
  tag: 'Access', id: 'revokeUserInvitation', summary: "Revoke a user's pending invitation", perm: 'user:manage', params: [ID],
  description: 'Marks the invitation `revoked` (the link then answers `404 invitation-not-found`) and archives the never-activated account. `409 conflict` if the user already accepted. The action is audited.',
  success: { 204: okResp(204, 'Invitation revoked.') },
});
addOp('/v1/users/{id}/sessions', 'get', {
  tag: 'Access', id: 'listUserSessions', summary: "List a user's active sessions", perm: 'user:manage', params: [ID],
  description: 'Administrator view of the same device list as `GET /v1/auth/sessions` (`current` is always false). Not paginated.',
  success: { 200: okResp(200, 'Active sessions.', S('SessionInfoList'), { replay: false }) },
});
addOp('/v1/users/{id}/sessions/{session_id}', 'delete', {
  tag: 'Access', id: 'revokeUserSession', summary: 'Revoke one session of a user', perm: 'user:manage',
  params: [ID, { name: 'session_id', in: 'path', required: true, description: 'Session id.', schema: uuid() }],
  description: "Revokes a single session of another user (the user's whole set is also revoked by role change, deactivation and password reset). Audited.",
  success: { 204: okResp(204, 'Revoked.') },
});
addOp('/v1/users/{id}/mfa', 'delete', {
  tag: 'Access', id: 'resetUserMfa', summary: "Reset a user's MFA", perm: 'user:manage', params: [ID],
  description: 'For a user who lost their device and recovery codes: removes all MFA factors and recovery codes and revokes all their sessions. If tenant policy requires MFA the user must enrol again at the next sign-in. You cannot reset your own MFA this way (`409 conflict`; use `DELETE /v1/auth/mfa`). Audited.',
  success: { 204: okResp(204, 'MFA reset.') },
});
// ================================================================ [M2-USR-04] role assignments, one at a time (ED-27)
addOp('/v1/users/{id}/role-assignments', 'post', {
  tag: 'Access', id: 'addUserRoleAssignment', summary: 'Add a role assignment to a user', perm: 'user:manage', params: [ID], ifMatch: true,
  description: 'Adds ONE role assignment (a role for the whole organisation, or limited to a location subtree with `scope_type=location` and `location_id`, ED-26) to the user and returns the updated user with its new `ETag`. The rules of `PATCH /v1/users/{id}` apply: nobody grants a role with permissions they lack or wider than they hold them (`403`), a location-scoped assignment never grants the org-only permissions, an unknown or archived role or location is `422` (`/role_id`, `/location_id`). `409 conflict` when the user already holds the same role with the same scope or already has 20 assignments. The target\'s sessions are revoked (yours stays when you edit yourself) and the change is audited (`user.role_assigned`).',
  body: jsonBody(S('RoleAssignment')),
  success: { 201: okResp(201, 'The user with the new assignment.', S('User'), { etag: true }) },
});
addOp('/v1/users/{id}/role-assignments/{assignment_id}', 'delete', {
  tag: 'Access', id: 'removeUserRoleAssignment', summary: 'Remove a role assignment of a user', perm: 'user:manage', ifMatch: true,
  params: [ID, { name: 'assignment_id', in: 'path', required: true, description: 'Id of a role assignment of this user (`User.role_assignments[].id`).', schema: uuid() }],
  description: 'Removes ONE role assignment and returns the updated user with its new `ETag`. `404` for an assignment that is not this user\'s. `409 conflict` (the user is unchanged) when it is the user\'s only assignment (add another first, or disable or archive the user), when it is the assignment that makes the last active administrator an administrator, or when it would remove your own last administrator access (`user:manage` for the whole organisation). The target\'s sessions are revoked (yours stays when you edit yourself) and the change is audited (`user.role_removed`).',
  success: { 200: okResp(200, 'The user without the assignment.', S('User'), { etag: true }) },
});
// ================================================================ [M2-USR-04] END
addOp('/v1/roles', 'get', { tag: 'Access', id: 'listRoles', summary: 'List roles', perm: 'role:read', hasId: false, description: 'Built-in roles in the MVP (custom roles arrive in v2).', success: { 200: okResp(200, 'All roles of the tenant.', S('RoleList'), { replay: false }) } });
addOp('/v1/companies', 'get', { tag: 'Access', id: 'listCompanies', summary: 'List companies', perm: 'company:read', hasId: false, description: 'Every tenant has a default company; multi-company management UI arrives in v2.', success: { 200: okResp(200, 'All companies of the tenant.', S('CompanyList'), { replay: false }) } });
addOp('/v1/api-keys', 'get', {
  tag: 'Access', id: 'listApiKeys', summary: 'List API keys', perm: 'apikey:manage', params: listParams([], { q: false, archived: false }),
  success: { 200: okResp(200, 'A page of API keys (secrets are never returned).', S('ApiKeyList'), { replay: false }) },
});
addOp('/v1/api-keys', 'post', {
  tag: 'Access', id: 'createApiKey', summary: 'Create an API key', perm: 'apikey:manage',
  description: 'The secret is returned **once** in this response. Scopes must be a subset of the caller\'s own permissions.',
  body: jsonBody(S('ApiKeyCreate')),
  success: { 201: okResp(201, 'Key created.', S('ApiKeyCreated'), { location: true }) },
});
addOp('/v1/api-keys/{id}', 'delete', {
  tag: 'Access', id: 'revokeApiKey', summary: 'Revoke an API key', perm: 'apikey:manage', params: [ID], idem: 'optional',
  description: 'Immediately revokes the key (removes it from the pre-auth lookup).',
  success: { 204: okResp(204, 'Revoked.') },
});

// ---------------------------------------------------------------- CATALOGUE
crud({
  tag: 'Categories', base: 'categories', name: 'Category', plural: 'Categories', singular: 'category', readPerm: 'catalog:read', writePerm: 'catalog:manage',
  filters: [qp('kind', en(['asset', 'accessory', 'consumable', 'component', 'license']), 'Filter by kind.')], sorts: ['name', 'created_at'], defSort: ['name'],
});
crud({ tag: 'Manufacturers', base: 'manufacturers', name: 'Manufacturer', plural: 'Manufacturers', singular: 'manufacturer', readPerm: 'catalog:read', writePerm: 'catalog:manage', sorts: ['name', 'created_at'], defSort: ['name'] });
crud({ tag: 'Vendors', base: 'vendors', name: 'Vendor', plural: 'Vendors', singular: 'vendor', readPerm: 'catalog:read', writePerm: 'catalog:manage', sorts: ['name', 'created_at'], defSort: ['name'] });
crud({
  tag: 'Models', base: 'models', name: 'AssetModel', plural: 'Models', singular: 'asset model', readPerm: 'catalog:read', writePerm: 'catalog:manage',
  filters: [qp('category_id', uuid(), 'Filter by category.'), qp('manufacturer_id', uuid(), 'Filter by manufacturer.')], sorts: ['name', 'created_at'], defSort: ['name'],
});
crud({
  tag: 'Status labels', base: 'status-labels', name: 'StatusLabel', plural: 'StatusLabels', singular: 'status label', readPerm: 'catalog:read', writePerm: 'catalog:manage',
  filters: [arrQ('state_type', en(['deployable', 'deployed', 'pending', 'undeployable', 'archived', 'lost']), 'Filter by state type.')], sorts: ['position', 'name'], defSort: ['position'], supportsQ: false,
});
crud({
  tag: 'Custom fields', base: 'custom-fields', name: 'CustomFieldDef', plural: 'CustomFields', singular: 'custom field definition', readPerm: 'catalog:read', writePerm: 'catalog:manage',
  filters: [qp('category_id', uuid(), 'Fields applying to this category (including fields that apply to all categories).')], sorts: ['position', 'key', 'created_at'], defSort: ['position'],
});

// ---------------------------------------------------------------- LOCATIONS / PEOPLE
crud({
  tag: 'Locations', base: 'locations', name: 'Location', plural: 'Locations', singular: 'location', readPerm: 'location:read', writePerm: 'location:manage',
  filters: [
    qp('parent_id', uuid(), 'Direct children of this location.'),
    qp('root', bool(), 'Only root locations.'),
    qp('descendants_of', uuid(), 'All locations in the subtree below this location.'),
    arrQ('kind', en(['site', 'building', 'floor', 'room', 'storage', 'vehicle', 'other']), 'Filter by kind.'),
    qp('company_id', uuid(), 'Filter by company.'),
    qp('main_site', bool(), '0.8.6: `true` answers only the main site (at most one location; none when the organisation has not chosen one or it is outside the caller\'s location scope), `false` every other location.'),
  ],
  sorts: ['name', 'depth', 'created_at'], defSort: ['name'],
});
// [M2-W1] Location rules (M2-LOC-01): descriptions of the generic CRUD operations
doc.paths['/v1/locations'].post.description = 'Creates a location under `parent_id` (a root when null). The name must be unique among the live children of the same parent (409 `conflict`, pointer `/name`); the hierarchy is at most ten levels deep (422, pointer `/parent_id`). `is_main_site: true` makes it the organisation\'s main site (0.8.6). Requires permission `location:manage`.';
doc.paths['/v1/locations/{id}'].patch.description = 'Merge semantics. Changing `parent_id` **moves the whole subtree** (every descendant\'s `ancestor_ids` and `depth` are rewritten in the same transaction). Moving a location under itself or one of its descendants is 422 (pointer `/parent_id`, code `cycle`), as is exceeding the depth limit or an archived parent. `is_main_site` sets or clears the organisation\'s main site (0.8.6; one per organisation: the previous one loses the mark). Requires permission `location:manage`.';
doc.paths['/v1/locations/{id}'].delete.description = 'Soft delete. Refused with `409 conflict` and `usage` (`children`, `assets`, `people`, `open_assignments`: how many live records still reference the location) while anything is located here or below it. Archiving the main site clears the mark (0.8.6): the organisation has no main site until one is chosen. Requires permission `location:manage`.';
crud({
  tag: 'People', base: 'people', name: 'Person', plural: 'People', singular: 'person', readPerm: 'person:read', writePerm: 'person:manage',
  filters: [arrQ('kind', en(['employee', 'student', 'contractor', 'external']), 'Filter by kind.'), qp('status', en(['active', 'inactive']), 'Filter by status.'), qp('department_id', uuid(), '[ED-17] People of this department.'), qp('location_id', uuid(), 'Home location.'), qp('employee_ref', str(), 'Exact employee / student number.'), qp('has_login', bool(), 'Only people with (true) or without (false) a login account.')],
  sorts: ['display_name', 'created_at', 'employee_ref'], defSort: ['display_name'],
});
// [M2-W1] People rules (M2-USR-01)
doc.paths['/v1/people'].post.description = 'Creates an assignable person (no login). `email` and `employee_ref` are unique per tenant among live people (409 `conflict`). A login account (`POST /v1/users`) gets its person automatically; a person created here with the same email is linked to the account when it is created. People never receive login emails. Requires permission `person:manage`.';
doc.paths['/v1/people/{id}'].patch.description = 'Merge semantics. Setting `status: "inactive"` while the person still holds assets is `409 conflict` with `usage.open_assignments`, unless `force: true` and a `reason` are sent (the reason lands in the audit trail; the custody stays open). An inactive person cannot receive new check-outs. Requires permission `person:manage`.';
doc.paths['/v1/people/{id}'].delete.description = 'Soft delete. `409 conflict` with `usage.open_assignments` while the person still holds assets, and for a person linked to a login account (archive the account first). Requires permission `person:manage`.';
// [M2-USR-03] BEGIN - link and unlink a person and a login account (ED-22)
S_.PersonLinkUserRequest = obj({ user_id: uuid('The login account (`User.id`) to link: live, in this tenant.') }, ['user_id'], { additionalProperties: false });
addOp('/v1/people/{id}/link-user', 'post', {
  tag: 'People', id: 'linkPersonToUser', summary: 'Link a person to a login account', perm: 'user:manage', params: [ID], ifMatchOptional: true,
  description: 'Makes the person the person record of the login account (Administrators only, audited as `person.user_linked`). Every login account already has the person the database created for it, so linking **replaces** that placeholder: it is archived (never deleted; its history keeps pointing at it) and a department it headed is headed by the linked person. The linked person keeps all of its assignments and history. One person per login and one login per person: a person that already has a login is 409 `person-already-linked`, a login whose person was chosen by somebody (not the system-made placeholder, which has no `created_by`) is 409 `login-already-linked` (unlink it first), a placeholder that still holds assets is 409 `login-person-in-use` (`usage.open_assignments`). Linking the pair that is already linked changes nothing (200). 422 `/user_id` when the account does not exist in the tenant or is archived. The person\'s name and email are not changed, but a later rename of the login account renames the person again (ED-15).',
  body: jsonBody(S('PersonLinkUserRequest'), true, { user_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d92' }),
  problems: { 409: { codes: ['person-already-linked', 'login-already-linked', 'login-person-in-use', 'conflict', 'idempotency-key-in-flight'], text: 'The person already has a login, the login already has a chosen person, or the login\'s own placeholder person still holds assets.' } },
  success: { 200: okResp(200, 'Linked. The person (`user_id` set); `ETag` is its new version.', S('Person'), { etag: true }) },
});
addOp('/v1/people/{id}/link-user', 'delete', {
  tag: 'People', id: 'unlinkPersonFromUser', summary: 'Unlink a person from its login account', perm: 'user:manage', params: [ID], ifMatchOptional: true,
  description: 'Removes the login from the person (Administrators only, audited as `person.user_unlinked`). The person stays with all its assignments and history, as a person without a login. The login account keeps exactly one person (ED-15): a new one is created from its name and email (the email is left empty while a live person uses it, which is the case right after this call; `GET /v1/users/{id}` gives its `person_id`). 409 `conflict` when the person has no login, and when the person is the login\'s own automatic record (`is_login_placeholder`, ED-33): there is nothing to unlink, and unlinking it would only make another empty record with the same name. The login account is not changed, disabled or signed out.',
  problems: { 409: { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The person has no login account to unlink, or is the login\'s own automatic record.' } },
  success: { 200: okResp(200, 'Unlinked. The person (`user_id` null); `ETag` is its new version.', S('Person'), { etag: true }) },
});
// [M2-USR-03] END
// [0.8.5 F-8] BEGIN - an Administrator erases a person without a login
S_.PersonErasureScheduled = obj({
  status: en(['scheduled'], { description: 'The erasure is queued; the scheduler erases the person within moments.' }),
  requested_at: dt({ description: 'When the erasure was asked for (the first request, when asked again).' }),
}, ['status', 'requested_at'], { description: 'An erasure on its way. The person then reads "Erased person": every personal field is emptied, the person is archived and inactive; custody, history, stocktakes, repairs and the audit log stay.' });
addOp('/v1/people/{id}/erase', 'post', {
  tag: 'People', id: 'erasePerson', summary: 'Erase a person without a login (DPDP / GDPR erasure)', perm: 'organisation:manage', params: [ID], ifMatchOptional: true,
  description: '[0.8.5, lawyer brief F-8] An Administrator erases a person who has **no login** (a student, a contractor): the same erasure as our command line `person:erase` (ED-62), run by the scheduler as the retention role within moments. Deleted: the files attached to the person, every full data export of the organisation (each contains the person), the copies of the person\'s address in the organisation\'s sign-up records. Emptied: name ("Erased person"), first and last name, email, phone, employee number, department text, job title and notes; the person becomes inactive and archived. Kept: what the person had, custody, history, stocktakes, repairs, stock movements and the audit log (with its old values until its retention ends). Audited as `person.erasure_requested` (who asked) and `person.erased` (done). Asking again while the erasure waits answers the same `202`. Never with an API key or in a support session (`403`). `409 conflict`: the person has a login (delete the account in Users: the person is erased 7 days later), is already erased, or a full data export is being made. It cannot be undone.',
  problems: { 409: { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The person has a login, is already erased, or a full data export is being made.' } },
  success: { 202: okResp(202, 'The erasure is queued.', S('PersonErasureScheduled'), { replay: false }) },
});
// [0.8.5 F-8] END
// [DEPT] BEGIN - departments (ED-17)
crud({
  tag: 'Departments', base: 'departments', name: 'Department', plural: 'Departments', singular: 'department', readPerm: 'department:read', writePerm: 'department:manage',
  sorts: ['name', 'code', 'created_at'], defSort: ['name'],
});
doc.paths['/v1/departments'].get.description = 'Cursor-paginated list. `q` matches the name and the code (case-insensitive). Every row carries `person_count` and `asset_count` (live people / assets), so the settings page needs one call.';
doc.paths['/v1/departments'].post.description = 'Creates a department. The name (and the code, when set) must be unique among live departments, ignoring case (409 `conflict`, pointer `/name` or `/code`). The manager must be a live person (422).';
doc.paths['/v1/departments/{id}'].patch.description = 'Merge semantics. Renaming keeps every person and asset linked: they reference the id.';
doc.paths['/v1/departments/{id}'].delete.description = 'Soft delete. While live people or assets still reference the department the answer is `409 conflict` with `usage` (`people`, `assets`), unless `reassign_to` names another live department: then every person and asset (archived ones included) moves there in the same transaction and the department is archived (this is how two departments are merged). The move is recorded in the audit entry (`meta.reassigned_to`, `people`, `assets`).';
doc.paths['/v1/departments/{id}'].delete.parameters.push(qp('reassign_to', uuid(), 'Move the people and assets of this department to that department before archiving (merge). Must be another live department (422 on `query:reassign_to` otherwise).'));
doc.paths['/v1/departments/{id}'].delete.responses['400'] = R('BadRequest');
doc.paths['/v1/departments/{id}'].delete.responses['422'] = R('Unprocessable');
doc.paths['/v1/departments/{id}'].delete.responses = Object.fromEntries(Object.entries(doc.paths['/v1/departments/{id}'].delete.responses).sort(([a], [b]) => a.localeCompare(b)));
// [DEPT] END
addOp('/v1/people/{id}/assignments', 'get', {
  tag: 'People', id: 'listPersonAssignments', summary: 'What is checked out to a person', perm: 'person:read',
  description: 'Assignments (assets and accessories) targeting this person; defaults to open ones, which is the offboarding checklist.',
  params: [ID, P('Cursor'), P('Limit'), qp('state', en(['open', 'closed', 'all']), 'Defaults to `open`.')],
  success: { 200: okResp(200, 'A page of assignments.', S('AssignmentList'), { replay: false }) },
});

// ---------------------------------------------------------------- ASSETS
const assetFilters = [
  qp('tag', str(), 'Exact asset tag (case-insensitive) - the barcode scan path.'),
  qp('serial', str(), 'Exact serial number.'),
  arrQ('status_id', uuid(), 'Any of these status labels.'),
  arrQ('state_type', en(['deployable', 'deployed', 'pending', 'undeployable', 'archived', 'lost']), 'Any of these state types.'),
  arrQ('category_id', uuid(), 'Any of these categories.'),
  arrQ('model_id', uuid(), 'Any of these models.'),
  qp('manufacturer_id', uuid(), 'Via the model.'),
  qp('location_id', uuid(), 'Assets at this location.'),
  qp('department_id', uuid(), '[ED-17] Assets of this department.'),
  qp('include_sublocations', bool({ default: true }), 'With `location_id`: include the whole subtree.'),
  qp('company_id', uuid(), 'Filter by company.'),
  qp('vendor_id', uuid(), 'Filter by vendor.'),
  qp('parent_asset_id', uuid(), 'Children of this asset.'),
  qp('assigned_person_id', uuid(), 'Currently checked out to this person.'),
  qp('assigned', bool(), 'true = checked out, false = in stock.'),
  qp('overdue', bool(), '[M2-W1] true = checked out with an `expected_return` before today (UTC); false = every other asset.'),
  qp('loaner_pool_id', uuid(), '[LOAN] Members of this loaner pool (ED-20).'),
  qp('in_loaner_pool', bool(), '[LOAN] true = member of any loaner pool, false = in none.'),
  qp('import_job_id', uuid(), '[ED-38] The assets this import created (its rows with result `created`). Matches nothing once the import\'s rows are purged (ED-25).'),
  qp('receipt_id', uuid(), '[ED-42] The assets received together by this receipt (`POST /v1/asset-receipts`).'),
  qp('warranty_end_before', date(), 'Warranty ends on or before.'),
  qp('warranty_end_after', date(), 'Warranty ends on or after.'),
  qp('purchase_date_from', date(), 'Purchased on or after.'),
  qp('purchase_date_to', date(), 'Purchased on or before.'),
  qp('updated_since', dt(), 'Changed at or after (incremental sync).'),
  { name: 'cf', in: 'query', style: 'deepObject', explode: true, description: 'Custom field filters, e.g. `cf[warranty_tier]=gold`. Exact match on the JSONB value.', schema: { type: 'object', additionalProperties: str() } },
  arrQ('expand', en(['model', 'category', 'location', 'vendor', 'department']), 'Embed related objects under `expanded`.'),
  arrQ('fields', str(), 'Sparse fieldset: return only these top-level properties (`id` is always included).'),
];
addOp('/v1/assets', 'get', {
  tag: 'Assets', id: 'listAssets', summary: 'List and search assets', perm: 'asset:read',
  description: 'The main registry query. `q` searches tag, serial and name (trigram); `tag` / `serial` are exact. Soft-deleted assets are excluded unless `archived` says otherwise.\n\n[M2-REG-03, ED-22] `sort` also takes `location` (the full location path, `HQ > Floor 2 > Room 4`, case-insensitive), `assignee` (the name of whoever holds the asset: person, location or asset tag, case-insensitive) and `due` (the expected return date of the open custody). For these three keys an asset with no value (no location, not checked out, no expected return) is listed **last in both directions**, ordered by `id` among themselves, so a page boundary never splits or repeats rows. The other keys keep sorting an empty value as the smallest. Cursors are bound to the sort: a cursor of another sort is 400 `invalid-cursor`.',
  params: listParams([...assetFilters, sortParam(['created_at', 'updated_at', 'asset_tag', 'name', 'purchase_date', 'warranty_end', 'location', 'assignee', 'due'], ['-created_at'])]),
  success: { 200: okResp(200, 'A page of assets.', S('AssetList'), { replay: false }) },
});
addOp('/v1/assets', 'post', {
  tag: 'Assets', id: 'createAsset', summary: 'Create an asset', perm: 'asset:create',
  description: 'Writes the asset, a `created` history event, an audit record and an outbox event in one transaction. `custom_data` is validated against the category\'s custom field definitions.',
  body: jsonBody(S('AssetCreate'), true, { asset_tag: 'LAP-00042', name: 'Dana\'s laptop', serial: 'C02XK1ABCD', category_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d90', model_id: null, custom_data: { warranty_tier: 'gold' } }),
  success: { 201: okResp(201, 'Asset created.', S('Asset'), { etag: true, location: true }) },
});
// [ASSET-SUMMARY] BEGIN - Home counts and the weekly trend of the asset total (the redesigned mobile Home)
S_.AssetSummaryPoint = obj({
  end: date({ description: 'The last day (UTC) of the week; the point counts the assets at the end of that day (23:59:59.999999 UTC).' }),
  total: int({ minimum: 0, description: 'Assets that existed then and were not archived then: `created_at` before the end of the day and `archived_at` empty or after it.' }),
}, ['end', 'total']);
S_.AssetSummary = obj({
  as_of: dt({ description: 'When the counts were taken (the transaction time). "Today" below is its UTC date.' }),
  total: int({ minimum: 0, description: 'Assets that are not archived: the `page.total` of `GET /v1/assets?include_total=true` with no filters.' }),
  available: int({ minimum: 0, description: 'Ready to hand out: status of state type `deployable` (`GET /v1/assets?state_type=deployable`). A check-out moves the asset to a `deployed` status, so these are normally not checked out.' }),
  on_loan: int({ minimum: 0, description: 'Checked out (an open custody period to a person, a place or another asset, loaner loans included): `GET /v1/assets?assigned=true`.' }),
  overdue: int({ minimum: 0, description: 'Checked out with an expected return before today (UTC): `GET /v1/assets?overdue=true`. Included in `on_loan`.' }),
  in_repair: int({ minimum: 0, description: 'Not deployable: status of state type `undeployable` (`GET /v1/assets?state_type=undeployable`). Opening a repair moves the asset to such a status; other undeployable statuses ("Broken") count too.' }),
  trend: obj({
    interval: en(['week']),
    points: arr(S('AssetSummaryPoint'), { minItems: 12, maxItems: 12, description: '12 weeks, oldest first. The last point ends today and equals `total`; each earlier point ends 7 days before the next.' }),
  }, ['interval', 'points']),
}, ['as_of', 'total', 'available', 'on_loan', 'overdue', 'in_repair', 'trend'], { description: 'The asset counts of the Home screen. Each count is the `page.total` of an asset list query (named on the field), so a tap can open exactly that list.' });
addOp('/v1/assets/summary', 'get', {
  tag: 'Assets', id: 'getAssetSummary', summary: 'Asset counts and the weekly trend (Home)', perm: 'asset:read', hasId: false,
  description: [
    'The counts the Home screen shows, in one call, over the assets the caller may read (same tenant, permission and location scope as `GET /v1/assets`; archived assets are left out as the list does by default). Each count equals the `page.total` of `GET /v1/assets?include_total=true` with: `total` no filter, `available` `state_type=deployable`, `on_loan` `assigned=true`, `overdue` `overdue=true`, `in_repair` `state_type=undeployable`.',
    '`trend`: the number of assets at the end of each of the last 12 weeks (UTC), from `created_at` and `archived_at`: an asset counts from its creation until it is archived. An archived asset that was restored counts as if it had never been archived (the archive period is not kept), and the location scope applies by where the asset is now, not where it was then.',
  ].join('\n\n'),
  success: { 200: okResp(200, 'The counts and the trend.', S('AssetSummary'), { replay: false }) },
});
// [ASSET-SUMMARY] END
addOp('/v1/assets/{id}', 'get', {
  tag: 'Assets', id: 'getAsset', summary: 'Get an asset', perm: 'asset:read',
  params: [ID, arrQ('expand', en(['model', 'category', 'location', 'vendor', 'department']), 'Embed related objects under `expanded`.')],
  success: { 200: okResp(200, 'The asset.', S('Asset'), { etag: true, replay: false }) },
});
addOp('/v1/assets/{id}', 'patch', {
  tag: 'Assets', id: 'updateAsset', summary: 'Update an asset', perm: 'asset:update', params: [ID], ifMatch: true,
  description: 'Merge semantics. Status and location changes are recorded as history events. Custody changes must use check-out / check-in / transfer, not this endpoint.',
  body: jsonBody(S('AssetUpdate')),
  success: { 200: okResp(200, 'Updated asset.', S('Asset'), { etag: true }) },
});
addOp('/v1/assets/{id}', 'delete', {
  tag: 'Assets', id: 'archiveAsset', summary: 'Archive an asset', perm: 'asset:delete', params: [ID], ifMatch: true,
  description: 'Soft delete. Rejected with 409 while the asset is checked out or has an open repair. Disposal/retirement is a status change, not a delete.',
  success: { 204: okResp(204, 'Archived.') },
});
addOp('/v1/assets/{id}/restore', 'post', {
  tag: 'Assets', id: 'restoreAsset', summary: 'Restore an archived asset', perm: 'asset:delete', params: [ID], ifMatch: true,
  success: { 200: okResp(200, 'Restored asset.', S('Asset'), { etag: true }) },
});
// Public probes (no credential, not rate limited). `/healthz` and `/readyz` are the unversioned orchestrator probes and stay out of the contract.
const probeOk = (description, schema) => ({ description, headers: { 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S(schema) } } });
doc.paths['/v1/health'] = { get: {
  tags: ['System'], operationId: 'getHealth', summary: 'Health with a database round trip', security: [],
  description: 'Liveness plus a database round trip (through PgBouncer when so configured). No credential needed. `503` with the same body shape when the database does not answer.',
  responses: {
    200: probeOk('Healthy.', 'HealthResponse'),
    429: R('TooManyRequests'),
    503: { description: 'Degraded: the database check failed (same body).', headers: { 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('HealthResponse') } } },
  },
} };
doc.paths['/v1/version'] = { get: {
  tags: ['System'], operationId: 'getVersion', summary: 'Build version', security: [],
  description: 'Name, version, commit and process role of the running build. No credential needed.',
  responses: { 200: probeOk('The build.', 'VersionResponse'), 429: R('TooManyRequests') },
} };
addOp('/v1/assets/{id}/clone', 'post', {
  tag: 'Assets', id: 'cloneAsset', summary: 'Clone an asset', perm: 'asset:create', params: [ID],
  description: 'Creates `count` copies of the asset with fresh tags (the numbering template, or the explicit `asset_tags`) and a cleared serial. `copy_fields` chooses what is copied (default: all of `name`, `model_id`, `status_id`, `vendor_id`, `location_id`, `parent_asset_id`, `purchase_date`, `purchase_cost`, `order_number`, `warranty_end`, `notes`, `custom_data`). All or nothing: one transaction, one audit record and outbox event per copy.\n\nAdded by M1-REG-09 (not part of the first contract draft).',
  body: jsonBody(S('AssetCloneRequest'), false),
  success: { 201: okResp(201, 'The copies.', S('AssetCloneResult')) },
});
const BULK_NOTE = 'At most 100 ids per request. The response is `200` with one result per id, in request order (`results[].status` is the status the single-asset operation would have returned, `results[].error` the problem document when it failed); a failing item does not roll back the others. Each item writes its own audit record and outbox event, plus one `bulk_operation` audit record for the request. Idempotent with `Idempotency-Key`.\n\nAdded by M1-REG-09 (not part of the first contract draft).';
addOp('/v1/assets/bulk-update', 'post', {
  tag: 'Assets', id: 'bulkUpdateAssets', summary: 'Edit many assets', perm: 'asset:update', hasId: false, conflict: false,
  description: 'Applies the same `changes` (status, category, model, vendor, department, `custom_data` merge) to every listed asset.\n\n' + BULK_NOTE,
  body: jsonBody(S('BulkAssetUpdate')),
  success: { 200: okResp(200, 'Per-item results.', S('BulkAssetResult')) },
});
addOp('/v1/assets/bulk-archive', 'post', {
  tag: 'Assets', id: 'bulkArchiveAssets', summary: 'Archive many assets', perm: 'asset:delete', hasId: false, conflict: false,
  description: 'Soft-deletes the listed assets (same rules as `DELETE /v1/assets/{id}`).\n\n' + BULK_NOTE,
  body: jsonBody(S('BulkAssetIds')),
  success: { 200: okResp(200, 'Per-item results.', S('BulkAssetResult')) },
});
addOp('/v1/assets/bulk-restore', 'post', {
  tag: 'Assets', id: 'bulkRestoreAssets', summary: 'Restore many assets', perm: 'asset:delete', hasId: false, conflict: false,
  description: 'Restores the listed archived assets.\n\n' + BULK_NOTE,
  body: jsonBody(S('BulkAssetIds')),
  success: { 200: okResp(200, 'Per-item results.', S('BulkAssetResult')) },
});
addOp('/v1/settings/asset-tag-template', 'get', {
  tag: 'Assets', id: 'getAssetTagTemplate', summary: 'Get the asset tag numbering template', perm: 'catalog:read',
  description: 'The template used to generate asset tags when `POST /v1/assets` omits `asset_tag`: `prefix` + the category `tag_prefix` (when `use_category_prefix`) + a counter zero-padded to `width`. Counters are per tenant and per full prefix; tags are never reused.\n\nAdded by M1-REG-06 (not part of the first contract draft).',
  success: { 200: okResp(200, 'The template.', S('AssetTagTemplate'), { etag: true, replay: false }) },
});
addOp('/v1/settings/asset-tag-template', 'put', {
  tag: 'Assets', id: 'putAssetTagTemplate', summary: 'Replace the asset tag numbering template', perm: 'catalog:manage', ifMatch: true, conflict: false,
  description: 'Existing tags are never rewritten. `If-Match` is the ETag of `GET` (the tenant settings version).',
  body: jsonBody(S('AssetTagTemplate')),
  success: { 200: okResp(200, 'The new template.', S('AssetTagTemplate'), { etag: true }) },
});
addOp('/v1/assets/{id}/history', 'get', {
  tag: 'Assets', id: 'listAssetHistory', summary: 'Chain of custody and lifecycle events', perm: 'asset:read',
  description: 'Newest first. Includes custody changes, status/location changes, repairs and imports.',
  params: [ID, P('Cursor'), P('Limit'), arrQ('event_type', en(['created', 'updated', 'status_changed', 'location_changed', 'checked_out', 'checked_in', 'transferred', 'repair_opened', 'repair_completed', 'archived', 'restored', 'label_printed', 'imported', 'custody_undone', 'receipt_confirmed', 'receipt_reported', 'receipt_sorted']), 'Filter by event type.'), qp('from', dt(), 'Events at or after.'), qp('to', dt(), 'Events before.')],
  success: { 200: okResp(200, 'A page of events.', S('HistoryEventList'), { replay: false }) },
});
addOp('/v1/assets/{id}/assignments', 'get', {
  tag: 'Assets', id: 'listAssetAssignments', summary: 'Assignment history of an asset', perm: 'asset:read',
  description: 'Every custody period of the asset, newest first.',
  params: [ID, P('Cursor'), P('Limit')],
  success: { 200: okResp(200, 'A page of assignments.', S('AssignmentList'), { replay: false }) },
});
addOp('/v1/scan/resolve', 'get', {
  tag: 'Assets', id: 'resolveScan', summary: 'Resolve a scanned code', perm: 'asset:read', hasId: true,
  description: 'Accepts the opaque QR `label_code`, the whole label URL (`<PUBLIC_URL>/s/<label_code>` or `/s/<label_code>`: its last path segment is used) a Code128 `asset_tag` or the exact device `serial` number (matched case-insensitively, tried in that order; `match_type` says which one it was), and returns the asset with the actions allowed right now. `entity_type` says what the code identifies: `asset`, or (M2 wave 2) `accessory` / `consumable`, which are found by the `label_code` of their label only and answered with their own member (`accessory` / `consumable`) and actions; the accessory and consumable answers need `accessory:read` / `consumable:read` (without it the code is a plain 404). `404` when nothing matches in the caller\'s tenant and scope: unknown, foreign and out-of-scope codes are indistinguishable. Enumeration resistance: a signed-in caller whose lookups keep missing (60 per throttle window by default) is answered `429` with `Retry-After` for every code until the window ends (hits never count towards the limit). The web route `/s/<label_code>` sends signed-out users to sign-in first and reveals nothing about the code; this endpoint answers `401` without a credential whatever the code. Responses are `Cache-Control: private, no-store`. A serial number is not unique per organisation: when it belongs to more than one asset the answer is `409 conflict` (scan the label or enter the tag instead) rather than a guess.',
  problems: { 409: { codes: ['conflict'], text: 'The serial number belongs to several assets; use the label or the asset tag.' } },
  params: [{ name: 'code', in: 'query', required: true, description: 'Scanned value.', schema: str({ minLength: 1, maxLength: 200 }) }],
  success: { 200: okResp(200, 'The matching asset, accessory or consumable.', S('ScanResolveResponse'), { replay: false }) },
});

// ---------------------------------------------------------------- CUSTODY
addOp('/v1/assets/{id}/checkout', 'post', {
  tag: 'Custody', id: 'checkoutAsset', summary: 'Check out an asset', perm: 'asset:checkout', params: [ID], ifMatchOptional: true, idem: 'required',
  description: 'Opens a custody period to a person, a location or another asset. The asset must be in a `deployable` state and not already checked out (409 `asset-already-checked-out`). Sets the status to the tenant\'s deployed label and writes history, audit and outbox rows atomically.',
  body: jsonBody(S('CheckoutRequest'), true, { person_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d91', expected_return: '2026-12-15', note: 'Loan for the exam week' }),
  // [M2-W1] 409 codes; the 50-way race on one asset yields exactly one 201 and 49 `asset-already-checked-out`
  problems: { 409: { codes: ['asset-already-checked-out', 'asset-not-deployable', 'conflict', 'idempotency-key-in-flight'], text: 'Already checked out, not in a deployable state (lost, archived, in repair, pending), or a request with the same Idempotency-Key is still running.' } },
  success: { 201: okResp(201, 'Checked out. Returns the updated asset and the new assignment; `ETag` is the new version of the asset and `Location` points at the assignment.', S('CustodyResult'), { etag: true, location: true }) },
});
addOp('/v1/assets/{id}/checkin', 'post', {
  tag: 'Custody', id: 'checkinAsset', summary: 'Check in an asset', perm: 'asset:checkin', params: [ID], ifMatchOptional: true, idem: 'required',
  description: 'Closes the open custody period (409 `asset-not-checked-out` if none) and optionally moves the asset and sets a new status. A loan from a loaner pool checked in here without `checkin_location_id` goes back to the home location of the pool (when it is live and inside the location scope of the caller), as `POST /v1/loans/return` does; a named location still wins.',
  body: jsonBody(S('CheckinRequest'), false),
  problems: { 409: { codes: ['asset-not-checked-out', 'conflict', 'idempotency-key-in-flight'], text: 'The asset has no open check-out, or a request with the same Idempotency-Key is still running.' } },
  success: { 200: okResp(200, 'Checked in. Returns the updated asset and the closed assignment; `ETag` is the new version of the asset.', S('CustodyResult'), { etag: true }) },
});
addOp('/v1/assets/{id}/transfer', 'post', {
  tag: 'Custody', id: 'transferAsset', summary: 'Transfer an asset to a new holder', perm: 'asset:transfer', params: [ID], ifMatchOptional: true, idem: 'required',
  description: 'Atomically closes the current assignment (if any) and opens a new one, and records a `Transfer`. User to user, user to location and location to user all work; an asset in stock (no open assignment) is handed out like a check-out and needs a `deployable` state. If either half fails the whole transfer rolls back: the asset is never left unassigned. One audit record and one `transferred` history event. The new holder must differ from the current one (422).',
  body: jsonBody(S('TransferRequest')),
  problems: { 409: { codes: ['asset-not-deployable', 'conflict', 'idempotency-key-in-flight'], text: 'The asset cannot be handed out in its current state, or a request with the same Idempotency-Key is still running.' } },
  success: { 201: okResp(201, 'Transferred. Returns the updated asset, the transfer record and the new assignment; `ETag` is the new version of the asset.', S('TransferResult'), { etag: true, location: true }) },
});

// [M2-UX-02] BEGIN - undo of a custody action (ED-23)
S_.UndoCustodyRequest = obj({ assignment_id: uuid('The `assignment.id` the action answered with: the new assignment of a check-out or transfer, the closed one of a check-in.') }, ['assignment_id'], { additionalProperties: false });
S_.UndoResult = obj({
  asset: S('Asset'),
  assignment: S('Assignment'),
  undone: en(['checkout', 'checkin', 'transfer']),
}, ['asset', 'assignment', 'undone'], { description: 'Result of an undo: the **updated asset** (new `ETag` also in the header), the assignment that is now in effect (the closed one after undoing a check-out or a transfer from stock, the re-opened one after undoing a check-in or a transfer between holders) and what was undone.' });
addOp('/v1/assets/{id}/undo-custody', 'post', {
  tag: 'Custody', id: 'undoAssetCustody', summary: 'Undo the last custody action of an asset', perm: 'asset:checkout', params: [ID], ifMatch: true, idem: 'required',
  description: 'Reverses the **last** check-out, check-in or transfer of the asset as an inverse action, in one transaction, never as a delete: a check-out is undone by closing its period and restoring the previous status; a check-in by re-opening custody for the same holder (a NEW assignment: a closed period is never re-opened) and restoring the previous status and location; a transfer by moving the asset back to the previous holder (or, for a transfer out of stock, like a check-out). The original event, assignment and audit row stay; the undo adds a `custody_undone` history event, an audit row `asset.custody_undone` and a new version of the asset.\n\nGuards: `If-Match` is required and must be the ETag the action answered with (412 when the asset changed in any way since); `assignment_id` must belong to the newest history event of the asset (409 `undo-asset-changed` otherwise, 409 `undo-not-possible` when that event is already an undo); the action is at most five minutes old (409 `undo-expired`); the caller needs the permission of the action it reverses (`asset:checkout`, `asset:checkin` or `asset:transfer`; 403 otherwise); and the previous holder and status must still be valid (409 `undo-not-possible`, for example the person was deactivated meanwhile). Loaner custody is not undone here. Requires an `Idempotency-Key`: a retry replays the stored answer.',
  body: jsonBody(S('UndoCustodyRequest'), true, { assignment_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d93' }),
  problems: { 409: { codes: ['undo-expired', 'undo-asset-changed', 'undo-not-possible', 'conflict', 'idempotency-key-in-flight'], text: 'Too late, the asset changed meanwhile, already undone, or the previous holder / status is gone.' } },
  success: { 200: okResp(200, 'Undone. Returns the updated asset and the assignment now in effect; `ETag` is the new version of the asset.', S('UndoResult'), { etag: true }) },
});
// [M2-UX-02] END

// ---------------------------------------------------------------- [M2-W1] moves, disposal, lost and found, person history
// Added by the wave-1 backend (M2-LOC-02, M2-LIFE-05, M2-LIFE-06): not part of the first contract draft.
S_.MoveRequest = obj({
  location_id: nuuid('Destination location; `null` clears the location (whereabouts unknown).'),
  note: str({ maxLength: 2000 }),
}, ['location_id'], { additionalProperties: false, description: 'Moves an asset to a location.' });
S_.BulkAssetMove = obj({
  ids: bulkIds(),
  location_id: nuuid('Destination location for every asset; `null` clears it.'),
  note: str({ maxLength: 2000 }),
}, ['ids', 'location_id'], { additionalProperties: false });
S_.DisposeRequest = obj({
  reason: en(['sold', 'donated', 'recycled', 'scrapped', 'stolen', 'returned_to_vendor', 'other']),
  note: str({ maxLength: 2000, description: 'Free text (buyer, recipient, certificate number...).' }),
  disposed_on: date({ description: 'Defaults to today (UTC).' }),
  status_id: uuid('An `archived`-type status label; default: the first one of the tenant.'),
}, ['reason'], { additionalProperties: false });
S_.MarkLostRequest = obj({
  note: str({ maxLength: 2000 }),
  status_id: uuid('A `lost`-type status label; default: the first one of the tenant.'),
}, [], { additionalProperties: false });
S_.MarkFoundRequest = obj({
  status_id: uuid('A `deployable`-type status label to return the asset to; default: the tenant default (or first deployable) label.'),
  location_id: nuuid('Where the asset was found / is now.'),
  note: str({ maxLength: 2000 }),
}, [], { additionalProperties: false });
const ASSET_ACTION_PROBLEMS = { 409: { codes: ['conflict', 'asset-already-checked-out', 'asset-not-deployable'], text: 'The asset is archived, or its state does not allow this action (see the description).' } };
addOp('/v1/assets/{id}/move', 'post', {
  tag: 'Assets', id: 'moveAsset', summary: 'Move an asset to a location', perm: 'asset:update', params: [ID], ifMatchOptional: true,
  description: 'Changes `location_id` and writes a `location_changed` history event with the note, an audit record and an outbox event. Allowed while the asset is checked out (the location is where it physically is). Archived assets cannot be moved. `If-Match` is optional; with it a stale version is `412`.',
  body: jsonBody(S('MoveRequest'), true, { location_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d92', note: 'Moved to the exam room' }),
  problems: { 409: { codes: ['conflict'], text: 'The asset is archived.' } },
  success: { 200: okResp(200, 'The moved asset; `ETag` is its new version.', S('Asset'), { etag: true }) },
});
addOp('/v1/assets/bulk-move', 'post', {
  tag: 'Assets', id: 'bulkMoveAssets', summary: 'Move many assets to a location', perm: 'asset:update', hasId: false, conflict: false,
  description: 'Moves every listed asset to `location_id` (same rules as `POST /v1/assets/{id}/move`).\n\n' + BULK_NOTE,
  body: jsonBody(S('BulkAssetMove')),
  success: { 200: okResp(200, 'Per-item results.', S('BulkAssetResult')) },
});
addOp('/v1/assets/{id}/dispose', 'post', {
  tag: 'Assets', id: 'disposeAsset', summary: 'Dispose of an asset', perm: 'asset:delete', params: [ID], ifMatchOptional: true,
  description: 'Retires the asset for good: sets an `archived`-type status, records the reason, the date and the note (`Asset.disposal`), and archives the asset so it leaves default lists and active counts. Not allowed while the asset is checked out (`409 asset-already-checked-out`: check it in first) or already archived. Writes an `archived` history event, an audit record and an outbox event. `POST /v1/assets/{id}/restore` takes a disposed asset back (the disposal record is cleared and the status returns to the tenant default).',
  body: jsonBody(S('DisposeRequest'), true, { reason: 'recycled', note: 'Certificate R-2210' }),
  problems: ASSET_ACTION_PROBLEMS,
  success: { 200: okResp(200, 'The disposed asset.', S('Asset'), { etag: true }) },
});
addOp('/v1/assets/{id}/mark-lost', 'post', {
  tag: 'Assets', id: 'markAssetLost', summary: 'Mark an asset lost or stolen', perm: 'asset:update', params: [ID], ifMatchOptional: true,
  description: 'Moves the asset to a `lost`-type status. An open custody period is closed (its `checkin_note` says the asset was lost). A lost asset cannot be checked out. Not allowed when the asset is already lost or archived. Writes a `status_changed` history event.',
  body: jsonBody(S('MarkLostRequest'), false),
  problems: ASSET_ACTION_PROBLEMS,
  success: { 200: okResp(200, 'The asset in its lost state.', S('Asset'), { etag: true }) },
});
addOp('/v1/assets/{id}/mark-found', 'post', {
  tag: 'Assets', id: 'markAssetFound', summary: 'Mark a lost asset found', perm: 'asset:update', params: [ID], ifMatchOptional: true,
  description: 'Returns a lost asset to a `deployable` status (and optionally a location). `409 conflict` when the asset is not lost. Writes a `status_changed` history event.',
  body: jsonBody(S('MarkFoundRequest'), false),
  problems: { 409: { codes: ['conflict'], text: 'The asset is not in a lost state.' } },
  success: { 200: okResp(200, 'The recovered asset.', S('Asset'), { etag: true }) },
});
addOp('/v1/people/{id}/history', 'get', {
  tag: 'People', id: 'listPersonHistory', summary: 'Chain of custody of a person', perm: 'person:read',
  description: 'Newest first: every custody event (check-out, check-in, transfer) that involved this person, across assets.',
  params: [ID, P('Cursor'), P('Limit')],
  success: { 200: okResp(200, 'A page of events.', S('HistoryEventList'), { replay: false }) },
});

// ---------------------------------------------------------------- ACCESSORIES
// [M2-W2 ACC]: BEGIN accessories (M2-ACC-01). Check-out and check-in use the same assignment table as assets.
crud({
  tag: 'Accessories', base: 'accessories', name: 'Accessory', plural: 'Accessories', singular: 'accessory', readPerm: 'accessory:read', writePerm: 'accessory:manage',
  filters: [qp('category_id', uuid(), 'Filter by category.'), qp('location_id', uuid(), 'Filter by location.'), qp('low_stock', bool(), 'true = only accessories with `min_qty > 0` and `qty_available <= min_qty`; false = all the others.')],
  sorts: ['name', 'qty_total', 'created_at'], defSort: ['name'],
});
// The generic operations get the accessory-specific problem codes.
{
  const upd = doc.paths['/v1/accessories/{id}'].patch.responses;
  upd['409'] = specificProblem('409', ['insufficient-stock', 'conflict'], 'The new `qty_total` is below the units that are checked out (`insufficient-stock`), or another uniqueness conflict.');
  upd['422'] = R('Unprocessable');
  doc.paths['/v1/accessories/{id}'].delete.responses['409'] = specificProblem('409', ['conflict', 'stock-on-hand'], 'Units are still checked out (`conflict`, `usage.open_assignments`; return them first), or units are still on the shelf (`stock-on-hand`, `qty_on_hand`; set `qty_total` to 0 first).');
}
addOp('/v1/accessories/{id}/checkout', 'post', {
  tag: 'Accessories', id: 'checkoutAccessory', summary: 'Check out accessory units', perm: 'accessory:checkout', params: [ID], idem: 'required',
  description: 'Hands `quantity` units (default 1) to a person, a location or an asset: one assignment row with `quantity` and `quantity_returned = 0`. Fails with 409 `insufficient-stock` if the quantity exceeds what is available (`qty_total` minus the units still outstanding on open assignments); concurrent check-outs are serialised on the accessory, so the stock is never exceeded. The person must be active, the location and target asset live. Writes an audit record and the outbox event `accessory.checked_out` in the same transaction; when the check-out brings `qty_available` to or below `min_qty` the outbox event `accessory.low_stock` is emitted once per crossing.',
  problems: { 409: { codes: ['insufficient-stock', 'conflict', 'idempotency-key-in-flight'], text: 'Not enough units available (`insufficient-stock`), the accessory is archived, or a request with the same Idempotency-Key is still running.' } },
  body: jsonBody(S('AccessoryCheckoutRequest'), true, { person_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d91', quantity: 2, note: 'Two chargers for the new starter' }),
  success: { 201: okResp(201, 'Checked out.', S('Assignment'), { location: true }) },
});
addOp('/v1/accessories/{id}/checkin', 'post', {
  tag: 'Accessories', id: 'checkinAccessory', summary: 'Return accessory units', perm: 'accessory:checkout', params: [ID], idem: 'required',
  problems: { 409: { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The assignment is already fully returned, or a request with the same Idempotency-Key is still running.' } },
  description: 'Returns `quantity` units (default: everything still outstanding) of an open assignment. A partial return increases `quantity_returned` on the same assignment, which stays open; the return that completes it sets `checked_in_at`. The returned units are available again immediately. Returning more than the outstanding units is rejected with 422.',
  body: jsonBody(S('AccessoryCheckinRequest')),
  success: { 200: okResp(200, 'The assignment after the return: still open with a higher `quantity_returned` after a partial return, closed (`checked_in_at` set) after the last units come back.', S('Assignment')) },
});
addOp('/v1/accessories/{id}/assignments', 'get', {
  tag: 'Accessories', id: 'listAccessoryAssignments', summary: 'Who holds this accessory', perm: 'accessory:read',
  description: 'Newest first. Each row carries `quantity`, `quantity_returned` and `target_name`.',
  params: [ID, P('Cursor'), P('Limit'), qp('state', en(['open', 'closed', 'all']), 'Defaults to `open`.')],
  success: { 200: okResp(200, 'A page of assignments.', S('AssignmentList'), { replay: false }) },
});
// [M2-W2 ACC]: END

// ---------------------------------------------------------------- CONSUMABLES
// [M2-W2 ACC]: BEGIN consumables (M2-ACC-02, M2-ACC-03)
crud({
  tag: 'Consumables', base: 'consumables', name: 'Consumable', plural: 'Consumables', singular: 'consumable', readPerm: 'consumable:read', writePerm: 'consumable:manage',
  filters: [qp('category_id', uuid(), 'Filter by category.'), qp('location_id', uuid(), 'Filter by location.'), qp('low_stock', bool(), 'true = only consumables with `min_qty > 0` and `qty_on_hand <= min_qty`; false = all the others.')],
  sorts: ['name', 'qty_on_hand', 'created_at'], defSort: ['name'],
});
doc.paths['/v1/consumables'].post.description = 'A positive `initial_qty` is recorded as the first `receive` movement of the ledger (note: "Opening stock"), in the same transaction.\n\nRequires permission `consumable:manage`.';
doc.paths['/v1/consumables/{id}'].delete.responses['409'] = specificProblem('409', ['stock-on-hand', 'conflict'], 'Stock is still on hand (`stock-on-hand`, `qty_on_hand`): write it off or record a `correction` movement to 0 first; the ledger keeps every movement.');
addOp('/v1/consumables/{id}/movements', 'get', {
  tag: 'Consumables', id: 'listStockMovements', summary: 'Stock ledger of a consumable', perm: 'consumable:read',
  description: 'The consume log of one consumable, newest first; filter by reason and by the person the stock went to.',
  params: [ID, P('Cursor'), P('Limit'), arrQ('reason', en(['receive', 'issue', 'return', 'adjust', 'correction']), 'Filter by reason.'), qp('person_id', uuid(), 'Only movements issued to / returned by this person.')],
  success: { 200: okResp(200, 'A page of movements, newest first.', S('StockMovementList'), { replay: false }) },
});
addOp('/v1/consumables/{id}/movements', 'post', {
  tag: 'Consumables', id: 'createStockMovement', summary: 'Receive, issue or adjust stock', perm: 'consumable:adjust', params: [ID], idem: 'required',
  description: 'Appends to the ledger and updates `qty_on_hand` atomically; concurrent movements of one consumable are serialised, so stock can never go negative (409 `insufficient-stock`). The ledger is append-only: fix mistakes with a `correction` movement. Writes an audit record and the outbox event `consumable.stock_moved`; when the movement brings `qty_on_hand` to or below `min_qty` the outbox event `consumable.low_stock` is emitted once per crossing (ids only; re-armed when the stock rises above the minimum again). An archived consumable takes no movements (409 `conflict`).',
  problems: { 409: { codes: ['insufficient-stock', 'conflict', 'idempotency-key-in-flight'], text: 'The movement would make stock negative (`insufficient-stock`), the consumable is archived, or a request with the same Idempotency-Key is still running.' } },
  body: jsonBody(S('StockMovementCreate'), true, { qty_delta: -2, reason: 'issue', person_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d91', note: 'Printer on floor 2' }),
  success: { 201: okResp(201, 'Movement recorded.', S('StockMovement'), { location: true }) },
});
addOp('/v1/people/{id}/stock-movements', 'get', {
  tag: 'Consumables', id: 'listPersonStockMovements', summary: 'Consumption log of a person', perm: 'consumable:read',
  description: 'Every stock movement issued to or returned by this person, across consumables, newest first (M2-ACC-02: "consume log queryable per person").',
  params: [ID, P('Cursor'), P('Limit'), arrQ('reason', en(['receive', 'issue', 'return', 'adjust', 'correction']), 'Filter by reason.')],
  success: { 200: okResp(200, 'A page of movements, newest first.', S('StockMovementList'), { replay: false }) },
});
// [M2-W2 ACC]: END

// ---------------------------------------------------------------- LICENSES
// [M5-LIC]: BEGIN software licences (M5-LIC-01..04, ED-66). Organisation-wide records (no location); the key is
// envelope-encrypted, never returned by a read or a list, and shown only by the audited reveal operation.
{
  const keyProp = (create) => ({
    type: ['string', 'null'], minLength: 1, maxLength: 4000, writeOnly: true,
    description: create
      ? 'The licence key or serial. Write-only: stored envelope-encrypted, never returned by a read or a list (`has_key` says whether there is one); `POST /v1/licenses/{id}/reveal-key` shows it (permission `license:reveal`, audited).'
      : 'A new licence key (write-only, stored encrypted); `null` removes the key; omitted leaves it as it is. The audit records that the key changed, never the key.',
  });
  defineResource('License', {
    props: {
      name: str({ minLength: 1, maxLength: 200, description: 'The product, for example `Adobe Creative Cloud`.' }),
      category_id: nuuid('A licence-kind category (422 at `/category_id` otherwise).'),
      manufacturer_id: nuuid('The publisher of the software.'),
      vendor_id: nuuid('Where the licence was bought.'),
      company_id: uuid(),
      seats: int({ minimum: 0, maximum: 1000000, description: 'How many seats the licence has. Lowering it below `seats_used` is allowed (a renewal with fewer seats): the licence is then `over_assigned` and takes no new seat until seats are freed.' }),
      order_number: nstr({ maxLength: 100 }),
      purchase_date: ndate(),
      purchase_cost: { oneOf: [S('Money'), { type: 'null' }], description: 'What the licence cost.' },
      expiration_date: ndate({ description: 'When the licence ends; the expiry alerts are raised before it (settings `GET /v1/settings/expiry-alerts`). `null` = perpetual.' }),
      licensed_to: nstr({ maxLength: 200, description: 'The name or address the licence is registered to.' }),
      notes: nstr({ maxLength: 10000 }),
    },
    required: ['name', 'seats'],
    readOnly: {
      seats_used: ro(int({ minimum: 0, description: 'Seats held right now (by people and assets).' })),
      seats_available: ro(int({ minimum: 0, description: '`max(0, seats - seats_used)`: seats that can be assigned now.' })),
      over_assigned: ro(bool({ description: 'True while `seats_used > seats` (the seats were lowered below the seats in use).' })),
      has_key: ro(bool({ description: 'A key is stored. The key itself is never in a read; see `POST /v1/licenses/{id}/reveal-key`.' })),
      expired: ro(bool({ description: 'True when `expiration_date` is before today (UTC).' })),
    },
  });
  S_.License.required.push('seats_used', 'seats_available', 'over_assigned', 'has_key', 'expired');
  S_.LicenseCreate.properties.key = keyProp(true);
  S_.LicenseUpdate.properties.key = keyProp(false);

  S_.LicenseSeat = obj({
    id: ro(uuid()),
    license_id: uuid(),
    person_id: nuuid('The person who holds the seat (exactly one of `person_id` / `asset_id`).'),
    asset_id: nuuid('The asset (device) that holds the seat.'),
    holder_name: ro(str({ description: 'Display name of the person, or tag and name of the asset.' })),
    license_name: ro(str({ description: 'The product name of the licence.' })),
    active: ro(bool({ description: 'True while the seat is held (`unassigned_at` is null).' })),
    assigned_at: ro(dt()),
    assigned_by: ro(nuuid()),
    note: nstr({ maxLength: 2000 }),
    unassigned_at: ro(ndt({ description: 'When the seat was freed; the row stays as history.' })),
    unassigned_by: ro(nuuid()),
    unassign_note: ro(nstr({ maxLength: 2000 })),
  }, ['id', 'license_id', 'person_id', 'asset_id', 'holder_name', 'license_name', 'active', 'assigned_at', 'unassigned_at'], { description: 'One seat of a licence held by a person or an asset for a period.' });
  S_.LicenseSeatList = obj({ data: arr(S('LicenseSeat')), page: S('PageInfo') }, ['data', 'page']);
  S_.LicenseSeatAssignRequest = {
    type: 'object',
    description: 'Exactly one holder: a person (active, not archived) or an asset (not archived).',
    properties: { person_id: uuid(), asset_id: uuid(), note: str({ maxLength: 2000 }) },
    additionalProperties: false,
    oneOf: [{ required: ['person_id'] }, { required: ['asset_id'] }],
  };
  S_.LicenseSeatUnassignRequest = obj({ note: str({ maxLength: 2000 }) }, [], { additionalProperties: false });
  S_.LicenseKeyReveal = obj({
    key: nstr({ description: 'The licence key in clear; `null` when the licence has none.' }),
  }, ['key']);
  const days = (def) => arr(int({ minimum: 0, maximum: 365 }), { minItems: 0, maxItems: 5, uniqueItems: true, default: def });
  S_.ExpiryAlertSettings = obj({
    license_days: days([60, 30, 7]),
    warranty_days: days([30]),
  }, ['license_days', 'warranty_days'], { description: 'Lead times of the expiry alerts, in days before the date (UTC). Each lead time raises one alert per licence (or asset warranty) and expiry date; an empty list turns the alerts off.' });
  S_.ExpiryAlertSettingsUpdate = obj({
    license_days: days(),
    warranty_days: days(),
  }, [], { additionalProperties: false, description: 'Replaces the settings; an omitted member is reset to its default (`[60, 30, 7]` / `[30]`).' });
  delete S_.ExpiryAlertSettingsUpdate.properties.license_days.default;
  delete S_.ExpiryAlertSettingsUpdate.properties.warranty_days.default;

  crud({
    tag: 'Licenses', base: 'licenses', name: 'License', plural: 'Licenses', singular: 'licence', readPerm: 'license:read', writePerm: 'license:manage',
    filters: [
      qp('category_id', uuid(), 'Filter by category.'),
      qp('manufacturer_id', uuid(), 'Filter by publisher.'),
      qp('vendor_id', uuid(), 'Filter by vendor.'),
      qp('expiring_within_days', int({ minimum: 0, maximum: 3650 }), 'Only licences whose `expiration_date` is between today and today + N days (UTC); expired ones are not included.'),
      qp('expired', bool(), 'true = only licences whose `expiration_date` is before today; false = the others (perpetual ones included).'),
      qp('over_assigned', bool(), 'true = only licences with more seats in use than seats; false = the others.'),
      qp('has_free_seats', bool(), 'true = only licences with at least one seat available; false = the full and over-assigned ones.'),
    ],
    sorts: ['name', 'expiration_date', 'seats', 'created_at'], defSort: ['name'],
  });
  doc.paths['/v1/licenses'].get.description = 'Cursor-paginated list. `q` matches the product name, the order number and "licensed to". Every licence carries its seat counts. The key is never in a list (`has_key` only).\n\nRequires permission `license:read`.';
  doc.paths['/v1/licenses'].post.description = 'Creates a licence; a `key` is stored envelope-encrypted (bound to the organisation and the licence) and never returned. Audited as `license.created` (the audit records `has_key`, never the key); outbox `license.created`.\n\nRequires permission `license:manage`.';
  doc.paths['/v1/licenses/{id}'].get.description = 'The licence with its seat counts; never the key.\n\nRequires permission `license:read`.';
  {
    const upd = doc.paths['/v1/licenses/{id}'].patch;
    upd.description = 'Partial update. `key` replaces or (with `null`) removes the stored key; the audit says `key_changed`, never the key. Lowering `seats` below the seats in use is allowed and makes the licence over-assigned.\n\nRequires permission `license:manage`.';
    upd.responses['422'] = R('Unprocessable');
  }
  doc.paths['/v1/licenses/{id}'].delete.description = 'Soft delete (`archived_at`). `409 conflict` with `usage.seats_in_use` while seats are held: unassign them first. The seat history stays.\n\nRequires permission `license:manage`.';
  doc.paths['/v1/licenses/{id}'].delete.responses['409'] = specificProblem('409', ['conflict'], 'Seats are still held (`usage.seats_in_use`); unassign them first.');

  addOp('/v1/licenses/{id}/reveal-key', 'post', {
    tag: 'Licenses', id: 'revealLicenseKey', summary: 'Show the licence key', perm: 'license:reveal', params: [ID], idem: 'none', conflict: false,
    description: 'Decrypts and returns the licence key. Every call is audited as `license.key_revealed` (a sensitive read: who, when, from where; never the key). The answer is `Cache-Control: no-store`. The Viewer, Technician and Auditor roles cannot reveal keys (403); the Asset manager and the Administrator can.',
    success: { 200: okResp(200, 'The key (or `null` when the licence has none).', S('LicenseKeyReveal'), { replay: false }) },
  });
  const SEAT = { name: 'seat_id', in: 'path', required: true, description: 'Licence seat id.', schema: uuid() };
  addOp('/v1/licenses/{id}/seats', 'get', {
    tag: 'Licenses', id: 'listLicenseSeats', summary: 'Seats of a licence', perm: 'license:read',
    description: 'Newest first. `state=active` (default) lists the seats held now; `released` the freed ones; `all` the whole history. A location-scoped reader sees only the seats of people and assets inside its scope.',
    params: [ID, P('Cursor'), P('Limit'), qp('state', en(['active', 'released', 'all']), 'Defaults to `active`.')],
    success: { 200: okResp(200, 'A page of seats.', S('LicenseSeatList'), { replay: false }) },
  });
  addOp('/v1/licenses/{id}/seats', 'post', {
    tag: 'Licenses', id: 'assignLicenseSeat', summary: 'Assign a seat', perm: 'license:manage', params: [ID], idem: 'required',
    description: 'Gives one seat to a person or an asset. Refused with 409 `no-free-seat` when every seat is in use (or the licence is over-assigned): concurrent assignments are serialised on the licence, so the seats held can never exceed `seats`. A holder has at most one seat of a licence (409 `conflict`). The person must be active, the asset live (422). Audited as `license.seat_assigned`; outbox `license.seat_assigned`.',
    problems: { 409: { codes: ['no-free-seat', 'conflict', 'idempotency-key-in-flight'], text: 'No free seat (`no-free-seat`), the holder has a seat of this licence already or the licence is archived (`conflict`), or a request with the same Idempotency-Key is still running.' } },
    body: jsonBody(S('LicenseSeatAssignRequest'), true, { person_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d91', note: 'Design team' }),
    success: { 201: okResp(201, 'Assigned.', S('LicenseSeat'), { location: true }) },
  });
  addOp('/v1/licenses/{id}/seats/{seat_id}/unassign', 'post', {
    tag: 'Licenses', id: 'unassignLicenseSeat', summary: 'Free a seat', perm: 'license:manage', params: [ID, SEAT],
    description: 'Ends the seat (`unassigned_at`); the row stays in the history. 409 `conflict` when it was already freed. Audited as `license.seat_unassigned`.',
    body: jsonBody(S('LicenseSeatUnassignRequest'), false),
    success: { 200: okResp(200, 'The freed seat.', S('LicenseSeat')) },
  });
  addOp('/v1/licenses/{id}/seats/{seat_id}/reassign', 'post', {
    tag: 'Licenses', id: 'reassignLicenseSeat', summary: 'Give a seat to someone else', perm: 'license:manage', params: [ID, SEAT], idem: 'required',
    description: 'Frees the seat and gives a new one to another person or asset in one transaction (works on a full licence; an over-assigned one stays over-assigned only if it already was, the new seat is refused with `no-free-seat`). Both rows stay in the history. Audited as `license.seat_unassigned` and `license.seat_assigned`.',
    problems: { 409: { codes: ['no-free-seat', 'conflict', 'idempotency-key-in-flight'], text: 'No free seat after freeing this one (over-assigned licence), the seat was already freed or the new holder has a seat of this licence (`conflict`), or a request with the same Idempotency-Key is still running.' } },
    body: jsonBody(S('LicenseSeatAssignRequest')),
    success: { 201: okResp(201, 'The new seat.', S('LicenseSeat'), { location: true }) },
  });
  addOp('/v1/people/{id}/license-seats', 'get', {
    tag: 'Licenses', id: 'listPersonLicenseSeats', summary: 'Licences held by a person', perm: 'license:read',
    description: 'The seats the person holds now (`state=all` for the history), newest first, each with `license_name`.',
    params: [ID, P('Cursor'), P('Limit'), qp('state', en(['active', 'released', 'all']), 'Defaults to `active`.')],
    success: { 200: okResp(200, 'A page of seats.', S('LicenseSeatList'), { replay: false }) },
  });
  addOp('/v1/assets/{id}/license-seats', 'get', {
    tag: 'Licenses', id: 'listAssetLicenseSeats', summary: 'Licences held by an asset', perm: 'license:read',
    description: 'The seats the asset holds now (`state=all` for the history), newest first, each with `license_name`. 404 for an asset outside the caller\'s scope.',
    params: [ID, P('Cursor'), P('Limit'), qp('state', en(['active', 'released', 'all']), 'Defaults to `active`.')],
    success: { 200: okResp(200, 'A page of seats.', S('LicenseSeatList'), { replay: false }) },
  });
  addOp('/v1/settings/expiry-alerts', 'get', {
    tag: 'Licenses', id: 'getExpiryAlertSettings', summary: 'Get the expiry alert settings', perm: 'catalog:read', hasId: false,
    description: 'The lead times of the licence expiry alerts (`license.expiring`) and the asset warranty alerts (`asset.warranty_expiring`), raised by the daily job. Versioned with the organisation (`ETag`).',
    success: { 200: okResp(200, 'The settings.', S('ExpiryAlertSettings'), { etag: true, replay: false }) },
  });
  addOp('/v1/settings/expiry-alerts', 'put', {
    tag: 'Licenses', id: 'putExpiryAlertSettings', summary: 'Replace the expiry alert settings', perm: 'catalog:manage', ifMatch: true, conflict: false, hasId: false,
    description: 'Replaces the lead times (an omitted list is reset to its default). Audited as `tenant_settings.expiry_alerts_updated`.',
    body: jsonBody(S('ExpiryAlertSettingsUpdate'), true, { license_days: [60, 30, 7], warranty_days: [30] }),
    success: { 200: okResp(200, 'The settings.', S('ExpiryAlertSettings'), { etag: true }) },
  });
}
// [M5-LIC]: END

// ---------------------------------------------------------------- LOANERS
// [LOAN] BEGIN - loaner pools (M2-LOAN-01, ED-20, ED-21, ADR 0011)
crud({
  tag: 'Loaners', base: 'loaner-pools', name: 'LoanerPool', plural: 'LoanerPools', singular: 'loaner pool', readPerm: 'loaner:read', writePerm: 'loaner:manage',
  filters: [qp('is_active', bool(), 'Only active / inactive pools.'), qp('home_location_id', uuid(), 'Pools whose home is this location.')], sorts: ['name', 'created_at'], defSort: ['name'],
});
doc.paths['/v1/loaner-pools'].get.description = 'Cursor-paginated list. `q` matches the name. Every pool carries its live counts (`member_count`, `available_count`, `checked_out_count`, `overdue_count`, `due_today_count`), so the pool list needs one call.';
doc.paths['/v1/loaner-pools'].post.description = 'Creates a pool. The name is unique among live pools, ignoring case (409 `conflict`, pointer `/name`); `home_location_id` must be a live location and `owner_user_id` an active user (422); `max_loan_days` must be >= `default_loan_days` (422).';
doc.paths['/v1/loaner-pools/{id}'].delete.description = 'Soft delete. `409 conflict` with `usage.open_loans` while a member is checked out; otherwise the pool is archived and its memberships are removed, so the assets can join another pool. Switch a pool off with `is_active: false` instead to keep its members.';
addOp('/v1/loaner-pools/{id}/members', 'get', {
  tag: 'Loaners', id: 'listLoanerPoolMembers', summary: 'List pool members', perm: 'loaner:read',
  description: 'The assets of the pool, in asset-tag order, with the full asset (status, location, `current_assignment`) and whether each can be lent right now.',
  params: [ID, P('Cursor'), P('Limit'), qp('available', bool(), 'true = can be lent right now (not archived, `deployable`, not checked out); false = every other member.')],
  success: { 200: okResp(200, 'A page of pool members.', S('LoanerPoolMemberList'), { replay: false }) },
});
addOp('/v1/loaner-pools/{id}/members', 'post', {
  tag: 'Loaners', id: 'addLoanerPoolMember', summary: 'Add an asset to the pool', perm: 'loaner:manage', params: [ID],
  description: 'An asset belongs to at most one pool (409 `conflict` if it is in another one; adding it to the pool it is in answers 200 with the existing member). Archived assets cannot join (422). A member can still be checked out the regular way.',
  body: jsonBody(obj({ asset_id: uuid() }, ['asset_id'], { additionalProperties: false })),
  problems: { 409: { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The asset is a member of another pool.' } },
  success: { 201: okResp(201, 'Added.', S('LoanerPoolMember')), 200: okResp(200, 'Already a member of this pool.', S('LoanerPoolMember')) },
});
addOp('/v1/loaner-pools/{id}/members/{asset_id}', 'delete', {
  tag: 'Loaners', id: 'removeLoanerPoolMember', summary: 'Remove an asset from the pool', perm: 'loaner:manage', params: [ID, P('AssetIdPath')],
  description: 'Rejected with 409 while the asset is on loan from this pool (`usage.open_loans`); a regular check-out of a member does not block removal.',
  success: { 204: okResp(204, 'Removed.') },
});
addOp('/v1/loaner-pools/{id}/members/bulk-add', 'post', {
  tag: 'Loaners', id: 'bulkAddLoanerPoolMembers', summary: 'Add many assets to the pool', perm: 'loaner:manage', params: [ID], conflict: false,
  description: 'Adds every listed asset (same rules as `POST /v1/loaner-pools/{id}/members`). At most 100 ids; the response is `200` with one result per id, in request order, and a failing item does not roll back the others. Idempotent with `Idempotency-Key`.',
  body: jsonBody(S('LoanerPoolMembersBulk')),
  success: { 200: okResp(200, 'Per-item results.', S('LoanerPoolMemberBulkResult')) },
});
addOp('/v1/loaner-pools/{id}/members/bulk-remove', 'post', {
  tag: 'Loaners', id: 'bulkRemoveLoanerPoolMembers', summary: 'Remove many assets from the pool', perm: 'loaner:manage', params: [ID], conflict: false,
  description: 'Removes every listed asset (same rules as `DELETE /v1/loaner-pools/{id}/members/{asset_id}`). At most 100 ids; `200` with one result per id (status 204 on success, no `data`), a failing item does not roll back the others.',
  body: jsonBody(S('LoanerPoolMembersBulk')),
  success: { 200: okResp(200, 'Per-item results.', S('LoanerPoolMemberBulkResult')) },
});
addOp('/v1/loaner-pools/{id}/checkout', 'post', {
  tag: 'Loaners', id: 'checkoutLoaner', summary: 'Quick loan from the pool', perm: 'loaner:checkout', params: [ID], idem: 'required',
  description: 'Checks out a specific pool member, or the next available one (lowest asset tag first), to a person with a due date: `expected_return`, else today (UTC) + the pool\'s `default_loan_days`, else + the organisation\'s `default_expected_return_days`, else + 7 days (ED-24; never beyond the pool\'s `max_loan_days`). Without `asset_id` the device is the member that has been idle the longest (earliest return of its last custody period, a device never lent first), ties by the lowest asset tag. Return it with `POST /v1/assets/{id}/checkin` or `POST /v1/loans/return`. 409 `no-loaner-available` when the pool is empty, `loaner-pool-inactive` when it is switched off, `loan-limit-reached` when the borrower is at the pool\'s limit; 422 when the person is inactive or of a kind the pool does not serve (`not-eligible`) or the due date is past the pool\'s `max_loan_days`. Like a normal check-out it returns the updated asset (the client may not have known which pool member was chosen) and the assignment, which carries `loaner_pool_id`.',
  body: jsonBody(S('LoanerCheckoutRequest')),
  problems: { 409: { codes: ['no-loaner-available', 'loaner-pool-inactive', 'loan-limit-reached', 'asset-already-checked-out', 'asset-not-deployable', 'conflict', 'idempotency-key-in-flight'], text: 'The pool has nothing to lend, is switched off, or the borrower is at the limit; or (with `asset_id`) the device is out or not deployable.' } },
  success: { 201: okResp(201, 'Loan opened. Returns the updated asset and the new assignment; `ETag` is the new version of the asset.', S('CustodyResult'), { etag: true, location: true }) },
});
addOp('/v1/loaner-pools/{id}/quick-checkout', 'post', {
  tag: 'Loaners', id: 'quickCheckoutLoaners', summary: 'Quick loan by scanning: one borrower, many devices', perm: 'loaner:checkout', params: [ID], idem: 'required', conflict: false,
  description: 'The quick check-out screen in one call: the borrower (`person_id`, or `borrower` = the scanned email / badge, see `QuickLoanRequest`) and the scanned devices (`codes`: label code or URL, asset tag, serial). The due date is `expected_return`, else today (UTC) + the pool\'s `default_loan_days`, else + the organisation\'s `default_expected_return_days`, else + 7 days (ED-24). The borrower is validated once (whole request `422`: unknown, inactive, not eligible; `409 loaner-pool-inactive`); then every code is a loan of its own, in order, answered per item (`results[].status`, `results[].error`): unknown code `404`, ambiguous serial `409 conflict`, not a member of this pool `422` (`not-in-pool`, pointer `/codes/<i>`), already out `409 asset-already-checked-out`, not deployable `409 asset-not-deployable`, past the borrower\'s limit `409 loan-limit-reached`. A failing item does not roll back the others. Every loan is a normal check-out (one open custody per asset, history, audit, outbox) with the pool on the assignment. Unknown codes count towards the scan-resolve throttle (429 once exceeded). Replaying the same `Idempotency-Key` answers the stored result.',
  body: jsonBody(S('QuickLoanRequest')),
  problems: { 404: { codes: ['not-found'], text: 'No such pool.' }, 409: { codes: ['loaner-pool-inactive', 'conflict', 'idempotency-key-in-flight'], text: 'The pool is switched off, the borrower text matches two people, or a request with the same Idempotency-Key is still running.' }, 422: { codes: ['validation', 'idempotency-key-reuse'], text: 'Bad body, unknown / inactive / ineligible borrower, or due date past the pool\'s maximum.' } },
  success: { 200: okResp(200, 'Per-device results (HTTP 200 whenever the request itself was valid).', S('QuickLoanResult')) },
});
// [LOAN] END

// [LOAN] BEGIN - loans: list, return, extend, overdue, dashboard (M2-LOAN-02..04)
addOp('/v1/loans', 'get', {
  tag: 'Loaners', id: 'listLoans', summary: 'List loans', perm: 'loaner:read', hasId: false,
  description: 'Loans from loaner pools (assignments with a `loaner_pool_id`): the click-through lists behind the dashboard. By default the open ones (`on_loan`, `due_today`, `overdue`); add `returned` to include closed ones. `q` matches the asset tag and name and the borrower\'s name.',
  params: [P('Cursor'), P('Limit'), P('IncludeTotal'), P('Q'), qp('loaner_pool_id', uuid(), 'Only this pool.'), qp('person_id', uuid(), 'Only this borrower.'), qp('asset_id', uuid(), 'Only this device.'), arrQ('state', en(['on_loan', 'due_today', 'overdue', 'returned']), 'Only these states. Default: `on_loan,due_today,overdue`.'), qp('due_within_days', int({ minimum: 0, maximum: 366 }), 'Open loans due on or before today + N days (0 = due today or earlier).'), sortParam(['expected_return', 'checked_out_at'], ['expected_return'])],
  success: { 200: okResp(200, 'A page of loans.', S('LoanList'), { replay: false }) },
});
addOp('/v1/loans/overdue', 'get', {
  tag: 'Loaners', id: 'listOverdueCheckouts', summary: 'Overdue check-outs', perm: 'loaner:read', hasId: false,
  description: 'Open asset check-outs past `expected_return` (before today, UTC), loaner or not, to anyone or anywhere: the data behind the overdue view. Only loans from a loaner pool raise alerts (see ED-21). `days_overdue` counts whole days.',
  params: [P('Cursor'), P('Limit'), qp('loaner_pool_id', uuid(), 'Only this pool.'), qp('person_id', uuid(), 'Only this borrower.'), sortParam(['expected_return', 'days_overdue'], ['expected_return'])],
  success: { 200: okResp(200, 'A page of overdue check-outs.', S('OverdueCheckoutList'), { replay: false }) },
});
addOp('/v1/loans/return', 'post', {
  tag: 'Loaners', id: 'returnLoans', summary: 'Quick return by scanning (one or many devices)', perm: 'loaner:checkout', hasId: false, idem: 'required', conflict: false,
  description: 'The bulk check-in screen in one call: the scanned devices (`codes`, at most 100) are checked in one after the other, answered per item in request order. A device must be a member of a loaner pool (of `loaner_pool_id` when given): else `422` (`not-in-pool`, pointer `/codes/<i>`); not checked out `409 asset-not-checked-out`; unknown code `404`. Each return is a normal check-in (history, audit, outbox, status back to deployable) and moves the device to `checkin_location_id`, or to the pool\'s `home_location_id`. A failing item does not roll back the others; unknown codes count towards the scan-resolve throttle. Replaying the same `Idempotency-Key` answers the stored result; returning a device twice with different keys is a per-item `409 asset-not-checked-out`.',
  body: jsonBody(S('LoanReturnRequest')),
  problems: { 409: { codes: ['idempotency-key-in-flight'], text: 'A request with the same Idempotency-Key is still running.' }, 422: { codes: ['validation', 'idempotency-key-reuse'], text: 'Bad body, unknown location or status.' } },
  success: { 200: okResp(200, 'Per-device results (HTTP 200 whenever the request itself was valid).', S('LoanReturnResult')) },
});
addOp('/v1/loans/{id}', 'get', {
  tag: 'Loaners', id: 'getLoan', summary: 'Get a loan', perm: 'loaner:read', params: [ID],
  description: 'One loan by its assignment id (open or returned).',
  success: { 200: okResp(200, 'The loan.', S('Loan'), { replay: false }) },
});
addOp('/v1/loans/{id}/extend', 'post', {
  tag: 'Loaners', id: 'extendLoan', summary: 'Extend a loan', perm: 'loaner:checkout', params: [ID],
  description: 'Moves the due date of an open loan to a later date: not before today (UTC) and within the pool\'s `max_loan_days` counted from the day the loan started (422 `/expected_return`). A closed loan is `409 conflict`. Extending is a logged action: an audit record (`loan.extended`, with the old and new date and the note), an outbox event and an entry in the asset\'s history (event type `updated`, `payload.loan_extended`). The asset\'s ETag changes (its `current_assignment` did). The "due soon" and "overdue" alerts re-arm for the new date.',
  body: jsonBody(S('LoanExtendRequest')),
  success: { 200: okResp(200, 'The loan with its new due date.', S('Loan')) },
});
addOp('/v1/loaners/dashboard', 'get', {
  tag: 'Loaners', id: 'getLoanerDashboard', summary: 'Loaner dashboard', perm: 'loaner:read', hasId: false, mutate: false,
  description: 'Per-pool counts (pool size, available, out, overdue, due today, due soon) with their totals, and the latest check-outs and returns. Counts cover live (not archived) pools and members; "today" is the UTC date (`as_of`). Inactive pools are listed (with `is_active: false`) and counted.',
  success: { 200: okResp(200, 'The dashboard.', S('LoanerDashboard'), { replay: false }) },
});
// [LOAN] END
// [LOAN] BEGIN - tenant custody settings (M2-LIFE-09)
addOp('/v1/settings/custody', 'get', {
  tag: 'Custody', id: 'getCustodySettings', summary: 'Get the custody settings', perm: 'catalog:read', hasId: false,
  description: 'Organisation-wide custody defaults: `default_expected_return_days` (the web app pre-fills the expected return of check-out and transfer dialogs with today + N days; the API never applies it to an ordinary check-out, but a loaner loan whose pool has no `default_loan_days` takes it, ED-24) and `loan_reminder_days` (lead time of the "due soon" reminder of loaner loans).\n\nA caller with `asset:checkout` may read them too, without `catalog:read` (the check-out dialogs follow them).',
  extensions: { 'x-or-permission': 'asset:checkout' },
  success: { 200: okResp(200, 'The settings.', S('CustodySettings'), { etag: true, replay: false }) },
});
addOp('/v1/settings/custody', 'put', {
  tag: 'Custody', id: 'putCustodySettings', summary: 'Replace the custody settings', perm: 'catalog:manage', ifMatch: true, conflict: false, hasId: false,
  description: 'Replaces both settings (an omitted one is reset to its default). `If-Match` is the ETag of `GET` (the tenant settings version). Audited like the other settings.',
  body: jsonBody(S('CustodySettingsUpdate')),
  success: { 200: okResp(200, 'The new settings.', S('CustodySettings'), { etag: true }) },
});
// [LOAN] END

// ---------------------------------------------------------------- REPAIRS
crud({
  tag: 'Repairs', base: 'repairs', name: 'Repair', plural: 'Repairs', singular: 'repair record', readPerm: 'repair:read', writePerm: 'repair:manage',
  filters: [qp('asset_id', uuid(), 'Repairs of this asset.'), arrQ('status', en(['open', 'in_progress', 'completed', 'cancelled']), 'Filter by status.'), arrQ('kind', en(['repair', 'maintenance', 'inspection', 'upgrade']), 'Filter by kind.'), qp('vendor_id', uuid(), 'Filter by vendor.'), qp('reported_from', dt(), 'Reported at or after.'), qp('reported_to', dt(), 'Reported before.')],
  sorts: ['reported_at', 'completed_at', 'created_at'], defSort: ['-reported_at'], supportsQ: false,
});
addOp('/v1/repairs/{id}/complete', 'post', {
  tag: 'Repairs', id: 'completeRepair', summary: 'Complete a repair', perm: 'repair:manage', params: [ID], ifMatch: true,
  description: 'Sets `completed_at` and status `completed`, records cost and resolution, and restores the asset status (`restore_status_id`).',
  body: jsonBody(S('RepairCompleteRequest'), false),
  success: { 200: okResp(200, 'The completed repair.', S('Repair'), { etag: true }) },
});

// ---------------------------------------------------------------- LABELS
// [M2-W2 LABELS] BEGIN - M2-TAG-02 (see ADR 0007)
addOp('/v1/labels/templates', 'get', {
  tag: 'Labels', id: 'listLabelTemplates', summary: 'List fixed label templates', perm: 'asset:label', hasId: false,
  description: 'The fixed sheet templates: US Letter 30-up (Avery 5160 layout), A4 21-up (L7160) and 24-up 3 x 8 (L7159), US Letter 10-up (5163), and two single-label pages for roll and thermal printers (50 x 25 mm and 2 x 1 inch). Geometry is fixed in the MVP (the editor arrives in v1.1); only the calibration offsets can change.',
  success: { 200: okResp(200, 'All templates.', S('LabelTemplateList'), { replay: false }) },
});
addOp('/v1/labels/templates/{id}', 'get', {
  tag: 'Labels', id: 'getLabelTemplate', summary: 'Get a label template', perm: 'asset:label', params: [ID],
  success: { 200: okResp(200, 'The template.', S('LabelTemplate'), { etag: true, replay: false }) },
});
addOp('/v1/labels/templates/{id}', 'patch', {
  tag: 'Labels', id: 'updateLabelTemplate', summary: 'Calibrate a label template', perm: 'catalog:manage', params: [ID], ifMatch: true,
  description: 'Sets the calibration offsets of a template after a test print on real label stock (M2-TAG-04). The geometry itself cannot be changed.',
  body: jsonBody(S('LabelTemplateUpdate')),
  success: { 200: okResp(200, 'The calibrated template.', S('LabelTemplate'), { etag: true }) },
});
addOp('/v1/labels/batches', 'post', {
  tag: 'Labels', id: 'createLabelBatch', summary: 'Request a PDF label sheet', perm: 'asset:label', hasId: false, idem: 'required',
  description: 'Queues a worker job that renders QR and/or Code128 labels for the assets (explicit `asset_ids`, or the current list `filter`) into a PDF on the chosen template, starting at `start_position` on the first sheet. Answers `202` with the batch; poll `GET /v1/labels/batches/{id}` until `status` is `ready`, then download the PDF from the short-lived `download_url`. Each QR encodes `<web base url>/s/<label_code>`, each Code128 the asset tag. A `label_printed` event is added to the history of every asset when the file is ready, and a `label.batch.ready` event (ids only) is published.',
  problems: { 422: { codes: ['validation'], text: 'Validation failed: unknown template or asset, `start_position` beyond the template\'s slots, neither or both of `asset_ids` and `filter`, a filter that matches nothing or more than 2000 assets, more than 2000 labels, a tag that cannot be a readable Code128 (`barcode-unprintable`), or a logo that is not a clean PNG/JPEG.' } },
  body: jsonBody(S('LabelBatchCreate')),
  success: { 202: okResp(202, 'Accepted: the batch is queued.', S('LabelBatch'), { location: true }) },
});
addOp('/v1/labels/batches', 'get', {
  tag: 'Labels', id: 'listLabelBatches', summary: 'List my label batches', perm: 'asset:label',
  description: 'The label batches the caller requested, newest first. Nobody sees another user\'s batches.',
  params: [P('Cursor'), P('Limit'), P('IncludeTotal'), arrQ('status', en(['queued', 'ready', 'failed', 'expired']), 'Filter by status.'), sortParam(['created_at'], ['-created_at'])],
  success: { 200: okResp(200, 'A page of batches.', S('LabelBatchList'), { replay: false }) },
});
addOp('/v1/labels/batches/{id}', 'get', {
  tag: 'Labels', id: 'getLabelBatch', summary: 'Get a label batch', perm: 'asset:label', params: [ID],
  description: 'The status of a batch (poll this) and, once `ready`, a fresh presigned `download_url` (valid for a couple of minutes; read again for a new one). `404` for a batch someone else requested.',
  success: { 200: okResp(200, 'The batch.', S('LabelBatch'), { replay: false }) },
});
// [M2-W2 LABELS] END

// ---------------------------------------------------------------- ATTACHMENTS
addOp('/v1/attachments', 'get', {
  tag: 'Attachments', id: 'listAttachments', summary: 'List attachments of a record', perm: 'attachment:read',
  params: [P('Cursor'), P('Limit'), { name: 'entity_type', in: 'query', required: true, schema: en(['asset', 'asset_model', 'accessory', 'consumable', 'location', 'person', 'maintenance_record', 'assignment', 'import_job']) }, { name: 'entity_id', in: 'query', required: true, schema: uuid() }, qp('kind', en(['photo', 'document', 'signature', 'import_file', 'other']), 'Filter by kind.')],
  success: { 200: okResp(200, 'A page of attachments.', S('AttachmentList'), { replay: false }) },
});
addOp('/v1/attachments', 'post', {
  tag: 'Attachments', id: 'createAttachment', summary: 'Start an upload', perm: 'attachment:write',
  description: 'Creates the metadata row (`scan_status=pending`) and returns a presigned PUT URL with size and content-type conditions and a tenant-prefixed key. After the PUT, call `POST /v1/attachments/{id}/complete`.\n\nThe declared `content_type` must be on the allow-list (JPEG, PNG, WebP, GIF, PDF, Office documents, ODF, CSV; never SVG or HTML) and match the file name extension. An `import_file` may also be a `.txt` or `.tsv` text file declared as `text/csv`, `text/plain` or `text/tab-separated-values`; it is stored as `text/csv` and sniffed as CSV text (ED-40). The size must be within the organisation\'s cap. The owner (`entity_type` + `entity_id`) must exist in your organisation (`422` otherwise, also for an owner type that is not available yet). To attach photos to a record that does not exist yet (a check-in), upload them against the asset and send their ids with the check-in.',
  problems: { 413: { codes: ['payload-too-large'], text: 'The file is larger than the organisation\'s upload cap.' }, 415: { codes: ['unsupported-media-type'], text: 'The file type is not allowed, or does not match the file name extension.' } },
  body: jsonBody(S('AttachmentCreate')),
  success: { 201: okResp(201, 'Upload prepared.', S('AttachmentUpload'), { location: true }) },
});
addOp('/v1/attachments/{id}', 'get', {
  tag: 'Attachments', id: 'getAttachment', summary: 'Get an attachment', perm: 'attachment:read', params: [ID],
  description: 'Returns a short-lived `download_url` only when the virus scan has finished clean.',
  success: { 200: okResp(200, 'The attachment.', S('Attachment'), { replay: false }) },
});
addOp('/v1/attachments/{id}/complete', 'post', {
  tag: 'Attachments', id: 'completeAttachment', summary: 'Confirm an upload', perm: 'attachment:write', params: [ID],
  description: 'Verifies the object exists with exactly the declared size, checks that its first bytes are really of the declared type, and queues the virus scan. Idempotent: confirming twice returns the same attachment. A rejected upload (wrong size, content that does not match its type) is archived with `scan_status=error` and its object deleted.',
  problems: {
    409: { codes: ['upload-missing'], text: 'No object was uploaded yet.' },
    413: { codes: ['payload-too-large'], text: 'The uploaded object is larger than declared or allowed.' },
    415: { codes: ['unsupported-media-type'], text: 'The content does not match the declared type.' },
    422: { codes: ['validation'], text: 'The uploaded size differs from the declared size.' },
  },
  success: { 200: okResp(200, 'Upload confirmed; scan queued.', S('Attachment')) },
});
addOp('/v1/attachments/{id}', 'delete', {
  tag: 'Attachments', id: 'archiveAttachment', summary: 'Archive an attachment', perm: 'attachment:write', params: [ID],
  description: 'Soft delete. `409` while the attachment is the primary picture of an asset or model (clear it there first).',
  success: { 204: okResp(204, 'Archived.') },
});

// M2 wave 1b (files): BEGIN - organisation file settings and the local-storage "presigned URL" endpoints.
addOp('/v1/settings/files', 'get', {
  tag: 'Attachments', id: 'getFilesSettings', summary: 'Get the file settings', perm: 'catalog:read', hasId: false,
  description: 'Upload cap (tier default, override, effective) and the EXIF-stripping option of the organisation.',
  success: { 200: okResp(200, 'The settings.', S('FilesSettings'), { etag: true, replay: false }) },
});
addOp('/v1/settings/files', 'put', {
  tag: 'Attachments', id: 'putFilesSettings', summary: 'Replace the file settings', perm: 'catalog:manage', ifMatch: true, conflict: false, hasId: false,
  description: 'Replaces `strip_exif_original` and `max_upload_bytes`. The override can only lower the cap that the plan allows.',
  body: jsonBody(S('FilesSettingsUpdate')),
  success: { 200: okResp(200, 'The new settings.', S('FilesSettings'), { etag: true }) },
});
addOp('/v1/files/{token}', 'put', {
  tag: 'Attachments', id: 'uploadLocalFile', summary: 'Upload a file to local storage (presigned)', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
  description: 'Only with the **local filesystem** storage driver (the self-hosted fallback): the "presigned PUT" URL returned by `POST /v1/attachments`. The signed token is the credential (no cookie or API key is read). Send exactly the promised content type and byte count as the raw request body. With the S3 driver the upload URL points at the object store and this route answers `404`.',
  params: [{ name: 'token', in: 'path', required: true, description: 'Signed, short-lived upload token from the presigned URL.', schema: str() }],
  problems: {
    400: { codes: ['bad-request'], text: 'The body has fewer bytes than the URL was issued for.' },
    404: { codes: ['token-invalid', 'not-found'], text: 'The token is malformed, forged or not an upload token, or this deployment does not use local storage.' },
    409: { codes: ['conflict'], text: 'This upload URL was already used.' },
    410: { codes: ['token-expired'], text: 'The upload URL expired.' },
    413: { codes: ['payload-too-large'], text: 'More bytes than the URL was issued for.' },
    415: { codes: ['unsupported-media-type'], text: 'The Content-Type differs from the one the URL was issued for.' },
  },
  success: { 200: okResp(200, 'Stored. Now call `POST /v1/attachments/{id}/complete`.', undefined, { replay: false }) },
});
addOp('/v1/files/{token}', 'get', {
  tag: 'Attachments', id: 'downloadLocalFile', summary: 'Download a file from local storage (presigned)', anon: true, hasId: false,
  description: 'Only with the **local filesystem** storage driver: the short-lived URL returned as `download_url` / `thumbnail_url`. The signed token is the credential; no cookie is read or set. The response carries `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src \'none\'; sandbox`, `Cache-Control: private, no-store`, `Cross-Origin-Resource-Policy: cross-origin`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a content type from the allow-list and `Content-Disposition: attachment` for everything except raster images.',
  params: [{ name: 'token', in: 'path', required: true, description: 'Signed, short-lived download token from the presigned URL.', schema: str() }],
  problems: {
    404: { codes: ['token-invalid', 'not-found'], text: 'The token is malformed, forged or not a download token, the file is gone, or this deployment does not use local storage.' },
    410: { codes: ['token-expired'], text: 'The download URL expired; fetch the attachment again for a new one.' },
  },
  success: { 200: { description: 'The file bytes.', headers: { 'X-Request-Id': H('RequestId'), 'Content-Disposition': { description: 'inline for raster images, attachment otherwise.', schema: str() }, 'X-Content-Type-Options': { description: 'nosniff', schema: str() }, 'Content-Security-Policy': { description: "default-src 'none'; sandbox", schema: str() } }, content: { 'application/octet-stream': { schema: str({ format: 'binary' }) } } } },
});
// M2 wave 1b (files): END

// ---------------------------------------------------------------- AUDIT
addOp('/v1/audit-log', 'get', {
  tag: 'Audit', id: 'listAuditLog', summary: 'Query the audit log', perm: 'audit:read', hasId: false,
  description: [
    'Newest first (keyset on the time and the id; the cursor is bound to the filters). The organisation\'s own entries only (row-level security); `audit:read` is an organisation-wide permission (a location-scoped role never holds it, ED-26). How long entries are kept is the organisation\'s audit retention (`GET /v1/settings/audit-log`, M5-AUD-02).',
    'Secrets never appear: `diff` was redacted when it was written and the redaction runs again on every read (passwords and their hashes, tokens, keys, licence keys, credentials...). For a file, export a filtered list with `POST /v1/exports` (`resource: audit_log`, CSV or XLSX), which is audited as a sensitive read.',
  ].join('\n\n'),
  params: [P('Cursor'), P('Limit'), qp('entity_type', str({ maxLength: 60 }), 'Filter by entity type, e.g. `asset`.'), qp('entity_id', uuid(), 'Filter by entity id.'), qp('actor_user_id', uuid(), 'Filter by acting user.'), qp('actor_type', en(['user', 'api_key', 'integration', 'system']), '[M5-AUD-01] Filter by the kind of actor.'), qp('action', str({ maxLength: 100 }), 'Exact action, e.g. `asset.checkout`.'), qp('request_id', str({ maxLength: 200 }), 'Everything done by one request.'), qp('from', dt(), 'At or after.'), qp('to', dt(), 'Before.')],
  success: { 200: okResp(200, 'A page of audit entries.', S('AuditEntryList'), { replay: false }) },
});

// ================================================================ [M2-W2 NOT] BEGIN
// M2 wave 2, repairs / notifications / saved views / export / MFA policy (stories M2-MNT-01, M2-NOT-01,
// M2-REG-01, M2-REG-02, M2-AUTH-01). Everything of this wave lives in this block so parallel branches merge cleanly.
doc.tags.push(
  { name: 'Notifications', description: 'In-app notifications, per-user delivery preferences, tenant notification rules and the delivery log.' },
  { name: 'Views', description: 'Saved list views (filters, columns, sort), private or shared tenant-wide.' },
  { name: 'Exports', description: 'CSV exports of lists, produced by a background job and downloaded through a short-lived link.' },
);

// ---- M2-AUTH-01: the MFA policy of the organisation, as it applies to the caller
S_.Me.properties.mfa_policy = obj({
  required: bool({ description: 'True when the policy requires THIS user to have two-step verification (always false for API keys). While true, "Turn off" is refused with `403 mfa-required-by-policy`.' }),
  scope: en(['off', 'admins', 'all'], { description: 'Who the organisation requires to use two-step verification: nobody, administrators (roles holding `*` or `user:manage`), or everybody.' }),
}, ['required', 'scope'], { description: 'The organisation\'s MFA policy and whether it applies to the caller (M2-AUTH-01).' });
S_.Me.required.push('mfa_policy');

// ---- M2-MNT-01: repairs and maintenance
{
  const attachmentIds = arr(uuid(), { maxItems: 10, uniqueItems: true, description: 'Ids of attachments (photos, invoices) uploaded against the asset beforehand: they are re-pointed at this repair record.' });
  S_.RepairCreate.properties.attachment_ids = attachmentIds;
  S_.RepairCreate.properties.force_checkin = bool({ default: false, description: 'The asset is checked out: close its custody period (a check-in) and open the repair in one step. Needs `asset:checkin` as well as `repair:manage`, and `force_note`. Without it a checked-out asset is refused with `409 asset-already-checked-out` (check it in first).' });
  S_.RepairCreate.properties.force_note = str({ minLength: 1, maxLength: 500, description: 'Why the custody period is closed (recorded on the check-in, the history and the audit log). Required with `force_checkin`.' });
  S_.RepairCreate.properties.status = en(['open', 'in_progress'], { default: 'open', description: 'Initial status (`in_progress` also sets `started_at`). A record is closed by `POST /v1/repairs/{id}/complete` or by cancelling it.' });
  S_.RepairCreate.properties.set_status_id.description += ' Required with `force_checkin`.';
  // Sorting by the nullable `completed_at` is not supported (keyset cursors cannot carry a NULL).
  {
    const sortIndex = doc.paths['/v1/repairs'].get.parameters.findIndex((p) => p.name === 'sort');
    doc.paths['/v1/repairs'].get.parameters[sortIndex] = sortParam(['reported_at', 'created_at'], ['-reported_at']);
  }
  // The asset of a record never changes: open a new record for another asset.
  delete S_.RepairUpdate.properties.asset_id;
  S_.RepairUpdate.properties.status = en(['open', 'in_progress', 'cancelled'], { description: 'Move to `in_progress`, or `cancelled` (restores the asset status like a completion). A closed record (`completed`, `cancelled`) keeps its status.' });
  Object.assign(S_.Repair.properties, {
    set_status_id: ro(nuuid('The status label the asset was moved to when the repair opened (null when the repair did not move it).')),
    asset_tag: ro(nstr({ description: 'Tag of the asset, so lists can label their rows.' })),
    asset_name: ro(nstr()),
    vendor_name: ro(nstr()),
  });
  S_.RepairCompleteRequest.properties.attachment_ids = attachmentIds;
  S_.RepairSummary = obj({
    asset_id: uuid(),
    open_count: int({ description: 'Records in status `open` or `in_progress`.' }),
    total_count: int({ description: 'Records that are not cancelled or archived.' }),
    total_cost: arr(S('Money'), { description: 'Total recorded cost of the non-cancelled records, one entry per currency (amounts in different currencies are never added together).' }),
  }, ['asset_id', 'open_count', 'total_count', 'total_cost']);

  doc.paths['/v1/repairs'].post.description = [
    'Opens a repair or maintenance record for an asset.',
    '`set_status_id` (typically an `undeployable` label such as "In repair") moves the asset to that status and so blocks its check-out; the status the asset had before (or the tenant\'s default deployable one, when it was checked out) is remembered as `restore_status_id` and put back when the record is completed or cancelled. Only one open record at a time may move an asset\'s status (`409 conflict` otherwise). An asset whose status is already `undeployable` and that no open record holds (the status was set by hand) is asked to take the same status: the new record adopts it (`set_status_id` = that label) and puts the tenant\'s default deployable label back when it is completed or cancelled.',
    'A checked-out asset goes to repair through check-in first; with `force_checkin` and `force_note` (and the `asset:checkin` permission) the custody period is closed in the same transaction. A lost or retired asset, or an archived one, cannot be repaired (`409`).',
    'Writes a `repair_opened` history event, an audit row and the outbox event `repair.opened`. Requires permission `repair:manage`.',
  ].join('\n\n');
  doc.paths['/v1/repairs'].post.responses['409'] = specificProblem('409', ['asset-already-checked-out', 'conflict', 'idempotency-key-in-flight'], 'The asset is checked out (check it in or use `force_checkin`), is lost, retired or archived, or another open repair already moved its status.');
  doc.paths['/v1/repairs/{id}'].patch.description = 'Edit a record (RFC 7396 merge). `status` may move to `in_progress` or `cancelled`; cancelling restores the asset status. The asset cannot change. Closed records stay editable except for their status. Requires permission `repair:manage`.';
  doc.paths['/v1/repairs/{id}'].delete.description = 'Soft delete. `409` while the record is open or in progress (cancel or complete it first).\n\nRequires permission `repair:manage`.';
  doc.paths['/v1/repairs/{id}/complete'].post.description = 'Sets `completed_at` and status `completed`, records cost and resolution, and restores the asset status: the explicit `restore_status_id` of the request, else the one remembered when the repair opened, but only when the asset still has the status the repair moved it to (a status someone chose meanwhile is left alone). Writes a `repair_completed` history event, an audit row and the outbox event `repair.completed`. `409` when the record is already closed.\n\nRequires permission `repair:manage`.';
  addOp('/v1/assets/{id}/repair-summary', 'get', {
    tag: 'Repairs', id: 'getAssetRepairSummary', summary: 'Repair totals of an asset', perm: 'repair:read', params: [ID],
    description: 'Counts and the total recorded cost per currency of the asset\'s repair and maintenance records (cancelled and archived records excluded).',
    success: { 200: okResp(200, 'The totals.', S('RepairSummary'), { replay: false }) },
  });
}

// ---- M2-NOT-01: notifications
{
  const TYPE_PARAM = { name: 'type', in: 'path', required: true, description: 'Notification type, e.g. `attachment.infected` (see `GET /v1/notification-preferences`).', schema: str({ pattern: '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$', maxLength: 64 }) };
  const EMAIL_MODE = en(['immediate', 'digest', 'off'], { description: '`immediate`: one email per notification (more than a handful per hour are folded into the digest); `digest`: collected into one daily email (at most 50 items listed); `off`: no email.' });
  S_.Notification = obj({
    id: uuid(),
    type: str({ description: 'Notification type (the domain event it comes from), e.g. `attachment.infected`.' }),
    title: str(),
    body: nstr(),
    link: nstr({ description: 'Path inside the web app that shows the subject, e.g. `/assets/view?id=...`.' }),
    entity_type: nstr(),
    entity_id: nuuid(),
    created_at: dt(),
    read_at: ndt(),
  }, ['id', 'type', 'title', 'body', 'link', 'entity_type', 'entity_id', 'created_at', 'read_at']);
  S_.NotificationList = obj({ data: arr(S('Notification')), page: S('PageInfo') }, ['data', 'page']);
  S_.NotificationUnreadCount = obj({ count: int({ minimum: 0 }) }, ['count']);
  S_.NotificationReadAllResult = obj({ updated: int({ minimum: 0, description: 'Notifications that were unread and are now read.' }) }, ['updated']);
  S_.NotificationPreference = obj({
    type: str(),
    label: str(),
    description: str(),
    in_app: bool({ description: 'Show in the notification bell.' }),
    email: EMAIL_MODE,
    is_default: bool({ description: 'True while the user has not chosen: the values are the type\'s defaults.' }),
  }, ['type', 'label', 'description', 'in_app', 'email', 'is_default']);
  S_.NotificationPreferenceList = obj({ data: arr(S('NotificationPreference')) }, ['data']);
  S_.NotificationPreferenceUpdate = obj({ in_app: bool(), email: EMAIL_MODE }, [], { additionalProperties: false, description: 'At least one field.' });
  S_.NotificationRule = obj({
    type: str(),
    label: str(),
    description: str(),
    enabled: bool({ description: 'When false the type produces no notification for anybody in this organisation.' }),
    recipients: str({ description: 'Who gets it by default, in words.' }),
    role_configurable: bool({ description: 'True when `recipient_roles` can replace the default recipients (types addressed to users that hold a permission).' }),
    recipient_roles: { type: ['array', 'null'], items: str(), description: 'Role keys that receive it instead of the default recipients; null = the default.' },
    updated_at: ndt(),
  }, ['type', 'label', 'description', 'enabled', 'recipients', 'role_configurable', 'recipient_roles', 'updated_at']);
  S_.NotificationRuleList = obj({ data: arr(S('NotificationRule')) }, ['data']);
  S_.NotificationRuleUpdate = obj({
    enabled: bool(),
    recipient_roles: { type: ['array', 'null'], items: str({ pattern: '^[a-z][a-z0-9_]{1,62}$' }), maxItems: 20, description: 'Role keys, or null to go back to the default recipients. Only for `role_configurable` types.' },
  }, [], { additionalProperties: false, description: 'At least one field.' });
  S_.NotificationDelivery = obj({
    id: uuid(),
    notification_id: nuuid(),
    user_id: uuid(),
    type: str(),
    channel: en(['in_app', 'email']),
    status: en(['delivered', 'queued', 'deferred', 'skipped', 'failed']),
    reason: nstr({ description: 'Why a delivery was skipped or deferred, e.g. `preference-off`, `no-email`, `throttled`, `digest`.' }),
    created_at: dt(),
  }, ['id', 'notification_id', 'user_id', 'type', 'channel', 'status', 'reason', 'created_at'], { description: '`queued` = handed to the mail queue (the mail job has its own retries and dead-letter list).' });
  S_.NotificationDeliveryList = obj({ data: arr(S('NotificationDelivery')), page: S('PageInfo') }, ['data', 'page']);

  const SELF = { 403: { codes: ['forbidden'], text: 'Needs a browser session, not an API key.' } };
  const SELF_MUTATE = { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Needs a browser session with a valid `X-CSRF-Token`.' } };
  addOp('/v1/notifications', 'get', {
    tag: 'Notifications', id: 'listNotifications', summary: 'My notifications', selfService: true, hasId: false,
    description: 'The caller\'s in-app notifications, newest first.',
    params: [P('Cursor'), P('Limit'), qp('unread', bool(), 'true = only unread ones.')],
    problems: SELF,
    success: { 200: okResp(200, 'A page of notifications.', S('NotificationList'), { replay: false }) },
  });
  addOp('/v1/notifications/unread-count', 'get', {
    tag: 'Notifications', id: 'getNotificationUnreadCount', summary: 'Number of unread notifications', selfService: true, hasId: false,
    problems: SELF,
    success: { 200: okResp(200, 'The count (for the bell badge).', S('NotificationUnreadCount'), { replay: false }) },
  });
  addOp('/v1/notifications/read-all', 'post', {
    tag: 'Notifications', id: 'markAllNotificationsRead', summary: 'Mark every notification read', selfService: true, hasId: false, conflict: false,
    problems: SELF_MUTATE,
    success: { 200: okResp(200, 'How many were updated.', S('NotificationReadAllResult')) },
  });
  addOp('/v1/notifications/{id}/read', 'post', {
    tag: 'Notifications', id: 'markNotificationRead', summary: 'Mark a notification read', selfService: true, params: [ID], conflict: false,
    description: 'Idempotent: an already-read notification keeps its first `read_at`. Another user\'s notification is `404`.',
    problems: SELF_MUTATE,
    success: { 200: okResp(200, 'The notification.', S('Notification')) },
  });
  addOp('/v1/notification-preferences', 'get', {
    tag: 'Notifications', id: 'listNotificationPreferences', summary: 'My notification preferences', selfService: true, hasId: false,
    description: 'One entry per notification type, with the caller\'s choice (or the default).',
    problems: SELF,
    success: { 200: okResp(200, 'Preferences.', S('NotificationPreferenceList'), { replay: false }) },
  });
  addOp('/v1/notification-preferences/{type}', 'put', {
    tag: 'Notifications', id: 'updateNotificationPreference', summary: 'Set my preference for a type', selfService: true, params: [TYPE_PARAM], conflict: false, hasId: true,
    description: 'Chooses in-app and email delivery (`immediate`, `digest`, `off`) for one notification type. Omitted fields keep their current value (or the default).',
    body: jsonBody(S('NotificationPreferenceUpdate')),
    problems: SELF_MUTATE,
    success: { 200: okResp(200, 'The preference.', S('NotificationPreference')) },
  });
  addOp('/v1/notification-rules', 'get', {
    tag: 'Notifications', id: 'listNotificationRules', summary: 'Notification rules of the organisation', perm: 'notification:manage', hasId: false,
    description: 'Every notification type with whether it is enabled and who receives it.',
    success: { 200: okResp(200, 'Rules.', S('NotificationRuleList'), { replay: false }) },
  });
  addOp('/v1/notification-rules/{type}', 'put', {
    tag: 'Notifications', id: 'updateNotificationRule', summary: 'Enable, disable or re-address a type', perm: 'notification:manage', params: [TYPE_PARAM], conflict: false, hasId: true,
    body: jsonBody(S('NotificationRuleUpdate')),
    success: { 200: okResp(200, 'The rule.', S('NotificationRule')) },
  });
  addOp('/v1/notification-deliveries', 'get', {
    tag: 'Notifications', id: 'listNotificationDeliveries', summary: 'Delivery log', perm: 'notification:manage', hasId: false,
    description: 'What was delivered, queued, deferred (digest) or skipped, newest first.',
    params: [P('Cursor'), P('Limit'), qp('user_id', uuid(), 'Recipient.'), qp('type', str(), 'Notification type.'), qp('channel', en(['in_app', 'email']), 'Channel.'), arrQ('status', en(['delivered', 'queued', 'deferred', 'skipped', 'failed']), 'Status.'), qp('from', dt(), 'At or after.'), qp('to', dt(), 'Before.')],
    success: { 200: okResp(200, 'A page of deliveries.', S('NotificationDeliveryList'), { replay: false }) },
  });
}

// ---- M2-REG-01: saved views
{
  S_.SavedView = obj({
    id: uuid(),
    resource: en(['assets'], { description: 'The list the view belongs to.' }),
    name: str({ minLength: 1, maxLength: 100 }),
    filters: { type: 'object', additionalProperties: true, description: 'The list filters as the client keeps them (opaque to the server apart from the id references checked for `warnings`).' },
    columns: arr(str({ maxLength: 64 }), { maxItems: 40, description: 'Visible column ids in display order.' }),
    sort: nstr({ maxLength: 64, description: 'Sort key with `-` for descending, or null for the default.' }),
    is_shared: bool({ description: 'Visible to everybody in the organisation.' }),
    is_owner: bool({ description: 'The caller created it (only the owner edits it).' }),
    owner: obj({ id: uuid(), display_name: str() }, ['id', 'display_name']),
    warnings: arr(obj({ field: str(), id: uuid(), reason: en(['not-found', 'archived']) }, ['field', 'id', 'reason']), { description: 'Id references in `filters` (status, category, location, model, vendor, person) that no longer resolve: the client applies the rest of the view and shows a warning.' }),
    created_at: dt(),
    updated_at: dt(),
  }, ['id', 'resource', 'name', 'filters', 'columns', 'sort', 'is_shared', 'is_owner', 'owner', 'warnings', 'created_at', 'updated_at']);
  S_.SavedViewList = obj({ data: arr(S('SavedView')), page: S('PageInfo') }, ['data', 'page']);
  const viewProps = {
    name: str({ minLength: 1, maxLength: 100 }),
    filters: { type: 'object', additionalProperties: true, description: 'At most 16 KiB of JSON.' },
    columns: arr(str({ maxLength: 64 }), { maxItems: 40 }),
    sort: nstr({ maxLength: 64 }),
  };
  S_.SavedViewCreate = obj({ resource: en(['assets'], { default: 'assets' }), ...viewProps }, ['name'], { additionalProperties: false });
  S_.SavedViewUpdate = obj({ ...viewProps }, [], { additionalProperties: false, description: 'Partial update (RFC 7396 merge semantics).' });
  S_.SavedViewShare = obj({ shared: bool() }, ['shared'], { additionalProperties: false });
  const VIEW_403 = { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Needs a browser session with a valid `X-CSRF-Token`.' } };
  addOp('/v1/saved-views', 'get', {
    tag: 'Views', id: 'listSavedViews', summary: 'Saved views I can use', selfService: true, hasId: false,
    description: 'The caller\'s own views plus the views shared in the organisation, ordered by name (`is_owner` tells them apart).',
    params: [P('Cursor'), P('Limit'), qp('resource', en(['assets']), 'The list (default `assets`).'), qp('scope', en(['all', 'mine', 'shared']), '`mine` = created by the caller, `shared` = shared by anybody, `all` (default) = both.')],
    problems: { 403: { codes: ['forbidden'], text: 'Needs a browser session, not an API key.' } },
    success: { 200: okResp(200, 'A page of views.', S('SavedViewList'), { replay: false }) },
  });
  addOp('/v1/saved-views', 'post', {
    tag: 'Views', id: 'createSavedView', summary: 'Save a view', selfService: true, hasId: false,
    description: 'Creates a private view. The name is unique among the caller\'s views of the list (`409`); at most 50 per user and list. Share it afterwards with `PUT /v1/saved-views/{id}/sharing`.',
    body: jsonBody(S('SavedViewCreate')),
    problems: VIEW_403,
    success: { 201: okResp(201, 'View saved.', S('SavedView'), { etag: true, location: true }) },
  });
  addOp('/v1/saved-views/{id}', 'get', {
    tag: 'Views', id: 'getSavedView', summary: 'Get a saved view', selfService: true, params: [ID],
    description: 'An own view or a shared one; anybody else\'s private view is `404`.',
    problems: { 403: { codes: ['forbidden'], text: 'Needs a browser session, not an API key.' } },
    success: { 200: okResp(200, 'The view.', S('SavedView'), { etag: true, replay: false }) },
  });
  addOp('/v1/saved-views/{id}', 'patch', {
    tag: 'Views', id: 'updateSavedView', summary: 'Rename or change a view', selfService: true, params: [ID], ifMatch: true,
    description: 'Only the owner (`404` for anybody else, also for a shared view). A shared view stays shared.',
    body: jsonBody(S('SavedViewUpdate')),
    problems: VIEW_403,
    success: { 200: okResp(200, 'The view.', S('SavedView'), { etag: true }) },
  });
  addOp('/v1/saved-views/{id}', 'delete', {
    tag: 'Views', id: 'deleteSavedView', summary: 'Delete a view', selfService: true, params: [ID], ifMatch: true, conflict: false,
    description: 'Deletes the view for good. Only the owner (`404` for anybody else).',
    problems: VIEW_403,
    success: { 204: okResp(204, 'Deleted.') },
  });
  addOp('/v1/saved-views/{id}/sharing', 'put', {
    tag: 'Views', id: 'shareSavedView', summary: 'Share a view with the organisation, or stop sharing', perm: 'view:share', params: [ID], ifMatch: true,
    description: 'Owner only. A shared view is visible to every user of the organisation (read only, they can copy it). The name must be unique among the shared views of the list (`409`).',
    body: jsonBody(S('SavedViewShare')),
    success: { 200: okResp(200, 'The view.', S('SavedView'), { etag: true }) },
  });
}

// ---- M2-REG-02: CSV export of lists
{
  const FILTER_NOTE = 'The same query parameters as the list endpoint (`GET /v1/assets`, `/v1/people` or `/v1/locations`) without paging (`limit`, `cursor`, `include_total`, `fields`, `expand`), as a flat object: arrays are sent as arrays of strings, booleans and numbers as such; custom-field filters as `"cf[key]": "value"`. For `stocktake_items` (M3-STK-03): `stocktake_id` (required) and the filters of `GET /v1/stocktakes/{id}/items` (`result`, `variance`, `misplaced`, `q`). A name the list does not know is refused (`422`, `code: unknown-filter` at `/filters/<name>`): a list ignores an unknown query parameter, so a misspelled filter would otherwise export every row.';
  S_.ExportCreate = obj({
    resource: en(['assets', 'people', 'locations', 'stocktake_items']),
    format: en(['csv'], { default: 'csv' }),
    filters: { type: 'object', additionalProperties: { oneOf: [str(), { type: 'number' }, bool(), arr(str())] }, description: FILTER_NOTE },
  }, ['resource'], { additionalProperties: false });
  S_.Export = obj({
    id: uuid(),
    resource: en(['assets', 'people', 'locations', 'stocktake_items']),
    format: en(['csv']),
    status: en(['queued', 'running', 'succeeded', 'failed', 'expired']),
    filters: { type: 'object', additionalProperties: true, description: 'The filters the export was requested with (normalised to query-string form).' },
    row_count: { type: ['integer', 'null'], minimum: 0 },
    size_bytes: { type: ['integer', 'null'], minimum: 0 },
    filename: nstr(),
    error: nstr({ description: 'Why a failed export failed (a sentence without internals).' }),
    requested_by: uuid(),
    created_at: dt(),
    started_at: ndt(),
    completed_at: ndt(),
    expires_at: ndt({ description: 'The file is deleted at this time (24 hours after completion).' }),
    download_url: nstr({ format: 'uri', description: 'Short-lived link to the CSV file; only while `status=succeeded`. A new link is issued by every `GET /v1/exports/{id}` and each issue is audited as a sensitive read.' }),
    download_expires_at: ndt(),
  }, ['id', 'resource', 'format', 'status', 'filters', 'row_count', 'size_bytes', 'filename', 'error', 'requested_by', 'created_at', 'started_at', 'completed_at', 'expires_at', 'download_url', 'download_expires_at']);
  S_.ExportList = obj({ data: arr(S('Export')), page: S('PageInfo') }, ['data', 'page']);
  addOp('/v1/exports', 'post', {
    tag: 'Exports', id: 'createExport', summary: 'Export a list to CSV', perm: 'export:run', hasId: false,
    description: [
      'Queues a background job that writes every row matching `filters` to a UTF-8 CSV file (with a byte order mark, CRLF line ends, a header row) and stores it for 24 hours. Poll `GET /v1/exports/{id}` until `status=succeeded`, then use `download_url`.',
      'The caller also needs the read permission of the list (`asset:read`, `person:read`, `location:read` or, for the items of a stocktake, `stocktake:read`; `403` otherwise). Cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return get a leading apostrophe so spreadsheets never run them as formulas. Asset exports include one `cf:<key>` column per custom field. At most 100,000 rows. Requested and downloaded exports are audited (sensitive read).',
      FILTER_NOTE,
    ].join('\n\n'),
    body: jsonBody(S('ExportCreate')),
    problems: { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Missing `export:run` or the read permission of the list.' } },
    success: { 202: { description: 'Export queued.', headers: { 'X-Request-Id': H('RequestId'), Location: H('Location'), 'Retry-After': H('RetryAfter'), 'Idempotent-Replayed': H('IdempotentReplayed') }, content: { 'application/json': { schema: S('Export') } } } },
  });
  addOp('/v1/exports', 'get', {
    tag: 'Exports', id: 'listExports', summary: 'My exports', perm: 'export:run', hasId: false,
    description: 'The caller\'s exports, newest first. `download_url` is never set in a list; fetch one export for a link.',
    params: [P('Cursor'), P('Limit'), arrQ('status', en(['queued', 'running', 'succeeded', 'failed', 'expired']), 'Filter by status.')],
    success: { 200: okResp(200, 'A page of exports.', S('ExportList'), { replay: false }) },
  });
  addOp('/v1/exports/{id}', 'get', {
    tag: 'Exports', id: 'getExport', summary: 'Get an export', perm: 'export:run', params: [ID],
    description: 'Status of one export. For a succeeded one it issues a fresh short-lived `download_url` (audited as a sensitive read). Another user\'s export is `404`.',
    success: { 200: okResp(200, 'The export.', S('Export'), { replay: false }) },
  });
}
// ================================================================ [M2-W2 NOT] END

// ================================================================ [M2-W3 IMP] BEGIN
// M2-IMP-01..07: CSV / XLSX import with a mandatory dry run (ED-18, ADR 0010). Replaces the contract-only
// placeholders of the first drafts (states draft..committed, source snipe_it, `match_on` options).
{
  const ENTITY = ['asset', 'person', 'location', 'department', 'license', 'license_seat'];
  const STATES = ['draft', 'uploaded', 'analyzing', 'analyzed', 'mapped', 'dry_running', 'dry_run_done', 'committing', 'completed', 'failed', 'cancelled'];
  const REFS = ['category', 'manufacturer', 'model', 'status', 'location', 'department', 'vendor', 'person'];
  const DATE_FORMATS = ['auto', 'iso', 'dmy', 'mdy'];
  const optionProps = {
    match_on: en(['auto', 'asset_tag', 'serial', 'external_id'], { default: 'auto', description: 'Assets: how an existing asset is found. `auto` = the tag when the row has one, else the serial number (a tag and a serial that name different assets is a row error).' }),
    on_match: en(['skip', 'update', 'error'], { default: 'skip', description: 'What to do with a row whose record exists already, and with a row that repeats an earlier row of the file (same tag, serial, email, path or name): leave it, update it with the cells of the file, or report an error.' }),
    blank_cells: en(['ignore', 'clear'], { default: 'ignore', description: 'Update only: an empty cell leaves the field alone, or empties it.' }),
    date_format: en(DATE_FORMATS, { default: 'auto', description: '`auto` reads ISO dates, month names and unambiguous day/month dates; `03/04/2024` needs `dmy` or `mdy`.' }),
    number_format: en(['auto', 'dot', 'comma'], { default: 'auto', description: 'The decimal separator of numbers in the file; `auto` decides where the text is unambiguous (`1.234,50`, `1,234.50`) and reads `1,234` as a thousand.' }),
    default_currency: str({ pattern: '^[A-Z]{3}$', description: 'Currency of costs that name none, in the cell or in a Currency column; it comes before the currency the Purchase cost header names (ED-41). Else the header\'s, else the organisation\'s base currency.' }),
    external_source: str({ maxLength: 100, description: 'Source recorded with a mapped external id (default `import`; the Google preset uses `google_admin`).' }),
    references: { type: 'object', additionalProperties: en(['create', 'must_exist']), description: 'Per reference kind (`category`, `manufacturer`, `model`, `status`, `location`, `department`, `vendor`, `person`): create what is missing, or require it to exist. Defaults: `create`, except `status` and `person` (`must_exist`; a status label is never created). [AT-036] `location` of an asset or people import that names none (request, preset or template) is set when the import is created: `must_exist` once the organisation has a location, `create` for its first import (no location yet); the value is stored in the options of the import, so the dry run and the commit agree. Applying a template merges its policies kind by kind.' },
    defaults: obj({ category: uuid(), status: uuid(), location: uuid(), department: uuid(), vendor: uuid() }, [], { additionalProperties: false, description: 'Ids used when a row\'s own cell is empty.' }),
    location_kind: en(['site', 'building', 'floor', 'room', 'storage', 'vehicle', 'other'], { default: 'other', description: 'Kind of the locations the import creates.' }),
    assign: bool({ default: true, description: 'Assets: check an asset out to the person in `assigned_to` (only when it can be checked out; otherwise a warning).' }),
    detect_changes: bool({ default: true, description: 'Update only: a record edited after the dry run is not touched (row error `changed-since-dry-run`).' }),
  };
  S_.ImportOptions = obj(optionProps, [], { additionalProperties: false });
  S_.ImportMappingColumn = obj({
    index: int({ minimum: 0, maximum: 499, description: '0-based column of the file.' }),
    target: nstr({ maxLength: 80, description: 'A field of the entity (`GET /v1/imports/presets` lists them), `cf:<custom field key>` for an asset custom field, or null to ignore the column.' }),
    date_format: en(DATE_FORMATS, { description: 'Overrides the job\'s date format for this column.' }),
    currency: nstr({ pattern: '^[A-Z]{3}$', description: '[ED-41] Only on the column mapped to `purchase_cost`: the currency of its plain numbers, in place of the one its header names (`currency_hint` of the column profile: "Price (Rs)" is INR). `null` = none ("Use the organisation\'s currency": the Default currency option, else the organisation\'s). Omit it to take the header\'s currency. A currency written in the cell, then a mapped Currency column, still come first; amounts are never converted.' }),
  }, ['index', 'target'], { additionalProperties: false });
  S_.ImportMapping = obj({
    columns: arr(S('ImportMappingColumn')),
    constants: { type: 'object', additionalProperties: str({ minLength: 1, maxLength: 300 }), description: 'Text for a target that has no column (`{"category": "Chromebook"}`), used for every row whose own cell is empty.' },
  }, ['columns'], { additionalProperties: false });
  S_.ImportValueEntry = {
    oneOf: [
      obj({ id: uuid() }, ['id'], { additionalProperties: false, description: 'Use this existing record.' }),
      obj({ create: { const: true }, name: str({ minLength: 1, maxLength: 200 }) }, ['create'], { additionalProperties: false, description: 'Create it (under this name, default the text of the cell).' }),
      obj({ skip: { const: true } }, ['skip'], { additionalProperties: false, description: 'Treat the cell as empty.' }),
    ],
  };
  S_.ImportValueMap = { type: 'object', additionalProperties: { type: 'object', additionalProperties: S('ImportValueEntry') }, description: 'By reference kind, then by the NORMALISED source value (trimmed, spaces collapsed, lower case): what that value of the file means.' };
  S_.ImportParse = obj({
    format: nstr({ description: '`csv` or `xlsx`.' }),
    encoding: nstr({ description: 'CSV: `utf-8`, `utf-16le`, `utf-16be` or `windows-1252` (detected).' }),
    delimiter: nstr({ description: 'CSV: `,` `;` tab or `|` (detected).' }),
    sheet: nstr({ description: 'XLSX: the sheet that is read (default: the first visible one).' }),
    sheets: { type: ['array', 'null'], items: str(), description: 'XLSX: the visible sheets.' },
    header_line: { type: ['integer', 'null'], description: 'Row (XLSX) or line (CSV) number of the header row.' },
  }, ['format', 'encoding', 'delimiter', 'sheet', 'sheets', 'header_line']);
  S_.ImportColumnProfile = obj({
    index: int(), header: str(), non_blank: int(), blank: int(), distinct: int(),
    distinct_capped: bool({ description: 'More than 10,000 distinct values: `distinct` is a lower bound.' }),
    duplicates: int({ description: 'Non-blank cells that repeat an earlier value.' }),
    type: en(['empty', 'integer', 'number', 'date', 'boolean', 'email', 'text']),
    date_order: { type: ['string', 'null'], enum: ['iso', 'dmy', 'mdy', 'ambiguous', 'mixed', null], description: 'Date columns: the order the data allows; `ambiguous` needs an explicit date format.' },
    max_length: int(), samples: arr(str(), { description: 'Up to five distinct values.' }),
    currency_hint: nstr({ pattern: '^[A-Z]{3}$', description: '[ED-41] The currency the header names ("Price (Rs)", "Cost in INR", "Price ₹", "Cost (USD)", "Amount $", "€"), whole words only; "Rs" and "$" are the organisation\'s currency when it is a rupee or a dollar, else INR and USD. Null when the header names none or two. Mapped to `purchase_cost`, it is the currency of the column\'s plain numbers unless the mapping column sets `currency`. Absent on imports analysed before 0.2.11.' }),
  }, ['index', 'header', 'non_blank', 'blank', 'distinct', 'distinct_capped', 'duplicates', 'type', 'date_order', 'max_length', 'samples']);
  S_.RowIssue = obj({
    field: nstr({ description: 'The target field the problem belongs to (`serial`, `cf:os_version`), or null for the row as a whole.' }),
    message: str(), code: str({ description: 'Stable code: `required`, `not-found`, `ambiguous-date`, `number`, `exists`, `duplicate-in-file`, `changed-since-dry-run`, `will-create`, `validated-at-commit`, `unchanged`...' }),
  }, ['field', 'message', 'code']);
  S_.ImportJob = obj({
    id: uuid(),
    entity_type: en(ENTITY),
    source: en(['csv', 'xlsx', 'google_admin_csv', 'snipeit'], { description: '`snipeit`: a child import of a Snipe-IT run (M5-SNIPE-02, ED-71), whose rows the run built from the objects it read; its dry run and commit are driven by the run.' }),
    preset_key: nstr({ description: 'The built-in preset the import was created from (`GET /v1/imports/presets`).' }),
    state: en(STATES, { description: 'draft (no file yet) -> uploaded -> analyzing -> analyzed -> mapped -> dry_running -> dry_run_done -> committing -> completed; `failed` and `cancelled` end it. Editing the mapping or options returns `dry_run_done` to `mapped`.' }),
    filename: nstr(),
    file_attachment_id: nuuid('The uploaded file: an attachment of kind `import_file` owned by this import.'),
    parse: S('ImportParse'),
    headers: { type: ['array', 'null'], items: str(), description: 'Header names of the file, after analysis.' },
    mapping: S('ImportMapping'),
    options: S('ImportOptions'),
    rows_total: int({ description: 'Data rows of the file.' }),
    counts: obj({
      dry_run: obj({ create: int(), update: int(), skip: int(), error: int() }, ['create', 'update', 'skip', 'error']),
      commit: obj({ created: int(), updated: int(), skipped: int(), error: int() }, ['created', 'updated', 'skipped', 'error']),
    }, ['dry_run', 'commit']),
    progress: obj({
      phase: { type: ['string', 'null'], enum: ['analyze', 'dry_run', 'commit', null] },
      processed: int(), total: int(), percent: int({ minimum: 0, maximum: 100 }),
    }, ['phase', 'processed', 'total', 'percent']),
    dry_run_digest: nstr({ description: 'Digest of the reviewed dry run (file, parse settings, mapping, options, value map and every row\'s outcome). Quote it in the commit request.' }),
    dry_run_at: ndt(), committed_at: ndt(), started_at: ndt(), finished_at: ndt(),
    data_purged_at: ndt({ description: 'When the retention job removed the rows of the file, the profile, the sample rows, the value map and the uploaded file of this finished import (ED-25); null while they are kept. The counts, summary, mapping and options stay.' }),
    cancel_requested: bool(),
    error: nstr({ description: 'Why a failed import failed (a sentence; for a bad file it names the line).' }),
    summary: { type: ['object', 'null'], additionalProperties: true, description: 'After a dry run: `counts`, `errors_by_code`, `skipped_by_code` (why rows are skipped, `[{ code, n }]`: `exists`, `unchanged`, `duplicate-in-file`, `summary-row`; ED-40), `will_create` (references the commit would create, with counts), `validated_at_commit` (rows whose last checks wait for the commit: a location below a parent the same import creates, ED-29), `currencies` (the currencies of the purchase costs the commit would write, `[{ currency, n }]`, ED-41) and `base_currency` (the organisation\'s; prices are stored in their own currency, never converted). On a preset import: `setup` (what creating the import created).' },
    requested_by: uuid(),
    created_at: dt(), updated_at: dt(),
    profile: { type: ['array', 'null'], items: S('ImportColumnProfile'), description: 'Per-column statistics (only on a single import, not in lists). Without `import:run` the `samples` of each column are empty.' },
    samples: { type: ['array', 'null'], items: arr(str()), description: 'The first 50 data rows (only on a single import; null without `import:run`: they are cells of the file).' },
    confidence: { type: ['object', 'null'], additionalProperties: { type: 'number' }, description: 'How sure the suggested mapping is per column index (1 = exact header match).' },
    value_map: { ...S('ImportValueMap'), description: 'Empty without `import:run` (its keys are values of the file).' },
  }, ['id', 'entity_type', 'source', 'preset_key', 'state', 'filename', 'file_attachment_id', 'parse', 'headers', 'mapping', 'options', 'rows_total', 'counts', 'progress', 'dry_run_digest', 'dry_run_at', 'committed_at', 'started_at', 'finished_at', 'data_purged_at', 'cancel_requested', 'error', 'summary', 'requested_by', 'created_at', 'updated_at']);
  S_.ImportList = obj({ data: arr(S('ImportJob')), page: S('PageInfo') }, ['data', 'page']);
  S_.ImportCreate = obj({
    entity_type: en(ENTITY),
    preset_key: str({ minLength: 1, maxLength: 64, description: 'A built-in preset of the same entity type. `google_admin_chromeos` creates the Chromebook category and its custom fields when they do not exist (needs `catalog:manage` then); it maps the org unit path to the department (one value-map entry per unit, created when missing: `department:manage`) and Disabled / Deprovisioned devices to the archived (Retired) status (ED-29).' }),
    options: S('ImportOptions'),
  }, ['entity_type'], { additionalProperties: false });
  S_.ImportUpdate = obj({
    mapping: S('ImportMapping'),
    options: { ...S('ImportOptions'), description: 'Only the options to change; `references` and `defaults` are merged by key.' },
    value_map: { ...S('ImportValueMap'), description: 'Replaces the entries of each reference kind given (send `{}` for a kind to clear it).' },
  }, [], { additionalProperties: false, description: 'Any change returns a `dry_run_done` import to `mapped` and invalidates the digest. Allowed in `draft`, `uploaded`, `analyzed`, `mapped` and `dry_run_done`.' });
  S_.ImportAnalyze = obj({
    file_attachment_id: uuid('Attachment of kind `import_file` owned by this import, uploaded and completed. Omit to analyse the file again.'),
    parse: obj({
      encoding: en(['utf-8', 'utf-16le', 'utf-16be', 'windows-1252']), delimiter: en([',', ';', '\t', '|']),
      sheet: str({ minLength: 1, maxLength: 100 }), header_line: int({ minimum: 1, maximum: 100000 }),
    }, [], { additionalProperties: false, description: 'Overrides of what the analysis detects.' }),
  }, [], { additionalProperties: false });
  S_.ImportCommit = obj({ dry_run_digest: str({ pattern: '^[0-9a-f]{64}$', description: 'The `dry_run_digest` of the dry run the user reviewed.' }) }, ['dry_run_digest'], { additionalProperties: false });
  S_.ImportRow = obj({
    row_no: int({ minimum: 1, description: 'Position among the data rows.' }),
    line_no: int({ minimum: 1, description: 'Line (CSV) or row (XLSX) of the file; shown in error messages.' }),
    phase: en(['dry_run', 'commit']),
    outcome: nstr({ description: 'Dry run: `create` / `update` / `skip` / `error`. Commit: `created` / `updated` / `skipped` / `error`.' }),
    plan: { type: ['string', 'null'], enum: ['create', 'update', 'skip', 'error', null] },
    result: { type: ['string', 'null'], enum: ['created', 'updated', 'skipped', 'error', null] },
    entity_id: nuuid('The existing record an update changes.'),
    created_id: nuuid('The record the commit created.'),
    duplicate_of: { type: ['integer', 'null'], description: 'Row number of the first row of the file with the same key.' },
    errors: arr(S('RowIssue')), warnings: arr(S('RowIssue')),
    source: { type: 'object', additionalProperties: str(), description: 'The non-empty cells of the row by header.' },
    mapped: { type: ['object', 'null'], additionalProperties: true, description: 'The typed record the mapping produced (`f` fields, `r` references, `c` custom fields).' },
    before_image: { type: ['object', 'null'], additionalProperties: true, description: 'Commit of an update: the values it replaced (kept for import undo, v1.1).' },
  }, ['row_no', 'line_no', 'phase', 'outcome', 'plan', 'result', 'entity_id', 'created_id', 'duplicate_of', 'errors', 'warnings', 'source', 'mapped', 'before_image']);
  S_.ImportRowList = obj({ data: arr(S('ImportRow')), page: S('PageInfo') }, ['data', 'page']);
  S_.ImportValue = obj({
    value: str({ description: 'A distinct value of the column (trimmed).' }), count: int(),
    suggestion: { type: ['object', 'null'], properties: { id: uuid(), name: str() }, required: ['id', 'name'], description: 'The existing record the value resolves to by name, by the rules of the dry run (a model inside the category of its rows; a bare location name counting the locations this import creates). Null when nothing matches (the import creates it or reports the rows, by the kind\'s policy) and when `issue` is set.' },
    issue: { type: ['object', 'null'], properties: { code: str({ description: '`ambiguous` (a bare location name that several locations have, counting those the import creates) or `invalid` (a model that exists only in another category than its rows\').' }), message: str(), rows: int({ minimum: 0, description: '[ED-40] How many of the value\'s rows will fail (at most `count`): for a model only the rows whose category it is not in.' }), categories: arr(str(), { description: '[ED-40] For a model: the categories, as the file writes them, of the rows that will fail. Empty otherwise.' }) }, required: ['code', 'message', 'rows', 'categories'], description: '[ED-37] Why the rows of this value will fail the dry run although a record of that name exists: they need a decision (map the value, or the category, or write the full path). Null otherwise.' },
    entry: { oneOf: [S('ImportValueEntry'), { type: 'null' }], description: 'What the value map says now.' },
  }, ['value', 'count', 'suggestion', 'issue', 'entry']);
  S_.ImportValues = obj({ field: en(REFS), column: nstr(), distinct: int({ description: 'Distinct values in the column (`data` is capped by `limit`).' }), data: arr(S('ImportValue')) }, ['field', 'column', 'distinct', 'data']);
  S_.ImportPresetColumn = obj({ column: str(), target: str(), description: str(), required: str(), example: str() }, ['column', 'target', 'description', 'required', 'example']);
  S_.ImportPreset = obj({
    key: str(), label: str(), description: str(), entity_type: en(ENTITY), source: en(['csv', 'google_admin_csv']),
    notes: arr(str()),
    sets_up: { type: ['object', 'null'], properties: { category: str(), custom_fields: arr(str()) }, required: ['category', 'custom_fields'], description: 'Reference data creating an import from this preset creates when it is missing.' },
    columns: arr(S('ImportPresetColumn'), { description: 'The columns of the template with their data dictionary.' }),
  }, ['key', 'label', 'description', 'entity_type', 'source', 'notes', 'sets_up', 'columns']);
  S_.ImportPresetList = obj({ data: arr(S('ImportPreset')) }, ['data']);
  S_.ImportTemplateColumn = obj({ header: str({ minLength: 1, maxLength: 200 }), target: nstr({ maxLength: 80 }), date_format: en(DATE_FORMATS), currency: nstr({ pattern: '^[A-Z]{3}$', description: '[ED-41] The Purchase cost column\'s currency choice, as `ImportMappingColumn.currency`.' }) }, ['header', 'target'], { additionalProperties: false });
  S_.ImportTemplate = obj({
    id: uuid(), name: str(), description: nstr(), entity_type: en(ENTITY),
    columns: arr(S('ImportTemplateColumn')), options: S('ImportOptions'),
    created_at: dt(), updated_at: dt(), created_by: nuuid(),
  }, ['id', 'name', 'description', 'entity_type', 'columns', 'options', 'created_at', 'updated_at', 'created_by']);
  S_.ImportTemplateList = obj({ data: arr(S('ImportTemplate')), page: S('PageInfo') }, ['data', 'page']);
  S_.ImportTemplateCreate = obj({
    name: str({ minLength: 1, maxLength: 100 }), description: nstr({ maxLength: 1000 }), entity_type: en(ENTITY),
    columns: arr(S('ImportTemplateColumn')), options: S('ImportOptions'),
    from_import_id: uuid('Copy the mapping (by header) and the options of this import instead of `entity_type` and `columns`.'),
  }, ['name'], { additionalProperties: false, description: 'Either `from_import_id`, or `entity_type` and `columns`.' });
  S_.ImportTemplateUpdate = obj({
    name: str({ minLength: 1, maxLength: 100 }), description: nstr({ maxLength: 1000 }),
    columns: arr(S('ImportTemplateColumn')), options: S('ImportOptions'),
  }, [], { additionalProperties: false });
  S_.ImportTemplateApply = obj({ template_id: uuid() }, ['template_id'], { additionalProperties: false });

  const importProblems = {
    409: { codes: ['import-wrong-state', 'import-stale-dry-run', 'conflict'], text: 'The import is not in a state that allows this (`import-wrong-state`, with `state` and `allowed`), or the digest is not the reviewed dry run (`import-stale-dry-run`).' },
    429: { codes: ['import-quota-exceeded', 'too-many-requests'], text: 'Too many imports are running at once (`import-quota-exceeded`, see `Retry-After`) or the general rate limit.' },
  };
  const queued = (text) => ({ 202: { description: text, headers: { 'X-Request-Id': H('RequestId'), Location: H('Location'), 'Retry-After': H('RetryAfter') }, content: { 'application/json': { schema: S('ImportJob') } } } });
  const IMPORT_NOTE = 'Every long step is a background job: poll `GET /v1/imports/{id}` (`state`, `progress`, `counts`) until it leaves the running state. Nothing is written to the registry before the commit; a dry run changes no registry data.';

  addOp('/v1/imports/presets', 'get', {
    tag: 'Imports', id: 'listImportPresets', summary: 'Built-in import presets', perm: 'import:read', hasId: false,
    description: 'The templates for assets, people, locations and departments and the Google Admin ChromeOS preset, each with its data dictionary (column, target field, description, example). Pass `preset_key` when creating an import to apply one. Recommended order of imports: locations, departments, people, assets.',
    success: { 200: okResp(200, 'The presets.', S('ImportPresetList'), { replay: false }) },
  });
  addOp('/v1/imports/presets/{key}/template', 'get', {
    tag: 'Imports', id: 'downloadImportTemplate', summary: 'Download a template file', perm: 'import:read', hasId: true,
    description: 'A CSV (UTF-8 with byte order mark) or XLSX template with the header row of the preset and example rows; the XLSX has the data dictionary on a second sheet. The asset templates also carry one `cf:<key>` column per custom field of the organisation.',
    params: [{ name: 'key', in: 'path', required: true, schema: str(), description: 'Preset key.' }, qp('format', en(['csv', 'xlsx'], { default: 'csv' }), 'File format.')],
    success: { 200: { description: 'The template file.', headers: { 'X-Request-Id': H('RequestId'), 'Content-Disposition': { description: 'attachment', schema: str() } }, content: { 'text/csv': { schema: str() }, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: str({ format: 'binary' }) } } } },
  });
  addOp('/v1/imports', 'get', {
    tag: 'Imports', id: 'listImports', summary: 'List imports', perm: 'import:read', hasId: false,
    description: 'Newest first. Without the heavy members (`profile`, `samples`, `value_map`, `confidence`): fetch one import for those.',
    params: [P('Cursor'), P('Limit'), arrQ('state', en(STATES), 'Filter by state.'), qp('entity_type', en(ENTITY), 'Filter by entity type.')],
    success: { 200: okResp(200, 'A page of imports.', S('ImportList'), { replay: false }) },
  });
  addOp('/v1/imports', 'post', {
    tag: 'Imports', id: 'createImport', summary: 'Create an import', perm: 'import:run', hasId: false,
    description: [
      'Creates a `draft` import. Then upload the file through the attachments API (`POST /v1/attachments` with `entity_type: "import_job"`, `entity_id` = this import, `kind: "import_file"`, content type `text/csv` or the XLSX type; a CSV may be UTF-8, UTF-16 or Windows-1252, comma-, semicolon- or tab-delimited, and named `.csv`, `.tsv` or `.txt` such as Excel\'s "Unicode text"), complete the upload, and call `POST /v1/imports/{id}/analyze`.',
      'The caller needs the write permission of the entity type (`asset:create`, `person:manage`, `location:manage`, `department:manage`, `license:manage` for licences and licence seats). `preset_key: google_admin_chromeos` also creates the Chromebook category and its custom fields when missing.',
      IMPORT_NOTE,
    ].join('\n\n'),
    body: jsonBody(S('ImportCreate')),
    success: { 201: okResp(201, 'The import.', S('ImportJob'), { etag: true, location: true, replay: false }) },
  });
  addOp('/v1/imports/{id}', 'get', {
    tag: 'Imports', id: 'getImport', summary: 'Get an import', perm: 'import:read', params: [ID],
    success: { 200: okResp(200, 'The import, with column profile, sample rows, mapping and value map.', S('ImportJob'), { etag: true, replay: false }) },
  });
  addOp('/v1/imports/{id}', 'patch', {
    tag: 'Imports', id: 'updateImport', summary: 'Edit mapping, options and value mapping', perm: 'import:run', params: [ID], ifMatch: true,
    description: 'Unknown or repeated targets are `422`. Missing essentials (no category column and no default category, ...) are reported when the dry run is requested.',
    body: jsonBody(S('ImportUpdate')),
    problems: { 409: importProblems[409] },
    success: { 200: okResp(200, 'The import.', S('ImportJob'), { etag: true }) },
  });
  addOp('/v1/imports/{id}/analyze', 'post', {
    tag: 'Imports', id: 'analyzeImport', summary: 'Read and profile the uploaded file', perm: 'import:run', params: [ID], idem: 'none',
    description: [
      'Queues the analysis: the file (which must have passed the upload scan) is read once as a stream; its format, encoding, delimiter and header row are detected, every data row is stored, each column is profiled (distinct values, blanks, duplicates, detected type, date order), 50 rows are kept as a sample and a mapping is suggested (or the preset\'s applied). A malformed file ends the analysis as `failed` with `error` naming the line. At most 100,000 data rows.',
      IMPORT_NOTE,
    ].join('\n\n'),
    body: jsonBody(S('ImportAnalyze'), false),
    problems: importProblems,
    success: queued('Analysis queued.'),
  });
  addOp('/v1/imports/{id}/apply-template', 'post', {
    tag: 'Imports', id: 'applyImportTemplate', summary: 'Apply a saved mapping template', perm: 'import:run', params: [ID], idem: 'none',
    description: 'Maps the columns of the analysed file by header text and takes the template\'s options. Returns the import in state `mapped`.',
    body: jsonBody(S('ImportTemplateApply')),
    problems: { 409: importProblems[409] },
    success: { 200: okResp(200, 'The import.', S('ImportJob'), { etag: true }) },
  });
  addOp('/v1/imports/{id}/values', 'get', {
    tag: 'Imports', id: 'listImportValues', summary: 'Distinct values of a reference column', perm: 'import:run', extraErrors: [422], params: [ID, { name: 'field', in: 'query', required: true, schema: en(REFS), description: 'The reference kind (the column mapped to it, or the preset constant).' }, P('Limit'), P('Q')],
    description: 'For the value mapping step: the distinct values of the column mapped to the reference with their row counts, the existing record that matches each by name, and the current value-map entry. [ED-37] A value is resolved by the same rules as the dry run, so a value shown as matched never fails the dry run for its name: a model is looked up in the category (and manufacturer) of its rows, and a bare location name counts the locations the import itself creates from the paths of the same column; when a record of that name exists but the rows will still fail, `issue` says why.',
    success: { 200: okResp(200, 'The values.', S('ImportValues'), { replay: false }) },
  });
  addOp('/v1/imports/{id}/dry-run', 'post', {
    tag: 'Imports', id: 'startImportDryRun', summary: 'Run the import without writing', perm: 'import:run', params: [ID], idem: 'none', extraErrors: [422],
    description: [
      'Queues the dry run: every row is parsed with the mapping, its references are resolved, de-duplicated within the file and against the registry, and validated by the very code behind the API (`POST /v1/assets` ... in a mode that stops before the first write; people, locations and departments run the service in a transaction that is rolled back), then classified `create`, `update`, `skip` or `error` with per-row messages. The references the commit would create (category, model, location, department, person...) are created for real inside a savepoint that is rolled back after each batch, so a row that needs one is checked like any other row (ED-29); only a location below a parent the same import creates is left to the commit (counted in `summary.validated_at_commit`, row warning `validated-at-commit`). **No registry data is changed.** When it is done the import is `dry_run_done` with `dry_run_digest`, `counts.dry_run` and `summary`.',
      'The caller needs the permissions the commit would use (the write permission of the entity, `asset:update` when `on_match` is `update`, `catalog:manage` and the like when missing references are created).',
      IMPORT_NOTE,
    ].join('\n\n'),
    problems: { 403: { codes: ['forbidden'], text: 'The import needs permissions the caller does not hold.' }, ...importProblems },
    success: queued('Dry run queued.'),
  });
  addOp('/v1/imports/{id}/rows', 'get', {
    tag: 'Imports', id: 'listImportRows', summary: 'Per-row results', perm: 'import:run', params: [ID, P('Limit'), P('Cursor'), qp('phase', en(['dry_run', 'commit']), 'Defaults to the latest phase.'), arrQ('outcome', en(['create', 'update', 'skip', 'error', 'created', 'updated', 'skipped']), 'Filter by outcome (dry run: create/update/skip/error; commit: created/updated/skipped/error).'), qp('has_warnings', bool(), 'Only rows with (or without) warnings.')],
    description: 'Rows in file order with their errors and warnings (field + message) and the non-empty source cells. Raw file content: needs `import:run`, not just `import:read`.',
    success: { 200: okResp(200, 'A page of rows.', S('ImportRowList'), { replay: false }) },
  });
  addOp('/v1/imports/{id}/errors.csv', 'get', {
    tag: 'Imports', id: 'downloadImportErrors', summary: 'Download the error report', perm: 'import:run', params: [ID],
    description: 'A CSV (UTF-8 with byte order mark) with one line per row that has errors: `Row`, `Line`, `Fields`, `Problems`, `Warnings`, then the original cells under their headers, so it can be corrected and uploaded again. After a commit it lists the rows that failed; before, the rows the dry run rejected. Cells that could be read as formulas get a leading apostrophe (the importer removes it again).',
    success: { 200: { description: 'The report.', headers: { 'X-Request-Id': H('RequestId'), 'Content-Disposition': { description: 'attachment', schema: str() } }, content: { 'text/csv': { schema: str() } } } },
  });
  addOp('/v1/imports/{id}/commit', 'post', {
    tag: 'Imports', id: 'commitImport', summary: 'Commit a reviewed dry run', perm: 'import:run', params: [ID], idem: 'required',
    description: [
      'Only valid in `dry_run_done`, and only with the `dry_run_digest` the user reviewed (`409 import-stale-dry-run` otherwise). The rows classified `create` and `update` are written in batches, one short transaction per batch, through the same services as the API, so validation, history, audit rows and events are never bypassed; every audit entry carries the `import_job_id`. A row that fails is recorded (`result: error`) and does not stop the import; a record edited after the dry run is left alone (`changed-since-dry-run`). The commit can be cancelled between batches and survives a worker restart without creating duplicates. On completion the requester is notified (`import.completed`). Rolling a commit back is v1.1 (the before-image of every update is stored already).',
      IMPORT_NOTE,
    ].join('\n\n'),
    body: jsonBody(S('ImportCommit')),
    problems: { 403: { codes: ['forbidden'], text: 'The import needs permissions the caller does not hold.' }, ...importProblems },
    success: { 202: { description: 'Commit queued.', headers: { 'X-Request-Id': H('RequestId'), Location: H('Location'), 'Retry-After': H('RetryAfter'), 'Idempotent-Replayed': H('IdempotentReplayed') }, content: { 'application/json': { schema: S('ImportJob') } } } },
  });
  addOp('/v1/imports/{id}/cancel', 'post', {
    tag: 'Imports', id: 'cancelImport', summary: 'Cancel an import', perm: 'import:run', params: [ID], idem: 'none',
    description: 'Before a dry run or commit starts: `cancelled` at once. While one runs: `cancel_requested` is set and the job stops after its current batch (rows already written stay). A completed or cancelled import is `409`.',
    problems: { 409: importProblems[409] },
    success: { 200: okResp(200, 'The import.', S('ImportJob'), { replay: false }) },
  });
  addOp('/v1/import-templates', 'get', {
    tag: 'Imports', id: 'listImportTemplates', summary: 'Saved mapping templates', perm: 'import:read', hasId: false,
    params: [P('Cursor'), P('Limit'), qp('entity_type', en(ENTITY), 'Filter by entity type.')],
    success: { 200: okResp(200, 'A page of templates, by name.', S('ImportTemplateList'), { replay: false }) },
  });
  addOp('/v1/import-templates', 'post', {
    tag: 'Imports', id: 'createImportTemplate', summary: 'Save a mapping as a template', perm: 'import:run', hasId: false,
    description: 'From an import (`from_import_id`: its mapped columns by header, and its options) or from explicit `columns`. Names are unique per entity type (ignoring case).',
    body: jsonBody(S('ImportTemplateCreate')),
    success: { 201: okResp(201, 'The template.', S('ImportTemplate'), { etag: true, location: true, replay: false }) },
  });
  addOp('/v1/import-templates/{id}', 'get', {
    tag: 'Imports', id: 'getImportTemplate', summary: 'Get a mapping template', perm: 'import:read', params: [ID],
    success: { 200: okResp(200, 'The template.', S('ImportTemplate'), { etag: true, replay: false }) },
  });
  addOp('/v1/import-templates/{id}', 'patch', {
    tag: 'Imports', id: 'updateImportTemplate', summary: 'Edit a mapping template', perm: 'import:run', params: [ID], ifMatch: true,
    body: jsonBody(S('ImportTemplateUpdate')),
    success: { 200: okResp(200, 'The template.', S('ImportTemplate'), { etag: true }) },
  });
  addOp('/v1/import-templates/{id}', 'delete', {
    tag: 'Imports', id: 'deleteImportTemplate', summary: 'Delete a mapping template', perm: 'import:run', params: [ID], ifMatch: true,
    success: { 204: okResp(204, 'Deleted.', null, { replay: false }) },
  });
}
// ================================================================ [M2-W3 IMP] END

// ================================================================ [M5-SNIPE] BEGIN
// M5-SNIPE-01..05 (ED-71): integration connections (envelope-encrypted credentials, never returned) and the Snipe-IT
// importer: a run reads the Snipe-IT REST API (Bearer token, rate limited, paged, resumable), stages every object, and
// imports them in dependency order; the record types go through child imports (source `snipeit`), so their dry run
// and commit are the M2 import machinery's. Administrators only (`integration:manage`, organisation-wide).
{
  const SNIPE_OBJECTS = ['custom_fields', 'status_labels', 'suppliers', 'companies', 'categories', 'manufacturers', 'models', 'departments', 'locations', 'users', 'assets', 'accessories', 'consumables', 'licenses', 'maintenances'];
  const REPORT_TYPES = [...SNIPE_OBJECTS, 'license_seats', 'files', 'history'];
  const RUN_STATES = ['fetching', 'fetched', 'dry_running', 'dry_run_done', 'committing', 'completed', 'failed', 'cancelled'];
  const TEST_KINDS = ['invalid-url', 'blocked-address', 'dns', 'tls', 'timeout', 'network', 'too-large', 'unauthorized', 'forbidden', 'not-found', 'not-snipeit', 'throttled', 'server'];
  const rate = int({ minimum: 1, maximum: 6000, default: 120, description: 'Requests per minute the importer may send (Snipe-IT hosted: 120; a self-hosted instance may allow more, its `API_THROTTLE_PER_MINUTE`).' });
  const pageSize = int({ minimum: 1, maximum: 5000, default: 500, description: 'Rows per page (Snipe-IT default maximum 500, its `MAX_RESULTS`).' });
  const token = str({ minLength: 1, maxLength: 4096, writeOnly: true, description: 'The Snipe-IT API token (Bearer). Stored encrypted; never returned (`has_credential`).' });
  const baseUrl = str({ minLength: 8, maxLength: 2000, description: 'The address of the Snipe-IT instance, `https://snipe.example.com` (with or without `/api/v1`). Private, loopback, link-local and metadata addresses are refused unless the installation allow-lists them (`OUTBOUND_PRIVATE_ALLOWLIST`, self-hosted only).' });

  S_.IntegrationConnection = obj({
    id: uuid(),
    provider: en(['snipeit']),
    label: str({ maxLength: 100 }),
    base_url: str(),
    has_credential: bool({ description: 'A credential is stored (always true; the credential itself is never returned).' }),
    saved: bool({ description: 'Kept for repeat imports (the admin opted in). A one-off connection is deleted when its run completes or is cancelled.' }),
    rate_per_minute: int(), page_size: int(),
    last_tested_at: ndt(), last_test_ok: { type: ['boolean', 'null'] }, last_test_detail: nstr(),
    created_by: nuuid(), created_at: dt(), updated_at: dt(),
  }, ['id', 'provider', 'label', 'base_url', 'has_credential', 'saved', 'rate_per_minute', 'page_size', 'last_tested_at', 'last_test_ok', 'last_test_detail', 'created_by', 'created_at', 'updated_at']);
  S_.IntegrationConnectionList = obj({ data: arr(S('IntegrationConnection')), page: S('PageInfo') }, ['data', 'page']);
  S_.IntegrationConnectionCreate = obj({
    provider: en(['snipeit']), label: str({ minLength: 1, maxLength: 100 }), base_url: baseUrl, token,
    rate_per_minute: rate, page_size: pageSize,
  }, ['provider', 'label', 'base_url', 'token'], { additionalProperties: false, description: 'A SAVED connection (the explicit opt-in to keep the credential for repeat imports).' });
  S_.IntegrationConnectionUpdate = obj({
    label: str({ minLength: 1, maxLength: 100 }), base_url: baseUrl, token,
    rate_per_minute: int({ minimum: 1, maximum: 6000 }), page_size: int({ minimum: 1, maximum: 5000 }),
  }, [], { additionalProperties: false, description: 'A new `base_url` needs a new `token` in the same request (the stored token is never sent to another address).' });
  S_.SnipeItEstimate = obj({
    requests: int({ description: 'Requests of the bulk stages (lists, licence seats).' }),
    minutes: int({ description: 'At the connection\'s rate.' }),
    history_requests: int(), history_minutes: int({ description: 'The optional history stage (`/reports/activity`).' }),
    files_requests: int(), files_minutes: int({ description: 'The optional files stage (one listing per asset, one download per file).' }),
    per_asset_history_minutes: int({ description: 'For comparison: one history request per asset (the source we do NOT use; about 42 minutes for 5,000 assets at 120 a minute).' }),
    exact: bool({ description: 'false = from the asset count only (before the run read the source); true = from the counts the run read.' }),
  }, ['requests', 'minutes', 'history_requests', 'history_minutes', 'files_requests', 'files_minutes', 'per_asset_history_minutes', 'exact']);
  S_.SnipeItTestRequest = obj({ base_url: baseUrl, token, rate_per_minute: rate, page_size: pageSize }, ['base_url', 'token'], { additionalProperties: false });
  S_.SnipeItTestResult = obj({
    ok: bool(),
    kind: { type: ['string', 'null'], enum: [...TEST_KINDS, null], description: 'Why it failed: `invalid-url`, `blocked-address` (private network, not allow-listed), `dns`, `tls`, `timeout`, `network`, `unauthorized` (token refused, 401), `forbidden` (the token may not read assets), `not-found` / `not-snipeit` (no Snipe-IT API at that address), `throttled`, `server`.' },
    message: str({ description: 'A plain sentence for the admin.' }),
    assets_total: { type: ['integer', 'null'], description: 'Assets the token can read.' },
    estimate: { oneOf: [S('SnipeItEstimate'), { type: 'null' }] },
  }, ['ok', 'kind', 'message', 'assets_total', 'estimate']);
  S_.SnipeItReason = obj({ phase: en(['fetch', 'dry_run', 'commit']), code: str(), message: str(), n: int() }, ['phase', 'code', 'message', 'n']);
  S_.SnipeItObjectCounts = obj({
    source: { type: ['integer', 'null'], description: 'Objects the Snipe-IT API reported (`total`).' },
    staged: int({ description: 'Objects the run read and staged.' }),
    plan: obj({ create: int(), update: int(), skip: int(), error: int() }, ['create', 'update', 'skip', 'error'], { description: 'The dry run.' }),
    result: obj({ created: int(), updated: int(), skipped: int(), error: int() }, ['created', 'updated', 'skipped', 'error'], { description: 'The commit.' }),
    reasons: arr(S('SnipeItReason'), { description: 'Why objects were skipped or failed, with counts.' }),
  }, ['source', 'staged', 'plan', 'result', 'reasons']);
  S_.SnipeItRun = obj({
    id: uuid(),
    state: en(RUN_STATES, { description: 'fetching (reading the source) -> fetched -> dry_running -> dry_run_done -> committing -> completed; `failed` (resumable with `POST .../resume` while the connection exists) and `cancelled` end it.' }),
    failed_phase: { type: ['string', 'null'], enum: ['fetching', 'dry_running', 'committing', null] },
    connection_id: nuuid('Null once the connection is deleted (a one-off connection is deleted when the run completes or is cancelled).'),
    base_url: str(),
    objects: arr(en(SNIPE_OBJECTS)),
    include_history: bool(), include_files: bool(),
    stage: nstr({ description: 'The object type being read or imported.' }),
    progress: obj({ phase: { type: ['string', 'null'], enum: ['fetch', 'dry_run', 'commit', null] }, stage: nstr(), done: int(), total: int(), percent: int({ minimum: 0, maximum: 100 }) }, ['phase', 'stage', 'done', 'total', 'percent']),
    counts: { type: 'object', additionalProperties: S('SnipeItObjectCounts'), description: `The reconciliation report, by object type (${REPORT_TYPES.map((t) => `\`${t}\``).join(', ')}).` },
    child_imports: { type: 'object', additionalProperties: uuid(), description: 'The child imports (source `snipeit`) by entity type: open `GET /v1/imports/{id}` and its rows for the row-level dry run.' },
    estimate: { oneOf: [S('SnipeItEstimate'), { type: 'null' }] },
    requests_made: int(), throttled: int({ description: 'Answers 429 the run waited out (`Retry-After`).' }),
    next_request_at: ndt({ description: 'Set while the run waits (throttled or rate limit).' }),
    dry_run_digest: nstr({ description: 'Digest of the reviewed dry run; quote it to commit.' }),
    cancel_requested: bool(), error: nstr(),
    requested_by: uuid(),
    started_at: ndt(), fetched_at: ndt(), dry_run_at: ndt(), committed_at: ndt(), finished_at: ndt(),
    created_at: dt(), updated_at: dt(),
  }, ['id', 'state', 'failed_phase', 'connection_id', 'base_url', 'objects', 'include_history', 'include_files', 'stage', 'progress', 'counts', 'child_imports', 'estimate', 'requests_made', 'throttled', 'next_request_at', 'dry_run_digest', 'cancel_requested', 'error', 'requested_by', 'started_at', 'fetched_at', 'dry_run_at', 'committed_at', 'finished_at', 'created_at', 'updated_at']);
  S_.SnipeItRunList = obj({ data: arr(S('SnipeItRun')), page: S('PageInfo') }, ['data', 'page']);
  S_.SnipeItRunCreate = obj({
    connection_id: uuid('A saved connection.'),
    connection: obj({ base_url: baseUrl, token, label: str({ minLength: 1, maxLength: 100 }), save: bool({ default: false, description: 'Keep the connection (and its encrypted token) for repeat imports. Default false: the connection is deleted when the run completes or is cancelled.' }), rate_per_minute: rate, page_size: pageSize }, ['base_url', 'token'], { additionalProperties: false }),
    objects: arr(en(SNIPE_OBJECTS), { minItems: 1, uniqueItems: true, description: 'What to import (default all). Licence seats come with `licenses`. Dependencies are read too when needed (assets need their models, categories, status labels, locations and users).' }),
    include_history: bool({ default: false, description: 'Also import the check-out / check-in history of the assets into their timeline (from `/reports/activity`).' }),
    include_files: bool({ default: false, description: 'Also download the files attached to assets (one listing per asset; each file is virus-scanned like an upload).' }),
  }, [], { additionalProperties: false, oneOf: [{ required: ['connection_id'] }, { required: ['connection'] }] });
  S_.SnipeItRunCommit = obj({ dry_run_digest: str({ pattern: '^[0-9a-f]{64}$' }) }, ['dry_run_digest'], { additionalProperties: false });

  const runQueued = (text) => ({ 202: { description: text, headers: { 'X-Request-Id': H('RequestId'), Location: H('Location'), 'Retry-After': H('RetryAfter') }, content: { 'application/json': { schema: S('SnipeItRun') } } } });
  const runProblems = { 409: { codes: ['import-wrong-state', 'import-stale-dry-run', 'integration-connection-missing', 'conflict'], text: 'The run is not in a state that allows this (`import-wrong-state`), the digest is not the reviewed dry run (`import-stale-dry-run`), or its connection is gone (`integration-connection-missing`).' } };
  const RUN_NOTE = 'Every phase is a background job: poll `GET /v1/integrations/snipeit/runs/{id}` (`state`, `progress`, `counts`). Reading the source writes nothing to the registry; neither does the dry run.';

  addOp('/v1/integrations/connections', 'get', {
    tag: 'Integrations', id: 'listIntegrationConnections', summary: 'List saved connections', perm: 'integration:manage', hasId: false,
    params: [P('Cursor'), P('Limit')],
    description: 'The SAVED connections, by label. One-off connections of runs are not listed. The credential is never part of an answer.',
    success: { 200: okResp(200, 'A page of connections.', S('IntegrationConnectionList'), { replay: false }) },
  });
  addOp('/v1/integrations/connections', 'post', {
    tag: 'Integrations', id: 'createIntegrationConnection', summary: 'Save a connection', perm: 'integration:manage', hasId: false,
    description: 'Saves a connection for repeat imports (the explicit opt-in). The token is encrypted (envelope encryption bound to the organisation and the connection) and never returned. Audited as `integration_connection.created` (without the token).',
    body: jsonBody(S('IntegrationConnectionCreate'), true, { provider: 'snipeit', label: 'Snipe-IT production', base_url: 'https://snipe.example.com', token: 'DEMO-SNIPE-TOKEN' }),
    success: { 201: okResp(201, 'The connection.', S('IntegrationConnection'), { etag: true, location: true }) },
  });
  addOp('/v1/integrations/connections/{id}', 'get', {
    tag: 'Integrations', id: 'getIntegrationConnection', summary: 'Get a connection', perm: 'integration:manage', params: [ID],
    success: { 200: okResp(200, 'The connection.', S('IntegrationConnection'), { etag: true, replay: false }) },
  });
  addOp('/v1/integrations/connections/{id}', 'patch', {
    tag: 'Integrations', id: 'updateIntegrationConnection', summary: 'Edit a connection', perm: 'integration:manage', params: [ID], ifMatch: true,
    description: 'Label, address, request budget or a new token. A new `base_url` needs a new `token` in the same request (422 otherwise). Audited as `integration_connection.updated` (`token_changed: true`, never the token).',
    body: jsonBody(S('IntegrationConnectionUpdate')),
    success: { 200: okResp(200, 'The connection.', S('IntegrationConnection'), { etag: true }) },
  });
  addOp('/v1/integrations/connections/{id}', 'delete', {
    tag: 'Integrations', id: 'deleteIntegrationConnection', summary: 'Delete a connection', perm: 'integration:manage', params: [ID], ifMatch: true, conflict: false,
    description: 'Deletes the connection and its encrypted credential (not archived). Runs that used it keep their reports; one still running fails with `integration-connection-missing` at its next step. Audited as `integration_connection.deleted`.',
    success: { 204: okResp(204, 'Deleted.', null, { replay: false }) },
  });
  addOp('/v1/integrations/connections/{id}/test', 'post', {
    tag: 'Integrations', id: 'testIntegrationConnection', summary: 'Test a saved connection', perm: 'integration:manage', params: [ID], idem: 'none', conflict: false,
    description: 'Asks the Snipe-IT API for one asset with the stored token. The answer is 200 whether or not the test passed (`ok`, `kind`, `message`); the outcome is stored on the connection (`last_test_*`).',
    success: { 200: okResp(200, 'The outcome.', S('SnipeItTestResult'), { replay: false }) },
  });
  addOp('/v1/integrations/snipeit/test', 'post', {
    tag: 'Integrations', id: 'testSnipeItConnection', summary: 'Test a Snipe-IT URL and token', perm: 'integration:manage', hasId: false, idem: 'none', conflict: false,
    description: 'Tests an address and token without saving anything: one request for one asset. 200 whether or not the test passed; `estimate` is computed from the asset count. The token is not stored and not logged.',
    body: jsonBody(S('SnipeItTestRequest'), true, { base_url: 'https://snipe.example.com', token: 'DEMO-SNIPE-TOKEN' }),
    success: { 200: okResp(200, 'The outcome.', S('SnipeItTestResult'), { replay: false }) },
  });
  addOp('/v1/integrations/snipeit/runs', 'get', {
    tag: 'Integrations', id: 'listSnipeItRuns', summary: 'List Snipe-IT runs', perm: 'integration:manage', hasId: false,
    params: [P('Cursor'), P('Limit')],
    success: { 200: okResp(200, 'A page of runs, newest first.', S('SnipeItRunList'), { replay: false }) },
  });
  addOp('/v1/integrations/snipeit/runs', 'post', {
    tag: 'Integrations', id: 'createSnipeItRun', summary: 'Start a Snipe-IT import', perm: 'integration:manage', hasId: false, idem: 'none',
    description: [
      'Starts a run in `fetching`: the worker reads the selected object types from the Snipe-IT API in dependency order (fieldsets and custom fields, status labels, suppliers, companies, categories, manufacturers, models, departments, locations, users, assets, accessories, consumables, licences and their seats, maintenances; then the activity report when `include_history`), 500 rows a page at the connection\'s rate, waiting out `429` answers (`Retry-After`), with a checkpoint per object type and page so a restart resumes where it stopped. Nothing is written to the registry. Then call `dry-run`.',
      'With `connection` (URL and token) the run gets a one-off connection, deleted when the run completes or is cancelled, unless `save: true`. A `connection_id` that does not exist is `422`.',
      RUN_NOTE,
    ].join('\n\n'),
    body: jsonBody(S('SnipeItRunCreate'), true, { connection: { base_url: 'https://snipe.example.com', token: 'DEMO-SNIPE-TOKEN' }, include_history: true }),
    problems: { 409: { codes: ['conflict'], text: 'Another Snipe-IT run of the organisation is still running.' } },
    success: runQueued('Run started.'),
  });
  addOp('/v1/integrations/snipeit/runs/{id}', 'get', {
    tag: 'Integrations', id: 'getSnipeItRun', summary: 'Get a Snipe-IT run', perm: 'integration:manage', params: [ID],
    description: 'State, progress, the reconciliation report (`counts`: source / staged / dry run / commit, with reasons, per object type), the child imports and the estimate.',
    success: { 200: okResp(200, 'The run.', S('SnipeItRun'), { etag: true, replay: false }) },
  });
  addOp('/v1/integrations/snipeit/runs/{id}/dry-run', 'post', {
    tag: 'Integrations', id: 'startSnipeItDryRun', summary: 'Dry run the whole migration', perm: 'integration:manage', params: [ID], idem: 'none',
    description: 'From `fetched` or `dry_run_done`. Builds one child import per record type (locations, users -> people, assets, licences, licence seats; source `snipeit`) from the staged objects and runs each through the import dry run (M2-IMP); the reference data (custom fields, status labels, suppliers, categories, manufacturers, models, departments) and accessories, consumables and maintenances are planned by the run. No registry data is changed. Ends in `dry_run_done` with `dry_run_digest` and the per-object plan.',
    problems: runProblems,
    success: runQueued('Dry run queued.'),
  });
  addOp('/v1/integrations/snipeit/runs/{id}/commit', 'post', {
    tag: 'Integrations', id: 'commitSnipeItRun', summary: 'Import the reviewed dry run', perm: 'integration:manage', params: [ID], idem: 'required',
    description: 'Only in `dry_run_done` with the reviewed `dry_run_digest`. Imports stage by stage in dependency order; each record stage checks its rows again against what the earlier stages created (a dry run of the child import), then commits it. Objects imported by an earlier run of the same Snipe-IT instance are UPDATED, never created twice (`external_source = snipeit`, the crosswalk). A failure of one object is recorded with its reason and does not stop the run; the run resumes after a restart from its checkpoint. On completion a one-off connection is deleted.',
    body: jsonBody(S('SnipeItRunCommit')),
    problems: runProblems,
    success: runQueued('Import queued.'),
  });
  addOp('/v1/integrations/snipeit/runs/{id}/cancel', 'post', {
    tag: 'Integrations', id: 'cancelSnipeItRun', summary: 'Cancel a Snipe-IT run', perm: 'integration:manage', params: [ID], idem: 'none',
    description: 'A waiting run is `cancelled` at once; a running one stops after its current step (records already imported stay). The staged objects and a one-off connection are deleted.',
    problems: runProblems,
    success: { 200: okResp(200, 'The run.', S('SnipeItRun'), { replay: false }) },
  });
  addOp('/v1/integrations/snipeit/runs/{id}/resume', 'post', {
    tag: 'Integrations', id: 'resumeSnipeItRun', summary: 'Resume a failed run', perm: 'integration:manage', params: [ID], idem: 'none',
    description: 'A `failed` run goes back to the phase it failed in and continues from its checkpoint (after the source was unreachable, the token was renewed on a saved connection, ...). Needs its connection (`integration-connection-missing` otherwise).',
    problems: runProblems,
    success: runQueued('Run resumed.'),
  });
}
// ================================================================ [M5-SNIPE] END

// ================================================================ [M2-REG-04] BEGIN
// Model stock and receiving (story M2-REG-04, ED-42): the units of each model by state, a minimum per model
// with a low-stock alert (`AssetModel.min_in_stock`), and a delivery of N units of one model in one request.
{
  const count = (description) => int({ minimum: 0, description });
  S_.ModelStockCounts = obj({
    total: count('Live units: every asset of the model that is not archived (`archived_at` not set), whatever its status: `in_stock + assigned + not_deployable + lost`. The asset list: `model_id=<id>`.'),
    in_stock: count('Status of state type `deployable` ("Ready to deploy"): on the shelf, ready to hand out. `model_id=<id>&state_type=deployable`.'),
    assigned: count('State type `deployed`: checked out. `state_type=deployed`.'),
    not_deployable: count('State types `undeployable` (in repair, broken), `pending` and, while not archived, `archived` (retired by hand). `state_type=undeployable,pending,archived`.'),
    lost: count('State type `lost`. `state_type=lost`.'),
    archived: count('Archived assets (`archived_at` set; disposed assets are archived), whatever their status; not part of `total`. `model_id=<id>&archived=only`.'),
  }, ['total', 'in_stock', 'assigned', 'not_deployable', 'lost', 'archived'], { description: 'Units of one model by state. For a location-scoped principal (ED-26) only the assets inside its scope are counted.' });
  S_.ModelStock = obj({
    model_id: uuid(),
    name: str(),
    model_number: nstr(),
    category: obj({ id: uuid(), name: str() }, ['id', 'name']),
    manufacturer: { oneOf: [obj({ id: uuid(), name: str() }, ['id', 'name']), { type: 'null' }] },
    image_attachment_id: nuuid('The model\'s picture (`AssetModel.image_attachment_id`).'),
    min_in_stock: { type: ['integer', 'null'], description: 'The model\'s minimum (`AssetModel.min_in_stock`); null = none.' },
    counts: S('ModelStockCounts'),
    low_stock: bool({ description: 'True while `min_in_stock` is set and `counts.in_stock <= min_in_stock`. For a location-scoped principal this compares the minimum with the units inside its scope.' }),
  }, ['model_id', 'name', 'model_number', 'category', 'manufacturer', 'image_attachment_id', 'min_in_stock', 'counts', 'low_stock'], { description: '[M2-REG-04] A model with the units of it by state (ED-42).' });
  S_.ModelStockList = obj({ data: arr(S('ModelStock')), page: S('PageInfo') }, ['data', 'page']);

  addOp('/v1/model-stock', 'get', {
    tag: 'Models', id: 'listModelStock', summary: 'Units of each model by state', perm: 'asset:read', hasId: false,
    description: 'The live models (archived models are left out), ordered by name, each with its units by state (`ModelStockCounts`) and its low-stock flag. The counts come from one grouped query over an index (`asset_model_stock_idx`) for the models of the page. `q` matches the model name and model number. `low_stock=true` lists only the models whose `min_in_stock` is set and whose in-stock count is at or below it; `false` the others. For a location-scoped principal (ED-26) every count covers only the assets inside its scope; the models themselves are the tenant-wide catalogue.',
    params: listParams([
      qp('category_id', uuid(), 'Models of this category.'),
      qp('manufacturer_id', uuid(), 'Models of this manufacturer.'),
      qp('low_stock', bool(), 'true = only models at or below their minimum; false = all the others.'),
    ], { archived: false }),
    success: { 200: okResp(200, 'A page of models with their counts.', S('ModelStockList'), { replay: false }) },
  });
  addOp('/v1/models/{id}/stock', 'get', {
    tag: 'Models', id: 'getModelStock', summary: 'Units of one model by state', perm: 'asset:read', params: [ID],
    description: 'The same breakdown as one row of `GET /v1/model-stock`, for one model (an archived model too). `404` for an unknown model. For a location-scoped principal (ED-26) the counts cover the assets inside its scope.',
    success: { 200: okResp(200, 'The model with its counts.', S('ModelStock'), { replay: false }) },
  });

  const serials = arr(str({ minLength: 1, maxLength: 200, pattern: '\\S' }), { minItems: 1, maxItems: 500, description: 'The serial numbers of the units, one per unit (at most 500 per receipt). Leading and trailing spaces are removed; send no blank entries (the web form drops blank lines). Two equal serials in the list (ignoring case) are refused at both places (`duplicate`), and so is a serial number that a live (not archived) asset already has (`serial-taken`, "Serial number X is already used by LAP00012."; for a location-scoped principal an asset outside its scope is "another asset"), the rule of ED-35.' });
  S_.AssetReceiptCreate = obj({
    model_id: uuid('The model of every unit (live). The units take its category.'),
    serials,
    status_id: uuid('Status of the new units; default: the default status label ("Ready to deploy"). Not a status of state type `deployed` (nobody holds a unit that was just received).'),
    location_id: nuuid('Where the units are. Required for a location-scoped principal, and inside its scope (ED-26).'),
    department_id: nuuid('[ED-17] The owning department.'),
    vendor_id: nuuid('The supplier.'),
    purchase_date: ndate(),
    purchase_cost: nref('Money'),
    order_number: nstr({ maxLength: 200 }),
    notes: nstr({ maxLength: 10000 }),
    name: nstr({ maxLength: 200, description: 'Optional name of every unit.' }),
  }, ['model_id', 'serials'], { additionalProperties: false, description: '[M2-REG-04] One delivery of N units of one model: a serial number per unit and the details they share (ED-42).' });
  S_.AssetReceipt = obj({
    id: ro(uuid('The receipt. List or print its assets with `receipt_id=<id>` (`GET /v1/assets`, `LabelAssetFilter`).')),
    model_id: uuid(),
    location_id: nuuid(),
    count: int({ description: 'Units created.' }),
    created_at: ro(dt()),
    assets: arr(obj({ id: uuid(), asset_tag: str(), serial: str() }, ['id', 'asset_tag', 'serial']), { description: 'The new assets, in the order of `serials`.' }),
  }, ['id', 'model_id', 'location_id', 'count', 'created_at', 'assets']);
  S_.ReceiptSerialCheck = obj({
    serials: arr(str({ maxLength: 200 }), { maxItems: 500, description: 'The serial numbers as entered (blank entries are ignored).' }),
  }, ['serials'], { additionalProperties: false });
  S_.ReceiptSerialProblem = obj({
    index: int({ minimum: 0, description: 'Position in `serials`.' }),
    serial: str(),
    code: en(['duplicate', 'serial-taken']),
    message: str({ description: '"Serial number X appears more than once in the list." or "Serial number X is already used by LAP00012." ("by another asset" for an asset outside the scope of a location-scoped principal).' }),
    asset_id: nuuid('The live asset that has the serial (`serial-taken`), when the caller can see it.'),
    asset_tag: nstr({ description: 'Its tag, when the caller can see it.' }),
  }, ['index', 'serial', 'code', 'message', 'asset_id', 'asset_tag']);
  S_.ReceiptSerialCheckResult = obj({ data: arr(S('ReceiptSerialProblem'), { description: 'The entries that would be refused; empty when every serial can be received.' }) }, ['data']);

  addOp('/v1/asset-receipts', 'post', {
    tag: 'Assets', id: 'createAssetReceipt', summary: 'Receive units of a model', perm: 'asset:create', hasId: false, idem: 'required',
    description: 'Creates one asset per serial number, all of the model `model_id`, with the shared details, in ONE transaction: every unit or none (any refused serial, reference or field is a `422` and nothing is written). Each unit gets the next automatic asset tag of its category (the tag sequence) and its own `created` history event; the receipt is audited once (`asset_receipt.created`, with the ids of the units), and every unit publishes the outbox event `asset.created`. A retried request with the same `Idempotency-Key` returns the stored answer and creates nothing (`Idempotent-Replayed: true`). At most 500 serials per receipt. The units\' in-stock count changes the model\'s low-stock state (ED-42). Print their labels with the label batch filter `{ "receipt_id": "<id>" }`.',
    body: jsonBody(S('AssetReceiptCreate'), true, { model_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d93', serials: ['PF3K2A01', 'PF3K2A02', 'PF3K2A03'], purchase_date: '2026-11-30', purchase_cost: { amount_minor: 74900, currency: 'USD' }, order_number: 'PO-2211', location_id: '0197a3c2-1b6e-7c3a-8d41-2f5b6a7c8d94' }),
    conflict: false,
    problems: { 409: { codes: ['idempotency-key-in-flight'], text: 'A request with the same Idempotency-Key is still running.' } },
    success: { 201: okResp(201, 'The receipt with its new assets.', S('AssetReceipt')) },
  });
  addOp('/v1/asset-receipts/check', 'post', {
    tag: 'Assets', id: 'checkAssetReceiptSerials', summary: 'Check serial numbers before receiving', perm: 'asset:create', hasId: false, idem: 'none', conflict: false,
    description: 'Writes nothing. Says which of the serial numbers `POST /v1/asset-receipts` would refuse and why: a repeat inside the list (`duplicate`, every entry after the first) or a serial number a live asset already has (`serial-taken`, with that asset\'s tag when the caller can see it). The receive form calls it as lines are entered.',
    body: jsonBody(S('ReceiptSerialCheck')),
    success: { 200: okResp(200, 'The entries that would be refused.', S('ReceiptSerialCheckResult'), { replay: false }) },
  });
}
// ================================================================ [M2-REG-04] END

// ================================================================ [ED-43] BEGIN
// Categories of every kind on screen (an archived category can be restored) and a deleted file leaves the storage
// (ED-43, v0.2.14): `POST /v1/categories/{id}/restore`, and the archive of an attachment removes its stored object.
{
  addOp('/v1/categories/{id}/restore', 'post', {
    tag: 'Categories', id: 'restoreCategory', summary: 'Restore an archived category', perm: 'catalog:manage', params: [ID], ifMatch: true,
    description: 'Takes an archived category back: it can be chosen again for new records of its kind (assets, accessories or consumables). Its kind, tag prefix, description and custom fields are as they were. `404` for an unknown category; `409 conflict` when the category is not archived, or (code `duplicate` at `/name`) when a live category of the same kind already has its name (rename one of them first). Audited as `category.restored`.',
    success: { 200: okResp(200, 'Restored category.', S('Category'), { etag: true }) },
  });
  const del = doc.paths['/v1/attachments/{id}'].delete;
  del.summary = 'Delete an attachment';
  del.description = del.description.replace(
    'Soft delete.',
    'Deletes the file. The attachment row stays as history (archived, with who and when in the audit trail) and is never listed, served or linked again; there is no way to take it back. Right after the request commits, the worker removes the stored object and its thumbnail from the storage (job `attachment.purge`, retried while the storage fails; ED-43).',
  );
}
// ================================================================ [ED-43] END

// ================================================================ [ED-67 closed repair files] BEGIN
// Founder decision 2026-12-08 (ED-67 amendment): files can be added to a closed repair by someone who may
// manage repairs; the files of a closed repair are never deleted.
{
  const add = doc.paths['/v1/attachments'].post;
  add.description = add.description.replace(
    'To attach photos to a record that does not exist yet (a check-in), upload them against the asset and send their ids with the check-in.',
    '$&\n\nA **closed repair** (`entity_type=maintenance_record` with status `completed` or `cancelled`) still takes files, such as the final invoice that arrives later, but only from a caller that also holds `repair:manage` (`403` otherwise). Files of a closed repair are kept: they cannot be deleted.',
  );
  const del = doc.paths['/v1/attachments/{id}'].delete;
  del.description = del.description.replace(
    '(clear it there first).',
    '(clear it there first), and for every caller, the Administrator included, while the attachment belongs to a closed repair (status `completed` or `cancelled`): "The repair is closed: its files are kept. Add a corrected file instead."',
  );
}
// ================================================================ [ED-67 closed repair files] END

// ================================================================ [M2-LOC-03] BEGIN
// Location scoping of role assignments (story M2-LOC-03, ED-26). A role assignment with
// `scope_type=location` limits the principal to that location subtree for the permissions of the role.
{
  doc.info.description = doc.info.description.replace(
    'Role assignments can be scoped to the tenant, a company or a location subtree; reads and writes outside the scope behave as `404`.',
    'Role assignments can be scoped to the tenant, a company or a location subtree (ED-26). A **location-scoped** assignment limits the principal, for the permissions of that role, to records inside the subtree: assets, accessories and consumables by their location, people by their home location, loaner pools by their home location, repairs, loans, custody records and attachments through their asset or item, locations themselves. A record outside the scope behaves exactly like one that does not exist: `404` on a path id, an empty list, and `422` (`not-found` at the field) when a request names it as a target (a check-out to a person or a location outside the scope, a move there). A record with no location is outside every scope. Writes by a scoped principal must keep the record inside its scope (`422` code `required` at `/location_id`, `/home_location_id` or `/parent_id`). An org-wide assignment that grants the same permission lifts the limit for that permission. A location-scoped assignment never grants the org-only permissions `user:read`, `user:manage`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage`, `notification:manage`, `integration:manage` (ED-71), `webhook:manage` (ED-74) and the licence permissions `license:manage` and `license:reveal` (licences are organisation-wide, ED-66; `license:read` is not org-only: a scoped reader sees the licences and only the seats of people and assets inside the scope) (`403`). Exports, imports and label batches of a scoped principal are its own only. `GET /v1/auth/me` returns the scope in `location_scope`.',
  );
  S_.RoleAssignment.properties.scope_type.description =
    '`tenant`: the whole organisation. `location`: the location named by `location_id` and everything below it (ED-26); the org-only permissions of the role (`user:*`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage`, `notification:manage`, `integration:manage`, `webhook:manage`, `license:manage`, `license:reveal`) do not apply. `company`: accepted, enforced like `tenant` until company scoping ships.';
  S_.RoleAssignment.properties.location_id.description =
    'Required when scope_type=location: an existing, active location; the grant covers it and its whole subtree. A missing or archived location is `422` (`not-found` at `/role_assignments/<n>/location_id`).';
  S_.ScopeLocation = obj({
    id: uuid(),
    name: str(),
    path: str({ description: 'The names from the top of the tree down to this location, joined with " / ".' }),
  }, ['id', 'name', 'path']);
  S_.Me.properties.location_scope = {
    oneOf: [
      obj({
        locations: arr(S('ScopeLocation'), { description: 'The roots of the subtrees the principal is limited to, by path. Empty when the scoped assignments name no location any more.' }),
      }, ['locations']),
      { type: 'null' },
    ],
    description: '[M2-LOC-03] `null` when the principal holds at least one org-wide role assignment; otherwise the location subtrees it is limited to (the web shell shows "Scoped to: ..."). A principal with both kinds is limited per permission: see the Permissions section.',
  };
  S_.Me.required.push('location_scope');

  const note = (path, method, text) => {
    const op = doc.paths[path][method];
    op.description = op.description ? `${op.description} ${text}` : text;
  };
  note('/v1/exports', 'post', 'A location-scoped requester (ED-26) gets only the rows inside its scope: the scope at request time is stored with the export and applied by the worker.');
  note('/v1/exports', 'get', 'Every principal lists its own exports only.');
  note('/v1/imports', 'get', 'A location-scoped principal (ED-26) lists only the imports it started itself.');
  note('/v1/imports/{id}/commit', 'post', 'A location-scoped principal (ED-26) imports only inside its scope: rows match existing records inside the scope only, and a location, person or parent outside it is reported like one that does not exist. The scope at commit time travels with the job.');
  note('/v1/labels/batches', 'post', 'For a location-scoped principal (ED-26) an asset outside its scope is reported like a missing one (`422` at `/asset_ids/<n>`), and a filter selects inside the scope only.');
  note('/v1/loaners/dashboard', 'get', 'For a location-scoped principal (ED-26) the pools, counts and activity inside its scope.');
  note('/v1/search', 'get', 'For a location-scoped principal (ED-26) assets, people and locations inside its scope only; models and categories are the tenant-wide catalogue.');
  note('/v1/scan/resolve', 'get', 'A code of a record outside the scope of a location-scoped principal answers `404`, like an unknown code (ED-26).');
  note('/v1/users', 'post', 'A role assignment can be limited to a location subtree with `scope_type=location` and `location_id` (ED-26).');
}
// ================================================================ [M2-LOC-03] END

// ================================================================ [ED-44] BEGIN
// The Expo app's sign-in (M3-AUTH-01, M3-MOB-03; ED-44, v0.3.1): authorization code + PKCE against the
// first-party sign-in, a short-lived bearer access token and a rotating refresh token; signed-in phones in
// the session list; the server capability document the app checks before it stores a server URL.
{
  doc.info.version = '1.0.0-m3';
  doc.info.summary = 'REST API for Axemtra (milestones M1 and M2, and the M3 mobile sign-in).';
  doc.info.description = doc.info.description.replace(
    '- **Integrations / scripts / mobile:** `Authorization: Bearer <api key>`. Keys are scoped (`resource:action`), can expire and are stored hashed. A key can never exceed the permissions of the role that created it.',
    [
      '- **Mobile app (ED-44):** `Authorization: Bearer atm_<token>`, a short-lived access token (15 minutes by default) obtained with the authorization code flow and PKCE (S256 only): `POST /v1/auth/mobile/authorize` (email and password, the same throttling and organisation choice as the browser login; `mfa_required` continues at `POST /v1/auth/mobile/authorize/mfa`) returns a single-use code (60 s) bound to the client, the redirect URI, the PKCE challenge and the device; `POST /v1/auth/mobile/token` redeems it with the verifier for an access token and a refresh token. A refresh (`grant_type=refresh_token`, same device) rotates the refresh token; presenting a spent one again revokes the whole sign-in (`401 refresh-token-reused`). A signed-in phone is a session: it is listed by `GET /v1/auth/sessions` (and an administrator\'s `GET /v1/users/{id}/sessions`) with `client: mobile`, its device name and platform, and every revocation that ends a browser session ends it, at once. A bearer token reaches every route exactly as the cookie does (same tenant, permissions, location scope and MFA policy) and needs no `X-CSRF-Token`. Expired token: `401 access-token-expired` (refresh and retry); ended sign-in: `401 device-signed-out` (sign in again). Tokens are stored hashed.',
      '- **Integrations / scripts:** `Authorization: Bearer <api key>`. Keys are scoped (`resource:action`), can expire and are stored hashed. A key can never exceed the permissions of the role that created it.',
    ].join('\n'),
  );
  doc.info.description = doc.info.description.replace(
    '- **Self-service endpoints** (`/v1/auth/sessions`, `/v1/auth/mfa/*`) need a browser session, not an API key, and no permission beyond being signed in (marked `x-self-service: true`).',
    '- **Self-service endpoints** (`/v1/auth/sessions`, `/v1/auth/mfa/*`) need a signed-in person (a browser session or the mobile app\'s access token), not an API key, and no permission beyond being signed in (marked `x-self-service: true`).',
  );
  C.securitySchemes.bearerApiKey.description = 'Scoped API key for integrations and scripts. Send as `Authorization: Bearer <key>`.';
  C.securitySchemes.bearerMobile = { type: 'http', scheme: 'bearer', bearerFormat: 'atm_<token>', description: 'Access token of the mobile app (`POST /v1/auth/mobile/token`, ED-44). Lives 15 minutes by default; refresh it with the refresh token. Never needs `X-CSRF-Token`.' };
  doc.security.push({ bearerMobile: [] });
  C.parameters.CsrfToken.description = 'Required for mutating requests authenticated with the session cookie; ignored for API keys and mobile access tokens.';
  C.responses.Unauthorized = {
    ...problemResponse('Missing, invalid or expired credentials.', undefined, ['unauthorized', 'session-expired', 'access-token-expired', 'device-signed-out']),
    headers: C.responses.Unauthorized.headers,
  };

  // signed-in phones in the session list
  S_.SessionInfo.properties.id = uuid('Session id (not the cookie token). For a phone: its sign-in, which all its tokens belong to.');
  S_.SessionInfo.properties.client = en(['browser', 'mobile'], { description: '[ED-44] `browser`: a cookie session. `mobile`: a phone signed in to the mobile app.' });
  S_.SessionInfo.properties.device_name = nstr({ description: '[ED-44] The name the phone gave at sign-in (for example "Sam\'s iPhone"); null for browsers.' });
  S_.SessionInfo.properties.device_platform = { type: ['string', 'null'], enum: ['ios', 'android', 'other', null], description: '[ED-44] The phone\'s platform; null for browsers.' };
  S_.SessionInfo.required.push('client', 'device_name', 'device_platform');
  S_.Me.properties.auth.properties.method = en(['session', 'mobile', 'api_key'], { description: '`session`: browser cookie; `mobile`: the mobile app\'s access token (ED-44); `api_key`.' });
  S_.Me.properties.tenant.properties.slug = str({ description: '[ED-44] The organisation\'s short name (as in `tenant_slug` of the sign-in and of Switch organisation).' });
  S_.Me.properties.tenant.required.push('slug');
  S_.Me.properties.session.description ='Lifetime of the current browser session or phone sign-in (for a phone `idle_expires_at` is when the refresh token lapses unused); null when authenticated with an API key.';
  S_.MfaEnrolmentConfirmed.properties.csrf_token.description += ' Absent when the enrolment was confirmed with a mobile access token (a phone has no cookie and no CSRF token; its sign-in is marked MFA-verified in place).';
  S_.MfaEnrolmentConfirmed.required = ['recovery_codes'];
  for (const [path, method] of [['/v1/auth/sessions', 'get'], ['/v1/auth/sessions', 'delete'], ['/v1/auth/sessions/{id}', 'delete'], ['/v1/users/{id}/sessions', 'get'], ['/v1/users/{id}/sessions/{session_id}', 'delete']]) {
    const op = doc.paths[path]?.[method];
    if (!op) throw new Error(`[ED-44] missing ${method} ${path}`);
    op.description = `${op.description} Phones signed in to the mobile app are listed and revoked here too (ED-44): revoking one ends all of its tokens at once.`;
  }
  doc.paths['/v1/auth/sessions'].get.description = doc.paths['/v1/auth/sessions'].get.description.replace("The caller's unrevoked, unexpired browser sessions (devices)", "The caller's unrevoked, unexpired sessions: browsers and phones (devices)");
  doc.paths['/v1/auth/logout'].post.description = 'Revokes the current session and clears the cookie. With a mobile access token it ends the phone\'s sign-in (every token of it). For API keys this is a no-op `204`.';

  // schemas of the mobile sign-in
  S_.MobileDevice = obj({
    id: str({ pattern: '^[A-Za-z0-9._:-]{8,128}$', description: 'A random id the app generates once per installation and keeps in secure storage. Refresh tokens work only with the device id they were issued to.' }),
    name: str({ minLength: 1, maxLength: 100, description: 'Shown in the session list (for example "Sam\'s iPhone").' }),
    platform: en(['ios', 'android', 'other']),
  }, ['id', 'platform'], { additionalProperties: false });
  S_.MobileAuthorizeRequest = obj({
    ...S_.LoginRequest.properties,
    client_id: str({ description: 'The mobile client: `client_id` of `GET /v1/capabilities` (default `assettracker-mobile`).' }),
    redirect_uri: str({ maxLength: 300, description: 'One of the client\'s `redirect_uris` (`GET /v1/capabilities`); it must be sent again, unchanged, with the code.' }),
    code_challenge: str({ pattern: '^[A-Za-z0-9_-]{43}$', description: 'BASE64URL(SHA-256(code_verifier)) without padding.' }),
    code_challenge_method: en(['S256'], { description: 'Only `S256`. `plain` or a missing challenge is refused (`422`): no PKCE downgrade.' }),
    device: S('MobileDevice'),
  }, ['email', 'password', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'device'], { additionalProperties: false });
  S_.MobileAuthorizeResponse = obj({
    status: en(['authorization_code', 'mfa_required', 'tenant_selection_required']),
    code: str({ description: 'For `authorization_code`: redeem it within `expires_in` seconds at `POST /v1/auth/mobile/token` with the PKCE verifier. Single use.' }),
    expires_in: int({ description: 'For `authorization_code`: seconds the code stays valid (60).' }),
    mfa: obj({ challenge_id: str(), methods: arr(en(['totp', 'recovery_code'])) }, ['challenge_id', 'methods'], { description: 'For `mfa_required`: continue at `POST /v1/auth/mobile/authorize/mfa`.' }),
    tenants: arr(S('TenantChoice'), { description: 'For `tenant_selection_required`: send the request again with `tenant_slug` (a sign-in with Google or Microsoft: `POST /v1/auth/mobile/federated/continue` with `federated.ticket` instead, ED-105).' }),
    federated: S('FederatedTicket'),
  }, ['status'], { description: '`federated` (ED-105) only comes with `tenant_selection_required` from `POST /v1/auth/mobile/federated/callback`: the organisation choice of a sign-in with Google or Microsoft.' });
  S_.MobileAuthorizeMfaRequest = obj({
    challenge_id: str(),
    method: en(['totp', 'recovery_code']),
    code: str({ description: 'The 6-digit TOTP code or a recovery code.' }),
  }, ['challenge_id', 'method', 'code'], { additionalProperties: false });
  S_.MobileTokenCodeGrant = obj({
        grant_type: en(['authorization_code']),
        code: str(),
        code_verifier: str({ pattern: '^[A-Za-z0-9._~-]{43,128}$', description: 'The PKCE verifier whose S256 challenge was sent to authorize.' }),
        client_id: str(),
        redirect_uri: str({ maxLength: 300 }),
        device_id: str({ pattern: '^[A-Za-z0-9._:-]{8,128}$' }),
      }, ['grant_type', 'code', 'code_verifier', 'client_id', 'redirect_uri', 'device_id'], { additionalProperties: false, description: 'Redeem an authorization code.' });
  S_.MobileTokenRefreshGrant = obj({
        grant_type: en(['refresh_token']),
        refresh_token: str(),
        client_id: str(),
        device_id: str({ pattern: '^[A-Za-z0-9._:-]{8,128}$', description: 'Must be the device the sign-in was made on; another device revokes the sign-in.' }),
      }, ['grant_type', 'refresh_token', 'client_id', 'device_id'], { additionalProperties: false, description: 'Rotate the refresh token.' });
  S_.MobileTokenRequest = {
    oneOf: [S('MobileTokenCodeGrant'), S('MobileTokenRefreshGrant')],
    discriminator: {
      propertyName: 'grant_type',
      mapping: { authorization_code: '#/components/schemas/MobileTokenCodeGrant', refresh_token: '#/components/schemas/MobileTokenRefreshGrant' },
    },
  };
  S_.MobileTokenResponse = obj({
    token_type: en(['Bearer']),
    access_token: str({ description: 'Send as `Authorization: Bearer <access_token>`. Keep it in secure storage only.' }),
    expires_in: int({ description: 'Seconds until the access token expires (900 by default).' }),
    refresh_token: str({ description: 'Single use: each refresh returns a new one. Presenting a used one again signs the device out (`refresh-token-reused`).' }),
    refresh_expires_in: int({ description: 'Seconds until the refresh token lapses if it is not used (30 days by default, never past the sign-in\'s absolute end of 90 days).' }),
    session_id: uuid('The phone\'s sign-in, as listed by `GET /v1/auth/sessions`.'),
    user: S('User'),
    tenant: obj({ id: uuid(), slug: str(), name: str() }, ['id', 'slug', 'name']),
  }, ['token_type', 'access_token', 'expires_in', 'refresh_token', 'refresh_expires_in', 'session_id', 'user', 'tenant']);
  S_.MobileRevokeRequest = obj({
    token: str({ description: 'The access token or the refresh token of the sign-in to end.' }),
    client_id: str(),
  }, ['token', 'client_id'], { additionalProperties: false });
  S_.CapabilitiesResponse = obj({
    product: en(['assettracker']),
    api_version: en(['v1']),
    server_version: str({ description: 'Version of the running build (as `GET /v1/version`).' }),
    mobile: obj({
      min_app_version: str({ pattern: '^\\d+\\.\\d+\\.\\d+$', description: 'Oldest mobile app version this server works with (`MOBILE_MIN_APP_VERSION`); an older app shows Update required, and its requests are refused with `426 app-update-required` (ED-56).' }),
      latest_app_version: nstr({ pattern: '^\\d+\\.\\d+\\.\\d+$', description: 'Newest app release (`MOBILE_LATEST_APP_VERSION`); an app between the minimum and this shows a dismissable "A newer version is available". `null` when not configured.' }),
      client_id: str(),
      redirect_uris: arr(str()),
      pkce_methods: arr(en(['S256'])),
      grant_types: arr(en(['authorization_code', 'refresh_token'])),
      sign_in_methods: arr(en(['password'])),
      mfa_methods: arr(en(['totp', 'recovery_code'])),
      access_token_ttl_seconds: int(),
    }, ['min_app_version', 'latest_app_version', 'client_id', 'redirect_uris', 'pkce_methods', 'grant_types', 'sign_in_methods', 'mfa_methods', 'access_token_ttl_seconds']),
  }, ['product', 'api_version', 'server_version', 'mobile'], { description: 'What a client checks before it stores this server (M3-MOB-03). Contains no secret and no tenant data.' });

  const noCookie = { description: 'The result of the step.', headers: { 'X-Request-Id': H('RequestId') } };
  addOp('/v1/auth/mobile/authorize', 'post', {
    tag: 'Auth', id: 'mobileAuthorize', summary: 'Mobile sign-in: email and password', anon: true, mutate: true, idem: 'none', conflict: false,
    description: 'First step of the mobile app\'s sign-in (ED-44). The same account lookup, password check, throttling (per email and per IP), organisation choice and MFA challenge as `POST /v1/auth/login`, but it never sets a cookie: it returns a single-use authorization code bound to the client, the redirect URI, the PKCE challenge and the device, or `mfa_required` / `tenant_selection_required`. `400 invalid-client` for an unknown client or redirect URI (checked before the password).',
    problems: { 400: { codes: ['invalid-client', 'bad-request'], text: 'Unknown client or redirect URI, or a malformed body.' }, 401: { codes: ['invalid-credentials'], text: 'Wrong email or password (same answer for an unknown account).' }, 403: { codes: ['tenant-inactive', 'signup-unfinished'], text: 'The password was right, but the organisation is suspended (ED-58), or it is the password of a sign-up not finished yet (no login matched): finish it on the web (ED-78, 2026-12-09).' }, 422: { codes: ['validation'], text: 'A field is missing or malformed, including a missing PKCE challenge or a method other than `S256`.' }, 429: THROTTLED },
    body: jsonBody(S('MobileAuthorizeRequest')),
    success: { 200: { ...noCookie, content: { 'application/json': { schema: S('MobileAuthorizeResponse') } } } },
  });
  addOp('/v1/auth/mobile/authorize/mfa', 'post', {
    tag: 'Auth', id: 'mobileAuthorizeMfa', summary: 'Mobile sign-in: second factor', anon: true, mutate: true, idem: 'none', conflict: false,
    description: 'Completes the MFA challenge of a mobile sign-in with a TOTP code or a recovery code and returns the authorization code (bound to what the first step sent). A challenge from the browser login is refused here, and a mobile challenge is refused by `POST /v1/auth/mfa/verify` (`mfa-challenge-expired`).',
    problems: { 401: { codes: ['mfa-invalid-code', 'mfa-challenge-expired'], text: 'The code is wrong or the challenge is gone.' }, 429: THROTTLED },
    body: jsonBody(S('MobileAuthorizeMfaRequest')),
    success: { 200: { ...noCookie, content: { 'application/json': { schema: S('MobileAuthorizeResponse') } } } },
  });
  addOp('/v1/auth/mobile/token', 'post', {
    tag: 'Auth', id: 'mobileToken', summary: 'Mobile tokens: redeem a code or refresh', anon: true, mutate: true, idem: 'none', conflict: false,
    description: '`grant_type=authorization_code`: redeems the code with the PKCE verifier, the same client, redirect URI and device; the code is spent by the first attempt, right or wrong, and a second redemption revokes the sign-in the first one created. A new sign-in on a device ends the previous sign-in of that device. `grant_type=refresh_token`: rotates the refresh token (the presented one is spent) and returns a new access token; a spent refresh token presented again revokes the whole sign-in (`401 refresh-token-reused`), and a refresh token from another device does too (`400 invalid-grant`). Failed attempts are throttled per IP.',
    problems: { 400: { codes: ['invalid-grant', 'invalid-client', 'bad-request'], text: 'The code or refresh token is not valid for this request (OAuth `invalid_grant`), or the client is unknown.' }, 401: { codes: ['refresh-token-reused', 'device-signed-out'], text: 'The refresh token was replayed (the sign-in is now revoked), or the sign-in ended.' }, 403: { codes: ['tenant-inactive'], text: 'The organisation of the sign-in is suspended (ED-58): the code or refresh token is kept (not spent), and works again after a reactivation.' }, 429: { codes: ['too-many-requests'], text: 'Too many failed attempts from this address; see `Retry-After`.' } },
    body: jsonBody(S('MobileTokenRequest')),
    success: { 200: { ...noCookie, description: 'A new access token and refresh token.', content: { 'application/json': { schema: S('MobileTokenResponse') } } } },
  });
  addOp('/v1/auth/mobile/revoke', 'post', {
    tag: 'Auth', id: 'mobileRevoke', summary: 'Mobile sign-out with a token', anon: true, mutate: true, idem: 'none', conflict: false,
    description: 'Ends the phone\'s sign-in named by its access token or refresh token (every token of it), for example when the app signs out while its access token has expired. Always `204`, also for an unknown token (RFC 7009).',
    problems: { 400: { codes: ['invalid-client', 'bad-request'], text: 'Unknown client, or a malformed body.' }, 429: { codes: ['too-many-requests'], text: 'Throttled; see `Retry-After`.' } },
    body: jsonBody(S('MobileRevokeRequest')),
    success: { 204: { description: 'Signed out (or there was nothing to sign out).', headers: { 'X-Request-Id': H('RequestId') } } },
  });
  doc.paths['/v1/capabilities'] = { get: {
    tags: ['System'], operationId: 'getCapabilities', summary: 'Server capabilities for the mobile app', security: [],
    description: 'What the mobile app checks before it stores a server URL (M3-MOB-03): that this is an Axemtra API v1, the oldest app version it serves, and how the mobile sign-in works. No credential needed; no tenant data.',
    responses: { 200: probeOk('The capabilities.', 'CapabilitiesResponse'), 429: R('TooManyRequests') },
  } };
}
// ================================================================ [ED-44] END

// [STK] BEGIN - stocktakes (M3-STK-01..03, ED-03, ED-51)
{
  const RESULT = en(['pending', 'found', 'missing', 'unexpected', 'unknown'], { description: '`pending`: expected and not counted yet. `found`: an expected asset counted (scanned or marked by hand). `missing`: an expected asset marked missing by hand, or not counted when the stocktake was completed. `unexpected`: an asset the caller may see that was not in the expected set (registered elsewhere, or added after the start). `unknown`: a code of no asset the caller may see: no asset, another organisation\'s, or outside the caller\'s locations (all three look the same).' });
  S_.StocktakeCounts = obj({
    expected: int({ minimum: 0, description: 'Assets in the snapshot taken at the start.' }),
    found: int({ minimum: 0 }),
    missing: int({ minimum: 0 }),
    pending: int({ minimum: 0, description: 'Expected and not counted yet.' }),
    unexpected: int({ minimum: 0 }),
    unknown: int({ minimum: 0 }),
    misplaced: int({ minimum: 0, description: 'Found, but counted at a place that is neither where the asset is registered nor above it.' }),
    checked_out: int({ minimum: 0, description: 'Unexpected assets that are checked out to a person, a place or another asset (found here although checked out; included in `unexpected`, ED-54).' }),
    flagged: int({ minimum: 0, description: 'Items flagged for review.' }),
    needs_attention: int({ minimum: 0, description: 'Items that need attention, each once: missing, pending, unexpected, unknown, misplaced or flagged.' }),
  }, ['expected', 'found', 'missing', 'pending', 'unexpected', 'unknown', 'misplaced', 'checked_out', 'flagged', 'needs_attention'], { description: 'Counted inside the caller\'s locations (ED-26).' });
  S_.Stocktake = obj({
    id: uuid(),
    name: str({ maxLength: 200 }),
    status: en(['open', 'in_progress', 'completed', 'cancelled'], { description: '`open` until the first count, then `in_progress`; `completed` and `cancelled` are final.' }),
    location_id: nuuid('The place counted (with its sublocations when `include_sublocations`). Null for a stocktake of a saved filter or a category only.'),
    location_name: nstr(),
    include_sublocations: bool(),
    category_id: nuuid(),
    category_name: nstr(),
    saved_view_id: nuuid('The saved view the filters came from (they were copied at the start: changing the view later changes nothing).'),
    saved_view_name: nstr({ description: 'Named only when the caller may see the view (their own or a shared one).' }),
    filters: { type: 'object', additionalProperties: true, description: 'The asset-list filters the snapshot used (`GET /v1/assets` names).' },
    note: nstr(),
    counts: S('StocktakeCounts'),
    progress_percent: int({ minimum: 0, maximum: 100, description: 'Counted share of the expected set: (found + missing) / expected, rounded down; 100 when nothing is expected.' }),
    started_at: dt(),
    started_by: nuuid(),
    started_by_name: nstr(),
    completed_at: ndt(),
    completed_by: nuuid(),
    completed_by_name: nstr(),
    cancelled_at: ndt(),
    cancelled_by: nuuid(),
    created_at: dt(),
    updated_at: dt(),
  }, ['id', 'name', 'status', 'location_id', 'location_name', 'include_sublocations', 'category_id', 'category_name', 'saved_view_id', 'saved_view_name', 'filters', 'note', 'counts', 'progress_percent', 'started_at', 'started_by', 'started_by_name', 'completed_at', 'completed_by', 'completed_by_name', 'cancelled_at', 'cancelled_by', 'created_at', 'updated_at']);
  S_.StocktakeList = obj({ data: arr(S('Stocktake')), page: S('PageInfo') }, ['data', 'page']);
  S_.StocktakeCreate = obj({
    name: str({ minLength: 1, maxLength: 200, description: 'Default: the place, view or category name and today\'s date.' }),
    location_id: uuid('Count this place (and, by default, everything below it). Required for a user limited to some locations (ED-26).'),
    include_sublocations: bool({ default: true }),
    category_id: uuid('Only assets of this category.'),
    saved_view_id: uuid('Start from the filters of this saved asset view (own or shared). With `location_id` / `category_id` those narrow it further.'),
    note: str({ maxLength: 2000 }),
  }, [], { additionalProperties: false, description: 'At least one of `location_id`, `saved_view_id` and `category_id`.' });
  S_.StocktakeItem = obj({
    id: uuid(),
    stocktake_id: uuid(),
    asset_id: nuuid('Null for an unknown code.'),
    asset_tag: nstr(),
    asset_name: nstr(),
    asset_status_name: nstr({ description: 'The asset\'s status now.' }),
    asset_state_type: nstr({ description: 'The state type of that status (`lost` for an asset marked lost).' }),
    code: nstr({ description: 'The code as scanned, for an unexpected or unknown scan.' }),
    expected: bool({ description: 'Part of the expected set taken at the start.' }),
    result: RESULT,
    method: { type: ['string', 'null'], enum: ['scan', 'manual', null], description: 'How it was counted (`manual`: the Found / Missing buttons). Null when not counted, and for the expected assets nobody counted before completion.' },
    expected_location_id: nuuid('Where the asset is registered: at the start for an expected asset, at the scan for an unexpected one.'),
    expected_location_name: nstr(),
    scanned_location_id: nuuid('Where it was counted: the location sent with the scan or mark, else the stocktake\'s place.'),
    scanned_location_name: nstr(),
    misplaced: bool({ description: 'Found at a place that is neither where it is registered nor above it.' }),
    counted_at: ndt(),
    counted_by: nuuid(),
    counted_by_name: nstr(),
    resolution: { type: ['string', 'null'], enum: ['mark_lost', 'move', 'check_in', 'ignore', null], description: 'What completing the stocktake did about the item.' },
    resolution_status: { type: ['string', 'null'], enum: ['applied', 'failed', null] },
    resolution_error: nstr({ description: 'Why a resolution failed (the asset changed meanwhile, for example).' }),
    resolved_at: ndt(),
    unexpected_reason: { type: ['string', 'null'], enum: ['checked_out', 'elsewhere', 'in_place', null], description: 'Why an unexpected asset is unexpected, read from the asset as it is now (null for other results; ED-54). `checked_out`: it has an open custody period (see `checked_out`): offer Check in here, never Move. `elsewhere`: registered at a place that is neither the counted place nor below it: Move is possible. `in_place`: registered at the counted place or below it: never moved there.' },
    checked_out: {
      oneOf: [obj({
        holder_type: en(['person', 'location', 'asset']),
        holder_id: uuid(),
        holder_name: nstr({ description: 'The person\'s name, the place\'s name or the asset\'s tag and name.' }),
        due_on: ndate({ description: 'The expected return date of the custody period.' }),
        overdue: bool({ description: 'Due before today (UTC).' }),
      }, ['holder_type', 'holder_id', 'holder_name', 'due_on', 'overdue']), { type: 'null' }],
      description: 'Who holds an unexpected asset that is checked out (when `unexpected_reason` is `checked_out`), else null.',
    },
    flagged: bool({ description: 'Flagged for review (phone or web); a flagged item needs attention.' }),
    flagged_at: ndt(),
    flagged_by: nuuid(),
    flagged_by_name: nstr(),
  }, ['id', 'stocktake_id', 'asset_id', 'asset_tag', 'asset_name', 'asset_status_name', 'asset_state_type', 'code', 'expected', 'result', 'method', 'expected_location_id', 'expected_location_name', 'scanned_location_id', 'scanned_location_name', 'misplaced', 'counted_at', 'counted_by', 'counted_by_name', 'resolution', 'resolution_status', 'resolution_error', 'resolved_at', 'unexpected_reason', 'checked_out', 'flagged', 'flagged_at', 'flagged_by', 'flagged_by_name']);
  S_.StocktakeItemList = obj({ data: arr(S('StocktakeItem')), page: S('PageInfo') }, ['data', 'page']);
  S_.StocktakeScanRequest = obj({
    code: str({ minLength: 1, maxLength: 200, description: 'The label code or label URL, the asset tag or the exact serial number, as `GET /v1/scan/resolve` reads them.' }),
    location_id: uuid('Where the scan happens when it is not the stocktake\'s own place (a room of the building being counted): inside that place and inside the caller\'s locations.'),
  }, ['code'], { additionalProperties: false });
  S_.StocktakeScanResult = obj({
    outcome: en(['found', 'unexpected', 'unknown']),
    duplicate: bool({ description: 'The asset or code was already counted in this stocktake (by anyone): nothing changed.' }),
    item: S('StocktakeItem'),
    counts: S('StocktakeCounts'),
  }, ['outcome', 'duplicate', 'item', 'counts']);
  S_.StocktakeItemMark = obj({
    result: en(['found', 'missing', 'pending'], { description: '`pending` takes a mark back.' }),
    location_id: uuid('For `found`: where it is (as for a scan).'),
  }, ['result'], { additionalProperties: false });
  S_.StocktakeItemFlag = obj({
    flagged: bool({ description: '`true` flags the item for review, `false` clears the flag.' }),
  }, ['flagged'], { additionalProperties: false });
  S_.StocktakeMarkResult = obj({ item: S('StocktakeItem'), counts: S('StocktakeCounts') }, ['item', 'counts']);
  S_.StocktakeVariance = obj({
    stocktake_id: uuid(),
    status: en(['open', 'in_progress', 'completed', 'cancelled']),
    counts: S('StocktakeCounts'),
    progress_percent: int({ minimum: 0, maximum: 100 }),
    variance: int({ minimum: 0, description: 'Items that need attention, each once: missing, pending, unexpected, unknown, misplaced or flagged (`counts.needs_attention`; `GET .../items?variance=true` lists them).' }),
    resolutions: {
      oneOf: [obj({ marked_lost: int({ minimum: 0 }), moved: int({ minimum: 0 }), checked_in: int({ minimum: 0 }), ignored: int({ minimum: 0 }), failed: int({ minimum: 0 }) }, ['marked_lost', 'moved', 'checked_in', 'ignored', 'failed']), { type: 'null' }],
      description: 'What completion applied (null until completed). `moved` includes assets marked found at the counted place.',
    },
  }, ['stocktake_id', 'status', 'counts', 'progress_percent', 'variance', 'resolutions']);
  S_.StocktakeCompleteRequest = obj({
    missing_action: en(['ignore', 'mark_lost'], { default: 'ignore', description: 'For every missing (or never counted) expected asset not listed in `resolutions`.' }),
    unexpected_action: en(['ignore', 'move'], { default: 'ignore', description: 'For every unexpected asset not listed in `resolutions` (`move`: to where it was counted, when the stocktake has a place). `move` applies only to assets registered elsewhere (`unexpected_reason: elsewhere`); a checked-out asset is checked in only when listed with `check_in`.' }),
    resolutions: arr(obj({ item_id: uuid(), action: en(['mark_lost', 'move', 'check_in', 'ignore']) }, ['item_id', 'action'], { additionalProperties: false }), { maxItems: 10000, description: 'Per-item choices. `mark_lost` only for a missing asset; `move` only for an unexpected or misplaced asset with a counted place that is not checked out and not registered at the counted place or below it; `check_in` only for an unexpected asset that is checked out (`unexpected_reason: checked_out`) with a counted place.' }),
    note: str({ maxLength: 2000 }),
  }, [], { additionalProperties: false });
  S_.StocktakeCompleteResult = obj({
    stocktake: S('Stocktake'),
    summary: obj({ applied: int({ minimum: 0 }), failed: int({ minimum: 0 }), ignored: int({ minimum: 0 }) }, ['applied', 'failed', 'ignored']),
    failures: arr(obj({ item_id: uuid(), action: en(['mark_lost', 'move', 'check_in', 'ignore']), detail: str() }, ['item_id', 'action', 'detail'])),
  }, ['stocktake', 'summary', 'failures']);
  S_.StocktakeCancelRequest = obj({ note: str({ maxLength: 2000 }) }, [], { additionalProperties: false });

  const ITEM = { name: 'item_id', in: 'path', required: true, description: 'Stocktake item id.', schema: uuid() };
  const SCOPE = 'A stocktake is inside a location-limited user\'s scope by its place (one without a place is outside every scope, ED-26); its items and counts cover only the assets inside the caller\'s locations.';
  const CLOSED = { codes: ['stocktake-closed', 'conflict', 'idempotency-key-in-flight'], text: 'The stocktake is completed or cancelled, or a request with the same Idempotency-Key is still running.' };
  addOp('/v1/stocktakes', 'get', {
    tag: 'Stocktakes', id: 'listStocktakes', summary: 'List stocktakes', perm: 'stocktake:read', hasId: false,
    description: `Stocktakes, newest first, with their counts. ${SCOPE}`,
    params: [P('Cursor'), P('Limit'), arrQ('status', en(['open', 'in_progress', 'completed', 'cancelled']), 'Only these statuses.'), qp('location_id', uuid(), 'Stocktakes of this place or a place below it.')],
    success: { 200: okResp(200, 'A page of stocktakes.', S('StocktakeList'), { replay: false }) },
  });
  addOp('/v1/stocktakes', 'post', {
    tag: 'Stocktakes', id: 'createStocktake', summary: 'Start a stocktake', perm: 'stocktake:manage', hasId: false,
    description: [
      'Starts a stocktake and snapshots its expected set in the same transaction: the assets of the place (with its sublocations unless `include_sublocations=false`), of the saved view\'s filters, of the category, or of their intersection, inside the caller\'s locations. Archived assets, assets marked lost and assets checked out to a person or another asset are not expected (checked out to a place, they are). At most 10,000 assets (`422` `too-many` otherwise).',
      'A location-limited user must give a `location_id` inside their locations (`422` `required`). `422` `not-found` for an unknown or archived place or category or a view the caller cannot see.',
    ].join('\n\n'),
    body: jsonBody(S('StocktakeCreate')),
    conflict: false,
    success: { 201: okResp(201, 'The stocktake, with its expected count.', S('Stocktake'), { etag: true, location: true }) },
  });
  addOp('/v1/stocktakes/{id}', 'get', {
    tag: 'Stocktakes', id: 'getStocktake', summary: 'Get a stocktake', perm: 'stocktake:read', params: [ID],
    description: `One stocktake with its counts and progress (the web polls it for live progress). ${SCOPE}`,
    success: { 200: okResp(200, 'The stocktake.', S('Stocktake'), { etag: true, replay: false }) },
  });
  addOp('/v1/stocktakes/{id}/variance', 'get', {
    tag: 'Stocktakes', id: 'getStocktakeVariance', summary: 'Variance summary', perm: 'stocktake:read', params: [ID],
    description: 'The counts, the progress, how many items need attention and, once completed, what the resolutions did. The items themselves: `GET /v1/stocktakes/{id}/items?variance=true`.',
    success: { 200: okResp(200, 'The variance summary.', S('StocktakeVariance'), { replay: false }) },
  });
  addOp('/v1/stocktakes/{id}/items', 'get', {
    tag: 'Stocktakes', id: 'listStocktakeItems', summary: 'List stocktake items', perm: 'stocktake:read', params: [ID, P('Cursor'), P('Limit'), arrQ('result', en(['pending', 'found', 'missing', 'unexpected', 'unknown']), 'Only these results.'), qp('variance', bool(), 'Only what needs attention: missing, pending, unexpected, unknown, found at another place, or flagged.'), qp('misplaced', bool(), 'Only assets found at a place that is neither where they are registered nor above it.'), qp('checked_out', bool(), 'Only unexpected assets that are checked out (found here although checked out, ED-54).'), qp('flagged', bool(), 'Only items flagged for review.'), qp('q', str({ minLength: 1, maxLength: 200 }), 'Part of the asset tag, name, serial or scanned code.')],
    description: `The expected assets and the unexpected and unknown scans, by asset tag (unknown codes by code). ${SCOPE}`,
    success: { 200: okResp(200, 'A page of items.', S('StocktakeItemList'), { replay: false }) },
  });
  addOp('/v1/stocktakes/{id}/scans', 'post', {
    tag: 'Stocktakes', id: 'scanStocktake', summary: 'Count one scanned code', perm: 'stocktake:manage', params: [ID], idem: 'required',
    description: [
      'Classifies one scan: an expected asset is `found`; an asset the caller may see that is not expected is `unexpected` (recorded once, with where it is registered; `item.unexpected_reason` says why: checked out to somebody, with `item.checked_out` naming the holder and the due date, registered elsewhere, or registered at the counted place); any other code is `unknown`, with the same answer whether no asset has it, another organisation\'s asset has it or an asset outside the caller\'s locations has it (ED-26). The first count moves the stocktake from `open` to `in_progress`.',
      'Safe for several people scanning at once: a second scan of the same asset or code, by anyone and with any key, changes nothing and answers `duplicate: true`; counts never double. Replaying the same `Idempotency-Key` answers the stored result. Unknown codes count towards the scan-resolve throttle (`429`). A serial number shared by two assets is `409 conflict` (scan the label).',
    ].join('\n\n'),
    body: jsonBody(S('StocktakeScanRequest')),
    problems: { 409: CLOSED },
    success: { 200: okResp(200, 'The outcome, the item and the new counts.', S('StocktakeScanResult')) },
  });
  addOp('/v1/stocktakes/{id}/items/{item_id}/mark', 'post', {
    tag: 'Stocktakes', id: 'markStocktakeItem', summary: 'Mark an expected asset found or missing by hand', perm: 'stocktake:manage', params: [ID, ITEM],
    description: 'The Found / Missing buttons of the not-yet-scanned list (`pending` takes a mark back). Only for an expected asset (`422` `not-expected`). A later scan of a missing asset makes it found.',
    body: jsonBody(S('StocktakeItemMark')),
    problems: { 409: CLOSED },
    success: { 200: okResp(200, 'The item and the new counts.', S('StocktakeMarkResult')) },
  });
  addOp('/v1/stocktakes/{id}/items/{item_id}/flag', 'post', {
    tag: 'Stocktakes', id: 'flagStocktakeItem', summary: 'Flag an item for review, or clear the flag', perm: 'stocktake:manage', params: [ID, ITEM],
    description: 'Flag for review (ED-54): set from the phone\'s unexpected sheet or the web, cleared from either. Any item of an open stocktake; the first flagger is kept until the flag is cleared; setting a flag that is set (or clearing one that is not) changes nothing. A flagged item needs attention (`variance=true`, `flagged=true`).',
    body: jsonBody(S('StocktakeItemFlag')),
    problems: { 409: CLOSED },
    success: { 200: okResp(200, 'The item and the new counts.', S('StocktakeMarkResult')) },
  });
  addOp('/v1/stocktakes/{id}/complete', 'post', {
    tag: 'Stocktakes', id: 'completeStocktake', summary: 'Complete a stocktake with its resolutions', perm: 'stocktake:manage', params: [ID], idem: 'required', ifMatchOptional: true,
    description: [
      'Every expected asset not counted becomes `missing`. Then each item\'s resolution is applied: `mark_lost` (`POST /v1/assets/{id}/mark-lost`: lost status, an open custody period closed), `move` (to where it was counted: `POST /v1/assets/{id}/move`, or `mark-found` there for an asset marked lost), `check_in` (a checked-out asset found here: `POST /v1/assets/{id}/checkin` with `checkin_location_id` = where it was counted, no condition, ED-54), `ignore` (recorded only). The asset\'s history and the audit log say what changed, with the stocktake\'s name in the note.',
      'Each resolution runs on its own: one that fails (the asset changed meanwhile) is recorded on the item (`resolution_status: failed`) and listed in `failures`; the others still apply. Marking lost or moving also needs `asset:update`, checking in `asset:checkin` (`403` otherwise: an Auditor completes with `ignore`), and each acts only on assets inside that permission\'s scope.',
    ].join('\n\n'),
    body: jsonBody(S('StocktakeCompleteRequest'), false),
    problems: { 409: CLOSED },
    success: { 200: okResp(200, 'The completed stocktake and what the resolutions did.', S('StocktakeCompleteResult'), { etag: true }) },
  });
  addOp('/v1/stocktakes/{id}/cancel', 'post', {
    tag: 'Stocktakes', id: 'cancelStocktake', summary: 'Cancel a stocktake', perm: 'stocktake:manage', params: [ID], ifMatchOptional: true,
    description: 'Ends the stocktake without changing any asset; its counts stay readable.',
    body: jsonBody(S('StocktakeCancelRequest'), false),
    problems: { 409: CLOSED },
    success: { 200: okResp(200, 'The cancelled stocktake.', S('Stocktake'), { etag: true }) },
  });
}
// [STK] END

// [M4-TOPS-02] BEGIN - switch organisation on web and phone (ED-59)
{
  const MFA_METHODS = arr(en(['totp', 'recovery_code']));
  S_.OrganisationChoice = obj({
    slug: str({ description: 'The organisation\'s short name (as `tenant_slug` of the sign-in).' }),
    name: str(),
    current: bool({ description: 'The organisation this sign-in is in (always the first entry).' }),
    mfa_required: bool({ description: 'Switching there asks for that login\'s own second factor (a TOTP code or one of its recovery codes). Always false for the current one.' }),
  }, ['slug', 'name', 'current', 'mfa_required']);
  S_.OrganisationList = obj({
    data: arr(S('OrganisationChoice'), { description: 'The current organisation first, then every organisation a switch can reach, by name. One entry: nothing to switch to (clients hide Switch organisation).' }),
  }, ['data']);
  S_.SwitchOrganisationRequest = obj({
    tenant_slug: str({ pattern: '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', description: 'The organisation to switch to (`slug` of `GET /v1/auth/organisations`).' }),
    method: en(['totp', 'recovery_code'], { description: 'With `code`: answers an `mfa_required` step with the TARGET login\'s second factor.' }),
    code: str({ minLength: 1, maxLength: 256, description: 'The 6-digit TOTP code or a recovery code of the target login. Sent with `method`, or not at all.' }),
  }, ['tenant_slug'], { additionalProperties: false });
  S_.SwitchOrganisationResponse = obj({
    status: en(['authenticated', 'mfa_required']),
    csrf_token: str({ description: 'For `authenticated`: the new session\'s CSRF token (the old one died with the old session).' }),
    user: S('User'),
    tenant: S('TenantChoice'),
    mfa: obj({ methods: MFA_METHODS }, ['methods'], { description: 'For `mfa_required`: send the request again with `method` and `code`. Nothing changed yet; the current session still works.' }),
  }, ['status']);
  S_.MobileSwitchOrganisationResponse = obj({
    status: en(['authenticated', 'mfa_required']),
    tokens: { ...S('MobileTokenResponse'), description: 'For `authenticated`: the token pair of the new sign-in (same shape as `POST /v1/auth/mobile/token`). The old access and refresh tokens no longer work.' },
    mfa: obj({ methods: MFA_METHODS }, ['methods'], { description: 'For `mfa_required`: send the request again with `method` and `code`. Nothing changed yet.' }),
  }, ['status']);

  const RULES = 'A target is reachable only through a login of the **same email** that is active, whose user is active, whose organisation is active, that has a password (the person accepted the invitation or reset the password from their mailbox) and is not locked; anything else is `404 not-found`, exactly like an organisation that does not exist. No password is asked; when the target login has MFA its own TOTP code or recovery code is (`mfa_required`, then the same request with `method` and `code`; a wrong code is `422 mfa-invalid-code`, throttled like the sign-in). The new sign-in keeps the absolute end of the one it replaces, which is revoked. Audited in both organisations (`auth.organisation.switched_out` / `auth.organisation.switched_in`, linked by the request id, neither naming the other organisation). Not available on an organisation\'s own hostname (`403`). ED-59.';
  const SWITCH_ERRORS = {
    403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required'], text: 'Not a signed-in person of the right kind (an API key, or the other client), a bad CSRF token, a limited session, or an organisation\'s own hostname.' },
    404: { codes: ['not-found'], text: 'No reachable login of this email in that organisation (none, disabled, never taken up, locked, organisation suspended or unknown).' },
    409: { codes: ['conflict'], text: 'That is the organisation this sign-in is already in.' },
    422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed body (`method` without `code` or the reverse), or the target login\'s code is wrong or was already used.' },
    429: THROTTLED,
  };
  addOp('/v1/auth/organisations', 'get', {
    tag: 'Auth', id: 'listMyOrganisations', summary: 'List my organisations', selfService: true, hasId: false,
    description: 'The organisations the caller\'s email can be signed in to (M4-TOPS-02): the current one, then those `POST /v1/auth/switch` (browser) or `POST /v1/auth/mobile/switch` (phone) can reach. Only the caller\'s own logins; one entry means there is nothing to switch to. On an organisation\'s own hostname only the current one is listed.',
    problems: { 403: { codes: ['forbidden', 'mfa-enrolment-required'], text: 'Needs a signed-in person (browser session or phone), not an API key, and a full session.' } },
    success: { 200: okResp(200, 'The organisations.', S('OrganisationList'), { replay: false }) },
  });
  addOp('/v1/auth/switch', 'post', {
    tag: 'Auth', id: 'switchOrganisation', summary: 'Switch organisation (browser)', selfService: true, idem: 'none', hasId: false,
    description: 'Opens a new browser session in another organisation of the caller\'s email and ends the current one (new cookie, new `csrf_token`). Browser sessions only; the mobile app uses `POST /v1/auth/mobile/switch`. ' + RULES + SECRET_NOTE,
    body: jsonBody(S('SwitchOrganisationRequest'), true, { tenant_slug: 'globex' }),
    problems: SWITCH_ERRORS,
    success: { 200: { description: 'Switched (with the new session cookie), or the target login\'s second factor is needed.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('SwitchOrganisationResponse') } } } },
  });
  addOp('/v1/auth/mobile/switch', 'post', {
    tag: 'Auth', id: 'mobileSwitchOrganisation', summary: 'Switch organisation (mobile app)', selfService: true, idem: 'none', hasId: false,
    description: 'The phone\'s sign-in moves to another organisation of the caller\'s email: a new access and refresh token for the same device and client, and every token of the current sign-in stops working. Needs the mobile access token. ' + RULES + SECRET_NOTE,
    body: jsonBody(S('SwitchOrganisationRequest'), true, { tenant_slug: 'globex' }),
    problems: SWITCH_ERRORS,
    success: { 200: okResp(200, 'Switched (with the new tokens), or the target login\'s second factor is needed.', S('MobileSwitchOrganisationResponse'), { replay: false }) },
  });
}
// [M4-TOPS-02] END

// [ED-98] BEGIN - Sign in with Google / Microsoft (OpenID Connect, authorization code flow with PKCE)
{
  const PROVIDER = en(['google', 'microsoft']);
  const PROVIDER_PARAM = { name: 'provider', in: 'path', required: true, description: '`google` or `microsoft`.', schema: PROVIDER };
  S_.FederatedProvider = obj({ id: PROVIDER, name: str({ examples: ['Google'] }) }, ['id', 'name']);
  S_.FederatedProviderList = obj({ data: arr(S('FederatedProvider')) }, ['data'], { description: 'The providers this server offers (configured with a client id and secret), in a fixed order; empty when none is.' });
  S_.FederatedStartRequest = obj({
    intent: en(['sign_in', 'sign_up'], { default: 'sign_in', description: 'The page the person is on. The same callback either way; `sign_up` only changes the answer for an email the provider did not verify (`403 federated-email-unverified` instead of `401 federated-not-linked`).' }),
    tenant_slug: str({ pattern: '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', description: 'Sign in to this organisation only (like `tenant_slug` of `POST /v1/auth/login`; an organisation\'s own hostname does the same).' }),
  }, [], { additionalProperties: false });
  S_.FederatedStartResponse = obj({
    provider: PROVIDER,
    authorization_url: str({ format: 'uri', description: 'Send the browser here (a full-page navigation). It carries the client id, `redirect_uri` (`<web>/auth/callback/<provider>/`), `scope=openid email profile`, `state`, `nonce` and the PKCE `code_challenge` (S256).' }),
  }, ['provider', 'authorization_url']);
  S_.FederatedCallbackRequest = obj({
    provider: PROVIDER,
    code: str({ minLength: 1, maxLength: 4096, description: '`code` of the redirect from the provider.' }),
    state: str({ minLength: 16, maxLength: 200, description: '`state` of the redirect from the provider (checked against the flow cookie).' }),
  }, ['provider', 'code', 'state'], { additionalProperties: false });
  S_.FederatedContinueRequest = obj({
    ticket: str({ minLength: 16, maxLength: 4000, description: '`federated.ticket` of the `tenant_selection_required` answer.' }),
    tenant_slug: str({ pattern: '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', description: 'One of the answer\'s `tenants`.' }),
  }, ['ticket', 'tenant_slug'], { additionalProperties: false });
  S_.FederatedLinkRequest = obj({
    code: str({ minLength: 1, maxLength: 4096 }),
    state: str({ minLength: 16, maxLength: 200 }),
  }, ['code', 'state'], { additionalProperties: false });
  S_.FederatedIdentity = obj({
    provider: PROVIDER,
    email: nstr({ description: 'The email the provider gave when the link was made.' }),
    linked_via: en(['account', 'verified_email', 'signup'], { description: '`account`: linked here; `verified_email`: the first sign-in with an email the provider verified; `signup`: the account was signed up with the provider.' }),
    linked_at: dt(),
  }, ['provider', 'email', 'linked_via', 'linked_at']);
  S_.FederatedIdentityList = obj({
    data: arr(S('FederatedIdentity')),
    providers: arr(S('FederatedProvider'), { description: 'The providers this server offers (the ones that can be linked).' }),
  }, ['data', 'providers']);
  const FLOW = 'The flow (ED-98): the authorization code flow with PKCE (S256), a random `state` and `nonce`; they and the PKCE verifier are sealed (encrypted with the server\'s key) in the `__Host-at_oidc` cookie (HttpOnly, SameSite=Lax, 10 minutes), which binds the sign-in to this browser. The provider\'s code is exchanged on the server with the client secret; the ID token is checked on the server (the provider\'s published keys, issuer, audience, expiry, nonce; RS256 only) and no provider token is kept.';
  const RULES = '**Which account** (ED-98): the login the provider account (Google `sub`; Microsoft `tid` + `oid`) is linked to; else, only when the provider VERIFIED the email (Google `email_verified`; Microsoft `xms_edov`, never Microsoft\'s `email` alone), the login of that email, which is linked now (`auth.federated_identity.linked`, `linked_via: verified_email`). Several organisations: `tenant_selection_required` with `federated.ticket` (`POST /v1/auth/federated/continue`). No account and a verified email: `signup_details_required` (when sign-up is open and no organisation was named). **The sign-in is the password sign-in\'s**: a suspended organisation is `403 tenant-inactive`; a login with two-step verification answers `mfa_required` (then `POST /v1/auth/mfa/verify`: the provider\'s own multi-factor never replaces ours); an organisation that requires it without an enrolment gives a limited session; the session cookie, the device cookie and the "New sign-in" email (ED-93) as for a password; audited `auth.federated_signin`. Failures (state, code, token) are counted per address like failed sign-ins (`429`) and written to the security log.';
  const FED_429 = { codes: ['too-many-requests'], text: 'Too many sign-ins started, or too many failed ones, from this address. See `Retry-After`.' };
  const SIGNED_IN_OR_NEXT = { 200: { description: 'Signed in (with the session cookie), or the next step (`mfa_required`, `tenant_selection_required`, `signup_details_required`).', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('LoginResponse') } } } };

  addOp('/v1/auth/federated/providers', 'get', {
    tag: 'Auth', id: 'listFederatedProviders', summary: 'Sign-in providers offered (Google, Microsoft)', anon: true, noAuthError: true, hasId: false,
    description: 'Public (ED-98). The sign-in providers this server offers: a provider is offered once its client id and secret are configured (`GOOGLE_OIDC_*`, `MICROSOFT_OIDC_*`). The sign-in and sign-up pages show a button for each.',
    success: { 200: okResp(200, 'The providers.', S('FederatedProviderList'), { replay: false }) },
  });
  addOp('/v1/auth/federated/{provider}/start', 'post', {
    tag: 'Auth', id: 'startFederatedSignIn', summary: 'Start a sign-in with Google or Microsoft', anon: true, mutate: true, idem: 'none', conflict: false, params: [PROVIDER_PARAM],
    description: 'Public (ED-98). Sets the flow cookie and answers the provider\'s URL; the web app sends the browser there. The provider sends the person back to `<web>/auth/callback/<provider>/`, which calls `POST /v1/auth/federated/callback`. ' + FLOW,
    body: jsonBody(S('FederatedStartRequest'), false, { intent: 'sign_in' }),
    problems: { 403: { codes: ['forbidden'], text: 'The hostname names another organisation than `tenant_slug`.' }, 404: { codes: ['not-found'], text: 'The provider is not offered on this server.' }, 422: { codes: ['validation'], text: 'A malformed body.' }, 429: FED_429 },
    success: { 200: { description: 'Go to `authorization_url` (the flow cookie is set).', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('FederatedStartResponse') } } } },
  });
  addOp('/v1/auth/federated/callback', 'post', {
    tag: 'Auth', id: 'completeFederatedSignIn', summary: 'Finish a sign-in with Google or Microsoft', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-98). The web app\'s callback page sends the `code` and `state` the provider gave it; the flow cookie must come with them and is used up (cleared) whatever the outcome. ' + RULES,
    body: jsonBody(S('FederatedCallbackRequest'), true, { provider: 'google', code: 'code-from-the-provider', state: 'state-from-the-provider-0000000000000000000' }),
    problems: {
      400: { codes: ['federated-state-invalid', 'bad-request'], text: 'Not a sign-in this browser started (no flow cookie, another state or provider), or it expired.' },
      401: { codes: ['federated-token-invalid', 'federated-not-linked'], text: 'The code or ID token did not verify, or no account is linked and the email cannot link one.' },
      403: { codes: ['tenant-inactive', 'federated-email-unverified'], text: 'The organisation is suspended or being deleted, or (sign-up page) the provider did not verify the email.' },
      404: { codes: ['not-found'], text: 'The provider is not offered on this server.' },
      422: { codes: ['validation'], text: 'A malformed body.' },
      429: FED_429,
      502: { codes: ['federated-provider-error'], text: 'The provider could not be reached.' },
    },
    success: SIGNED_IN_OR_NEXT,
  });
  addOp('/v1/auth/federated/continue', 'post', {
    tag: 'Auth', id: 'continueFederatedSignIn', summary: 'Choose the organisation of a sign-in with Google or Microsoft', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-98). After `tenant_selection_required`: the ticket (10 minutes) and the organisation chosen. The same rules as the callback, for that organisation only.',
    body: jsonBody(S('FederatedContinueRequest'), true, { ticket: 'fx.sealed-ticket-example-only', tenant_slug: 'acme' }),
    problems: {
      400: { codes: ['federated-state-invalid', 'bad-request'], text: 'The ticket expired or is not ours.' },
      401: { codes: ['federated-not-linked'], text: 'No account of this provider account in that organisation.' },
      403: { codes: ['tenant-inactive', 'forbidden'], text: 'The organisation is suspended, or another than the one the sign-in was started for.' },
      422: { codes: ['validation'], text: 'A malformed body.' },
      429: FED_429,
    },
    success: SIGNED_IN_OR_NEXT,
  });
  addOp('/v1/auth/federated-identities', 'get', {
    tag: 'Auth', id: 'listMyFederatedIdentities', summary: 'My linked Google and Microsoft accounts', selfService: true, hasId: false,
    description: 'Account > Security (ED-98): the provider accounts linked to the caller\'s login in this organisation, and the providers this server offers.',
    problems: { 403: { codes: ['forbidden', 'mfa-enrolment-required'], text: 'Needs a signed-in person (browser session or phone), not an API key, and a full session.' } },
    success: { 200: okResp(200, 'The linked accounts.', S('FederatedIdentityList'), { replay: false }) },
  });
  addOp('/v1/auth/federated-identities/{provider}/start', 'post', {
    tag: 'Auth', id: 'startFederatedLink', summary: 'Start linking Google or Microsoft to my account', selfService: true, idem: 'none', conflict: false, params: [PROVIDER_PARAM],
    description: 'Account > Security (ED-98). The current password (or a current authenticator code) first: a session alone must not add a way into the account. Then like `POST /v1/auth/federated/{provider}/start`, bound to this browser session; the provider sends the person back to the same callback page, which calls `POST /v1/auth/federated-identities/{provider}`. Browser sessions only.' + SECRET_NOTE,
    body: jsonBody(S('ReauthRequest')),
    problems: { 403: { codes: ['reauth-failed', 'forbidden', 'csrf-invalid', 'mfa-enrolment-required'], text: 'The password or code is wrong, or not a browser session with a valid CSRF token.' }, 404: { codes: ['not-found'], text: 'The provider is not offered on this server.' }, 422: { codes: ['validation'], text: 'Neither `password` nor `totp_code` was sent.' }, 429: THROTTLED },
    success: { 200: { description: 'Go to `authorization_url` (the flow cookie is set).', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('FederatedStartResponse') } } } },
  });
  addOp('/v1/auth/federated-identities/{provider}', 'post', {
    tag: 'Auth', id: 'linkFederatedIdentity', summary: 'Link Google or Microsoft to my account', selfService: true, idem: 'none', params: [PROVIDER_PARAM],
    description: 'Account > Security (ED-98): the callback of a link started by `POST /v1/auth/federated-identities/{provider}/start` in this same browser session. The provider account is linked to the caller\'s login (`auth.federated_identity.linked`, `linked_via: account`); from then on it signs in to it, whatever its email. Linking the same account again changes nothing.' + SECRET_NOTE,
    body: jsonBody(S('FederatedLinkRequest'), true, { code: 'code-from-the-provider', state: 'state-from-the-provider-0000000000000000000' }),
    problems: {
      400: { codes: ['federated-state-invalid', 'bad-request'], text: 'Not a link this browser session started, or it expired.' },
      401: { codes: ['federated-token-invalid'], text: 'The code or ID token did not verify.' },
      403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required'], text: 'Not a browser session with a valid CSRF token.' },
      404: { codes: ['not-found'], text: 'The provider is not offered on this server.' },
      409: { codes: ['federated-already-linked'], text: 'This provider account is linked to another login of the organisation, or another account of the provider is linked to yours.' },
      422: { codes: ['validation'], text: 'A malformed body.' },
      429: FED_429,
      502: { codes: ['federated-provider-error'], text: 'The provider could not be reached.' },
    },
    success: { 200: okResp(200, 'Linked: the linked accounts.', S('FederatedIdentityList'), { replay: false }) },
  });
  addOp('/v1/auth/federated-identities/{provider}', 'delete', {
    tag: 'Auth', id: 'unlinkFederatedIdentity', summary: 'Unlink Google or Microsoft from my account', selfService: true, params: [PROVIDER_PARAM],
    description: 'Account > Security (ED-98): the provider account no longer signs in to the caller\'s login (`auth.federated_identity.unlinked`). Allowed while another way to sign in remains: every login keeps its password, so it always does, except for a login whose email an administrator changed (no password until it is set again: `409`).',
    problems: { 403: SELF_403, 404: { codes: ['not-found'], text: 'Not linked.' }, 409: { codes: ['conflict'], text: 'It is the only way left to sign in: set a password first.' } },
    success: { 204: okResp(204, 'Unlinked.') },
  });
}
// [ED-98] END

// [ED-105] BEGIN - Sign in with Google / Microsoft in the phone app (the system browser window, then our hand-off)
{
  const PROVIDER = en(['google', 'microsoft']);
  const PROVIDER_PARAM = { name: 'provider', in: 'path', required: true, description: '`google` or `microsoft`.', schema: PROVIDER };
  const MOBILE_FIELDS = Object.fromEntries(Object.entries(S_.MobileAuthorizeRequest.properties).filter(([k]) => !['email', 'password'].includes(k)));
  S_.MobileFederatedStartRequest = obj(MOBILE_FIELDS, ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'device'], { additionalProperties: false, description: 'The phone\'s authorization request of `POST /v1/auth/mobile/authorize` without the email and the password: the provider is the first factor.' });
  S_.MobileFederatedStartResponse = obj({
    provider: PROVIDER,
    authorization_url: str({ format: 'uri', description: 'Open it in the system\'s browser window for sign-ins (iOS: ASWebAuthenticationSession; Android: Custom Tabs), never in a web view inside the app. The provider sends the person back to the web app\'s callback page (`<web>/auth/callback/<provider>/`, the same address as for the website), which hands `code` and `state` to `assettracker://auth/federated`.' }),
    flow: str({ pattern: '^[A-Za-z0-9_-]{20,4000}$', description: 'The flow, sealed by the server (opaque): send it back unchanged to `POST /v1/auth/mobile/federated/callback`. It works once and holds the state, the nonce, the server\'s PKCE verifier for the provider and the phone\'s request.' }),
    expires_in: int({ description: 'Seconds the person has at the provider (600).' }),
  }, ['provider', 'authorization_url', 'flow', 'expires_in']);
  S_.MobileFederatedCallbackRequest = obj({
    flow: str({ pattern: '^[A-Za-z0-9_-]{20,4000}$', description: '`flow` of the start\'s answer.' }),
    code: str({ minLength: 1, maxLength: 4096, description: '`code` the provider gave (from `assettracker://auth/federated?code=..&state=..`).' }),
    state: str({ minLength: 16, maxLength: 200, description: '`state` the provider gave; it must be the flow\'s (it starts with `m.`).' }),
  }, ['flow', 'code', 'state'], { additionalProperties: false });
  const MOBILE_FLOW = 'The phone\'s flow (ED-105, RFC 8252 "OAuth 2.0 for Native Apps"): the app opens `authorization_url` in the system\'s browser window; the provider sends the person to the web app\'s callback page with the same registration as the website; that page sees the `m.` at the start of `state` and hands `code` and `state` to the app (`assettracker://auth/federated`) without calling the API. The client secret, the provider\'s PKCE verifier and every provider token stay on the server; the app holds only its own PKCE verifier for our one-time code. No cookie is set.';
  const RULES = 'The same checks as `POST /v1/auth/federated/callback` (ED-98): the state in constant time, the provider, 10 minutes, the code exchange with the client secret and the flow\'s PKCE verifier, the ID token, the linking rules (a linked account; else an email the provider verified links the login of that email). The flow works **once**: a second callback with it is `400 federated-state-invalid`. **The answers are those of `POST /v1/auth/mobile/authorize`:** `authorization_code` (redeem it at `POST /v1/auth/mobile/token` with the app\'s verifier), `mfa_required` (then `POST /v1/auth/mobile/authorize/mfa`; the provider\'s own multi-factor never replaces ours), or `tenant_selection_required` with `federated.ticket` (then `POST /v1/auth/mobile/federated/continue`). No sign-up on the phone: a verified email with no account is `401 federated-not-linked` (sign up on the website). Audited `auth.federated_signin` with `client: mobile`. Failures count per address like failed sign-ins (`429`) and are written to the security log.';
  const FED_429 = { codes: ['too-many-requests'], text: 'Too many sign-ins started, or too many failed ones, from this address. See `Retry-After`.' };
  const noCookie = { description: 'The result of the step.', headers: { 'X-Request-Id': H('RequestId') } };

  addOp('/v1/auth/mobile/federated/{provider}/start', 'post', {
    tag: 'Auth', id: 'mobileStartFederatedSignIn', summary: 'Mobile sign-in: start with Google or Microsoft', anon: true, mutate: true, idem: 'none', conflict: false, params: [PROVIDER_PARAM],
    description: 'Public (ED-105). The phone\'s request (client, redirect URI, the app\'s PKCE challenge, device; optionally `tenant_slug`) is checked like `POST /v1/auth/mobile/authorize` (`400 invalid-client` first) and sealed with a new state, nonce and PKCE verifier into `flow`. Starting is limited per address like the website\'s. ' + MOBILE_FLOW,
    body: jsonBody(S('MobileFederatedStartRequest')),
    problems: { 400: { codes: ['invalid-client', 'bad-request'], text: 'Unknown client or redirect URI, or a provider the product does not know.' }, 403: { codes: ['forbidden'], text: 'The hostname names another organisation than `tenant_slug`.' }, 404: { codes: ['not-found'], text: 'The provider is not offered on this server.' }, 422: { codes: ['validation'], text: 'A field is missing or malformed, including a missing PKCE challenge or a method other than `S256`.' }, 429: FED_429 },
    success: { 200: { ...noCookie, description: 'Open `authorization_url`; keep `flow`.', content: { 'application/json': { schema: S('MobileFederatedStartResponse') } } } },
  });
  addOp('/v1/auth/mobile/federated/callback', 'post', {
    tag: 'Auth', id: 'mobileCompleteFederatedSignIn', summary: 'Mobile sign-in: finish with Google or Microsoft', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-105). The app sends the sealed `flow` with the `code` and `state` it got back. ' + RULES,
    body: jsonBody(S('MobileFederatedCallbackRequest'), true, { flow: 'sealed-flow-example-only-000000000000', code: 'code-from-the-provider', state: 'm.state-from-the-provider-00000000000000000' }),
    problems: {
      400: { codes: ['federated-state-invalid', 'bad-request'], text: 'Not a flow of ours, another state, already used, or expired.' },
      401: { codes: ['federated-token-invalid', 'federated-not-linked'], text: 'The code or ID token did not verify, or no account is linked and the email cannot link one.' },
      403: { codes: ['tenant-inactive'], text: 'The organisation is suspended or being deleted.' },
      404: { codes: ['not-found'], text: 'The provider of the flow is no longer offered on this server.' },
      422: { codes: ['validation'], text: 'A malformed body.' },
      429: FED_429,
      502: { codes: ['federated-provider-error'], text: 'The provider could not be reached.' },
    },
    success: { 200: { ...noCookie, content: { 'application/json': { schema: S('MobileAuthorizeResponse') } } } },
  });
  addOp('/v1/auth/mobile/federated/continue', 'post', {
    tag: 'Auth', id: 'mobileContinueFederatedSignIn', summary: 'Mobile sign-in: choose the organisation of a Google or Microsoft sign-in', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-105). After `tenant_selection_required` from `POST /v1/auth/mobile/federated/callback`: the ticket (10 minutes) and the organisation chosen. The same rules as the callback, for that organisation only, with the phone\'s request the ticket carries. A website\'s ticket is refused here, and a phone\'s ticket by `POST /v1/auth/federated/continue` (`400 federated-state-invalid`).',
    body: jsonBody(S('FederatedContinueRequest'), true, { ticket: 'fx.sealed-ticket-example-only', tenant_slug: 'acme' }),
    problems: {
      400: { codes: ['federated-state-invalid', 'bad-request'], text: 'The ticket expired, is not ours, or is not a phone\'s.' },
      401: { codes: ['federated-not-linked'], text: 'No account of this provider account in that organisation.' },
      403: { codes: ['tenant-inactive', 'forbidden'], text: 'The organisation is suspended, or another than the one the sign-in was started for.' },
      422: { codes: ['validation'], text: 'A malformed body.' },
      429: FED_429,
    },
    success: { 200: { ...noCookie, content: { 'application/json': { schema: S('MobileAuthorizeResponse') } } } },
  });
}
// [ED-105] END

// [M4-TOPS-03] BEGIN - first-run onboarding of an organisation (ED-60)
{
  const STEP_KEYS = ['details', 'currency', 'team', 'import', 'labels'];
  const GUIDE_STATUS = ['open', 'completed', 'dismissed', 'not_offered'];
  S_.OrganisationSettings = obj({
    name: str({ minLength: 1, maxLength: 200, description: 'Shown in the app, in mails and on printed labels.' }),
    base_currency: str({ pattern: '^[A-Z]{3}$', examples: ['USD'], description: 'ISO 4217 code: what new costs and imports default to. Amounts already recorded keep their own currency and are never converted.' }),
    time_zone: str({ maxLength: 64, examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] The organisation\'s IANA time zone: its day ("today", overdue, due today, expiry and warranty alerts, the days, weeks and months of reports and date filters, the dates of exports) and the hour of its daily mails (about 08:00 there). Organisations from before 0.6.9 start on `Asia/Kolkata`; a new one takes the creating browser\'s zone.' }),
  }, ['name', 'base_currency', 'time_zone']);
  S_.OrganisationSettingsUpdate = obj({
    name: str({ minLength: 1, maxLength: 200, description: 'Trimmed.' }),
    base_currency: str({ pattern: '^[A-Z]{3}$', description: 'An ISO 4217 code the server knows (`422` otherwise).' }),
    time_zone: str({ maxLength: 64, examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] Optional: left out, the zone is unchanged (a client written before 0.6.9 keeps working). ' + 'An IANA name of the shared list (`@assettracker/schemas` `TIME_ZONES`); an older name (`Asia/Calcutta`) or another letter case is stored under the current name; anything else is `422` at `/time_zone`. Stored times are never changed: only how they are read as days.' }),
  }, ['name', 'base_currency'], { additionalProperties: false });
  S_.OnboardingStep = obj({
    key: en(STEP_KEYS, { description: '`details` organisation name, `currency`, `team` invite teammates, `import` spreadsheet import, `labels` print the first labels. Always all five, in this order.' }),
    state: en(['pending', 'done', 'skipped']),
    at: ndt({ description: 'When the step was marked done or skipped; null while pending.' }),
  }, ['key', 'state', 'at']);
  S_.OnboardingActivation = obj({
    first_asset_at: ndt({ description: 'The organisation\'s first asset (any path: form, import, phone).' }),
    hundred_assets_at: ndt({ description: 'When the organisation reached 100 assets that are not archived.' }),
    first_label_printed_at: ndt({ description: 'The first label sheet rendered (a label batch became `ready`).' }),
  }, ['first_asset_at', 'hundred_assets_at', 'first_label_printed_at'], { description: 'Activation events of the beta metrics (plan decision 20), each recorded once. An organisation created before 0.4.0 records them from its next asset or label sheet on.' });
  S_.Onboarding = obj({
    status: en(GUIDE_STATUS, { description: '`open`: offered (the dashboard shows the set-up card); `completed`: every step done or skipped; `dismissed`: hidden by an administrator; `not_offered`: the organisation never had the guide (created before 0.4.0, or the demo data). `POST /v1/onboarding/start` opens it from any status.' }),
    started_at: ndt({ description: 'The first time the guide was opened or a step was marked.' }),
    completed_at: ndt({ description: 'The first time every step was done or skipped.' }),
    dismissed_at: ndt({ description: 'The first time the guide was hidden.' }),
    steps: arr(S('OnboardingStep'), { minItems: 5, maxItems: 5 }),
    activation: S('OnboardingActivation'),
  }, ['status', 'started_at', 'completed_at', 'dismissed_at', 'steps', 'activation']);
  S_.OnboardingStepUpdate = obj({
    state: en(['done', 'skipped', 'pending'], { description: '`pending` puts the step back on the list (a completed guide opens again).' }),
  }, ['state'], { additionalProperties: false });

  addOp('/v1/settings/organisation', 'get', {
    tag: 'Organisation', id: 'getOrganisationSettings', summary: 'Get the organisation\'s name, currency and time zone', perm: 'organisation:manage', hasId: false,
    description: 'The name, the base currency and (since 0.6.9, ED-84) the time zone, with the ETag of the organisation (every signed-in person also sees all three in `GET /v1/auth/me`). Held only through an organisation-wide role assignment (a location-scoped administrator does not have it).',
    success: { 200: okResp(200, 'The organisation settings.', S('OrganisationSettings'), { etag: true, replay: false }) },
  });
  addOp('/v1/settings/organisation', 'put', {
    tag: 'Organisation', id: 'putOrganisationSettings', summary: 'Change the organisation\'s name, currency and time zone', perm: 'organisation:manage', ifMatch: true, conflict: false, hasId: false,
    description: 'Replaces the name and the currency, and the time zone when it is sent (ED-84, 0.6.9: left out = unchanged; a new zone moves the organisation\'s day and the hour of its daily mails at once). `If-Match` is the ETag of `GET` (the organisation\'s version; the custody and file settings share it). A new currency changes what new costs and imports default to; amounts already recorded are never converted. Audited (`tenant.updated`) with an outbox event. Used by the set-up guide\'s first two steps and Settings > Organisation.',
    body: jsonBody(S('OrganisationSettingsUpdate'), true, { name: 'Acme Schools', base_currency: 'INR', time_zone: 'Asia/Kolkata' }),
    success: { 200: okResp(200, 'The new settings.', S('OrganisationSettings'), { etag: true }) },
  });
  addOp('/v1/onboarding', 'get', {
    tag: 'Organisation', id: 'getOnboarding', summary: 'The set-up guide and the activation events', perm: 'organisation:manage', hasId: false,
    description: 'The first-run set-up guide of the organisation (shared by its administrators) and its activation events. A new organisation (operator console, `cli tenant:create`) starts with the guide `open`; the web shows it to people who hold `organisation:manage`.',
    success: { 200: okResp(200, 'The guide.', S('Onboarding'), { replay: false }) },
  });
  addOp('/v1/onboarding/start', 'post', {
    tag: 'Organisation', id: 'startOnboarding', summary: 'Open the set-up guide', perm: 'organisation:manage', hasId: false, conflict: false,
    description: 'Status `open` from any status (Settings > Set-up guide opens a dismissed or completed guide again); the first opening is recorded as `started_at`. Idempotent; steps keep their state.',
    success: { 200: okResp(200, 'The guide.', S('Onboarding')) },
  });
  addOp('/v1/onboarding/dismiss', 'post', {
    tag: 'Organisation', id: 'dismissOnboarding', summary: 'Hide the set-up guide', perm: 'organisation:manage', hasId: false, conflict: false,
    description: 'An `open` guide becomes `dismissed` (the dashboard card goes away; the first time is recorded as `dismissed_at`). Any other status is left as it is. Idempotent.',
    success: { 200: okResp(200, 'The guide.', S('Onboarding')) },
  });
  addOp('/v1/onboarding/steps/{step}', 'put', {
    tag: 'Organisation', id: 'setOnboardingStep', summary: 'Mark a set-up step done, skipped or pending', perm: 'organisation:manage', conflict: false,
    params: [{ name: 'step', in: 'path', required: true, description: 'The step.', schema: en(STEP_KEYS) }],
    description: 'Every step can be skipped. When no step is left the guide is `completed` (the first time is kept as `completed_at`); `pending` puts a step back and opens a completed guide again. Setting the state a step already has changes nothing. An unknown step is `404`. Audited (`onboarding.step_updated`).',
    body: jsonBody(S('OnboardingStepUpdate'), true, { state: 'skipped' }),
    success: { 200: okResp(200, 'The guide.', S('Onboarding')) },
  });
}
// [M4-TOPS-03] END

// [M4-SHA-02] BEGIN - full data export of an organisation (ED-63)
{
  const STATUS = ['queued', 'running', 'succeeded', 'failed', 'expired'];
  S_.DataExport = obj({
    id: uuid(),
    status: en(STATUS, { description: '`queued` and `running` while the worker builds the archive; `succeeded` when it can be downloaded; `failed` with `error`; `expired` once the archive was deleted (after the retention, 7 days by default).' }),
    phase: nstr({ description: 'While queued or running: what the worker is writing (`data/assets.csv`, `files`...). Null otherwise.' }),
    progress: { type: 'integer', minimum: 0, maximum: 100, description: 'Rough share of the work done; 100 once succeeded.' },
    counts: { type: 'object', additionalProperties: { type: 'integer', minimum: 0 }, description: 'Rows of every entity in the archive (`assets`, `people`, `audit_log`...) and `files`, the number of original files included. Empty until succeeded.' },
    file_count: { type: ['integer', 'null'], minimum: 0, description: 'Original files and pictures in the archive.' },
    size_bytes: { type: ['integer', 'null'], minimum: 0 },
    filename: nstr({ description: '`data-export-YYYY-MM-DD.zip`.' }),
    error: nstr({ description: 'Why a failed export failed (a sentence without internals).' }),
    requested_by: uuid(),
    requested_by_name: nstr({ description: 'Display name of the administrator who asked for it.' }),
    created_at: dt(),
    started_at: ndt(),
    completed_at: ndt(),
    expires_at: ndt({ description: 'The archive is deleted at this time.' }),
  }, ['id', 'status', 'phase', 'progress', 'counts', 'file_count', 'size_bytes', 'filename', 'error', 'requested_by', 'requested_by_name', 'created_at', 'started_at', 'completed_at', 'expires_at']);
  S_.DataExportList = obj({ data: arr(S('DataExport')), page: S('PageInfo') }, ['data', 'page']);
  S_.DataExportDownload = obj({
    url: str({ format: 'uri', description: 'Signed link to the zip archive, valid until `expires_at` (a couple of minutes: start the download at once).' }),
    expires_at: dt(),
    filename: nstr(),
    size_bytes: { type: ['integer', 'null'], minimum: 0 },
  }, ['url', 'expires_at', 'filename', 'size_bytes']);
  const ARCHIVE = 'The archive is a zip file: `README.md` (what every file is), `manifest.json` (format and schema versions, app version, created at, row counts and columns), `data/<entity>.csv` (every exported table with all of its columns: assets with custom fields, categories, manufacturers, models, status labels, vendors, locations, departments, people, users without any secret, roles and role assignments, custody and loans, loaner pools, repairs, accessories, consumables, stock movements, stocktakes and their items, saved views, attachments, the audit log of the last 365 days, notification rules and preferences, organisation settings...), `data.json` (the same rows as one JSON document), `import/{locations,departments,people,assets}.csv` (the layout of the import wizard, for a round trip into a new organisation) and `files/<attachment id>/<filename>` (the original of every clean file and picture). Passwords, MFA secrets, sessions, tokens and recovery codes are never exported.';
  addOp('/v1/data-exports', 'post', {
    tag: 'Organisation', id: 'createDataExport', summary: 'Export all of the organisation\'s data', perm: 'organisation:manage', hasId: false,
    description: [
      'Queues a background job that writes everything the organisation holds into one zip archive and stores it for `DATA_EXPORT_RETENTION_DAYS` (default 7). Poll `GET /v1/data-exports/{id}` until `status=succeeded`, then ask for a link with `POST /v1/data-exports/{id}/download`. The requester gets a notification and an email (`data_export.ready`, or `data_export.failed`).',
      ARCHIVE,
      'For data portability and data-protection access requests (India DPDP Act). Only an organisation-wide administrator (`organisation:manage`; a location-scoped administrator never has it) with a signed-in session or a phone sign-in; an API key gets `403`. One export at a time per organisation (`409` while one is queued or running). Audited (`export.requested`, sensitive read). No request body (an empty object is accepted).',
    ].join('\n\n'),
    problems: {
      403: { codes: ['forbidden', 'csrf-invalid'], text: 'Missing `organisation:manage` (also a location-scoped administrator), or an API key.' },
      409: { codes: ['conflict'], text: 'An export of the organisation is already queued or running.' },
    },
    success: { 202: { description: 'Export queued.', headers: { 'X-Request-Id': H('RequestId'), Location: H('Location'), 'Retry-After': H('RetryAfter'), 'Idempotent-Replayed': H('IdempotentReplayed') }, content: { 'application/json': { schema: S('DataExport') } } } },
  });
  addOp('/v1/data-exports', 'get', {
    tag: 'Organisation', id: 'listDataExports', summary: 'The organisation\'s data exports', perm: 'organisation:manage', hasId: false,
    description: 'Every data export of the organisation (whoever asked for it), newest first: the history of Settings > Data export.',
    params: [P('Cursor'), P('Limit'), arrQ('status', en(STATUS), 'Filter by status.')],
    success: { 200: okResp(200, 'A page of data exports.', S('DataExportList'), { replay: false }) },
  });
  addOp('/v1/data-exports/{id}', 'get', {
    tag: 'Organisation', id: 'getDataExport', summary: 'Get a data export', perm: 'organisation:manage', params: [ID],
    description: 'Status, phase and progress of one data export; counts and size once it succeeded. Another organisation\'s export is `404`.',
    success: { 200: okResp(200, 'The data export.', S('DataExport'), { replay: false }) },
  });
  addOp('/v1/data-exports/{id}/download', 'post', {
    tag: 'Organisation', id: 'downloadDataExport', summary: 'A download link for a data export', perm: 'organisation:manage', params: [ID],
    description: 'Issues a short-lived signed link to the archive (`FILES_DOWNLOAD_URL_TTL_SECONDS`, 2 minutes by default) of a succeeded export that has not expired; every link is audited (`export.downloaded`, sensitive read). `409` when the export is not finished, failed or its archive was already deleted.',
    problems: { 409: { codes: ['conflict'], text: 'No archive to download (not finished, failed, or deleted after the retention).' } },
    success: { 200: okResp(200, 'The link.', S('DataExportDownload')) },
  });
}
// [M4-SHA-02] END

// [OPS] BEGIN - operator console (M4-TOPS-01, ED-58)
{
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked (a tenant session or API key is never an operator credential).' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation, or the operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const orgStatus = en(['active', 'suspended', 'pending_deletion'], { description: '`suspended`: every request and job of the organisation is refused, its data kept.' });

  S_.OperatorLoginRequest = obj({
    email: str({ format: 'email', maxLength: 320 }),
    password: str({ minLength: 1, maxLength: 1024 }),
    code: str({ pattern: '^\\d{6}$', description: 'Current code of the operator\'s authenticator app (TOTP). Always required: an operator account has MFA from its creation.' }),
  }, ['email', 'password', 'code'], { additionalProperties: false });
  S_.Operator = obj({
    id: uuid(),
    email: str({ format: 'email' }),
    display_name: str(),
    last_login_at: ndt(),
  }, ['id', 'email', 'display_name', 'last_login_at']);
  S_.OperatorSession = obj({
    operator: S('Operator'),
    csrf_token: str({ description: 'Send as `X-CSRF-Token` on every operator mutation. Not the tenant CSRF token.' }),
    session: obj({ idle_expires_at: dt(), absolute_expires_at: dt() }, ['idle_expires_at', 'absolute_expires_at']),
  }, ['operator', 'csrf_token', 'session']);
  S_.OperatorPlan = obj({
    key: str({ examples: ['beta'] }),
    name: str({ examples: ['Beta'] }),
  }, ['key', 'name'], { description: 'Placeholder until billing (M6): every organisation of the Cloud beta is on `beta` with every module on.' });
  S_.OperatorOrganisation = obj({
    id: uuid('Organisation (tenant) id.'),
    name: str(),
    slug: str(),
    status: orgStatus,
    plan: S('OperatorPlan'),
    active_assets: int({ minimum: 0, description: 'Active assets as the plans count them (ED-77): not archived, not disposed, not in a Retired status. A count only.' }),
    users: int({ minimum: 0, description: 'Login accounts not archived (invited, active or disabled). A count only.' }),
    owner_email: nstr({ description: 'The first owner the organisation was created with (or its earliest administrator).' }),
    owner_status: { type: ['string', 'null'], enum: ['invited', 'active', 'disabled', null], description: '`invited`: the invitation has not been accepted yet (it can be resent).' },
    created_at: dt(),
    counted_at: dt({ description: 'When the counts were taken (they are refreshed when older than a minute).' }),
    activation: S('OnboardingActivation'),
    setup_guide: obj({
      status: { type: ['string', 'null'], enum: ['open', 'completed', 'dismissed', 'not_offered', null], description: 'The first-run set-up guide (M4-TOPS-03); null before the first count of 0.4.0.' },
      started_at: ndt(),
      completed_at: ndt(),
      dismissed_at: ndt(),
    }, ['status', 'started_at', 'completed_at', 'dismissed_at'], { description: 'Timestamps only, copied by the system with the counts (ED-60).' }),
  }, ['id', 'name', 'slug', 'status', 'plan', 'active_assets', 'users', 'owner_email', 'owner_status', 'created_at', 'counted_at', 'activation', 'setup_guide']);
  S_.OperatorOrganisationList = obj({ data: arr(S('OperatorOrganisation')), page: S('PageInfo') }, ['data', 'page']);
  S_.OperatorOrganisationCreate = obj({
    name: str({ minLength: 1, maxLength: 200 }),
    owner_email: str({ format: 'email', maxLength: 320, description: 'The first owner: invited by mail as the organisation\'s administrator.' }),
    owner_name: str({ minLength: 1, maxLength: 200, description: 'Shown in the invitation; the owner can change it when accepting. Default: the part of the email before `@`.' }),
    slug: str({ pattern: '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$', description: 'Default: derived from the name.' }),
    base_currency: str({ pattern: '^[A-Z]{3}$', default: 'USD' }),
    time_zone: str({ maxLength: 100, examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] The organisation\'s time zone: the console sends the operator\'s browser zone. Never refused: a zone of the list is stored under its current IANA name, anything else (or none) gives `Asia/Kolkata`. The owner changes it in Settings > Organisation.' }),
  }, ['name', 'owner_email'], { additionalProperties: false });
  S_.OperatorStatusChange = obj({
    reason: str({ maxLength: 500, description: 'Recorded in the operator audit log.' }),
  }, [], { additionalProperties: false });
  S_.OperatorAuditEvent = obj({
    id: uuid(),
    at: dt(),
    operator_id: nuuid(),
    operator_email: nstr({ description: 'The operator, or for a failed sign-in the email that was tried.' }),
    action: str({ examples: ['operator.organisation.suspend'], description: '`operator.login`, `operator.logout`, `operator.organisation.create`, `operator.organisation.resend_invitation`, `operator.organisation.suspend`, `operator.organisation.reactivate`; recorded by the retention CLI and the scheduler (M4-DB-02, ED-62, `operator_email` then names the CLI user or `scheduler`): `operator.organisation.purged`, `operator.person.erased`, `operator.retention.partitions_dropped`.' }),
    outcome: en(['succeeded', 'failed']),
    organisation_id: nuuid(),
    organisation_name: nstr(),
    ip: nstr(),
    detail: { type: 'object', additionalProperties: true },
  }, ['id', 'at', 'operator_id', 'operator_email', 'action', 'outcome', 'organisation_id', 'organisation_name', 'ip', 'detail']);
  S_.OperatorAuditEventList = obj({ data: arr(S('OperatorAuditEvent')), page: S('PageInfo') }, ['data', 'page']);

  addOp('/v1/operator/auth/login', 'post', {
    tag: 'Operator', id: 'operatorLogin', summary: 'Operator sign-in (password and authenticator code)', anon: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Signs an operator in and sets the `__Host-at_operator` cookie (short session: 15 minutes idle, 4 hours at most by default). Email, password and the current authenticator code in one request; any wrong value answers the same `401 invalid-credentials`. Throttled like the tenant sign-in (per email and per IP, `429`); every attempt, failed or not, is written to the operator audit log. Never creates or accepts a tenant session.',
    body: jsonBody(S('OperatorLoginRequest')),
    problems: { 401: { codes: ['invalid-credentials'], text: 'Wrong email, password or code (one answer for all, also for an unknown or disabled account).' }, 404: OP_404, 429: THROTTLED },
    success: { 200: { description: 'Signed in.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('OperatorSession') } } } },
  });
  addOp('/v1/operator/auth/logout', 'post', {
    tag: 'Operator', id: 'operatorLogout', summary: 'Operator sign-out', idem: 'none', conflict: false, hasId: false, extensions: OPERATOR,
    description: 'Ends the operator session and clears its cookie.',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404 },
    success: { 204: okResp(204, 'Signed out.', null, { replay: false }) },
  });
  addOp('/v1/operator/auth/me', 'get', {
    tag: 'Operator', id: 'getOperatorMe', summary: 'Current operator', hasId: false, extensions: OPERATOR,
    description: 'The signed-in operator, the session lifetime and the CSRF token. The console calls it first to decide between the sign-in screen and the console.',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The operator.', S('OperatorSession'), { replay: false }) },
  });
  addOp('/v1/operator/organisations', 'get', {
    tag: 'Operator', id: 'listOperatorOrganisations', summary: 'List organisations (aggregate counts only)', hasId: false, extensions: OPERATOR,
    description: 'Every organisation with its plan, status, active assets, users, first owner and creation date, newest first. Counts only: nothing of the organisation\'s data (assets, people, files, audit) is readable through the console. `q` filters by name, slug or the first owner\'s email (case-insensitive). **Filters** (0.6.7, founder 2026-12-11; lists comma-separated, the values of one filter OR-ed, the filters AND-ed): `status`, `plan` (the plan as set: a lapsed Pro is `pro`), `lapsed`, `payment`, `owner` (`pending`: the invitation is not accepted yet; `joined`), `setup_guide`, `support` (`granted`: an active organisation with support access in force, ED-82; `none`: the others), `created_from` / `created_to` (UTC days, both inclusive). The owner, the set-up guide and the counts are those of the last count (taken again when older than a minute for the rows shown). **Sort** by `created_at` (default `-created_at`), `name`, `active_assets` or `users`, `-` = descending, the id as the tiebreaker. Cursor-paginated (`limit` 1-200, default 50); `include_total=true` adds `page.total`. A bad value is `400` with the parameter in `errors[].pointer` (`query:<name>`); a cursor of another sort or filter is `400 invalid-cursor`.',
    params: [
      P('Q'), P('Cursor'), P('Limit'), P('IncludeTotal'),
      arrQ('status', orgStatus, 'Only these statuses.'),
      arrQ('plan', en(['free', 'starter', 'pro', 'enterprise']), 'Only these plans, as set (a lapsed Pro is `pro`).'),
      qp('lapsed', bool(), '`true`: only plans whose contract ended and whose grace passed (the Free limits apply); `false`: the others.'),
      arrQ('payment', en(['card', 'invoiced', 'none']), 'Only these ways of paying (`none`: nothing to pay).'),
      arrQ('owner', en(['pending', 'joined']), '`pending`: the first owner has not accepted the invitation yet; `joined`: the owner has (active or disabled since).'),
      arrQ('setup_guide', en(['not_offered', 'open', 'completed', 'dismissed']), 'The first-run set-up guide: `not_offered`, `open` (in progress), `completed` (finished), `dismissed`.'),
      qp('support', en(['granted', 'none']), '`granted`: an active organisation whose Administrator granted support access now in force (ED-82); `none`: the others.'),
      qp('created_from', date(), 'Created on or after this day (UTC).'),
      qp('created_to', date(), 'Created on or before this day (UTC); not before `created_from`.'),
      qp('sort', en(['created_at', '-created_at', 'name', '-name', 'active_assets', '-active_assets', 'users', '-users'], { default: '-created_at' }), 'One sort key, `-` = descending (the id is the tiebreaker).'),
    ],
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The organisations.', S('OperatorOrganisationList'), { replay: false }) },
  });
  addOp('/v1/operator/organisations', 'post', {
    tag: 'Operator', id: 'createOperatorOrganisation', summary: 'Create an organisation and invite its first owner', idem: 'none', hasId: false, extensions: OPERATOR,
    description: 'Runs the tenant bootstrap (`bootstrapTenant`, the same code as the CLI: organisation, default company, built-in roles, status labels, categories, label templates, the owner as an invited administrator) and mails the owner an invitation, in one transaction. A slug that already exists is `409` (the console never silently reuses an organisation). Audited.',
    body: jsonBody(S('OperatorOrganisationCreate'), true, { name: 'Acme Schools', owner_email: 'it-lead@acme-schools.example' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'An organisation with this slug already exists.' } },
    success: { 201: okResp(201, 'Created; the invitation mail is queued.', S('OperatorOrganisation'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/resend-invitation', 'post', {
    tag: 'Operator', id: 'resendOperatorOwnerInvitation', summary: 'Resend the first owner\'s invitation', params: [ID], idem: 'none', extensions: OPERATOR,
    description: 'A fresh single-use invitation link with a new expiry for the organisation\'s first owner; the previous link stops working. Only while the owner has not accepted. Audited (operator log and the organisation\'s own audit log, as the system).',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The owner has already accepted (or the organisation is not active, or has no owner to invite).' } },
    success: { 204: okResp(204, 'Invitation mail queued.', null, { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/suspend', 'post', {
    tag: 'Operator', id: 'suspendOperatorOrganisation', summary: 'Suspend an organisation', params: [ID], idem: 'none', extensions: OPERATOR,
    description: 'Every request of the organisation (browser sessions however they began, phone tokens and their refresh, API keys, sign-in) is refused with `403 tenant-inactive` (the credentials are kept; only sign-out still works) and its background jobs are skipped; nothing is deleted. Suspending a suspended organisation is `409`. Audited.',
    body: jsonBody(S('OperatorStatusChange'), false),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is not active.' } },
    success: { 200: okResp(200, 'The organisation, now suspended.', S('OperatorOrganisation'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/reactivate', 'post', {
    tag: 'Operator', id: 'reactivateOperatorOrganisation', summary: 'Reactivate a suspended organisation', params: [ID], idem: 'none', extensions: OPERATOR,
    description: 'Lifts a suspension: requests and jobs work again (sessions that have not expired meanwhile still work). Only from `suspended`. Audited.',
    body: jsonBody(S('OperatorStatusChange'), false),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is not suspended.' } },
    success: { 200: okResp(200, 'The organisation, active again.', S('OperatorOrganisation'), { replay: false }) },
  });
  addOp('/v1/operator/audit-events', 'get', {
    tag: 'Operator', id: 'listOperatorAuditEvents', summary: 'Operator audit log', hasId: false, extensions: OPERATOR,
    description: 'Every operator action and sign-in attempt (operator, action, organisation, time, IP), newest first, cursor-paginated. `organisation_id` narrows it to one organisation.',
    params: [P('Cursor'), P('Limit'), qp('organisation_id', uuid(), 'Only the events about this organisation.')],
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'A page of events.', S('OperatorAuditEventList'), { replay: false }) },
  });
}
// [OPS] END

// [ED-68 amendment 2026-12-07] BEGIN
// External bug report of 2026-12-04, security group, founder decisions: the sliding sign-in lockout per account and
// address (AT-009, no contract change but the words), no new company-scoped grants (AT-010), the `repetitive`
// password code (AT-015).
{
  const walk = (node, fn) => {
    if (Array.isArray(node)) return node.forEach((v, i) => { if (typeof v === 'string') node[i] = fn(v); else walk(v, fn); });
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) { if (typeof v === 'string') node[k] = fn(v); else walk(v, fn); }
    }
  };
  const rewrite = (text) => text
    .replaceAll('code `too-short`, `too-long` or `breached`', 'code `too-short`, `too-long`, `repetitive` or `breached`')
    .replaceAll('for passwords `too-short`, `too-long`, `breached`', 'for passwords `too-short`, `too-long`, `repetitive`, `breached`; for a role assignment `company-scope-not-supported`')
    .replaceAll('no composition rules, NFKC-normalised, rejected if found in the breached-password list', 'no composition rules, NFKC-normalised, rejected if found in the breached-password list or made of a short repeated pattern or a plain sequence (`Aa1!Aa1!Aa1!`, `abcabcabcabc`, `qwertyuiop12`)')
    .replaceAll('no composition rules, Unicode NFKC-normalised, and a breached-password check', 'no composition rules, Unicode NFKC-normalised, no short repeated pattern or plain sequence (AT-015), and a breached-password check');
  walk(doc.info, rewrite);
  walk(doc.paths, rewrite);
  walk(C.schemas, rewrite);
  S_.PasswordPolicy.properties.rejection_codes = arr(en(['too-short', 'too-long', 'repetitive', 'breached']), { description: 'Field codes returned in `errors[].code` at pointer `/password` on a 422. `repetitive`: the password is one short block repeated (at least three times) or a few plain runs (`abcd`, `4321`, a keyboard row such as `qwerty`); a passphrase is never affected.' });
  S_.RoleAssignment.properties.scope_type.description =
    '`tenant`: the whole organisation. `location`: the location named by `location_id` and everything below it (ED-26); the org-only permissions of the role (`user:*`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage`, `notification:manage`, `integration:manage`, `webhook:manage`, `license:manage`, `license:reveal`) do not apply. `company`: company scoping is not built yet, so a NEW company grant is refused with `422` (`company-scope-not-supported` at `/role_assignments/<n>/scope_type`, or `/scope_type` on `POST /v1/users/{id}/role-assignments`); a company grant a user already holds keeps working (enforced like `tenant`) and may be sent back unchanged in a `PATCH` (AT-010, ED-68).';
  const locked = doc['x-problem-codes']?.['account-locked'] ?? null;
  if (locked && typeof locked === 'object' && 'description' in locked) {
    locked.description = 'Too many failed sign-in or re-authentication attempts for this account: from this address (`LOGIN_MAX_FAILURES_PER_ACCOUNT`, 5) or from every address together (`LOGIN_MAX_FAILURES_PER_ACCOUNT_ALL_ADDRESSES`, 50) within a sliding `AUTH_THROTTLE_WINDOW_MINUTES` (15); the lock ends that long after the last failure, see Retry-After.';
  }
}
// [ED-68 amendment 2026-12-07] END

// [M5-RPT] BEGIN reports and dashboard (M5-RPT-01..04, ED-72): the standard reports and their export (CSV and XLSX
// through the export job), the dashboard widgets, straight-line depreciation (settings on models and assets, the
// book value computed on read).
{
  doc.tags.push({ name: 'Reports', description: 'Standard reports (M5-RPT, ED-72): pick a report, filter, sort, page and export it (CSV or XLSX through `POST /v1/exports`); the dashboard widgets; depreciation.' });
  const REPORT_KEYS = ['inventory', 'assets_by_location', 'assets_by_assignee', 'asset_aging', 'warranty_expiry', 'license_expiry', 'checkout_history', 'stocktake_variance', 'cost_summary', 'loaners_overdue', 'depreciation'];

  // ---- depreciation settings
  const months = { type: ['integer', 'null'], minimum: 0, maximum: 1200, description: '[M5-RPT-04, ED-72] The asset\'s own depreciation period in months; `null` = the model\'s `default_depreciation_months`. `0` = fully depreciated at once.' };
  const residual = { oneOf: [S('Money'), { type: 'null' }], description: '[M5-RPT-04, ED-72] What the asset is worth at the end of the period, in the purchase cost\'s currency and never above it (`422` at `/residual_value` otherwise). `null` = the model\'s `residual_percent` of the cost, else 0.' };
  for (const s of ['Asset', 'AssetCreate', 'AssetUpdate']) {
    S_[s].properties.depreciation_months = months;
    S_[s].properties.residual_value = residual;
  }
  const percent = { type: ['number', 'null'], minimum: 0, maximum: 100, multipleOf: 0.01, description: '[M5-RPT-04, ED-72] Residual value of the model\'s assets as a percentage of their purchase cost (two decimals); `null` = 0. An asset\'s own `residual_value` comes first.' };
  for (const s of ['AssetModel', 'AssetModelCreate', 'AssetModelUpdate']) S_[s].properties.residual_percent = percent;

  S_.AssetDepreciation = obj({
    asset_id: uuid(),
    purchase_cost: nref('Money'),
    purchase_date: ndate(),
    months: { type: ['integer', 'null'], minimum: 0, description: 'The period: the asset\'s own, else its model\'s; `null` = the asset does not depreciate.' },
    months_source: { type: ['string', 'null'], enum: ['asset', 'model', null] },
    residual_value: nref('Money'),
    elapsed_months: { type: ['integer', 'null'], minimum: 0, description: 'Whole months from the purchase date to today (UTC).' },
    current_value: { ...nref('Money'), description: 'Today\'s book value: `cost - round((cost - residual) x elapsed / months)`, the residual value once `elapsed >= months`. `null` without a period, a cost or a purchase date.' },
    depreciated: nref('Money'),
    fully_depreciated_on: ndate(),
    fully_depreciated: { type: ['boolean', 'null'] },
  }, ['asset_id', 'purchase_cost', 'purchase_date', 'months', 'months_source', 'residual_value', 'elapsed_months', 'current_value', 'depreciated', 'fully_depreciated_on', 'fully_depreciated']);
  addOp('/v1/assets/{id}/depreciation', 'get', {
    tag: 'Assets', id: 'getAssetDepreciation', summary: 'Today\'s book value of an asset (straight line)', perm: 'asset:read', params: [ID],
    description: 'Straight-line depreciation (M5-RPT-04, ED-72), computed on read, never stored: from the purchase cost on the purchase date down to the residual value over `months` whole months. Same tenant and location scope as `GET /v1/assets/{id}`.',
    success: { 200: okResp(200, 'The depreciation.', S('AssetDepreciation'), { replay: false }) },
  });

  // ---- the report catalogue and one report
  const money = S('Money');
  S_.ReportColumn = obj({
    key: str(),
    label: str(),
    type: en(['text', 'integer', 'number', 'money', 'date', 'datetime', 'boolean'], { description: '`money` values are `Money` objects in the row\'s own currency (the `currency` column); a report never adds amounts of different currencies.' }),
    sortable: bool(),
    default_visible: bool({ description: 'Shown until the user hides it; the others are offered by the column chooser.' }),
    labels: { type: ['object', 'null'], additionalProperties: str(), description: 'A text column that holds a code (`checkout`, `person`, `3_to_5`): the words of each code, for people. The rows keep the code (the filters take it); the web shows the words and the CSV and XLSX exports write them. `null` for every other column.' },
  }, ['key', 'label', 'type', 'sortable', 'default_visible', 'labels']);
  S_.ReportFilter = obj({
    key: str({ description: 'The query parameter (and the export filter name).' }),
    label: str(),
    type: en(['uuid', 'uuid_list', 'enum', 'enum_list', 'boolean', 'date', 'integer', 'text'], { description: '`*_list`: comma-separated values.' }),
    options: { type: ['array', 'null'], items: str() },
    default: { oneOf: [str(), { type: 'number' }, bool(), { type: 'null' }] },
    min: { type: ['integer', 'null'] },
    max: { type: ['integer', 'null'] },
    ref: { type: ['string', 'null'], enum: ['location', 'category', 'model', 'status', 'department', 'person', 'vendor', 'manufacturer', 'loaner_pool', 'stocktake', 'asset', null], description: 'What a uuid filter points at.' },
  }, ['key', 'label', 'type', 'options', 'default', 'min', 'max', 'ref']);
  S_.ReportDefinition = obj({
    key: en(REPORT_KEYS),
    name: str(),
    description: str(),
    requires: arr(str(), { description: 'The permissions the report needs: `report:read` and the read permissions of what it shows.' }),
    columns: arr(S('ReportColumn')),
    filters: arr(S('ReportFilter')),
    default_sort: str(),
    has_totals: bool({ description: 'The report returns per-currency `totals`.' }),
  }, ['key', 'name', 'description', 'requires', 'columns', 'filters', 'default_sort', 'has_totals']);
  S_.ReportCatalogue = obj({ data: arr(S('ReportDefinition')) }, ['data']);
  S_.ReportValue = { oneOf: [str(), { type: 'number' }, bool(), money, { type: 'null' }] };
  S_.ReportRow = obj({
    id: str({ description: 'Unique within the report.' }),
    ref_id: nuuid('The record the row is about (an asset, a licence, a location or a stocktake), for a link.'),
    values: { type: 'object', additionalProperties: S('ReportValue'), description: 'One member per column key.' },
  }, ['id', 'ref_id', 'values']);
  S_.ReportCurrencyTotal = obj({
    currency: nstr({ pattern: '^[A-Z]{3}$' }),
    values: { type: 'object', additionalProperties: { oneOf: [money, { type: 'integer' }, { type: 'null' }] } },
  }, ['currency', 'values']);
  S_.ReportResult = obj({
    report: en(REPORT_KEYS),
    as_of: dt(),
    data: arr(S('ReportRow')),
    page: S('PageInfo'),
    totals: { type: ['array', 'null'], items: S('ReportCurrencyTotal'), description: 'Per-currency totals of the WHOLE report (all pages), one entry per currency, on the first page only; `null` for a report without totals and on later pages. Amounts in different currencies are never added together.' },
  }, ['report', 'as_of', 'data', 'page', 'totals']);
  addOp('/v1/reports', 'get', {
    tag: 'Reports', id: 'listReports', summary: 'The reports the caller can run', perm: 'report:read', hasId: false,
    description: 'The standard reports (M5-RPT-01, ED-72) the caller may run, with their columns and filters. A report also needs the read permission of what it shows (`requires`): for example the licence expiry report needs `license:read`.',
    success: { 200: okResp(200, 'The catalogue.', S('ReportCatalogue'), { replay: false }) },
  });
  addOp('/v1/reports/{key}', 'get', {
    tag: 'Reports', id: 'runReport', summary: 'Run a report (one page)', perm: 'report:read',
    params: [
      { name: 'key', in: 'path', required: true, description: 'The report.', schema: en(REPORT_KEYS) },
      P('Cursor'), P('Limit'), P('IncludeTotal'),
      qp('sort', str({ maxLength: 200 }), 'Comma-separated sortable column keys, `-` prefix = descending; the report\'s `default_sort` otherwise. Empty values sort last in both directions.'),
      { name: 'filters', in: 'query', style: 'form', explode: true, description: 'The report\'s filters (`ReportDefinition.filters`) as query parameters, lists comma-separated. A name that is neither a filter of the report nor a paging parameter is refused (`400`, field code `unknown-filter`), so a misspelled filter never shows every row.', schema: { type: 'object', additionalProperties: str({ maxLength: 2000 }) } },
    ],
    description: [
      'One page of the report over what the caller may read: tenant isolation by row-level security, the location scope of `report:read` narrowed to the scope of each permission the report `requires` (a site-limited user\'s report covers their sites only). Rows are computed when asked (`as_of`).',
      'Money is never summed across currencies: each row has one `currency`, and `totals` has one entry per currency.',
    ].join('\n\n'),
    problems: { 403: { codes: ['forbidden'], text: 'Missing `report:read` or a permission the report requires.' } },
    success: { 200: okResp(200, 'A page of the report.', S('ReportResult'), { replay: false }) },
  });

  // ---- report exports through the export job
  S_.ExportCreate.properties.resource = en(['assets', 'people', 'locations', 'stocktake_items', 'report']);
  S_.ExportCreate.properties.format = en(['csv', 'xlsx'], { default: 'csv', description: '`xlsx`: one sheet with a bold, frozen header row; numbers as numbers, dates as dates, never a formula.' });
  S_.ExportCreate.properties.columns = arr(str({ maxLength: 60 }), { maxItems: 60, default: [], description: '[M5-RPT-02] Report exports only (`422` otherwise): the columns to write, in this order; empty = every column. A money column always comes with the `currency` column.' });
  S_.ExportCreate.properties.filters.description += ' For `report` (M5-RPT-02): `report` (required, a report key) and the report\'s own filters (`GET /v1/reports`); an unknown name is `422 unknown-filter`, a report the caller may not run is `403`.';
  S_.Export.properties.resource = en(['assets', 'people', 'locations', 'stocktake_items', 'report']);
  S_.Export.properties.format = en(['csv', 'xlsx']);
  S_.Export.properties.columns = arr(str(), { description: 'The report columns asked for (empty = every column; always empty for a list export).' });
  S_.Export.required.push('columns');
  S_.Export.properties.download_url.description = 'Short-lived link to the file (CSV or XLSX); only while `status=succeeded`. A new link is issued by every `GET /v1/exports/{id}` and each issue is audited as a sensitive read.';

  // ---- dashboard widgets
  const item = (props, required) => obj(props, required);
  S_.DashboardCounts = obj({
    as_of: dt(),
    total: int({ minimum: 0 }),
    by_status: arr(item({ status_id: uuid(), name: str(), color: nstr(), state_type: str(), count: int({ minimum: 0 }) }, ['status_id', 'name', 'color', 'state_type', 'count'])),
    by_category: arr(item({ category_id: uuid(), name: str(), count: int({ minimum: 0 }) }, ['category_id', 'name', 'count']), { description: 'The 8 largest categories.' }),
    by_location: arr(item({ location_id: nuuid('`null` = assets with no place.'), name: nstr(), count: int({ minimum: 0 }) }, ['location_id', 'name', 'count']), { description: 'The 8 places holding the most assets (directly, not counting the places below).' }),
    other: obj({ categories: int({ minimum: 0 }), locations: int({ minimum: 0 }) }, ['categories', 'locations'], { description: 'Assets in the categories and places past the first 8.' }),
  }, ['as_of', 'total', 'by_status', 'by_category', 'by_location', 'other']);
  S_.DashboardExpiring = obj({
    days: int({ minimum: 1, maximum: 365 }),
    warranties: obj({ count: int({ minimum: 0 }), items: arr(item({ asset_id: uuid(), asset_tag: str(), name: nstr(), warranty_end: date(), days_left: int() }, ['asset_id', 'asset_tag', 'name', 'warranty_end', 'days_left'])) }, ['count', 'items']),
    licenses: { oneOf: [obj({ count: int({ minimum: 0 }), items: arr(item({ license_id: uuid(), name: str(), expiration_date: date(), days_left: int(), seats: int({ minimum: 0 }) }, ['license_id', 'name', 'expiration_date', 'days_left', 'seats'])) }, ['count', 'items']), { type: 'null' }], description: '`null` without `license:read`.' },
  }, ['days', 'warranties', 'licenses']);
  S_.DashboardOverdue = obj({
    count: int({ minimum: 0 }),
    items: arr(item({ asset_id: uuid(), asset_tag: str(), name: nstr(), holder_name: nstr(), holder_type: en(['person', 'location', 'asset']), expected_return: date(), days_overdue: int({ minimum: 1 }), loan: bool() }, ['asset_id', 'asset_tag', 'name', 'holder_name', 'holder_type', 'expected_return', 'days_overdue', 'loan'])),
  }, ['count', 'items']);
  S_.DashboardActivity = obj({
    items: arr(item({ id: uuid(), at: dt(), event_type: str(), summary: nstr(), asset_id: uuid(), asset_tag: str(), asset_name: nstr(), actor_name: nstr() }, ['id', 'at', 'event_type', 'summary', 'asset_id', 'asset_tag', 'asset_name', 'actor_name'])),
  }, ['items']);
  S_.DashboardLowStock = obj({
    count: int({ minimum: 0 }),
    items: arr(item({ kind: en(['consumable', 'accessory', 'model']), id: uuid(), name: str(), quantity: int(), minimum: int({ minimum: 0 }) }, ['kind', 'id', 'name', 'quantity', 'minimum'])),
  }, ['count', 'items']);
  const widget = (path, id, summary, schema, description, params = []) => addOp(path, 'get', {
    tag: 'Reports', id, summary, perm: 'asset:read', hasId: false, params,
    description: `${description}\n\nOne widget of the dashboard (M5-RPT-03, ED-72): each is its own request so the page loads them lazily. Same tenant and location scope as \`GET /v1/assets\`; archived assets are left out.`,
    success: { 200: okResp(200, 'The widget.', S(schema), { replay: false }) },
  });
  widget('/v1/dashboard/counts', 'getDashboardCounts', 'Asset counts by status, category and location', 'DashboardCounts', 'Counts of the assets the caller may read by status, by category (largest 8) and by place (largest 8, no place included).');
  widget('/v1/dashboard/expiring', 'getDashboardExpiring', 'Warranties and licences ending soon', 'DashboardExpiring', 'Warranties (and, with `license:read`, licences) that end within `days` (default 30), soonest first: the count and the first 8.', [qp('days', int({ minimum: 1, maximum: 365, default: 30 }), 'The window in days.')]);
  widget('/v1/dashboard/overdue', 'getDashboardOverdue', 'Overdue returns', 'DashboardOverdue', 'Assets checked out past their due date (loans included), the longest overdue first: the count and the first 8.');
  widget('/v1/dashboard/activity', 'getDashboardActivity', 'Recent activity', 'DashboardActivity', 'The last 10 events of the history of the assets the caller may read, within the last 30 days.');
  widget('/v1/dashboard/low-stock', 'getDashboardLowStock', 'Low stock', 'DashboardLowStock', 'Consumables (with `consumable:read`) and accessories (with `accessory:read`) at or below their minimum, inside the caller\'s scope, and, for organisation-wide readers, models at or below their minimum in stock: the count and the 8 furthest below.');
}
// [M5-RPT] END

// [M5-AUD] BEGIN the audit log screen and its retention (M5-AUD-01/02, ED-73): the facets of the filters, the
// organisation's audit retention and the audit log export through the export job.
{
  S_.AuditLogFacets = obj({
    entity_types: arr(str(), { description: 'Every entity type the organisation\'s log holds, sorted.' }),
    actions: arr(str(), { description: 'Every action the organisation\'s log holds, sorted.' }),
  }, ['entity_types', 'actions']);
  addOp('/v1/audit-log/facets', 'get', {
    tag: 'Audit', id: 'getAuditLogFacets', summary: 'Entity types and actions in the audit log', perm: 'audit:read', hasId: false,
    description: 'The values the entity type and action filters of `GET /v1/audit-log` can take for this organisation (what its log holds now), for the filter menus of the audit log screen.',
    success: { 200: okResp(200, 'The facets.', S('AuditLogFacets'), { replay: false }) },
  });

  S_.AuditLogSettings = obj({
    retention_months: { type: ['integer', 'null'], minimum: 1, description: 'How many whole months the organisation keeps its audit log; `null` = as long as the service keeps it (`max_months`).' },
    effective_months: ro(int({ minimum: 1, description: 'The retention in force: `retention_months`, never above `max_months`.' })),
    max_months: ro(int({ minimum: 1, description: 'The longest retention this service offers (the plan\'s from M6; today the service-wide setting).' })),
    keeps_from: ro(date({ description: 'The first day (UTC) of the oldest month kept: entries before it are removed by the next daily retention run.' })),
  }, ['retention_months', 'effective_months', 'max_months', 'keeps_from']);
  S_.AuditLogSettingsUpdate = obj({
    retention_months: { type: ['integer', 'null'], minimum: 1, maximum: 1200, description: '`null` = as long as the service keeps it. Above `max_months` is `422`.' },
  }, ['retention_months'], { additionalProperties: false });
  addOp('/v1/settings/audit-log', 'get', {
    tag: 'Audit', id: 'getAuditLogSettings', summary: 'Get the audit retention', perm: 'audit:read', hasId: false,
    description: 'How long the organisation keeps its audit log (M5-AUD-02). Versioned with the organisation (`ETag`). Every day the retention job removes the entries of the months before `keeps_from` (whole months, UTC), as the narrow retention role; the removal is itself recorded in the audit log (`audit_log.purged`, with the number of entries and the cutoff).',
    success: { 200: okResp(200, 'The settings.', S('AuditLogSettings'), { etag: true, replay: false }) },
  });
  addOp('/v1/settings/audit-log', 'put', {
    tag: 'Audit', id: 'putAuditLogSettings', summary: 'Change the audit retention', perm: 'organisation:manage', ifMatch: true, conflict: false, hasId: false,
    description: 'Sets how many months the audit log is kept (`null` = as long as the service keeps it). A shorter period removes the older entries at the next daily retention run, for good. Audited as `tenant_settings.audit_log_updated`. Organisation-wide administrators only (`organisation:manage`).',
    body: jsonBody(S('AuditLogSettingsUpdate'), true, { retention_months: 12 }),
    success: { 200: okResp(200, 'The new settings.', S('AuditLogSettings'), { etag: true }) },
  });

  // ---- the audit log export through the export job
  const RESOURCES = ['assets', 'people', 'locations', 'stocktake_items', 'report', 'audit_log'];
  S_.ExportCreate.properties.resource = en(RESOURCES);
  S_.Export.properties.resource = en(RESOURCES);
  S_.ExportCreate.properties.filters.description += ' For `audit_log` (M5-AUD-01): the filters of `GET /v1/audit-log` (`actor_user_id`, `actor_type`, `entity_type`, `entity_id`, `action`, `request_id`, `from`, `to`); it needs `audit:read`. The file has one row per entry, newest first, with the redacted changes as JSON.';
}
// [M5-AUD] END

// [M5-RPT-OVERVIEW] BEGIN the Reports overview (founder request 2026-12-08, ED-72 amendment): summary cards with the
// change against the previous period and activity series per day, week or month, in one request.
{
  const CARD_KEYS = ['overdue_returns', 'licenses_full', 'licenses_expiring', 'warranties_ending', 'open_repairs', 'stocktake_missing'];
  const CHART_KEYS = ['assets', 'people', 'stock', 'licenses'];
  const SERIES_KEYS = ['checkouts', 'checkins', 'new_assets', 'repairs', 'people_added', 'people_archived', 'accessories_out', 'consumables_out', 'consumables_received', 'seats_given', 'seats_freed'];
  const count = int({ minimum: 0 });
  S_.ReportOverviewCard = obj({
    key: en(CARD_KEYS, { description: '`overdue_returns` (`asset:read`): assets checked out past their due date. `licenses_full` (`license:read`): licences with seats whose seats are all in use. `licenses_expiring` (`license:read`): licences ending within 30 days. `warranties_ending` (`asset:read`): asset warranties ending within 30 days. `open_repairs` (`repair:read`): repairs and maintenance open or in progress. `stocktake_missing` (`stocktake:read`): assets marked missing in stocktakes completed in the period.' }),
    kind: en(['point_in_time', 'period'], { description: '`point_in_time`: `value` is the count at the end of the period (now when `to` is today) and `previous` the count at its start (`from`, 00:00 in the organisation\'s time zone). `period`: `value` counts what happened within the period and `previous` within the previous period of the same length.' }),
    value: count,
    previous: count,
  }, ['key', 'kind', 'value', 'previous']);
  S_.ReportOverviewSeries = obj({
    key: en(SERIES_KEYS, { description: 'assets: `checkouts`, `checkins`, `new_assets` (`asset:read`), `repairs` (repairs and maintenance logged, `repair:read`); people: `people_added`, `people_archived` (`person:read`); stock: `accessories_out` (units handed out, `accessory:read`), `consumables_out` (units issued) and `consumables_received` (units received, both `consumable:read`); licences: `seats_given`, `seats_freed` (`license:read`).' }),
    values: arr(count, { description: 'One count per bucket, in the order of `buckets`.' }),
    previous: arr(count, { description: 'The previous period, aligned with `buckets`: an event of the previous period is counted in the bucket it falls in once moved forward by the length of the period.' }),
    total: count,
    previous_total: count,
  }, ['key', 'values', 'previous', 'total', 'previous_total']);
  S_.ReportOverview = obj({
    from: date({ description: 'First day of the period (the organisation\'s day, `time_zone`), inclusive.' }),
    to: date({ description: 'Last day of the period (the organisation\'s day), inclusive.' }),
    previous_from: date(),
    previous_to: date(),
    days: int({ minimum: 1 }),
    interval: en(['day', 'week', 'month'], { description: 'The bucket size. Weeks start on Monday.' }),
    time_zone: str({ examples: ['Asia/Kolkata'], description: 'The organisation\'s IANA time zone (ED-84): days, weeks and months are its days, and `from`/`to` are its calendar days. **Changed in 0.6.9:** before, always `UTC` (an enum of that one value); now any IANA name (a string). A client that read it keeps working; one that compared it with `UTC` should read it as a zone name.' }),
    as_of: dt(),
    buckets: arr(obj({ start: date(), end: date() }, ['start', 'end']), { description: 'The buckets of the period, oldest first; the first and last are cut to the period (`start` >= `from`, `end` <= `to`, both inclusive).' }),
    cards: arr(S('ReportOverviewCard'), { description: 'Only the cards the caller may read.' }),
    charts: arr(obj({ key: en(CHART_KEYS), series: arr(S('ReportOverviewSeries')) }, ['key', 'series']), { description: 'Only the series the caller may read; a chart with none is left out.' }),
  }, ['from', 'to', 'previous_from', 'previous_to', 'days', 'interval', 'time_zone', 'as_of', 'buckets', 'cards', 'charts']);
  addOp('/v1/reports/overview', 'get', {
    tag: 'Reports', id: 'getReportsOverview', summary: 'The Reports overview: summary cards and activity over a period', perm: 'report:read', hasId: false,
    params: [
      qp('from', date(), 'First day of the period (UTC). Default: 29 days before `to`.'),
      qp('to', date(), 'Last day of the period (UTC), not after today. Default: today.'),
      qp('interval', en(['day', 'week', 'month']), 'Bucket size. Default: `day` up to 31 days, `week` up to 186 days, `month` beyond. At most 400 buckets.'),
    ],
    description: [
      'The Reports overview (founder request 2026-12-08, ED-72): the summary cards, each with its value and the one to compare it with, and the activity series of the period with the previous period of the same length. Built from the history the tenant already keeps (check-outs, repairs, people, stock movements, licence seats, stocktakes); computed when asked.',
      'Each card and each series needs its own read permission besides `report:read` and is left out without it; each is limited to the location scope of `report:read` narrowed to the scope of its permission (a site-limited Asset manager sees only their sites\' numbers). Licences are organisation-wide (ED-66): the licence cards count them all; the seat series count the seats held by people and assets inside the scope.',
      'A period is at most 731 days; `from` after `to`, `to` after today, or more than 400 buckets is `400`.',
    ].join('\n\n'),
    success: { 200: okResp(200, 'The overview.', S('ReportOverview'), { replay: false }) },
  });
}
// [M5-RPT-OVERVIEW] END

// [M5-HOOK] BEGIN outgoing webhooks (M5-HOOK-01..03, ED-74): endpoints with an event filter and an encrypted signing
// secret shown once, signed deliveries with retries from the outbox relay, the delivery log, replay and rotation.
// Administrators only (`webhook:manage`, organisation-wide).
{
  doc.tags.push({ name: 'Webhooks', description: 'Outgoing webhooks (M5-HOOK, ED-74): endpoints that receive events (an asset was created, checked out, a licence is expiring...), each signed with HMAC-SHA256; retries with backoff, a delivery log with replay, secret rotation with an overlap. Administrators only (`webhook:manage`).' });
  const EVENT_TYPES = ['asset.created', 'asset.updated', 'asset.checked_out', 'asset.checked_in', 'asset.status_changed', 'license.expiring', 'stocktake.completed', 'loan.overdue'];
  const DELIVERY_STATES = ['pending', 'retrying', 'succeeded', 'dead', 'cancelled'];
  const PERM = 'webhook:manage';
  const eventType = en(EVENT_TYPES, { description: 'An event type of the catalogue (`GET /v1/webhooks/event-types`).' });
  const url = str({ minLength: 8, maxLength: 2000, format: 'uri', description: 'Where events are POSTed. `https` (plain `http` only for an address the installation allow-lists, `OUTBOUND_PRIVATE_ALLOWLIST`, self-hosted). No user name or password in the URL. Private, loopback, link-local and cloud metadata addresses are refused when saved and again on every delivery (the address is resolved once per delivery, checked, and the connection goes to that address); redirects are not followed.' });
  const description = nstr({ maxLength: 500 });
  const events = arr(eventType, { minItems: 1, maxItems: 50, uniqueItems: true, description: 'The event types sent to this endpoint (at least one).' });
  const SECRET_TEXT = 'The signing secret, `whsec_` and 43 characters. Shown ONLY in this answer: it is stored encrypted and never returned again. Use it as the HMAC-SHA256 key (its UTF-8 bytes) to check `X-Signature` (see the webhook guide).';

  const endpointProps = {
    id: uuid(),
    url: str(),
    description,
    events: arr(eventType),
    status: en(['active', 'paused'], { description: '`paused`: nothing is sent; events that happen meanwhile are not queued for it.' }),
    paused_reason: { type: ['string', 'null'], enum: ['manual', 'failures', null], description: '`manual`: an administrator paused it. `failures`: the system paused it after repeated failure (the administrators were notified).' },
    paused_at: ndt(),
    secret_rotated_at: ndt({ description: 'When the secret was last rotated (`null`: never).' }),
    previous_secret_expires_at: ndt({ description: 'Until then deliveries are signed with the new AND the previous secret (`X-Signature: v1=<new>,v1=<old>`). `null`: no overlap running.' }),
    consecutive_failures: int({ minimum: 0, description: 'Failed attempts since the last successful one.' }),
    failing_since: ndt({ description: 'The first failure since the last success (`null` while healthy).' }),
    last_delivery_at: ndt(),
    last_delivery_status: { type: ['string', 'null'], enum: ['succeeded', 'failed', null], description: 'The outcome of the last attempt.' },
    last_success_at: ndt(),
    created_by: nuuid(), created_at: dt(), updated_at: dt(),
  };
  const endpointRequired = Object.keys(endpointProps);
  S_.WebhookEndpoint = obj(endpointProps, endpointRequired);
  S_.WebhookEndpointWithSecret = obj({ ...endpointProps, secret: str({ pattern: '^whsec_[A-Za-z0-9_-]{43}$', description: SECRET_TEXT }) }, [...endpointRequired, 'secret'], { description: 'The endpoint and its NEW signing secret (create and rotate only).' });
  S_.WebhookEndpointList = obj({ data: arr(S('WebhookEndpoint')), page: S('PageInfo') }, ['data', 'page']);
  S_.WebhookEndpointCreate = obj({ url, description, events }, ['url', 'events'], { additionalProperties: false });
  S_.WebhookEndpointUpdate = obj({ url, description, events }, [], { additionalProperties: false });
  S_.WebhookSecretRotate = obj({
    overlap_hours: int({ minimum: 0, maximum: 168, default: 24, description: 'How long the previous secret keeps signing deliveries next to the new one (0 = stop at once).' }),
  }, [], { additionalProperties: false });
  S_.WebhookEventType = obj({
    type: en([...EVENT_TYPES, 'ping']),
    description: str(),
    resource: { type: ['string', 'null'], enum: ['asset', 'license', 'stocktake', 'assignment', null], description: 'What `data` holds: the resource as `GET /v1/assets/{id}`, `/v1/licenses/{id}`, `/v1/stocktakes/{id}` or the assignment (`Assignment`) returns it. `null` for `ping`.' },
  }, ['type', 'description', 'resource']);
  S_.WebhookEventTypeList = obj({ data: arr(S('WebhookEventType')) }, ['data']);
  const deliveryProps = {
    id: uuid('The delivery (`X-Delivery-Id`).'),
    endpoint_id: uuid(),
    event_id: uuid('The event (`X-Event-Id`, the envelope `id`): the same for every delivery of one event, a replay included, so a receiver can ignore one it has seen.'),
    event_type: str(),
    status: en(DELIVERY_STATES, { description: '`pending`: the first attempt is queued. `retrying`: an attempt failed, another is scheduled (`next_attempt_at`). `succeeded`: the endpoint answered 2xx. `dead`: every attempt failed. `cancelled`: the endpoint was paused or deleted before it could be sent.' }),
    attempt_count: int({ minimum: 0 }),
    next_attempt_at: ndt(),
    last_attempt_at: ndt(),
    response_status: { type: ['integer', 'null'], description: 'The HTTP status of the last answer (`null`: no answer, see `error`).' },
    latency_ms: { type: ['integer', 'null'], description: 'How long the last attempt took.' },
    error: nstr({ description: 'Why the last attempt failed, in a plain sentence (`null` when it succeeded).' }),
    replay_of: nuuid('The delivery this one replays (`null`: sent for the event itself or a test).'),
    requested_by: nuuid('The administrator who asked for a test or replay.'),
    created_at: dt(), updated_at: dt(),
  };
  S_.WebhookDelivery = obj(deliveryProps, Object.keys(deliveryProps));
  S_.WebhookDeliveryList = obj({ data: arr(S('WebhookDelivery')), page: S('PageInfo') }, ['data', 'page']);
  S_.WebhookAttempt = obj({
    n: int({ minimum: 1 }),
    at: dt(),
    outcome: en(['succeeded', 'failed']),
    response_status: { type: ['integer', 'null'] },
    latency_ms: int({ minimum: 0 }),
    error: nstr(),
  }, ['n', 'at', 'outcome', 'response_status', 'latency_ms', 'error']);
  S_.WebhookDeliveryDetail = obj({
    ...deliveryProps,
    request: obj({
      url: str(),
      headers: { type: 'object', additionalProperties: str(), description: 'The headers of the last attempt (`X-Signature`, `X-Timestamp`, `X-Event-Id`, ...); before the first attempt, the ones it will send without the signature.' },
      body: str({ description: 'The exact JSON body that is signed and sent (the event envelope: `id`, `type`, `created_at`, `data`, `context`).' }),
    }, ['url', 'headers', 'body']),
    response: obj({
      status: { type: ['integer', 'null'] },
      body: nstr({ description: 'The first 2 KB of the last answer.' }),
    }, ['status', 'body']),
    attempts: arr(S('WebhookAttempt'), { description: 'Every attempt, oldest first.' }),
  }, [...Object.keys(deliveryProps), 'request', 'response', 'attempts']);

  const DELIVERY_ID = { name: 'deliveryId', in: 'path', required: true, description: 'The delivery.', schema: uuid() };
  const ENVELOPE = [
    'Each event is POSTed as JSON: `{"id": "<event id>", "type": "asset.checked_out", "created_at": "<when it happened>", "data": {...}, "context": {...}}`. `data` is the resource as the API returns it at the time of sending (`GET /v1/assets/{id}` for asset events, `/v1/licenses/{id}`, `/v1/stocktakes/{id}`, and the assignment for `loan.overdue`; `null` when it no longer exists); `context` holds what the event adds (`previous_status_id`, `assignment_id`, `days_left`, `days_overdue`...). Nothing else: no organisation id, no internal identifiers the API does not show.',
    'Headers: `X-Event-Id`, `X-Event-Type`, `X-Delivery-Id`, `X-Timestamp` (Unix seconds) and `X-Signature: v1=<hex HMAC-SHA256 of "<X-Timestamp>.<body>" with the secret>`; during a rotation overlap two signatures, `v1=<new>,v1=<old>` (accept the request when either matches). Reject a timestamp older than 5 minutes.',
    'An answer 2xx within 10 s is a success; anything else (a redirect included: redirects are not followed) is retried with exponential backoff and jitter, 8 attempts over about 24 hours, then the delivery is `dead`. After repeated failure the endpoint pauses itself and the administrators are notified.',
  ].join('\n\n');

  addOp('/v1/webhooks', 'get', {
    tag: 'Webhooks', id: 'listWebhookEndpoints', summary: 'List webhook endpoints', perm: PERM, hasId: false,
    params: [P('Cursor'), P('Limit')],
    description: 'The organisation\'s endpoints, newest first, with their health (`consecutive_failures`, `last_delivery_*`). The signing secret is never part of an answer (only of the create and rotate answers).',
    success: { 200: okResp(200, 'A page of endpoints.', S('WebhookEndpointList'), { replay: false }) },
  });
  addOp('/v1/webhooks', 'post', {
    tag: 'Webhooks', id: 'createWebhookEndpoint', summary: 'Add a webhook endpoint', perm: PERM, hasId: false, idem: 'none',
    description: [
      'Adds an endpoint and makes its signing secret, returned in `secret` this ONE time (stored encrypted, bound to the organisation and the endpoint; never returned again: rotate it to get a new one). An `Idempotency-Key` is refused with `400 idempotency-key-invalid` (it would keep the secret for a replay). At most 20 endpoints per organisation (`409`). Audited as `webhook_endpoint.created` (without the secret).',
      ENVELOPE,
    ].join('\n\n'),
    body: jsonBody(S('WebhookEndpointCreate'), true, { url: 'https://hooks.example.com/asset-tracker', description: 'Helpdesk sync', events: ['asset.checked_out', 'asset.checked_in'] }),
    problems: { 409: { codes: ['conflict'], text: 'The organisation has 20 endpoints already.' } },
    success: { 201: okResp(201, 'The endpoint and its secret.', S('WebhookEndpointWithSecret'), { etag: true, location: true, replay: false }) },
  });
  addOp('/v1/webhooks/event-types', 'get', {
    tag: 'Webhooks', id: 'listWebhookEventTypes', summary: 'The webhook event catalogue', perm: PERM, hasId: false,
    description: 'Every event type an endpoint can subscribe to, with what `data` holds; and `ping`, the test event (never subscribed to: sent by `POST /v1/webhooks/{id}/test`).',
    success: { 200: okResp(200, 'The catalogue.', S('WebhookEventTypeList'), { replay: false }) },
  });
  addOp('/v1/webhooks/{id}', 'get', {
    tag: 'Webhooks', id: 'getWebhookEndpoint', summary: 'Get a webhook endpoint', perm: PERM, params: [ID],
    success: { 200: okResp(200, 'The endpoint.', S('WebhookEndpoint'), { etag: true, replay: false }) },
  });
  addOp('/v1/webhooks/{id}', 'patch', {
    tag: 'Webhooks', id: 'updateWebhookEndpoint', summary: 'Edit a webhook endpoint', perm: PERM, params: [ID], ifMatch: true,
    description: 'The address, description or event types. The secret stays (rotate it with `POST .../rotate-secret`). Deliveries already made keep the body and address they were made with. Audited as `webhook_endpoint.updated`.',
    body: jsonBody(S('WebhookEndpointUpdate')),
    success: { 200: okResp(200, 'The endpoint.', S('WebhookEndpoint'), { etag: true }) },
  });
  addOp('/v1/webhooks/{id}', 'delete', {
    tag: 'Webhooks', id: 'deleteWebhookEndpoint', summary: 'Delete a webhook endpoint', perm: PERM, params: [ID], ifMatch: true, conflict: false,
    description: 'Deletes the endpoint and its secret. Deliveries still waiting are cancelled; its delivery log stays until its months pass the retention (`WEBHOOK_DELIVERY_RETENTION_MONTHS`, 3) but is no longer reachable through the API. Audited as `webhook_endpoint.deleted`.',
    success: { 204: okResp(204, 'Deleted.', null, { replay: false }) },
  });
  addOp('/v1/webhooks/{id}/pause', 'post', {
    tag: 'Webhooks', id: 'pauseWebhookEndpoint', summary: 'Pause a webhook endpoint', perm: PERM, params: [ID], conflict: false,
    description: 'Stops sending: no deliveries are made for events while it is paused, and deliveries waiting for a retry are cancelled when their turn comes. Pausing a paused endpoint changes nothing. Audited as `webhook_endpoint.paused`.',
    success: { 200: okResp(200, 'The endpoint.', S('WebhookEndpoint'), { etag: true }) },
  });
  addOp('/v1/webhooks/{id}/resume', 'post', {
    tag: 'Webhooks', id: 'resumeWebhookEndpoint', summary: 'Resume a webhook endpoint', perm: PERM, params: [ID], conflict: false,
    description: 'Sends again from now on (the failure count starts over). Events of the paused time are not sent; replay deliveries from the log if they are needed. Audited as `webhook_endpoint.resumed`.',
    success: { 200: okResp(200, 'The endpoint.', S('WebhookEndpoint'), { etag: true }) },
  });
  addOp('/v1/webhooks/{id}/rotate-secret', 'post', {
    tag: 'Webhooks', id: 'rotateWebhookSecret', summary: 'Rotate the signing secret', perm: PERM, params: [ID], idem: 'none', conflict: false,
    description: `Makes a new secret and returns it in \`secret\` this one time. For \`overlap_hours\` (default 24, at most 168) the previous secret stays valid: every delivery carries both signatures, \`X-Signature: v1=<new>,v1=<old>\`, so the receiver can switch over without losing events. A rotation during an overlap ends the older overlap (only one previous secret is kept). An \`Idempotency-Key\` is refused (\`400 idempotency-key-invalid\`). Audited as \`webhook_endpoint.secret_rotated\` (never the secret).`,
    body: jsonBody(S('WebhookSecretRotate'), false),
    success: { 200: okResp(200, 'The endpoint and its new secret.', S('WebhookEndpointWithSecret'), { etag: true, replay: false }) },
  });
  addOp('/v1/webhooks/{id}/test', 'post', {
    tag: 'Webhooks', id: 'sendWebhookTest', summary: 'Send a test event', perm: PERM, params: [ID], conflict: false,
    description: 'Queues a `ping` event to the endpoint (also when it is paused): `data` is `{"message": "...", "endpoint_id": "<id>"}`. The answer is the delivery; poll `GET .../deliveries/{deliveryId}` for the outcome. A test is sent once (no retries).',
    success: { 202: okResp(202, 'The test delivery, queued.', S('WebhookDelivery')) },
  });
  addOp('/v1/webhooks/{id}/deliveries', 'get', {
    tag: 'Webhooks', id: 'listWebhookDeliveries', summary: 'The delivery log of an endpoint', perm: PERM, params: [
      ID, P('Cursor'), P('Limit'),
      qp('status', en(DELIVERY_STATES), 'Only deliveries in this state.'),
      qp('event_type', str({ maxLength: 100 }), 'Only deliveries of this event type (`ping` for tests).'),
    ],
    description: `Newest first. The log keeps the months of \`WEBHOOK_DELIVERY_RETENTION_MONTHS\` (3 by default).`,
    success: { 200: okResp(200, 'A page of deliveries.', S('WebhookDeliveryList'), { replay: false }) },
  });
  addOp('/v1/webhooks/{id}/deliveries/{deliveryId}', 'get', {
    tag: 'Webhooks', id: 'getWebhookDelivery', summary: 'One delivery: request, response and attempts', perm: PERM, params: [ID, DELIVERY_ID],
    success: { 200: okResp(200, 'The delivery.', S('WebhookDeliveryDetail'), { replay: false }) },
  });
  addOp('/v1/webhooks/{id}/deliveries/{deliveryId}/replay', 'post', {
    tag: 'Webhooks', id: 'replayWebhookDelivery', summary: 'Send a delivery again', perm: PERM, params: [ID, DELIVERY_ID], conflict: false,
    description: 'Makes a NEW delivery of the same event with the same body (same `X-Event-Id`, new `X-Delivery-Id`, `replay_of` = this delivery), signed with the current secret at the time of sending, with the usual retries. Works for any delivery of an active endpoint; a paused endpoint is `409`. Audited as `webhook_delivery.replayed`.',
    problems: { 409: { codes: ['conflict'], text: 'The endpoint is paused: resume it first.' } },
    success: { 202: okResp(202, 'The new delivery, queued.', S('WebhookDelivery')) },
  });
}
// [M5-HOOK] END

// [M5-API-KEYS] BEGIN API keys and rate limits (M5-API-01, M5-API-02, ED-75): keys with a chosen set of permissions,
// an owner, an expiry, a status and their last use; the secret shown once; per-organisation rate limits with the
// `RateLimit-*` fields and `429` + `Retry-After`. Administrators manage keys (`apikey:manage`, organisation-wide).
{
  const PERM = 'apikey:manage';
  doc.info.description = doc.info.description.replace(
    '- **Integrations / scripts:** `Authorization: Bearer <api key>`. Keys are scoped (`resource:action`), can expire and are stored hashed. A key can never exceed the permissions of the role that created it.',
    '- **Integrations / scripts (ED-75):** `Authorization: Bearer <prefix>.<secret>`, an API key made in Settings > API keys or with `POST /v1/api-keys` (shown once, stored hashed). A key holds a chosen list of permissions (`resource:action`, no wildcards, never `apikey:manage`) and acts for its **owner**, the person who made it: on every request its permissions are cut down to what the owner holds then (a permission the owner lost answers `403` for the key; a deactivated or archived owner makes it answer `401`), with the owner\'s location scope. It can expire, is revoked at once, and records when and from which address it was last used (at most once a minute). Changes made with a key are audited with `actor_type: api_key` and the key\'s id (`actor_ref`). A key never reaches the self-service routes (sessions, MFA: `403`).',
  );
  doc.info.description = doc.info.description.replace(
    '## Rate limits\nPer tenant by plan tier. Responses carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`; `429` adds `Retry-After`.',
    '## Rate limits\nPer organisation (ED-75): all API keys of an organisation together may make a number of requests per minute (a fixed one-minute window; the installation default `RATE_LIMIT_PER_MINUTE`, 120 in the Cloud beta; unlimited self-hosted with 0; an organisation can have its own limit). Every answer to an API key carries `RateLimit-Limit` (requests allowed this minute), `RateLimit-Remaining` (left) and `RateLimit-Reset` (seconds until the minute ends). Over the limit the request is refused, before anything is read or written, with `429 too-many-requests` (RFC 9457) and `Retry-After` (seconds). Signed-in people (browser and phone) are not counted by default; health and readiness are never limited. An unlimited organisation\'s answers carry no `RateLimit-*` fields.',
  );
  C.securitySchemes.bearerApiKey.bearerFormat = '<prefix>.<secret>';
  C.securitySchemes.bearerApiKey.description = 'API key for integrations and scripts (ED-75): `Authorization: Bearer <prefix>.<secret>`. The permissions chosen when it was made, never more than its owner holds at the time of the request. Counted against the organisation\'s rate limit.';
  doc['x-problem-codes']['too-many-requests'].description = 'Rate limit exceeded: the organisation\'s API keys used up this minute (ED-75), or a throttle (sign-in, scan lookups). Wait `Retry-After` seconds.';
  if (S_.AuditEntry?.properties?.actor_name) {
    S_.AuditEntry.properties.actor_name = nstr({ description: 'Who acted, by name as it is now: a person\'s name (or email), an API key\'s name (`actor_type: api_key`, ED-75); `null` for the system or a deleted user or key.' });
  }

  const STATUS = ['active', 'expired', 'revoked', 'disabled'];
  S_.ApiKeyOwner = obj({ id: uuid(), display_name: str(), email: str({ format: 'email' }) }, ['id', 'display_name', 'email'], { description: 'The person who made the key; it acts for them.' });
  const keyProps = {
    id: uuid(),
    name: str({ minLength: 1, maxLength: 100 }),
    key_prefix: str({ example: 'Ab3dE5fG7hJ9', pattern: '^[A-Za-z0-9]{8,16}$', description: 'The part before the dot: identifies the key in logs and the list (not a secret).' }),
    scopes: arr(str(), { description: 'The permissions chosen when the key was made (`resource:action`).' }),
    status: en(STATUS, { description: '`active`; `expired` (past `expires_at`); `revoked`; `disabled`: the owner is deactivated or archived (the key answers `401` until the owner is active again).' }),
    missing_scopes: arr(str(), { description: 'Scopes the owner no longer holds: requests that need them answer `403` until the owner holds them again. Empty normally.' }),
    owner: { oneOf: [S('ApiKeyOwner'), { type: 'null' }], description: '`null` when the owner\'s account no longer exists (the key cannot be used).' },
    expires_at: ndt({ description: '`null`: never expires.' }),
    last_used_at: ndt({ description: 'Last request with the key (updated at most once a minute).' }),
    last_used_ip: nstr({ description: 'The address of that request.' }),
    revoked_at: ndt(),
    created_at: dt(),
    created_by: nuuid('The owner\'s user id.'),
  };
  S_.ApiKey = obj(keyProps, Object.keys(keyProps));
  S_.ApiKeyCreate = obj({
    name: str({ minLength: 1, maxLength: 100, description: 'What the key is for, e.g. "Helpdesk sync".' }),
    scopes: arr(str({ pattern: '^[a-z_]+:[a-z_]+$' }), { minItems: 1, maxItems: 100, description: 'Permissions of the catalogue (`x-permission` values), each one you hold yourself. No wildcards; never `apikey:manage`.' }),
    expires_at: ndt({ description: 'In the future; `null` or absent = never expires (the screen offers 30, 90 or 365 days, or never).' }),
  }, ['name', 'scopes'], { additionalProperties: false });
  S_.ApiKeyCreated = obj({ ...keyProps, secret: str({ example: 'Ab3dE5fG7hJ9.example-only-00000000000000000000000000000000', pattern: '^[A-Za-z0-9]{8,16}\\.[A-Za-z0-9_-]{20,128}$', description: 'The full key, `<prefix>.<secret>`. Shown ONLY in this answer: only its hash is stored. Send it as `Authorization: Bearer <key>`.' }) }, [...Object.keys(keyProps), 'secret'], { description: 'The new key and its secret (create only).' });
  S_.ApiKeyList = obj({ data: arr(S('ApiKey')), page: S('PageInfo') }, ['data', 'page']);

  addOp('/v1/api-keys', 'get', {
    tag: 'Access', id: 'listApiKeys', summary: 'List API keys', perm: PERM, hasId: false,
    params: [P('Cursor'), P('Limit'), P('IncludeTotal'), qp('status', en(['active', 'expired', 'revoked']), '`active`: neither revoked nor expired (a `disabled` key is listed here too, with its status); `expired`; `revoked`. Absent: every key.')],
    description: 'The organisation\'s keys, newest first, with their owner, status, the scopes the owner no longer holds and their last use. Secrets are never returned. Administrators only (`apikey:manage`, organisation-wide).',
    success: { 200: okResp(200, 'A page of API keys.', S('ApiKeyList'), { replay: false }) },
  });
  addOp('/v1/api-keys/{id}', 'get', {
    tag: 'Access', id: 'getApiKey', summary: 'Get an API key', perm: PERM, params: [ID],
    success: { 200: okResp(200, 'The key (never its secret).', S('ApiKey'), { replay: false }) },
  });
  addOp('/v1/api-keys', 'post', {
    tag: 'Access', id: 'createApiKey', summary: 'Create an API key', perm: PERM, hasId: false, idem: 'none',
    description: 'Makes a key owned by you with the permissions in `scopes` and returns its secret in `secret` this ONE time (only its hash is stored; a lost key is revoked and replaced). Each scope must be a permission of the catalogue that you hold yourself (`403` otherwise, naming them); wildcards and `apikey:manage` are refused (`422` at `/scopes/<n>`, codes `invalid`, `not-allowed`). `expires_at` must be in the future (`422`). At most 50 keys in use (neither revoked nor expired) per organisation (`409`). An `Idempotency-Key` is refused with `400 idempotency-key-invalid` (it would keep the secret for a replay). Audited as `api_key.created` (name, prefix, scopes, expiry; never the secret).',
    body: jsonBody(S('ApiKeyCreate'), true, { name: 'Helpdesk sync', scopes: ['asset:read', 'asset:checkout', 'asset:checkin', 'person:read'], expires_at: '2027-03-08T00:00:00Z' }),
    problems: { 409: { codes: ['conflict'], text: 'The organisation has 50 keys in use already.' } },
    success: { 201: okResp(201, 'The key and its secret.', S('ApiKeyCreated'), { location: true, replay: false }) },
  });
  addOp('/v1/api-keys/{id}', 'delete', {
    tag: 'Access', id: 'revokeApiKey', summary: 'Revoke an API key', perm: PERM, params: [ID], idem: 'optional',
    description: 'Stops the key at once (the next request with it answers `401`) and removes it from the sign-in lookup. The key stays in the list as `revoked`. `409` when it is revoked already. Audited as `api_key.revoked`.',
    success: { 204: okResp(204, 'Revoked.') },
  });
}
// [M5-API-KEYS] END
// [M6-PLANS] BEGIN plans, entitlements and self-service sign-up (M6-BILL-02, M6-BILL-04, M6-BILL-05, M6-TOPS-01,
// M6-TOPS-03; ED-77, ED-78): the organisation's plan and its usage, the placeholder checkout (fake payment provider,
// development and tests only), the operator's Plan action, the sign-up
// funnel, and public sign-up with email verification. The plan definitions live in apps/api/src/control-plane/plans.ts.
{
  const PLAN_KEYS = ['free', 'starter', 'pro', 'enterprise'];
  const MODULES = ['registry', 'custody', 'stocktake', 'maintenance', 'imports', 'reports', 'api_access', 'integrations', 'audit_log'];
  const FEATURES = ['location_scoping', 'saml', 'chat_alerts'];
  const PAYMENT = en(['card', 'invoiced', 'none'], { description: '`card`: paid by card through the payment provider (self-service); `invoiced`: invoiced by us (quote, agreement, invoice or purchase order; plan decision 31); `none`: nothing to pay (Free, or a plan given without payment).' });
  const planKey = (o = {}) => en(PLAN_KEYS, { description: '`free` (250 active assets), `starter` (500), `pro` (2,500), `enterprise` (by agreement). An organisation without a plan set is on `free` (there is no exemption).', ...o });
  const FORBIDDEN_CODES = ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive'];
  const ACCESS_CODES = ['forbidden', 'mfa-enrolment-required', 'tenant-inactive'];
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[M6-PLANS] no operation ${id}`);
  };
  /** Adds problem codes to an operation's 403 (keeping the shared ones). */
  const add403 = (id, codes, text) => {
    const op = opById(id);
    const current = op.responses['403'];
    const existing = current?.$ref ? (C.responses[current.$ref.split('/').pop()]['x-problem-codes'] ?? []) : (current?.['x-problem-codes'] ?? FORBIDDEN_CODES);
    op.responses['403'] = specificProblem('403', [...new Set([...existing, ...codes])], text);
  };

  // ---- the organisation's plan (Settings > Plan and billing)
  S_.PlanLimits = obj({
    assets: { type: ['integer', 'null'], minimum: 0, description: 'Active assets the plan allows (retired, disposed and archived assets never count); `null` = no limit.' },
    users: { type: ['integer', 'null'], minimum: 1, description: 'Login accounts (not archived); `null` = no limit (every plan has unlimited users unless an operator set a limit).' },
    licenses: { type: ['integer', 'null'], minimum: 0, description: 'Software licence records (not archived); `null` = no limit (Free: 25).' },
  }, ['assets', 'users', 'licenses']);
  S_.PlanUsage = obj({
    active_assets: int({ minimum: 0, description: 'Assets that are not archived, not disposed and not in a retired (`archived`-type) status.' }),
    users: int({ minimum: 0, description: 'Login accounts that are not archived (invited, active or disabled).' }),
    licenses: int({ minimum: 0, description: 'Software licence records that are not archived.' }),
  }, ['active_assets', 'users', 'licenses']);
  S_.PlanModules = obj(Object.fromEntries(MODULES.map((m) => [m, bool()])), MODULES, { description: 'Modules the plan includes. Every plan includes every module today (plan 8.2); a module that is off answers `403 plan-feature` on its routes and its menu items show it locked.' });
  S_.PlanFeatures = obj({
    location_scoping: bool({ description: 'Limiting a person to a site (a location-scoped role assignment): Starter and higher. Assignments that already exist keep working on every plan (a downgrade never widens anybody\'s access).' }),
    saml: bool({ description: 'SAML single sign-on: Enterprise, or the `saml` add-on on Pro. (SAML itself is not built yet.)' }),
    chat_alerts: bool({ description: 'Alerts in Slack and Microsoft Teams channels (`/v1/notification-channels`): Starter and higher. Without it the channels stay and nothing is posted.' }),
  }, FEATURES);
  S_.PlanOffer = obj({
    key: planKey(),
    name: str({ examples: ['Starter'] }),
    price: nstr({ description: 'The list price as the screens show it, once prices are decided (founder decision F-23); `null` until then, and the screens show no price.' }),
    limits: S('PlanLimits'),
    includes: arr(str(), { description: 'What the plan includes, one line each.' }),
    features: S('PlanFeatures'),
    addons_allowed: arr(en(['saml']), { maxItems: 1, description: 'Add-ons an operator may switch on for the plan (`saml` on Pro).' }),
    api_requests_per_minute: { type: ['integer', 'null'], minimum: 1, description: 'API requests a minute the plan allows (ED-75); `null` = by agreement (Enterprise).' },
    by_agreement: bool({ description: 'Limits, price and terms are agreed with us (Enterprise): the screen says "Contact us" and offers no checkout.' }),
    checkout: bool({ description: 'Can be bought with a card through `POST /v1/plan/checkout` (Starter, Pro).' }),
  }, ['key', 'name', 'price', 'limits', 'includes', 'features', 'addons_allowed', 'api_requests_per_minute', 'by_agreement', 'checkout']);
  S_.PlanContract = obj({
    start: ndate({ description: 'Contract start (operator-managed plans).' }),
    end: ndate({ description: 'Contract end, inclusive. Operators get a reminder 30 and 7 days before it.' }),
    grace_ends_on: ndate({ description: 'After `end` without renewal the plan keeps working until this day (inclusive; `PLAN_GRACE_DAYS`, 14 by default, or the organisation\'s own); after it the Free limits apply.' }),
  }, ['start', 'end', 'grace_ends_on']);
  S_.OrganisationPlan = obj({
    plan: obj({ key: planKey(), name: str({ examples: ['Free'] }) }, ['key', 'name'], { description: 'The plan in force now (Free once a contract lapsed).' }),
    payment: PAYMENT,
    managed_by_account_manager: bool({ description: '`true` for an invoiced plan: the screen says "Your plan is managed by your account manager" and shows no card form.' }),
    checkout_available: bool({ description: '`true` when `POST /v1/plan/checkout` can be used: a payment provider is set up and the plan is not invoiced.' }),
    checkout_placeholder: bool({ description: '`true` while the payment provider is the built-in fake (development and tests only, ED-77): the checkout changes the plan without any payment.' }),
    limits: S('PlanLimits'),
    usage: { oneOf: [S('PlanUsage'), { type: 'null' }], description: 'What is in use. Only for the organisation\'s Administrators (`organisation:manage`, organisation-wide); `null` for everybody else.' },
    warnings: arr(en(['assets_near_limit', 'assets_at_limit', 'users_near_limit', 'users_at_limit', 'licenses_near_limit', 'licenses_at_limit', 'contract_ending', 'in_grace', 'lapsed']), { description: '`*_near_limit`: 90 % or more of a limit in use; `*_at_limit`: nothing more can be added; `contract_ending`: the contract ends within 30 days; `in_grace`: it ended and the grace runs; `lapsed`: the grace passed and the Free limits apply.' }),
    modules: S('PlanModules'),
    features: S('PlanFeatures'),
    addons: arr(en(['saml'])),
    api_requests_per_minute: { type: ['integer', 'null'], description: 'The organisation\'s API rate limit (ED-75): its own limit, else the plan\'s, else the server default; `null` = not limited.' },
    contract: { oneOf: [S('PlanContract'), { type: 'null' }], description: 'Only for an operator-managed plan with a contract, and only for Administrators (`null` for everybody else).' },
    includes: arr(str(), { description: 'What the plan includes, one line each.' }),
    offers: arr(S('PlanOffer'), { description: 'The plans for the "Upgrade" choice (Free, Starter, Pro, Enterprise).' }),
  }, ['plan', 'payment', 'managed_by_account_manager', 'checkout_available', 'checkout_placeholder', 'limits', 'usage', 'warnings', 'modules', 'features', 'addons', 'api_requests_per_minute', 'contract', 'includes', 'offers']);
  S_.PlanCheckout = obj({
    plan: en(['starter', 'pro'], { description: 'The paid plan to move to. Enterprise is arranged with us (invoiced), never bought here.' }),
  }, ['plan'], { additionalProperties: false });

  addOp('/v1/plan', 'get', {
    tag: 'Organisation', id: 'getOrganisationPlan', summary: 'The organisation\'s plan, usage and limits', hasId: false,
    description: 'The plan in force, how it is paid, its limits and what is used of them (active assets: retired, disposed and archived assets never count), the warnings (90 % of a limit, a contract ending, grace, lapsed), the modules and features it includes, and the plans on offer. Any signed-in person or API key of the organisation may read it (the web shows the 90 % banner and the locked menu items from it); Settings > Plan and billing shows it to administrators.',
    success: { 200: okResp(200, 'The plan.', S('OrganisationPlan'), { replay: false }) },
  });
  addOp('/v1/plan/checkout', 'post', {
    tag: 'Organisation', id: 'checkoutOrganisationPlan', summary: 'Move to a paid plan by card (placeholder checkout)', perm: 'organisation:manage', hasId: false, idem: 'none',
    description: '**Placeholder until the payment provider is chosen (founder decision F-17, ED-77).** With the built-in fake provider (development and tests only; refused when `NODE_ENV=production`) the plan changes at once to Starter or Pro, paid by `card`, with no payment. With no provider (`PAYMENT_PROVIDER=none`, the production default) it answers `403 checkout-unavailable`, and so does an invoiced plan (its account manager changes it). Moving to a plan whose asset limit is below the active assets in use is `409`. Audited in the organisation audit log (`plan.changed`, as the person who did it) and counted in the sign-up funnel (`checkout_completed`).',
    body: jsonBody(S('PlanCheckout'), true, { plan: 'starter' }),
    problems: { 403: { codes: [...FORBIDDEN_CODES, 'checkout-unavailable'], text: 'No `organisation:manage`, or no checkout here (`checkout-unavailable`: invoiced plan, or no payment provider).' }, 409: { codes: ['conflict'], text: 'Already on this plan, or more active assets in use than the plan allows (retire some first).' } },
    success: { 200: okResp(200, 'The organisation\'s plan, changed.', S('OrganisationPlan'), { replay: false }) },
  });

  // ---- where the limits and the module flags are enforced
  const LIMIT_TEXT = 'No permission, or the plan allows no more active assets (`plan-limit-reached`: `Your plan allows N active assets. Retire assets or upgrade.`).';
  for (const id of ['createAsset', 'cloneAsset', 'restoreAsset', 'bulkRestoreAssets', 'updateAsset', 'bulkUpdateAssets', 'createAssetReceipt', 'commitImport', 'commitSnipeItRun']) add403(id, ['plan-limit-reached'], LIMIT_TEXT);
  add403('createLicense', ['plan-limit-reached'], 'No permission, or the plan allows no more software licences (Free: 25; `plan-limit-reached`).');
  add403('createUser', ['plan-limit-reached', 'plan-feature'], 'No permission, the plan allows no more login accounts (`plan-limit-reached`, only when an operator set a user limit), or a location-scoped role on a plan without location scoping (`plan-feature`).');
  add403('updateUser', ['plan-feature'], 'No permission, or a NEW location-scoped role assignment on a plan without location scoping (`plan-feature`; assignments that exist are kept).');
  add403('addUserRoleAssignment', ['plan-feature'], 'No permission, or a location-scoped role assignment on a plan without location scoping (`plan-feature`).');
  // Module flags: every operation of a module's tag (and the API keys) names its module; a module the plan leaves out
  // answers `403 plan-feature` on all of them. The dashboard (the home page) never belongs to a module.
  const MODULE_OF_TAG = { Stocktakes: 'stocktake', Repairs: 'maintenance', Imports: 'imports', Integrations: 'integrations', Webhooks: 'integrations', Reports: 'reports', Audit: 'audit_log' };
  for (const [path, item] of Object.entries(doc.paths)) {
    if (path.startsWith('/v1/dashboard')) continue;
    for (const op of Object.values(item)) {
      const module = MODULE_OF_TAG[op.tags?.[0]] ?? (/ApiKey/.test(op.operationId) ? 'api_access' : null);
      if (!module) continue;
      op['x-plan-module'] = module;
      add403(op.operationId, ['plan-feature'], `No permission, or the organisation\'s plan does not include the \`${module}\` module (\`plan-feature\`).`);
    }
  }
  S_.Problem.properties.limit_type = en(['assets', 'users', 'licenses'], { description: 'Extension member of `403 plan-limit-reached`: which limit.' });
  S_.Problem.properties.limit = int({ description: 'Extension member of `403 plan-limit-reached`: what the plan allows.' });
  S_.Problem.properties.current = int({ description: 'Extension member of `403 plan-limit-reached`: what is in use now.' });
  S_.Problem.properties.plan = str({ description: 'Extension member of `403 plan-limit-reached` and `plan-feature`: the plan in force (`free`, `starter`...).' });
  S_.Problem.properties.upgrade_url = str({ description: 'Extension member of `403 plan-limit-reached` and `plan-feature`: where the web app shows the plans (`/settings/plan`).' });
  S_.Problem.properties.feature = str({ description: 'Extension member of `403 plan-feature`: the module or feature the plan lacks (`location_scoping`, `reports`...).' });
  S_.Problem.properties.email = str({ description: 'Extension member of `403 second-free-organisation`: the verified email.' });
  S_.Problem.properties.organisation_name = str({ description: 'Extension member of `403 second-free-organisation`: the organisation waiting to be created.' });
  S_.Problem.properties.approval_requested = bool({ deprecated: true, description: 'Extension member of `403 second-free-organisation`. **Deprecated:** always `false` since 0.6.7 (there is no approval of a second Free organisation any more, ED-78 amendment of 2026-12-11); deprecated 2026-12-11, removed after the 6-month deprecation period (not before 2027-06-11). Do not rely on it; nothing replaces it (a second Free organisation needs a paid plan).' });
  S_.Problem.properties.checkout_available = bool({ description: 'Extension member of `403 second-free-organisation`: a paid plan can be chosen now (`POST /v1/signup/checkout`, or `plan` of `POST /v1/auth/new-organisation`).' });
  doc.info.description = doc.info.description.replace(
    /## Rate limits\nPer organisation \(ED-75\): all API keys of an organisation together may make a number of requests per minute \(a fixed one-minute window; the installation default `RATE_LIMIT_PER_MINUTE`, 120 in the Cloud beta;/,
    '## Rate limits\nPer organisation (ED-75): all API keys of an organisation together may make a number of requests per minute (a fixed one-minute window; the plan\'s rate (Free 60, Starter 120, Pro 600; ED-77), else for Enterprise its own limit or the installation default `RATE_LIMIT_PER_MINUTE`;',
  );
  doc.info.description += '\n\n## Plans and limits (ED-77)\nEvery organisation has a plan (`GET /v1/plan`): Free (250 active assets, 25 software licences), Starter (500), Pro (2,500), Enterprise (by agreement). Every organisation starts on Free; an operator sets another plan (there is no exemption). Only active assets count: retired, disposed and archived assets never do. At the limit, adding active assets (create, clone, receipts, restore, a status out of Retired, imports, the Snipe-IT importer) is refused with `403 plan-limit-reached`; reading, exporting, checking in, retiring and archiving always work. A module or feature the plan does not include answers `403 plan-feature` (`x-plan-module` names an operation\'s module).';

  // ---- operator console: the Plan action, the funnel (the approval of a second Free organisation was removed in 0.6.7)
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation, or the operator console is not enabled on this server.' };
  S_.OperatorPlan = obj({
    key: planKey({ examples: ['free'] }),
    name: str({ examples: ['Free'] }),
    payment: PAYMENT,
    contract_end: ndate({ description: 'End of the contract (operator-managed plans), inclusive.' }),
    lapsed: bool({ description: 'The contract ended and its grace passed: the Free limits apply until the plan is renewed.' }),
  }, ['key', 'name', 'payment', 'contract_end', 'lapsed'], { description: 'The organisation\'s plan as set (`key`); an organisation without one is on `free` (every organisation starts on Free; an operator sets another plan).' });
  S_.OperatorPlanDetail = obj({
    organisation_id: uuid(),
    plan_key: planKey(),
    payment: PAYMENT,
    asset_limit: { type: ['integer', 'null'], minimum: 0, description: 'Override of the plan\'s active-asset limit; `null` = the plan\'s own.' },
    user_limit: { type: ['integer', 'null'], minimum: 1, description: 'A limit of login accounts; `null` = the plan\'s own (unlimited).' },
    addons: arr(en(['saml'])),
    contract_start: ndate(),
    contract_end: ndate({ description: 'Inclusive. Reminders to the operators 30 and 7 days before; after it, without renewal, the grace and then the Free limits.' }),
    grace_days: { type: ['integer', 'null'], minimum: 0, maximum: 365, description: '`null` = the server default (`PLAN_GRACE_DAYS`, 14).' },
    note: nstr({ maxLength: 500, description: 'Invoice or purchase order number, or anything the next operator should know.' }),
    signup_email: nstr({ description: 'The verified email that created the organisation through self-service sign-up (decision 30).' }),
    effective: S('OrganisationPlanSummary'),
    updated_at: ndt(),
    updated_by: nstr({ description: 'The operator (email) or `checkout` / `signup`.' }),
  }, ['organisation_id', 'plan_key', 'payment', 'asset_limit', 'user_limit', 'addons', 'contract_start', 'contract_end', 'grace_days', 'note', 'signup_email', 'effective', 'updated_at', 'updated_by']);
  S_.OrganisationPlanSummary = obj({
    plan: obj({ key: planKey(), name: str() }, ['key', 'name']),
    lapsed: bool(),
    grace_ends_on: ndate(),
    limits: S('PlanLimits'),
    features: S('PlanFeatures'),
  }, ['plan', 'lapsed', 'grace_ends_on', 'limits', 'features'], { description: 'What the organisation gets now, after overrides, add-ons and a lapsed contract.' });
  S_.OperatorPlanUpdate = obj({
    plan_key: planKey(),
    payment: PAYMENT,
    asset_limit: { type: ['integer', 'null'], minimum: 0, maximum: 10000000, description: '`null` or absent: the plan\'s own.' },
    user_limit: { type: ['integer', 'null'], minimum: 1, maximum: 1000000 },
    addons: arr(en(['saml']), { maxItems: 1, description: '`saml` only on Pro (Enterprise includes it).' }),
    contract_start: ndate(),
    contract_end: ndate({ description: 'On or after `contract_start`. Changing it starts the reminders again.' }),
    grace_days: { type: ['integer', 'null'], minimum: 0, maximum: 365 },
    note: nstr({ maxLength: 500 }),
  }, ['plan_key', 'payment'], { additionalProperties: false, description: 'Replaces the organisation\'s plan settings (fields left out become `null` / empty).' });
  S_.OperatorFunnel = obj({
    days: int({ minimum: 1, maximum: 365 }),
    since: dt(),
    counts: obj({
      signup_started: int({ minimum: 0 }),
      email_verified: int({ minimum: 0 }),
      organisation_created: int({ minimum: 0 }),
      checkout_completed: int({ minimum: 0 }),
      first_asset: int({ minimum: 0, description: 'Of the organisations created by sign-up in the period: how many have a first asset (as last counted by the console).' }),
      hundred_assets: int({ minimum: 0 }),
      first_label_printed: int({ minimum: 0 }),
    }, ['signup_started', 'email_verified', 'organisation_created', 'checkout_completed', 'first_asset', 'hundred_assets', 'first_label_printed']),
  }, ['days', 'since', 'counts'], { description: 'The self-service activation funnel (M6-TOPS-01): counts only.' });

  addOp('/v1/operator/organisations/{id}/plan', 'get', {
    tag: 'Operator', id: 'getOperatorOrganisationPlan', summary: 'An organisation\'s plan settings', params: [ID], extensions: OPERATOR,
    description: 'The plan as set by an operator, sign-up or checkout (an organisation with none is on `free`), and what it gives now.',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The plan settings.', S('OperatorPlanDetail'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/plan', 'put', {
    tag: 'Operator', id: 'setOperatorOrganisationPlan', summary: 'Set an organisation\'s plan (Plan action)', params: [ID], idem: 'none', extensions: OPERATOR,
    description: 'Sets the plan by hand (plan decision 31, M6-BILL-05): the plan, how it is paid (`card` / `invoiced` / `none`), limit overrides, add-ons, the contract dates and a note (invoice or PO number). The organisation sees the change within 30 seconds; an invoiced plan\'s billing page says "Your plan is managed by your account manager". Audited (`operator.organisation.plan_set`, with the settings before and after).',
    body: jsonBody(S('OperatorPlanUpdate'), true, { plan_key: 'pro', payment: 'invoiced', asset_limit: 4000, addons: ['saml'], contract_start: '2027-01-01', contract_end: '2027-12-31', note: 'PO 2026-118' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 422: { codes: ['validation'], text: 'An add-on the plan does not take, a contract end before its start, `card` with a plan other than Starter or Pro, or `invoiced` with Free.' } },
    success: { 200: okResp(200, 'The new plan settings.', S('OperatorPlanDetail'), { replay: false }) },
  });
  addOp('/v1/operator/funnel', 'get', {
    tag: 'Operator', id: 'getOperatorFunnel', summary: 'The sign-up activation funnel', hasId: false, extensions: OPERATOR,
    description: 'Counts of the self-service funnel over the last `days` (default 30): sign-ups started, emails verified, organisations created, checkouts, and of those organisations how many reached the first asset, 100 assets and the first label sheet (the activation timestamps the console last counted).',
    params: [qp('days', int({ minimum: 1, maximum: 365, default: 30 }), 'The period, in days up to now.')],
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The funnel.', S('OperatorFunnel'), { replay: false }) },
  });
  const auditAction = S_.OperatorAuditEvent.properties.action;
  auditAction.description = auditAction.description.replace('`operator.organisation.reactivate`;', '`operator.organisation.reactivate`, `operator.organisation.plan_set` (ED-77), `operator.signup.free_approved` (ED-78; only in entries before 0.6.7, when the approval of a second Free organisation was removed); recorded by the system: `operator.organisation.plan_checkout` (a card plan activated by a verified Razorpay payment, ED-79), `operator.organisation.plan_payment` (Razorpay: a failed, recovered, cancelled or ended subscription), `operator.organisation.contract_reminder`, `operator.organisation.plan_lapsed` (the scheduler);');

  // ---- self-service sign-up (public), in two steps (ED-78 and its amendment of 2026-12-09)
  const SIGNUP_403 = { codes: ['signup-disabled'], text: 'Sign-up is switched off on this server.' };
  const SIGNUP_429 = { codes: ['too-many-requests'], text: 'Too many sign-ups or verification mails from this address or for this email today, or too many organisations created by this email or address today. See `Retry-After`.' };
  S_.SignupStatus = obj({
    enabled: bool({ description: '`false`: the server takes no sign-ups (`SIGNUP_ENABLED`); the web hides "Sign up" and "Create an organisation".' }),
    form_token: nstr({ description: 'Send back unchanged in `POST /v1/signup` (a signed timestamp: a form sent back within 3 seconds, or after a day, is not taken). `null` when sign-up is off.' }),
  }, ['enabled', 'form_token']);
  S_.SignupRequest = obj({
    display_name: str({ minLength: 1, maxLength: 200, description: 'Your name.' }),
    email: str({ format: 'email', maxLength: 320 }),
    password: str({ format: 'password', minLength: 1, maxLength: 1024, description: 'The password policy of the sign-in applies (`GET /v1/auth/password-policy`).' }),
    form_token: str({ minLength: 10, maxLength: 1000, description: 'From `GET /v1/signup`.' }),
    website: str({ maxLength: 200, description: 'Leave empty. A field people never see: a form that fills it is taken as a robot\'s (answered the same, nothing sent).' }),
    accept_terms: bool({ const: true, description: '[0.8.5, lawyer brief F-6] "I agree to the Terms of Service and the Privacy policy": must be `true` (`422` at `/accept_terms` otherwise). The time and the version of the texts (`LEGAL_TERMS_VERSION`) are kept with the sign-up and on the login it creates or joins (exported with the organisation\'s data, Users file).' }),
  }, ['display_name', 'email', 'password', 'form_token', 'accept_terms'], { additionalProperties: false, description: 'Your own details only: the organisation comes in the second step, after the email is verified.' });
  S_.SignupAccepted = obj({
    status: en(['verification_sent']),
    email: str({ format: 'email' }),
  }, ['status', 'email'], { description: 'Always the same answer, whatever happened (the address is never confirmed or denied to the sender): a mail with a link goes to the address when it may sign up.' });
  S_.SignupResend = obj({ email: str({ format: 'email', maxLength: 320 }) }, ['email'], { additionalProperties: false });
  const TOKEN = str({ minLength: 16, maxLength: 1000, description: 'From the link in the mail, or `signup.token` of a sign-in that resumed the sign-up (`POST /v1/auth/login`, ED-78 2026-12-09).' });
  const ORG_NAME = str({ minLength: 1, maxLength: 200, description: 'The organisation\'s name (shown in the app, in mails and on labels; it can be changed later).' });
  S_.SignupToken = obj({ token: TOKEN }, ['token'], { additionalProperties: false });
  S_.SignupPassword = obj({
    token: str({ minLength: 16, maxLength: 1000, description: 'From the link in the mail (a sign-in\'s token is refused: `403`).' }),
    password: str({ format: 'password', minLength: 1, maxLength: 1024 }),
  }, ['token', 'password'], { additionalProperties: false });
  const BROWSER_ZONE = str({ maxLength: 100, examples: ['Asia/Kolkata'], description: '[ED-84, 0.6.9] The browser\'s time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`): the new organisation\'s day and mail hour follow it. Never refused: a zone of the list is stored under its current IANA name, anything else (or none) gives `Asia/Kolkata`. Changed later in Settings > Organisation.' });
  S_.SignupOrganisationCreate = obj({ token: TOKEN, organisation_name: ORG_NAME, time_zone: BROWSER_ZONE }, ['token', 'organisation_name'], { additionalProperties: false });
  S_.SignupJoin = obj({
    token: TOKEN,
    invitation_id: uuid('`id` of one of the step\'s `invitations`.'),
  }, ['token', 'invitation_id'], { additionalProperties: false });
  S_.SignupCheckout = obj({
    token: TOKEN,
    plan: en(['starter', 'pro']),
    organisation_name: { ...ORG_NAME, description: 'The organisation to create; without it, the name of the refused creation.' },
    time_zone: BROWSER_ZONE,
  }, ['token', 'plan'], { additionalProperties: false });
  S_.OpenInvitation = obj({
    id: uuid('Send as `invitation_id` to join.'),
    organisation_name: str(),
    role_name: str({ description: 'The role the invitation gives.' }),
    expires_at: dt(),
  }, ['id', 'organisation_name', 'role_name', 'expires_at'], { description: 'An organisation that invited this email and is waiting for the person to join.' });
  S_.CreateOrganisationStep = obj({
    email: str({ format: 'email', description: 'The verified email (of the link, or of the sign-in).' }),
    display_name: str(),
    organisation_name: nstr({ description: 'The organisation waiting for a paid plan (a refused creation of a second Free organisation); `null` otherwise.' }),
    approval_requested: bool({ deprecated: true, description: '**Deprecated:** always `false` since 0.6.7 (there is no approval of a second Free organisation any more, ED-78 amendment of 2026-12-11); deprecated 2026-12-11, removed after the 6-month deprecation period (not before 2027-06-11). Do not rely on it; nothing replaces it (a second Free organisation needs a paid plan).' }),
    checkout_available: bool({ description: 'A paid plan can be chosen now (the placeholder checkout while no payment provider is chosen).' }),
    finish_by: ndt({ description: 'Sign-up: until when the link works for this step (`SIGNUP_FINISH_DAYS` after it was first opened). `null` in the app.' }),
    password_confirmed: bool({ description: 'The holder of the link confirmed the password chosen at sign-up, or set a new one (ED-78, 2026-12-09). While `false`, creating or joining answers `403 signup-password-required`: confirm it with `POST /v1/signup/password` or set a new one with `POST /v1/signup/password/new` first. Always `true` after signing in and in the app.' }),
    invitations: arr(S('OpenInvitation'), { description: 'Organisations that invited this email (open invitations, by name): shown first, so an invited person joins instead of creating a duplicate. In the app, the current organisation is left out.' }),
  }, ['email', 'display_name', 'organisation_name', 'approval_requested', 'checkout_available', 'finish_by', 'password_confirmed', 'invitations'], { description: 'The second step: create an organisation, or join one that invited the email.' });
  const TOKEN_404 = { codes: ['token-invalid'], text: 'Unknown link, or the sign-up was already finished.' };
  const TOKEN_410 = { codes: ['token-expired'], text: 'The link expired (48 hours, or 7 days after it was first opened): sign up again. A sign-in\'s token after its 30 minutes: sign in again.' };
  const SIGNED_IN = { 201: { description: 'Done: the person is signed in there.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('LoginResponse') } } } };
  const SECOND_FREE = 'One Free organisation per person (decision 30): when the email already created a Free organisation the answer is `403 second-free-organisation` (the name is kept with the request) and it needs a paid plan (`POST /v1/signup/checkout`). There is no customer request for approval (founder decision 2026-12-10; `POST /v1/signup/approval-request` and `POST /v1/auth/new-organisation/approval-request` were removed in 0.6.2 and answer `404`), and since 0.6.7 no operator approval either (founder decision 2026-12-11): for an exception an operator creates the organisation in the operator console and invites the person as its owner.';

  addOp('/v1/signup', 'get', {
    tag: 'Sign-up', id: 'getSignupStatus', summary: 'Whether sign-up is open, and a form token', anon: true, noAuthError: true, hasId: false,
    description: 'Public. Whether this server takes self-service sign-ups (`SIGNUP_ENABLED`: on in development and tests, off in production until the launch) and a fresh form token for the timing check.',
    problems: { 429: SIGNUP_429 },
    success: { 200: okResp(200, 'Sign-up status.', S('SignupStatus'), { replay: false }) },
  });
  addOp('/v1/signup', 'post', {
    tag: 'Sign-up', id: 'signUp', summary: 'Sign up with your own details (the email is verified first)', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (M6-TOPS-01, ED-78). The first step: your name, email and password. Nothing is created yet: the request waits until the email is verified, and a link (valid 48 hours) goes to the address; the link opens the second step (`POST /v1/signup/verify`). Signing up again with the same email while a request waits only sends a new link: it never replaces the password or the name (2026-12-09: anybody can send this form with any email; the password is used only once the holder of the link confirmed it). The answer is always `202` with the same body (it never tells whether the address has an account). Robots: a filled `website` field, or a form sent back within 3 seconds of `GET /v1/signup` or after a day, is answered the same and nothing is sent. Limits per day: sign-ups and mails per email and per address (`429`). The password policy applies (`422` at `/password`).',
    body: jsonBody(S('SignupRequest'), true, { display_name: 'Ana Silva', email: 'ana.silva@example.org', password: 'correct horse battery staple', form_token: 'ft_example_only_1733736600000_0f3c2a', website: '', accept_terms: true }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: SIGNUP_403, 422: { codes: ['validation'], text: 'A field is missing or wrong; the Terms of Service and Privacy policy not accepted at `/accept_terms`; a rejected password at `/password` (`too-short`, `too-long`, `repetitive`, `breached`).' }, 429: SIGNUP_429 },
    success: { 202: okResp(202, 'A verification link was mailed (if the address may sign up).', S('SignupAccepted'), { replay: false }) },
  });
  addOp('/v1/signup/resend', 'post', {
    tag: 'Sign-up', id: 'resendSignupVerification', summary: 'Send the link again', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public. A new link for the newest sign-up of the email that is not finished yet (waiting for its link, for its second step or for a paid plan; the old link stops working). Also "Send again" after signing in with the email and password of a sign-up whose email is not confirmed (`signup_verification_required`). Always `202`; limited per email and per address per day.',
    body: jsonBody(S('SignupResend'), true, { email: 'ana.silva@example.org' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: SIGNUP_403, 422: { codes: ['validation'], text: 'Not an email address.' }, 429: SIGNUP_429 },
    success: { 202: okResp(202, 'Sent again (if there was a sign-up to finish).', S('SignupAccepted'), { replay: false }) },
  });
  addOp('/v1/signup/verify', 'post', {
    tag: 'Sign-up', id: 'verifySignup', summary: 'Verify the email: the second step', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public. Verifies the email of the link (counted once in the funnel) and answers the second step: who, the organisation waiting for a paid plan if any, and the organisations that invited this email (shown first so an invited person joins instead of creating a duplicate). The first opening of a link gives the person `SIGNUP_FINISH_DAYS` (7) to finish; until then the same link opens the step again. Signing in with the email and password of the sign-up gives the same step and a token that every route of the step takes in place of the link\'s (`POST /v1/auth/login`, `signup_organisation_required`). Nothing is created here.',
    body: jsonBody(S('SignupToken'), true, { token: 'tok_from_the_email_link_example_only' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: SIGNUP_403, 404: TOKEN_404, 410: TOKEN_410, 422: { codes: ['validation'], text: 'No token.' }, 429: SIGNUP_429 },
    success: { 200: okResp(200, 'The second step.', S('CreateOrganisationStep'), { replay: false }) },
  });
  addOp('/v1/signup/password', 'post', {
    tag: 'Sign-up', id: 'confirmSignupPassword', summary: 'Confirm the password you chose at sign-up', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-78, 2026-12-09). The holder of the link (the mailbox) types the password chosen at sign-up; from then on it is theirs: creating or joining from the link, and signing in to finish, use it. Needed once per sign-up (`password_confirmed` of the step). A wrong password is `422` at `/password` (code `incorrect`), five a window per sign-up `429`, each in the security log. Only the link\'s token (`403` for a sign-in\'s).',
    body: jsonBody(S('SignupPassword'), true, { token: 'tok_from_the_email_link_example_only', password: 'correct horse battery staple' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: { codes: ['signup-disabled', 'forbidden'], text: 'Sign-up is off, or the token is a sign-in\'s.' }, 404: TOKEN_404, 410: TOKEN_410, 422: { codes: ['validation'], text: 'Not the password chosen at sign-up (`/password`, code `incorrect`).' }, 429: SIGNUP_429 },
    success: { 200: okResp(200, 'Confirmed: the step, `password_confirmed` true.', S('CreateOrganisationStep'), { replay: false }) },
  });
  addOp('/v1/signup/password/new', 'post', {
    tag: 'Sign-up', id: 'setSignupPassword', summary: 'Set a new password for your sign-up', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-78, 2026-12-09). "Forgot the password you chose? Set a new one": the holder of the link (the mailbox) replaces the sign-up\'s password under the sign-in\'s password policy; it counts as confirmed. The password held before (whoever sent the form) stops working, and so do the tokens of a sign-in that resumed the sign-up. Only the link\'s token (`403` for a sign-in\'s).',
    body: jsonBody(S('SignupPassword'), true, { token: 'tok_from_the_email_link_example_only', password: 'a new long passphrase of mine' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: { codes: ['signup-disabled', 'forbidden'], text: 'Sign-up is off, or the token is a sign-in\'s.' }, 404: TOKEN_404, 410: TOKEN_410, 422: { codes: ['validation'], text: 'The password policy (`/password`: `too-short`, `too-long`, `repetitive`, `breached`).' }, 429: SIGNUP_429 },
    success: { 200: okResp(200, 'Set: the step, `password_confirmed` true.', S('CreateOrganisationStep'), { replay: false }) },
  });
  addOp('/v1/signup/organisation', 'post', {
    tag: 'Sign-up', id: 'createSignupOrganisation', summary: 'Create your organisation (Free)', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public. Creates the organisation in seconds (the tenant bootstrap of the CLI and the operator console) on the **Free** plan, with the person as its active Administrator and the password chosen at sign-up, and signs them in (cookie + `csrf_token`, like the sign-in); the first-run set-up guide opens on the dashboard. The link then stops working. ' + SECOND_FREE + ' Limits per day of organisations created per email and per address (`429`, recorded in the security log).',
    body: jsonBody(S('SignupOrganisationCreate'), true, { token: 'tok_from_the_email_link_example_only', organisation_name: 'Oak Valley School' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: { codes: ['signup-disabled', 'second-free-organisation', 'signup-password-required'], text: 'Sign-up is off, the email already created a Free organisation, or the password was not confirmed from the link yet.' }, 404: TOKEN_404, 410: TOKEN_410, 422: { codes: ['validation'], text: 'No token, or no organisation name; or the Terms of Service and Privacy policy not accepted while asked (pointer `/accept_terms`, 0.8.7).' }, 429: SIGNUP_429 },
    success: SIGNED_IN,
  });
  addOp('/v1/signup/join', 'post', {
    tag: 'Sign-up', id: 'joinSignupInvitation', summary: 'Join an organisation that invited you', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public. Accepts one of the step\'s open invitations with the password chosen at sign-up (the verified link proves the mailbox the invitation went to) and signs the person in to that organisation. The sign-up is finished (the link stops working); other invitations stay open (their own mails, or Create an organisation in the app). Joining is never limited by the Free rule.',
    body: jsonBody(S('SignupJoin'), true, { token: 'tok_from_the_email_link_example_only', invitation_id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: { codes: ['signup-disabled', 'signup-password-required'], text: 'Sign-up is off, or the password was not confirmed from the link yet.' }, 404: { codes: ['token-invalid', 'not-found', 'invitation-not-found'], text: 'Unknown or finished link, or the invitation is not open any more.' }, 410: { codes: ['token-expired', 'invitation-expired'], text: 'The link or the invitation expired.' }, 422: { codes: ['validation'], text: 'No token or invitation; or the Terms of Service and Privacy policy not accepted while asked (pointer `/accept_terms`, 0.8.7).' }, 429: SIGNUP_429 },
    success: SIGNED_IN,
  });
  S_.SignupFederatedRequest = obj({
    ticket: str({ minLength: 16, maxLength: 4000, description: '`federated.ticket` of the `signup_details_required` answer of `POST /v1/auth/federated/callback` (30 minutes).' }),
    display_name: str({ minLength: 1, maxLength: 200, description: 'Your name (the provider\'s is a suggestion).' }),
    password: str({ format: 'password', minLength: 1, maxLength: 1024, description: 'Every account keeps a password (ED-98): it confirms sensitive changes and still signs in if the provider account is lost. The password policy applies.' }),
    accept_terms: bool({ const: true, description: '"I agree to the Terms of Service and the Privacy policy": must be `true` (`422` at `/accept_terms` otherwise), recorded as for `POST /v1/signup`.' }),
  }, ['ticket', 'display_name', 'password', 'accept_terms'], { additionalProperties: false });
  addOp('/v1/signup/federated', 'post', {
    tag: 'Sign-up', id: 'signUpFederated', summary: 'Sign up with Google or Microsoft (the provider verified the email)', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public (ED-98). After "Sign up with Google / Microsoft" answered `signup_details_required`: the provider verified the email, so no link is mailed and the second step follows at once (`signup_organisation_required` with a 30-minute `signup.token`, exactly like a sign-in that resumed a verified sign-up). Your name, a password and the Terms are still asked. The login the step creates (`POST /v1/signup/organisation`, `/checkout`) or joins (`/join`) is linked to the provider account (`linked_via: signup`), so it signs in with it from then on. The daily limits of `POST /v1/signup` apply.',
    body: jsonBody(S('SignupFederatedRequest'), true, { ticket: 'fx.sealed-ticket-example-only', display_name: 'Ana Silva', password: 'correct horse battery staple', accept_terms: true }),
    problems: { 400: { codes: ['federated-state-invalid', 'bad-request'], text: 'The ticket expired or is not ours.' }, 403: { codes: ['signup-disabled', 'federated-email-unverified'], text: 'Sign-up is off, or the ticket\'s email was not verified by the provider.' }, 422: { codes: ['validation'], text: 'A field is missing or wrong; the Terms not accepted at `/accept_terms`; a rejected password at `/password`.' }, 429: SIGNUP_429 },
    success: { 200: okResp(200, 'The second step (`signup_organisation_required`).', S('LoginResponse'), { replay: false }) },
  });
  addOp('/v1/signup/checkout', 'post', {
    tag: 'Sign-up', id: 'checkoutSignup', summary: 'Create your organisation on a paid plan (placeholder checkout)', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public. **Placeholder until the payment provider is chosen (F-17, ED-77):** with the built-in fake provider (development and tests only) it creates the organisation on Starter or Pro paid by `card` without any payment, and signs the person in. Without a provider: `403 checkout-unavailable`. The daily limits of organisations created apply.',
    body: jsonBody(S('SignupCheckout'), true, { token: 'tok_from_the_email_link_example_only', plan: 'starter', organisation_name: 'Pine Ridge School' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 403: { codes: ['signup-disabled', 'checkout-unavailable', 'signup-password-required'], text: 'Sign-up is off, there is no payment provider, or the password was not confirmed from the link yet.' }, 404: TOKEN_404, 410: TOKEN_410, 422: { codes: ['validation'], text: 'No token or plan, or no organisation name; or the Terms of Service and Privacy policy not accepted while asked (pointer `/accept_terms`, 0.8.7).' }, 429: SIGNUP_429 },
    success: SIGNED_IN,
  });

  // ---- "Create an organisation" for a signed-in person (ED-78 amendment of 2026-12-09)
  S_.NewOrganisationCreate = obj({
    organisation_name: ORG_NAME,
    plan: en(['free', 'starter', 'pro'], { description: 'Default `free`. `starter` / `pro`: the placeholder checkout (the fake provider in development and tests; `403 checkout-unavailable` without a provider).' }),
    time_zone: BROWSER_ZONE,
  }, ['organisation_name'], { additionalProperties: false });
  S_.NewOrganisationJoin = obj({ invitation_id: uuid('`id` of one of the step\'s `invitations`.') }, ['invitation_id'], { additionalProperties: false });
  const IN_APP = 'Browser sessions only (the web\'s user menu), not on an organisation\'s own hostname (`403`); `SIGNUP_ENABLED` governs it like the public sign-up (`403 signup-disabled`).';
  const SWITCHES = ' The new login of the same email gets the password of the current one (copied on the server: nothing is typed again; the live sign-in proves the mailbox owner, as for Switch organisation, ED-59); then the browser session switches there exactly like `POST /v1/auth/switch` (a new cookie and `csrf_token`, the absolute end of the current sign-in kept, the current session ended, audited in both organisations).';
  const SWITCHED = (code) => ({ [code]: { description: 'Done: the browser session is now the new organisation\'s (with the new session cookie).', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('SwitchOrganisationResponse') } } } });
  const IN_APP_403 = { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'signup-disabled'], text: 'Not a browser session, a bad CSRF token, a limited session, an organisation\'s own hostname, or sign-up is off.' };
  addOp('/v1/auth/new-organisation', 'get', {
    tag: 'Auth', id: 'getNewOrganisationStep', summary: 'Create an organisation: the step', selfService: true, hasId: false,
    description: 'The "Create your organisation" step for the signed-in person\'s email: the organisation waiting for a paid plan if any, and the other organisations that invited this email. ' + IN_APP,
    problems: { 403: IN_APP_403 },
    success: { 200: okResp(200, 'The step.', S('CreateOrganisationStep'), { replay: false }) },
  });
  addOp('/v1/auth/new-organisation', 'post', {
    tag: 'Auth', id: 'createNewOrganisation', summary: 'Create an organisation and switch to it', selfService: true, idem: 'none', conflict: false, hasId: false,
    description: 'Creates an organisation (the tenant bootstrap; the person its active Administrator; the set-up guide open) on Free, or on a paid plan through the placeholder checkout. One Free organisation per person (decision 30): `403 second-free-organisation`, then a paid plan. The daily limits of organisations created per email and per address apply (`429`, in the security log).' + SWITCHES + ' ' + IN_APP + SECRET_NOTE,
    body: jsonBody(S('NewOrganisationCreate'), true, { organisation_name: 'Pine Ridge School' }),
    problems: { 403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'signup-disabled', 'second-free-organisation', 'checkout-unavailable'], text: 'Not allowed here (see above), the email already created a Free organisation, or no payment provider for a paid plan.' }, 422: { codes: ['validation'], text: 'No organisation name; or the Terms of Service and Privacy policy not accepted while asked (pointer `/accept_terms`, 0.8.6).' }, 429: SIGNUP_429 },
    success: SWITCHED(201),
  });
  addOp('/v1/auth/new-organisation/join', 'post', {
    tag: 'Auth', id: 'joinNewOrganisationInvitation', summary: 'Join an organisation that invited you, and switch to it', selfService: true, idem: 'none', conflict: false, hasId: false,
    description: 'Accepts one of the step\'s open invitations for the signed-in person\'s email.' + SWITCHES + ' ' + IN_APP + SECRET_NOTE,
    body: jsonBody(S('NewOrganisationJoin'), true, { invitation_id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }),
    problems: { 403: IN_APP_403, 404: { codes: ['not-found', 'invitation-not-found'], text: 'The invitation is not open any more.' }, 410: { codes: ['invitation-expired'], text: 'The invitation expired.' }, 422: { codes: ['validation'], text: 'No invitation; or the Terms of Service and Privacy policy not accepted while asked (pointer `/accept_terms`, 0.8.6).' } },
    success: SWITCHED(200),
  });
  for (const code of ['token-invalid', 'token-expired']) {
    doc['x-problem-codes'][code].description += ' Also: a sign-up verification link (`/v1/signup/*`, ED-78).';
  }
  // 0.8.6 (AUDIT B.129, lawyer brief F-6, founder decision 2026-12-18): a signed-in person's new login carries their
  // acceptance of the Terms of Service and the Privacy policy in force, or the person is asked again
  const TERMS_CARRY = ' Since 0.8.6 (lawyer brief F-6) the new login is recorded with the person\'s acceptance of the Terms of Service and the Privacy policy: an earlier acceptance of the version in force (`LEGAL_TERMS_VERSION`) on any of their logins is copied with its own time; when there is none (never accepted, or only an older version) `accept_terms: true` is required, else `422` at `/accept_terms` and nothing is created, paid for or used up (`terms_acceptance_required` of `GET /v1/auth/new-organisation` says which). A tick sent anyway is recorded as accepted now. The `invitation.accepted` audit entry of the new organisation has `terms_version` and `terms_source` (`carried` or `accepted`).';
  const ACCEPT_TERMS_IN_APP = bool({ const: true, description: '[0.8.6, lawyer brief F-6] "I agree to the Terms of Service and the Privacy policy": required (`true`) when `terms_acceptance_required` of the step is true (`422` at `/accept_terms` otherwise); not needed when the person\'s acceptance of the texts in force is carried over.' });
  S_.NewOrganisationCreate.properties.accept_terms = ACCEPT_TERMS_IN_APP;
  S_.NewOrganisationJoin.properties.accept_terms = ACCEPT_TERMS_IN_APP;
  S_.CreateOrganisationStep.properties.terms_acceptance_required = bool({ example: false, description: '[0.8.6, lawyer brief F-6] Creating or joining here needs `accept_terms: true`: none of the signed-in person\'s logins accepted the Terms of Service and the Privacy policy in force (`LEGAL_TERMS_VERSION`; never, or only an older version). False: their acceptance is copied to the new login. In a sign-up\'s own step (0.8.7): true only when the sign-up holds no acceptance of the texts in force (a sign-up from before 0.8.5, or the texts changed since); false: the sign-up\'s acceptance is used.' });
  S_.CreateOrganisationStep.required.push('terms_acceptance_required');
  for (const id of ['createNewOrganisation', 'joinNewOrganisationInvitation']) opById(id).description += TERMS_CARRY;
  // 0.8.7 (AUDIT B.131, lawyer brief F-6): a sign-up's second step by the same rule when its request holds no acceptance
  // of the texts in force (a sign-up from before 0.8.5, or the texts changed since)
  const TERMS_SIGNUP = ' Since 0.8.7 (lawyer brief F-6) the login gets the sign-up\'s acceptance of the Terms of Service and the Privacy policy when it is of the version in force (`LEGAL_TERMS_VERSION`); when the sign-up holds none (a sign-up from before 0.8.5) or only an older version, `accept_terms: true` is required (`terms_acceptance_required` of the step says so), else `422` at `/accept_terms` and nothing is created, paid for or used up. The tick is recorded at that time on the sign-up and on the login (`terms_source: accepted` in the `invitation.accepted` audit entry).';
  const ACCEPT_TERMS_SIGNUP = bool({ const: true, description: '[0.8.7, lawyer brief F-6] "I agree to the Terms of Service and the Privacy policy": required (`true`) when `terms_acceptance_required` of the step is true (`422` at `/accept_terms` otherwise); not needed when the sign-up accepted the texts in force.' });
  for (const name of ['SignupOrganisationCreate', 'SignupJoin', 'SignupCheckout']) S_[name].properties.accept_terms = ACCEPT_TERMS_SIGNUP;
  for (const id of ['createSignupOrganisation', 'joinSignupInvitation', 'checkoutSignup']) opById(id).description += TERMS_SIGNUP;
  doc.tags.push({ name: 'Sign-up', description: 'Public self-service sign-up in two steps (M6-TOPS-01, ED-78): your own details, then after the email is verified create an organisation on the Free plan or join one that invited you; one Free organisation per person.' });
}
// [M6-PLANS] END

// [M6-RAZORPAY] BEGIN Razorpay payments (M6-BILL-01, M6-BILL-03; plan decision 33, ED-79): card plans through Razorpay
// subscriptions and Razorpay Checkout, the server-side verification of a payment, the signed webhook, cancelling a
// subscription, the invoices, the soft asset limit of paid card plans, and the operator's read-only view.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[M6-RAZORPAY] no operation ${id}`);
  };
  const CARD_PLAN = en(['starter', 'pro']);
  const INTERVAL = en(['monthly', 'yearly'], { description: 'How often the plan is paid. Default `monthly`.' });
  const PAY_ID = str({ pattern: '^pay_[A-Za-z0-9]{1,40}$', examples: ['pay_EXAMPLEonly0001'], description: '`razorpay_payment_id` from Razorpay Checkout\'s success handler.' });
  const SUB_ID = str({ pattern: '^sub_[A-Za-z0-9]{1,40}$', examples: ['sub_EXAMPLEonly0001'], description: '`razorpay_subscription_id` from Razorpay Checkout\'s success handler (the `subscription_id` of the `checkout`).' });
  const SIGNATURE = str({ pattern: '^[0-9a-fA-F]{64}$', examples: ['5f1c0a3e9b7d2c4a6e8f0b1d3c5e7a9f2b4d6c8e0a1f3b5d7c9e2a4f6b8d0c1e'], description: '`razorpay_signature` from Razorpay Checkout: HMAC-SHA256 of `payment_id|subscription_id`, checked on the server (never trusted as such).' });
  const PROVIDER_502 = { codes: ['payment-provider-error'], text: 'Razorpay could not be reached or refused the request. Nothing was changed; try again.' };
  const VERIFY_400 = { codes: ['bad-request', 'payment-verification-failed'], text: 'Malformed body, or the payment could not be verified (`payment-verification-failed`: not this organisation\'s subscription, a signature that does not match, not paid on the configured plan).' };

  S_.PlanPrice = obj({
    amount: int({ minimum: 1, examples: [100], description: 'In minor units (paise for INR).' }),
    currency: str({ pattern: '^[A-Z]{3}$', examples: ['INR'] }),
  }, ['amount', 'currency'], { description: 'A price as the payment provider holds it (the Razorpay plan of the card plan and interval).' });
  S_.PlanOfferPrices = obj({
    monthly: nref('PlanPrice'),
    yearly: nref('PlanPrice'),
  }, ['monthly', 'yearly'], { description: 'The price per interval; `null` = no price is set yet (founder decision F-23: prices come only from the Razorpay plans the operator configured), and that interval cannot be bought ("Prices are not set yet").' });
  S_.PlanOffer.properties.prices = { oneOf: [S('PlanOfferPrices'), { type: 'null' }], description: 'Card plans (Starter, Pro): the prices of the payment provider. `null` for Free and Enterprise.' };
  S_.PlanOffer.required.push('prices');

  S_.ProviderCheckout = obj({
    provider: en(['razorpay']),
    key_id: str({ pattern: '^rzp_[A-Za-z0-9_]{6,60}$', examples: ['rzp_EXAMPLEonlyKeyId'], description: 'Razorpay\'s PUBLIC key id (the `key` option of Razorpay Checkout). The key secret never leaves the server.' }),
    subscription_id: SUB_ID,
    plan: CARD_PLAN,
    interval: INTERVAL,
    name: str({ examples: ['Axemtra'], description: 'What Razorpay Checkout shows as the merchant.' }),
    description: str({ examples: ['Starter plan, monthly'] }),
    prefill: obj({ name: nstr({ examples: ['Maria Lopez'] }), email: nstr({ examples: ['maria.lopez@example.org'] }) }, ['name', 'email']),
    notes: { type: 'object', additionalProperties: str({ maxLength: 256 }), description: 'Notes recorded on the subscription (our checkout id, the plan; the organisation or sign-up). The server never relies on them alone: it looks the subscription up in its own records.', examples: [{ checkout_id: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f', plan: 'starter', interval: 'monthly' }] },
  }, ['provider', 'key_id', 'subscription_id', 'plan', 'interval', 'name', 'description', 'prefill', 'notes'], { description: 'What the page needs to open Razorpay Checkout (checkout.js from checkout.razorpay.com) for a subscription. After a successful payment the page sends Razorpay\'s three values to the confirming operation; the plan changes only once the server verified them (or a signed webhook arrived).' });
  S_.CardSubscription = obj({
    provider: en(['razorpay']),
    subscription_id: SUB_ID,
    status: en(['created', 'authenticated', 'active', 'pending', 'halted', 'cancelled', 'completed', 'expired', 'paused'], { description: 'Razorpay\'s status of the subscription.' }),
    plan: CARD_PLAN,
    interval: INTERVAL,
    payment_state: en(['paid', 'payment_failed', 'cancelled'], { description: '`paid`; `payment_failed`: a renewal payment failed, the plan works until the grace ends (`contract.grace_ends_on`), update the payment method at `update_payment_url`; `cancelled`: the subscription ended.' }),
    current_period_end: ndate({ description: 'The end of the period paid for.' }),
    renews_on: ndate({ description: 'The next renewal (charged automatically); `null` when the subscription ends at the period end or has ended.' }),
    cancel_at_period_end: bool({ description: 'Cancel subscription was chosen: the plan stays until `current_period_end`, then the grace, then Free.' }),
    update_payment_url: nstr({ examples: ['https://rzp.io/i/EXAMPLEonly'], description: 'Razorpay\'s page to authorise a new payment method after a failed payment; `null` otherwise.' }),
  }, ['provider', 'subscription_id', 'status', 'plan', 'interval', 'payment_state', 'current_period_end', 'renews_on', 'cancel_at_period_end', 'update_payment_url'], { description: 'The card subscription behind a plan paid through Razorpay (Administrators only).' });
  S_.PlanSoftLimit = obj({
    assets_ceiling: int({ minimum: 0, examples: [600], description: 'Active assets allowed while the soft limit runs (`PLAN_SOFT_LIMIT_PERCENT`, 20 %, above the limit).' }),
    over_since: dt({ description: 'When the organisation went over its active-asset limit.' }),
    ends_at: dt({ description: 'From then on adding active assets is refused (`403 plan-limit-reached`) until the organisation is back under its limit or on a bigger plan (`PLAN_SOFT_LIMIT_DAYS`, 30 days).' }),
  }, ['assets_ceiling', 'over_since', 'ends_at'], { description: 'The soft asset limit of a paid card plan (Starter or Pro paid by card, ED-79) while the organisation is over its active-asset limit.' });
  const plan = S_.OrganisationPlan;
  plan.properties.payment_provider = en(['none', 'fake', 'razorpay'], { description: 'The payment provider of this server: `razorpay` (card plans through Razorpay Checkout), `fake` (development and tests: no payment), `none`.' });
  plan.properties.subscription = { oneOf: [S('CardSubscription'), { type: 'null' }], description: 'The Razorpay subscription of a card plan; only for Administrators (`null` for everybody else and for plans not paid through Razorpay).' };
  plan.properties.soft_limit = { oneOf: [S('PlanSoftLimit'), { type: 'null' }], description: '`null` unless a paid card plan is over its active-asset limit (the soft limit runs, ED-79).' };
  plan.properties.checkout = { ...S('ProviderCheckout'), description: 'Only in the answer of `POST /v1/plan/checkout` with Razorpay: open Razorpay Checkout with it; the plan is not changed yet.' };
  plan.required.push('payment_provider', 'subscription', 'soft_limit');
  const warnings = plan.properties.warnings;
  warnings.items.enum.splice(2, 0, 'assets_over_limit');
  warnings.description = warnings.description.replace('`*_at_limit`: nothing more can be added;', '`*_at_limit`: nothing more can be added; `assets_over_limit`: a paid card plan over its limit while the soft limit runs (`soft_limit`);');
  plan.properties.checkout_available.description = '`true` when `POST /v1/plan/checkout` can be used: a payment provider is set up and the plan is not invoiced. With Razorpay, an offer whose `prices` are `null` still cannot be bought ("Prices are not set yet").';
  S_.PlanCheckout.properties.interval = INTERVAL;
  S_.PlanCheckoutConfirm = obj({ razorpay_payment_id: PAY_ID, razorpay_subscription_id: SUB_ID, razorpay_signature: SIGNATURE }, ['razorpay_payment_id', 'razorpay_subscription_id', 'razorpay_signature'], { additionalProperties: false });
  S_.PlanInvoice = obj({
    id: str({ examples: ['inv_EXAMPLEonly0001'] }),
    subscription_id: { ...SUB_ID, type: ['string', 'null'] },
    status: str({ examples: ['paid'], description: 'Razorpay\'s invoice status (`paid`, `issued`, `partially_paid`, `cancelled`, `expired`...).' }),
    amount: int({ minimum: 0, examples: [100], description: 'Minor units (paise).' }),
    amount_paid: { type: ['integer', 'null'], minimum: 0, examples: [100] },
    currency: str({ examples: ['INR'] }),
    issued_at: ndt(),
    paid_at: ndt(),
    period_start: ndate(),
    period_end: ndate(),
    url: nstr({ examples: ['https://rzp.io/i/EXAMPLEonly'], description: 'Razorpay\'s hosted invoice (receipt) page.' }),
  }, ['id', 'subscription_id', 'status', 'amount', 'amount_paid', 'currency', 'issued_at', 'paid_at', 'period_start', 'period_end', 'url']);
  S_.PlanInvoiceList = obj({ data: arr(S('PlanInvoice')) }, ['data']);
  S_.PaymentRequired = obj({
    status: en(['payment_required']),
    checkout: S('ProviderCheckout'),
  }, ['status', 'checkout'], { description: 'Pay at Razorpay first: open Razorpay Checkout with `checkout`, then send the same request again with Razorpay\'s `razorpay_payment_id`, `razorpay_subscription_id` and `razorpay_signature`. Nothing was created yet.' });
  for (const name of ['SignupCheckout', 'NewOrganisationCreate']) {
    Object.assign(S_[name].properties, {
      interval: INTERVAL,
      razorpay_payment_id: PAY_ID,
      razorpay_subscription_id: SUB_ID,
      razorpay_signature: SIGNATURE,
    });
  }
  S_.OperatorPlanSubscription = obj({
    provider: en(['razorpay']),
    subscription_id: SUB_ID,
    status: S_.CardSubscription.properties.status,
    plan: CARD_PLAN,
    interval: INTERVAL,
    verified_at: ndt({ description: 'When a payment of it was verified (checkout signature or signed webhook).' }),
    current_period_end: ndt(),
    cancel_at_period_end: bool(),
    payment_failed_at: ndt(),
    created_at: dt(),
  }, ['provider', 'subscription_id', 'status', 'plan', 'interval', 'verified_at', 'current_period_end', 'cancel_at_period_end', 'payment_failed_at', 'created_at'], { description: 'Read-only: the organisation\'s newest Razorpay subscription (ED-79). Change or refund it on the Razorpay dashboard.' });
  S_.OperatorPlanDetail.properties.subscription = { oneOf: [S('OperatorPlanSubscription'), { type: 'null' }], description: 'The organisation\'s newest Razorpay subscription; `null` when it never paid by card through Razorpay.' };
  S_.OperatorPlanDetail.required.push('subscription');

  // ---- the plan page
  const checkout = opById('checkoutOrganisationPlan');
  checkout.summary = 'Move to a paid plan by card';
  checkout.description = 'Starts paying for Starter or Pro (`interval` monthly or yearly). **Razorpay** (`payment_provider: razorpay`, plan decision 33, ED-79): creates a Razorpay subscription for this organisation and answers the plan, unchanged, with `checkout`: open Razorpay Checkout with it, then send Razorpay\'s three values to `POST /v1/plan/checkout/confirm`; the plan changes only once the payment is verified there (or Razorpay\'s signed webhook arrives). A plan and interval without a price (`prices` `null`) answers `403 checkout-unavailable` ("Prices are not set yet"). **Change plan** (Starter <-> Pro, or the interval) is a new subscription that replaces the current one once paid: the old one is cancelled at once, with no proration (the unused days of the old period are not refunded). **The fake provider** (development and tests only; refused when `NODE_ENV=production`) changes the plan at once without any payment. Without a provider it answers `403 checkout-unavailable`, and so does an invoiced plan (its account manager changes it). Moving to a plan whose asset limit is below the active assets in use is `409`. Audited in the organisation audit log (`plan.changed`) and counted in the sign-up funnel (`checkout_completed`).';
  checkout.responses['403'] = specificProblem('403', ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'checkout-unavailable'], 'No `organisation:manage`, or no checkout here (`checkout-unavailable`: invoiced plan, no payment provider, or no price set for the plan).');
  checkout.responses['502'] = specificProblem('502', PROVIDER_502.codes, PROVIDER_502.text);
  checkout.responses['200'].description = 'The organisation\'s plan: changed (the fake provider), or unchanged with `checkout` (Razorpay: pay first).';

  addOp('/v1/plan/checkout/confirm', 'post', {
    tag: 'Organisation', id: 'confirmOrganisationPlanCheckout', summary: 'Confirm a Razorpay payment and change the plan', perm: 'organisation:manage', hasId: false, idem: 'none', conflict: false,
    description: 'After Razorpay Checkout\'s success handler: the server checks that the subscription is the one it created for THIS organisation (another organisation\'s id is refused like a bad signature), that `razorpay_signature` is Razorpay\'s HMAC-SHA256 of `razorpay_payment_id|subscription_id` under the key secret (constant time), and that Razorpay reports the subscription `authenticated` or `active` on the configured plan; then the plan changes (Starter or Pro, paid by `card`), audited in the organisation audit log (`plan.changed`) and the operator audit log (`operator.organisation.plan_checkout`). A replaced subscription (Change plan) is cancelled at Razorpay. Sending the same values again changes nothing. Every refusal is written to the security log.',
    body: jsonBody(S('PlanCheckoutConfirm'), true, { razorpay_payment_id: 'pay_EXAMPLEonly0001', razorpay_subscription_id: 'sub_EXAMPLEonly0001', razorpay_signature: '5f1c0a3e9b7d2c4a6e8f0b1d3c5e7a9f2b4d6c8e0a1f3b5d7c9e2a4f6b8d0c1e' }),
    problems: { 400: VERIFY_400, 403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'checkout-unavailable'], text: 'No `organisation:manage`, or this server does not use Razorpay (`checkout-unavailable`).' }, 502: PROVIDER_502 },
    success: { 200: okResp(200, 'The organisation\'s plan, changed.', S('OrganisationPlan'), { replay: false }) },
  });
  addOp('/v1/plan/subscription/cancel', 'post', {
    tag: 'Organisation', id: 'cancelOrganisationSubscription', summary: 'Cancel the card subscription at the end of the period', perm: 'organisation:manage', hasId: false, idem: 'none',
    description: 'Cancels the organisation\'s Razorpay subscription at the end of the period paid for (Razorpay `cancel_at_cycle_end`): nothing more is charged, the plan stays until `subscription.current_period_end`; then the grace (`BILLING_PAYMENT_GRACE_DAYS`, 7) and the Free limits. Audited (`plan.subscription_cancelled`, and in the operator audit log). Choosing a plan again before the end starts a new subscription.',
    problems: { 403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive'], text: 'No `organisation:manage`.' }, 404: { codes: ['not-found'], text: 'This server does not use Razorpay.' }, 409: { codes: ['conflict'], text: 'No card subscription to cancel, or it is already cancelled at the period end.' }, 502: PROVIDER_502 },
    success: { 200: okResp(200, 'The organisation\'s plan (`subscription.cancel_at_period_end` is `true`).', S('OrganisationPlan'), { replay: false }) },
  });
  addOp('/v1/plan/invoices', 'get', {
    tag: 'Organisation', id: 'listOrganisationInvoices', summary: 'The card plan\'s invoices (receipts)', perm: 'organisation:manage', hasId: false,
    description: 'The invoices Razorpay made for the organisation\'s subscriptions (newest first, the last 10 subscriptions), each with a link to Razorpay\'s hosted invoice page. Empty without Razorpay. GST invoices are Razorpay\'s (the product never makes invoices, ED-77).',
    problems: { 502: PROVIDER_502 },
    success: { 200: okResp(200, 'The invoices.', S('PlanInvoiceList'), { replay: false }) },
  });

  // ---- the webhook
  doc.tags.push({ name: 'Billing', description: 'The payment provider\'s webhook (Razorpay, ED-79). Called by Razorpay, never by clients.' });
  S_.RazorpayWebhookEvent = obj({
    entity: str({ examples: ['event'] }),
    account_id: str({ examples: ['acc_EXAMPLEonly0001'] }),
    event: str({ examples: ['subscription.charged'], description: 'Acted on: `subscription.authenticated`, `.activated`, `.charged`, `.pending`, `.halted`, `.cancelled`, `.completed`, `.paused`, `.resumed`, `.updated`, `payment.failed`. Others are acknowledged and ignored.' }),
    contains: arr(str(), { examples: [['subscription', 'payment']] }),
    payload: { type: 'object', description: 'Razorpay\'s entities (`subscription.entity`, `payment.entity`). Only the subscription id is taken from it: the state applied is fetched from Razorpay.', additionalProperties: true, examples: [{ subscription: { entity: { id: 'sub_EXAMPLEonly0001', status: 'active' } } }] },
    created_at: int({ examples: [1765359000] }),
  }, ['event', 'payload'], { description: 'A Razorpay webhook event (razorpay.com/docs/webhooks).', additionalProperties: true });
  S_.RazorpayWebhookReceived = obj({
    received: bool({ const: true }),
    outcome: str({ examples: ['activated'], description: 'What was done: `activated`, `grace`, `unchanged`, `duplicate` (an event id already received), `unknown_subscription`, `ignored`, ...' }),
  }, ['received', 'outcome']);
  addOp('/v1/billing/razorpay/webhook', 'post', {
    tag: 'Billing', id: 'receiveRazorpayWebhook', summary: 'Razorpay webhook', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    params: [
      { name: 'X-Razorpay-Signature', in: 'header', required: true, description: 'Hex HMAC-SHA256 of the raw body under the webhook secret (`RAZORPAY_WEBHOOK_SECRET`), checked in constant time before anything is read.', schema: str({ pattern: '^[0-9a-fA-F]{64}$' }) },
      { name: 'X-Razorpay-Event-Id', in: 'header', required: false, description: 'Razorpay\'s event id: each is acted on once (a replay or a second delivery answers `200` with `outcome: duplicate`).', schema: str({ maxLength: 100 }) },
    ],
    description: '**Public, called by Razorpay only** (ED-79): no session, API key, CSRF token or Idempotency-Key; the signature is the credential. A bad or missing signature is `400 payment-verification-failed` (security log). The event id is recorded once (`identity.billing_event`, no payload kept). For a subscription this server created, the subscription is FETCHED from Razorpay and its current state applied to the organisation\'s plan, so late, repeated and out-of-order events are harmless: `active` (activated, charged, recovered after a failed payment) = the plan paid by card; `pending` or `halted` (a renewal payment failed) = the plan keeps working through the grace (`BILLING_PAYMENT_GRACE_DAYS`, 7) and the Administrators are notified (`plan.payment_failed`); `cancelled`, `completed`, `expired` = the plan works until the end of the period paid for, then the grace, then Free. Every change is audited in the organisation and operator audit logs. Unknown subscriptions and other events are acknowledged and ignored. Razorpay could not be reached: `502`, nothing recorded, Razorpay delivers again. `404` when this server does not use Razorpay.',
    body: jsonBody(S('RazorpayWebhookEvent'), true, { entity: 'event', account_id: 'acc_EXAMPLEonly0001', event: 'subscription.charged', contains: ['subscription', 'payment'], payload: { subscription: { entity: { id: 'sub_EXAMPLEonly0001', status: 'active' } } }, created_at: 1765359000 }),
    problems: { 400: { codes: ['bad-request', 'payment-verification-failed'], text: 'No or a bad signature (`payment-verification-failed`), or not JSON.' }, 404: { codes: ['not-found'], text: 'This server does not use Razorpay.' }, 502: PROVIDER_502 },
    success: { 200: okResp(200, 'Received (acted on, or acknowledged and ignored).', S('RazorpayWebhookReceived'), { replay: false }) },
  });
  delete doc.paths['/v1/billing/razorpay/webhook'].post.responses['422'];

  // ---- paid creation in sign-up and in the app: pay first with Razorpay
  const PAYMENT_REQUIRED = { description: 'Razorpay: pay first. Nothing was created; open Razorpay Checkout with `checkout`, then repeat the request with Razorpay\'s three values.', headers: { 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('PaymentRequired') } } };
  const PAY_TEXT = ' **Razorpay** (ED-79): the first call answers `202` with the `checkout` (a subscription created for this sign-up); after the payment the page repeats the call with `razorpay_payment_id`, `razorpay_subscription_id` and `razorpay_signature`, which are verified on the server (this sign-up\'s subscription, Razorpay\'s signature, paid on the configured plan) before the organisation is created on the plan that was paid. A payment whose organisation was never created (the browser closed) is used by the next call instead of charging again. `interval`: monthly (default) or yearly.';
  const signupCheckout = opById('checkoutSignup');
  signupCheckout.summary = 'Create your organisation on a paid plan';
  signupCheckout.description = 'Public. Creates the organisation on Starter or Pro paid by `card` and signs the person in. The fake provider (development and tests only): at once, without any payment.' + PAY_TEXT + ' Without a provider: `403 checkout-unavailable`. The daily limits of organisations created apply.';
  signupCheckout.responses['202'] = PAYMENT_REQUIRED;
  signupCheckout.responses['400'] = specificProblem('400', ['bad-request', 'payment-verification-failed'], 'Malformed body, or the payment could not be verified (`payment-verification-failed`).');
  signupCheckout.responses['502'] = specificProblem('502', PROVIDER_502.codes, PROVIDER_502.text);
  const inApp = opById('createNewOrganisation');
  inApp.description = inApp.description.replace('on Free, or on a paid plan through the placeholder checkout.', 'on Free, or on a paid plan (`plan` starter / pro; the fake provider in development and tests creates it at once).' + PAY_TEXT.replace('for this sign-up', 'for this person'));
  inApp.responses['202'] = PAYMENT_REQUIRED;
  inApp.responses['400'] = specificProblem('400', ['bad-request', 'payment-verification-failed'], 'Malformed body, or the payment could not be verified (`payment-verification-failed`).');
  inApp.responses['502'] = specificProblem('502', PROVIDER_502.codes, PROVIDER_502.text);
  S_.NewOrganisationCreate.properties.plan.description = 'Default `free`. `starter` / `pro`: a paid plan (Razorpay: pay first, `202`; the fake provider in development and tests: at once; `403 checkout-unavailable` without a provider).';

  doc.info.description += '\n\n## Paying by card: Razorpay (ED-79)\nStarter and Pro are paid by card, UPI or net banking through Razorpay subscriptions (monthly or yearly, renewed automatically). `POST /v1/plan/checkout` answers a `checkout` for Razorpay Checkout; after the payment, `POST /v1/plan/checkout/confirm` (or Razorpay\'s signed webhook) changes the plan; the browser\'s word is never enough. A failed renewal keeps the plan for a grace period (`BILLING_PAYMENT_GRACE_DAYS`, 7) and notifies the Administrators; after it, the Free limits apply. Over the active-asset limit, a Starter or Pro plan paid by card has a soft limit (`soft_limit`: 30 days, up to 20 % more) before adding is refused.';
}
// [M6-RAZORPAY] END

// [M6-MOBL-02] BEGIN "Delete my account" (M6-MOBL-02, ED-80; App Store 5.1.1(v), Google Play's account deletion
// policy, the DPDP Act's right to erasure): a person deletes their own login (and asks, by a mailed link each, for their
// logins with the same email in other organisations); an Administrator deletes another person's login. Switched off at
// once, erased after the grace by the scheduler (the person erasure of ED-62), cancellable meanwhile.
{
  const GRACE = '`ACCOUNT_DELETION_GRACE_DAYS` (default 7)';
  const WHAT = 'The login is switched off at once: the user becomes `disabled`, every browser session and phone sign-in is revoked (the phone\'s next request is `401 device-signed-out`), every API key the login created is revoked. ' +
    `After ${GRACE} the scheduler erases the person's personal data exactly like a data-subject erasure (ED-62): name, email address, phone, employee number, department, job title and notes are replaced ("Erased person"), the sign-in rows, notifications, saved views and the person's own files are deleted, and every full data export archive of the organisation is deleted (each one contains the person). ` +
    'Kept, without the person\'s details: custody and asset history (items still checked out stay recorded under "Erased person"), stocktakes, repairs, loans and the audit log, whose entries name the login only by its id. ' +
    'Audited in the organisation (`user.deletion_requested`, ids and counts only) and in the control-plane security log; the person gets a mail. The organisation\'s only active Administrator is refused (`409 last-administrator`): make someone else Administrator first, or ask support to delete the organisation.';
  const OTHER = obj({
    slug: str({ description: 'The organisation\'s short name.' }),
    name: str(),
    last_administrator: bool({ description: 'The login is that organisation\'s only active Administrator: its confirmation link would be refused, so none is sent.' }),
  }, ['slug', 'name', 'last_administrator']);
  S_.AccountDeletionPreview = obj({
    last_administrator: bool({ description: 'The caller is the only active Administrator of this organisation: `POST /v1/auth/me/deletion` answers `409 last-administrator`.' }),
    mfa_required: bool({ description: 'The login has two-factor authentication: send `totp_code` with the password.' }),
    items_checked_out: int({ minimum: 0, description: 'Items still checked out to the person linked to the login. Allowed: the custody stays recorded under "Erased person" and the Administrators are told.' }),
    grace_days: int({ minimum: 1, description: `Days between the switch-off and the erasure (${GRACE}); the person can cancel meanwhile with the link in the mail.` }),
    other_organisations: arr(OTHER, { description: 'The logins of the same email in other organisations that `all_organisations` would reach (the organisations `GET /v1/auth/organisations` lists), by name. Empty on an organisation\'s own hostname.' }),
  }, ['last_administrator', 'mfa_required', 'items_checked_out', 'grace_days', 'other_organisations']);
  S_.AccountDeletionRequest = obj({
    password: str({ minLength: 1, maxLength: 1024, description: 'The login\'s current password (re-authentication).' }),
    totp_code: str({ pattern: '^[0-9 ]{6,8}$', description: 'A current TOTP code; required when the login has two-factor authentication (`422` at `/totp_code` without it).' }),
    all_organisations: bool({ default: false, description: 'Also delete the logins of the same email in other organisations: each gets a confirmation link by mail, and nothing changes there until it is used (with that login\'s own second factor, if it has one).' }),
  }, ['password'], { additionalProperties: false });
  S_.AccountDeletionResult = obj({
    status: en(['scheduled']),
    erase_after: dt({ description: 'When the scheduler erases the personal data (within the hour after). Until then the person can cancel with the link in the mail.' }),
    items_checked_out: int({ minimum: 0 }),
    other_organisations: arr(obj({
      slug: str(),
      name: str(),
      outcome: en(['confirmation_sent', 'last_administrator'], { description: '`confirmation_sent`: a link was mailed; `last_administrator`: nothing was sent, the login is that organisation\'s only active Administrator.' }),
    }, ['slug', 'name', 'outcome']), { description: 'For `all_organisations`: what happened for each other login. Empty otherwise.' }),
  }, ['status', 'erase_after', 'items_checked_out', 'other_organisations']);
  S_.AccountDeletionConfirmRequest = obj({
    token: str({ minLength: 16, maxLength: 256, description: 'The token of the confirmation link in the mail.' }),
    method: en(['totp', 'recovery_code'], { description: 'With `code`: answers an `mfa_required` step with that login\'s own second factor.' }),
    code: str({ minLength: 1, maxLength: 256, description: 'A TOTP code or a recovery code of that login. Sent with `method`, or not at all.' }),
  }, ['token'], { additionalProperties: false });
  S_.AccountDeletionConfirmResponse = obj({
    status: en(['scheduled', 'mfa_required']),
    erase_after: dt({ description: 'For `scheduled`: when the personal data is erased.' }),
    organisation: obj({ name: str() }, ['name'], { description: 'For `scheduled`: the organisation whose login was deleted.' }),
    mfa: obj({ methods: arr(en(['totp', 'recovery_code'])) }, ['methods'], { description: 'For `mfa_required`: send the request again with `method` and `code`. Nothing changed yet.' }),
  }, ['status']);
  S_.AccountDeletionCancelRequest = obj({
    token: str({ minLength: 16, maxLength: 256, description: 'The token of the cancel link in the mail.' }),
  }, ['token'], { additionalProperties: false });
  S_.AccountDeletionCancelResponse = obj({
    status: en(['cancelled']),
    organisation: obj({ name: str() }, ['name']),
  }, ['status', 'organisation']);
  S_.AccountDeletionStatus = obj({
    status: en(['scheduled']),
    requested_by: en(['self', 'administrator'], { description: '`self`: the person asked (only they can cancel, with the link in their mail); `administrator`: an Administrator deleted the account (an Administrator cancels with `DELETE`).' }),
    requested_at: dt(),
    erase_after: dt(),
    items_checked_out: int({ minimum: 0, description: 'Items checked out to the person when the deletion was asked for.' }),
  }, ['status', 'requested_by', 'requested_at', 'erase_after', 'items_checked_out']);

  const REAUTH_403 = { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'reauth-failed'], text: 'Not a signed-in person (an API key), a bad CSRF token, a limited session, a suspended organisation, or the password or TOTP code is wrong (`reauth-failed`, counted like a failed sign-in).' };
  const LAST_409 = { codes: ['last-administrator'], text: 'The login is the organisation\'s only active Administrator: make someone else Administrator first, or ask support to delete the organisation.' };
  addOp('/v1/auth/me/deletion', 'get', {
    tag: 'Auth', id: 'getMyAccountDeletion', summary: 'What deleting my account would do', selfService: true, hasId: false,
    description: 'Before "Delete my account" (ED-80): whether the caller is the organisation\'s only active Administrator (then the deletion is refused), whether a TOTP code is needed, the items still checked out to them, the grace in days, and their logins in other organisations that `all_organisations` would reach. Changes nothing.',
    problems: { 403: { codes: ['forbidden', 'mfa-enrolment-required', 'tenant-inactive'], text: 'Needs a signed-in person (browser session or phone), not an API key, and a full session.' } },
    success: { 200: okResp(200, 'What a deletion would do.', S('AccountDeletionPreview'), { replay: false }) },
  });
  addOp('/v1/auth/me/deletion', 'post', {
    tag: 'Auth', id: 'deleteMyAccount', summary: 'Delete my account', selfService: true, idem: 'none', hasId: false,
    description: 'The signed-in person deletes their own login in this organisation (App Store 5.1.1(v), Google Play\'s account deletion policy, the DPDP Act\'s right to erasure; ED-80). Needs the password and, when the login has two-factor authentication, a current TOTP code (re-authentication: wrong values are `403 reauth-failed`, throttled like the sign-in). ' + WHAT +
      ' A browser session also gets its cookie cleared; the phone deletes its tokens. The mail holds a link to cancel before the erasure (`POST /v1/auth/account-deletion/cancel`). With `all_organisations`, each other login of the same email (the ones `GET /v1/auth/organisations` lists) gets a confirmation link by mail; none is named in this organisation\'s audit log. Administrators are notified (`user.account_deleted`). No `Idempotency-Key` (the password is in the body); sending it again after success is `401` (signed out).',
    body: jsonBody(S('AccountDeletionRequest'), true, { password: 'correct horse battery staple', totp_code: '123456', all_organisations: false }),
    problems: { 403: REAUTH_403, 409: LAST_409, 422: { codes: ['validation'], text: 'No password, or no `totp_code` for a login with two-factor authentication (pointer `/totp_code`).' }, 429: THROTTLED },
    success: { 202: { description: 'The login is switched off and its erasure scheduled; a browser session gets its cookie cleared.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('AccountDeletionResult') } } } },
  });
  addOp('/v1/auth/account-deletion/confirm', 'post', {
    tag: 'Auth', id: 'confirmAccountDeletion', summary: 'Confirm deleting a login in another organisation', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'The link mailed for "all my logins" (ED-80): confirms the deletion of the person\'s login in that organisation. The link proves the mailbox (like a password reset); when that login has two-factor authentication its own TOTP code or recovery code is asked too (`mfa_required`, then the same request with `method` and `code`; a wrong code is `422 mfa-invalid-code`, throttled like the sign-in). ' + WHAT +
      ' The link works once, for `ACCOUNT_DELETION_CONFIRM_HOURS` (72).',
    body: jsonBody(S('AccountDeletionConfirmRequest'), true, { token: 'tok_from_the_email_link_example_only' }),
    problems: { ...ANON, 404: { codes: ['token-invalid'], text: 'Unknown or used link, or the login is no longer active.' }, 409: LAST_409, 410: { codes: ['token-expired'], text: 'The link expired; ask again from the other organisation.' }, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed body, or the login\'s code is wrong or was already used.' } },
    success: { 200: okResp(200, 'Deleted (switched off, erasure scheduled), or the login\'s second factor is needed.', S('AccountDeletionConfirmResponse'), { replay: false }) },
  });
  addOp('/v1/auth/account-deletion/cancel', 'post', {
    tag: 'Auth', id: 'cancelAccountDeletion', summary: 'Cancel the deletion of my account', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'The link in the mail of a person\'s own deletion (ED-80), before the erasure: the login is switched on again with its earlier status and the person signs in as before (the sessions, phone sign-ins and API keys revoked stay revoked). Audited (`user.deletion_cancelled`). An Administrator\'s deletion has no such link (an Administrator cancels it).',
    body: jsonBody(S('AccountDeletionCancelRequest'), true, { token: 'tok_from_the_email_link_example_only' }),
    problems: { ...ANON, 404: { codes: ['token-invalid'], text: 'Unknown or used link, or the account was already erased or the deletion cancelled.' }, 410: { codes: ['token-expired'], text: 'Too late: the erasure time has passed.' } },
    success: { 200: okResp(200, 'Cancelled.', S('AccountDeletionCancelResponse'), { replay: false }) },
  });

  addOp('/v1/users/{id}/deletion', 'get', {
    tag: 'Access', id: 'getUserDeletion', summary: 'A user\'s scheduled deletion', perm: 'user:read', params: [ID],
    description: 'The login\'s scheduled deletion (ED-80): who asked (the person or an Administrator), when, and when its personal data is erased. `404` when none is scheduled.',
    success: { 200: okResp(200, 'The scheduled deletion.', S('AccountDeletionStatus'), { replay: false }) },
  });
  addOp('/v1/users/{id}/deletion', 'post', {
    tag: 'Access', id: 'deleteUserAccount', summary: 'Delete a user\'s account', perm: 'user:manage', params: [ID],
    description: 'An Administrator deletes another person\'s login (ED-80; Users > person > Delete account). ' + WHAT + ' The person\'s mail has no cancel link; an Administrator cancels with `DELETE /v1/users/{id}/deletion` before the erasure. Not for your own account (`409`: use `POST /v1/auth/me/deletion`), nor for a user who holds permissions you lack (`403`), nor for an invitation never taken up (`409`: revoke the invitation). While it is scheduled, `PATCH /v1/users/{id}` cannot change the status or the email (`409`).',
    problems: { 409: { codes: ['last-administrator', 'conflict'], text: 'The user is the organisation\'s only active Administrator (`last-administrator`), it is your own account, the account is already being deleted, or it was never taken up (`conflict`).' } },
    success: { 202: okResp(202, 'The login is switched off and its erasure scheduled.', S('AccountDeletionStatus')) },
  });
  addOp('/v1/users/{id}/deletion', 'delete', {
    tag: 'Access', id: 'cancelUserDeletion', summary: 'Cancel a user\'s deletion', perm: 'user:manage', params: [ID],
    description: 'Cancels an Administrator\'s deletion before the erasure (ED-80): the login is switched on again with its earlier status (sessions and API keys revoked stay revoked). A deletion the person asked for themselves is `409`: only they can cancel it, with the link in their mail. Audited (`user.deletion_cancelled`).',
    problems: { 404: { codes: ['not-found'], text: 'No such user, or no deletion is scheduled.' }, 409: { codes: ['conflict'], text: 'The person asked for this deletion themselves.' } },
    success: { 204: okResp(204, 'Cancelled.') },
  });
  const patchUser = (() => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === 'updateUser') return op;
    throw new Error('[M6-MOBL-02] no updateUser');
  })();
  patchUser.description += ' While the user\'s account is being deleted (ED-80) the status and the email cannot change (`409`): cancel the deletion first.';
}
// [M6-MOBL-02] END

// [M6-LIMITS] BEGIN per-plan limits (M6-TOPS-03, M6-BILL-03; ED-81): stored files per plan (`403 storage-limit-reached`),
// the audit retention the plan allows (the organisation may choose less; a smaller plan shortens it only after a notice),
// import and export quotas per organisation, the operator's storage and retention overrides, and the sweep of paid but
// unfinished sign-ups. The quotas live in apps/api/src/control-plane/plans.ts with the other plan limits.
{
  const opOf = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[M6-LIMITS] no operation ${id}`);
  };
  const codesOf = (resp, fallback) => resp?.$ref ? (C.responses[resp.$ref.split('/').pop()]['x-problem-codes'] ?? fallback) : (resp?.['x-problem-codes'] ?? fallback);
  const addCodes = (id, status, codes, text, fallback) => {
    const op = opOf(id);
    op.responses[status] = specificProblem(status, [...new Set([...codesOf(op.responses[status], fallback), ...codes])], text);
  };
  const BYTES = (o = {}) => ({ type: ['integer', 'null'], minimum: 0, ...o });

  // ---- the plan's quotas and usage (GET /v1/plan)
  S_.PlanLimits.properties.storage_bytes = BYTES({ examples: [1073741824], description: 'Bytes of stored files the plan includes (attachments, photos and import files; list exports, label sheets and data-export archives never count): Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement (250 GB to start). `null` = no limit. At the limit only new uploads are refused (`403 storage-limit-reached`).' });
  S_.PlanLimits.required.push('storage_bytes');
  S_.PlanUsage.properties.storage_bytes = int({ minimum: 0, examples: [52428800], description: 'Bytes of the organisation\'s stored files: every attachment whose file exists (deleted files count until the purge removes them, minutes later). Counted on every upload and delete and recounted daily.' });
  S_.PlanUsage.required.push('storage_bytes');
  S_.PlanQuotas = obj({
    storage_bytes: BYTES({ examples: [1073741824], description: 'As `limits.storage_bytes`.' }),
    audit_retention_months: int({ minimum: 1, examples: [1], description: 'The longest the plan keeps the audit log, in whole months (Free 1, Starter 12, Pro 36, Enterprise 36 or as agreed); the organisation may choose less (`PUT /v1/settings/audit-log`), never more.' }),
    concurrent_imports: int({ minimum: 1, examples: [1], description: 'Imports worked on at the same time (analysis, dry run, commit); one more is `429 import-quota-exceeded` (Free 1, Starter 2, Pro 3, Enterprise 4; never above the server\'s `IMPORT_MAX_CONCURRENT`).' }),
    concurrent_exports: int({ minimum: 1, examples: [3], description: 'List exports of the whole organisation waiting or being written at the same time; one more is `429 export-quota-exceeded` (Free 3, Starter 5, Pro 8, Enterprise 12). Full data exports are not limited by this.' }),
    import_rows: int({ minimum: 1, examples: [5000], description: 'Data rows one import file may hold (Free 5,000, Starter 25,000, Pro and Enterprise 100,000); a bigger file fails its analysis with a message to split it.' }),
  }, ['storage_bytes', 'audit_retention_months', 'concurrent_imports', 'concurrent_exports', 'import_rows'], { description: 'The plan\'s quotas besides the counted limits (ED-81): generous, so normal use never meets them.' });
  S_.AuditRetentionPending = obj({
    months: int({ minimum: 1, examples: [1], description: 'The shorter retention that applies from `purge_from`.' }),
    purge_from: date({ examples: ['2027-01-09'], description: 'From this day the daily retention run removes the entries older than `months` (the notice period, `AUDIT_RETENTION_NOTICE_DAYS`, 30 days, after the smaller plan took effect).' }),
  }, ['months', 'purge_from'], { description: 'A smaller plan keeps the audit log for less time: announced to the Administrators (in the app and by mail), applied only after the notice. Moving to a bigger plan before then ends it.' });
  S_.PlanAuditRetention = obj({
    max_months: int({ minimum: 1, examples: [1], description: 'The longest the plan keeps the audit log (never above the service\'s `AUDIT_LOG_RETENTION_MONTHS`).' }),
    in_force_months: int({ minimum: 1, examples: [36], description: 'The plan maximum the daily retention run applies today: `max_months`, or more while a smaller plan\'s notice runs.' }),
    pending: { oneOf: [S('AuditRetentionPending'), { type: 'null' }], description: '`null` unless a reduction is announced and not applied yet.' },
  }, ['max_months', 'in_force_months', 'pending']);
  const plan = S_.OrganisationPlan;
  plan.properties.quotas = S('PlanQuotas');
  plan.properties.audit_retention = S('PlanAuditRetention');
  plan.required.push('quotas', 'audit_retention');
  const warnings = plan.properties.warnings;
  warnings.items.enum.splice(warnings.items.enum.indexOf('contract_ending'), 0, 'storage_near_limit', 'storage_at_limit', 'storage_over_limit', 'audit_retention_reducing');
  warnings.description += ' `storage_near_limit` / `storage_at_limit`: 90 % or all of the plan\'s storage is used (at the limit new uploads are refused; downloads, deleting and exports always work); `storage_over_limit`: the organisation stores more than its plan includes (after a move to a smaller plan or a lapse) since `storage_over_since`: nothing is deleted, new uploads are refused, the Administrators are reminded monthly; `audit_retention_reducing`: a smaller plan keeps the audit log for less time from `audit_retention.pending.purge_from`.';
  plan.properties.storage_over_since = ndt({ description: 'ED-81 (amended 2026-12-10): when the organisation went over its plan\'s file storage, recorded by the daily `plan.limits-check` job; `null` when it is not over (also while the job has not yet noticed a new overage). Everybody gets it (it is not a count). Nothing is deleted while over; the Administrators get the reminder `plan.storage_over_limit` once and then at most monthly; they can download everything with Settings > Data export.' });
  plan.required.push('storage_over_since');
  S_.PlanOffer.properties.quotas = S('PlanQuotas');
  S_.PlanOffer.required.push('quotas');
  S_.Problem.properties.limit_type.enum.push('storage');
  S_.Problem.properties.limit_type.description = 'Extension member of `403 plan-limit-reached` and `403 storage-limit-reached`: which limit (`storage`: bytes of stored files).';
  S_.Problem.properties.limit.description = 'Extension member of `403 plan-limit-reached`, `403 storage-limit-reached` (bytes) and `429 import-quota-exceeded` / `export-quota-exceeded` (jobs at a time): what the plan allows.';
  S_.Problem.properties.current.description = 'Extension member of the same problems: what is in use now.';
  S_.OrganisationPlanSummary.properties.storage_bytes = BYTES({ description: 'The storage quota in force (the operator\'s override, else the plan\'s; the Free one after a lapse).' });
  S_.OrganisationPlanSummary.properties.audit_retention_months = int({ minimum: 1, description: 'The longest audit retention in force (the override, else the plan\'s), never above the service\'s.' });
  S_.OrganisationPlanSummary.required.push('storage_bytes', 'audit_retention_months');

  // ---- where the quotas are enforced
  addCodes('createAttachment', '403', ['storage-limit-reached'], 'No permission, or the plan\'s storage is full (`storage-limit-reached`: "Your plan includes 1 GB of files. Delete files or upgrade."; extension members `limit_type` = `storage`, `limit` and `current` in bytes, `plan`, `upgrade_url`). Downloading, deleting files and exports always work.', ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive']);
  opOf('createAttachment').description += '\n\nThe file must also fit the organisation\'s plan storage (ED-81: Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement): the bytes of its stored files plus `size_bytes`, else `403 storage-limit-reached`.';
  opOf('createExport').responses['429'] = specificProblem('429', ['export-quota-exceeded', 'too-many-requests'], 'The organisation already has as many exports waiting or being written as its plan allows (`export-quota-exceeded`: Free 3, Starter 5, Pro 8, Enterprise 12; retry after `Retry-After`), or the general rate limit.');
  opOf('createExport').description += '\n\nThe whole organisation may have only a few exports waiting or being written at once (its plan\'s `quotas.concurrent_exports`; ED-81), so no organisation fills the export queue for the others: one more is `429 export-quota-exceeded` with `Retry-After`.';

  // ---- the audit retention setting
  const ALS = S_.AuditLogSettings;
  ALS.properties.retention_months.description = 'How many whole months the organisation keeps its audit log; `null` = as long as its plan allows (`max_months`).';
  ALS.properties.effective_months = ro(int({ minimum: 1, description: 'The retention in force: `retention_months`, never above `in_force_months`.' }));
  ALS.properties.max_months = ro(int({ minimum: 1, examples: [1], description: 'The longest the organisation may choose: its plan\'s maximum (ED-81; Free 1, Starter 12, Pro 36, Enterprise 36 or as agreed), never above `service_max_months`.' }));
  ALS.properties.service_max_months = ro(int({ minimum: 1, examples: [36], description: 'The longest this service keeps any audit log (`AUDIT_LOG_RETENTION_MONTHS`).' }));
  ALS.properties.plan = ro(obj({ key: en(['free', 'starter', 'pro', 'enterprise']), name: str({ examples: ['Free'] }) }, ['key', 'name'], { description: 'The plan in force.' }));
  ALS.properties.in_force_months = ro(int({ minimum: 1, description: 'The plan maximum the daily retention run applies today (above `max_months` while a smaller plan\'s notice runs, `pending`).' }));
  ALS.properties.pending = { oneOf: [S('AuditRetentionPending'), { type: 'null' }], readOnly: true, description: 'A smaller plan\'s retention, announced and applied from `purge_from`; `null` when none is pending.' };
  ALS.properties.options = ro(arr(obj({
    months: int({ minimum: 1 }),
    available: bool({ description: 'Within the plan\'s maximum: may be chosen.' }),
    available_on: nstr({ examples: ['Pro'], description: 'For a choice above the plan\'s maximum: the cheapest plan that keeps the log that long (the screen says "Available on Pro"); `null` when available, or by agreement.' }),
  }, ['months', 'available', 'available_on']), { description: 'The choices the screen offers (1, 3, 6, 12, 24 and 36 months, and the plan\'s own maximum), each with whether the plan allows it.' }));
  ALS.required.push('service_max_months', 'plan', 'in_force_months', 'pending', 'options');
  S_.AuditLogSettingsUpdate.properties.retention_months.description = '`null` = as long as the plan allows. Above the plan\'s `max_months` is `422` (pointer `/retention_months`, code `plan-maximum`, naming the plan that keeps it that long).';
  opOf('getAuditLogSettings').description += ' The plan sets the longest retention (ED-81): `max_months`, with `options` saying which choices the plan allows and which plan allows the others. A smaller plan never shortens the log at once: the Administrators get a notice and the shorter retention applies 30 days later (`pending`).';
  opOf('putAuditLogSettings').description += ' The organisation may choose less than its plan\'s maximum, never more (`422`, code `plan-maximum`).';

  // ---- the operator's overrides and the organisation's usage
  const OPD = S_.OperatorPlanDetail;
  OPD.properties.storage_limit_bytes = BYTES({ description: 'Override of the plan\'s storage quota in bytes (Enterprise by agreement); `null` = the plan\'s own.' });
  OPD.properties.audit_retention_months = { type: ['integer', 'null'], minimum: 1, maximum: 120, description: 'Override of the plan\'s longest audit retention in months; `null` = the plan\'s own. The service keeps at most `AUDIT_LOG_RETENTION_MONTHS` whatever is set.' };
  OPD.properties.usage = { oneOf: [obj({
    storage_bytes: int({ minimum: 0, description: 'Bytes of the organisation\'s stored files (read as the system, the counter only).' }),
    audit_retention_in_force_months: int({ minimum: 1, description: 'The plan maximum the daily retention run applies today.' }),
    audit_retention_pending: { oneOf: [S('AuditRetentionPending'), { type: 'null' }] },
  }, ['storage_bytes', 'audit_retention_in_force_months', 'audit_retention_pending']), { type: 'null' }], description: 'What the organisation uses of its storage and the audit retention applied; `null` when it could not be read.' };
  OPD.required.push('storage_limit_bytes', 'audit_retention_months', 'usage');
  S_.OperatorPlanUpdate.properties.storage_limit_bytes = { type: ['integer', 'null'], minimum: 0, maximum: 109951162777600, description: 'Override of the storage quota in bytes (`null` or absent: the plan\'s own).' };
  S_.OperatorPlanUpdate.properties.audit_retention_months = { type: ['integer', 'null'], minimum: 1, maximum: 120, description: 'Override of the longest audit retention in months (`null` or absent: the plan\'s own). Lowering it below what is kept starts the 30-day notice; it never purges at once.' };
  opOf('setOperatorOrganisationPlan').description += ' Storage and audit retention can be overridden too (ED-81: Enterprise by agreement); both are audited with the rest.';

  // ---- paid but unfinished sign-ups (ED-79 question 5)
  S_.OperatorUnfinishedSignup = obj({
    id: uuid(),
    subscription_id: str({ examples: ['sub_EXAMPLEonly0001'] }),
    plan: en(['starter', 'pro']),
    interval: en(['monthly', 'yearly']),
    source: en(['signup', 'in_app'], { description: '`signup`: a public sign-up; `in_app`: a signed-in person\'s Create an organisation.' }),
    paid_at: dt(),
    sweep_on: date({ description: 'From this day the daily sweep cancels and refunds it, unless the organisation is created first.' }),
    state: en(['waiting', 'cancelling', 'refund_to_do', 'done'], { description: '`waiting`: paid, the organisation may still be created; `cancelling`: the sweep is on it; `refund_to_do`: cancelled, the refund is an operator\'s task (refund it from the Razorpay dashboard, then Resolve); `done`: cancelled and refunded.' }),
    cancelled_at: ndt(),
    refund_status: { type: ['string', 'null'], enum: ['refunded', 'manual', 'not_needed', null], description: '`refunded` through Razorpay; `manual`: an operator refunds it.' },
    refund_id: nstr({ examples: ['rfnd_EXAMPLEonly01'] }),
    refund_note: nstr(),
    resolved_at: ndt(),
    resolved_by: nstr(),
  }, ['id', 'subscription_id', 'plan', 'interval', 'source', 'paid_at', 'sweep_on', 'state', 'cancelled_at', 'refund_status', 'refund_id', 'refund_note', 'resolved_at', 'resolved_by'], { description: 'A Razorpay subscription paid for a sign-up whose organisation does not exist. No payer email.' });
  S_.OperatorUnfinishedSignupList = obj({
    sweep_after_days: int({ minimum: 1, examples: [7], description: '`BILLING_UNFINISHED_SIGNUP_DAYS`.' }),
    refund: en(['auto', 'manual'], { description: '`BILLING_UNFINISHED_REFUND`: `auto` refunds through Razorpay; `manual` leaves every refund to an operator.' }),
    data: arr(S('OperatorUnfinishedSignup')),
  }, ['sweep_after_days', 'refund', 'data']);
  S_.OperatorUnfinishedResolve = obj({
    note: str({ maxLength: 500, description: 'What was done (recorded in the operator audit log), e.g. the refund id from the dashboard.' }),
  }, [], { additionalProperties: false });
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  addOp('/v1/operator/unfinished-signups', 'get', {
    tag: 'Operator', id: 'listOperatorUnfinishedSignups', summary: 'Paid but unfinished sign-ups', hasId: false, extensions: { security: [{ operatorSession: [] }], 'x-operator': true },
    description: 'Razorpay subscriptions paid for a sign-up or an in-app Create an organisation whose organisation was never created (ED-79 question 5, ED-81): the ones still waiting, and the ones the daily sweep cancelled after `BILLING_UNFINISHED_SIGNUP_DAYS` (7) and refunded in full through Razorpay, or left as a refund for an operator. The payer gets a mail; each sweep is in the operator audit log (`operator.billing.unfinished_signup_swept`). Refunds to do come first.',
    problems: { 401: OP_401 },
    success: { 200: okResp(200, 'The paid but unfinished sign-ups.', S('OperatorUnfinishedSignupList'), { replay: false }) },
  });
  addOp('/v1/operator/unfinished-signups/{id}/resolve', 'post', {
    tag: 'Operator', id: 'resolveOperatorUnfinishedSignup', summary: 'Mark a sign-up\'s refund as done', params: [ID], idem: 'none', extensions: { security: [{ operatorSession: [] }], 'x-operator': true },
    description: 'After refunding a swept sign-up by hand on the Razorpay dashboard: the task is done. Audited (`operator.billing.unfinished_signup_resolved`).',
    body: jsonBody(S('OperatorUnfinishedResolve'), false, { note: 'Refunded on the dashboard: rfnd_EXAMPLEonly01' }),
    problems: { 401: OP_401, 403: { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' }, 404: { codes: ['not-found'], text: 'No swept sign-up with this id.' }, 409: { codes: ['conflict'], text: 'Its refund is not an operator\'s task (refunded through Razorpay, or already resolved).' } },
    success: { 200: okResp(200, 'The list, updated.', S('OperatorUnfinishedSignupList'), { replay: false }) },
  });

  doc.info.description += '\n\n## Plan quotas (ED-81)\nBesides active assets, each plan includes storage for files (Free 1 GB, Starter 10 GB, Pro 50 GB, Enterprise by agreement: `403 storage-limit-reached` on a new upload at the limit; downloads, deletes and exports always work), the longest audit log retention (Free 1 month, Starter 12, Pro 36; the organisation may choose less; a smaller plan shortens it only after a 30-day notice), and fair-use job quotas per organisation: imports at a time (`429 import-quota-exceeded`), list exports at a time (`429 export-quota-exceeded`) and rows per import file. `GET /v1/plan` lists them (`quotas`).';
}
// [M6-LIMITS] END
// [M6-TOPS-04] BEGIN the support console (M6-TOPS-04, ED-82): with the organisation's permission our staff look into
// its web app to help. An Administrator grants support access (duration, level, note) and revokes it; an operator starts
// a short support session from the operator console (the authenticator code again and a reason); the session is its own
// principal in its own cookie (`__Host-at_support`), never the customer's login, limited by a deny-list and, when
// read-only, refused every change; everything it does is in the organisation's audit log and the operator audit log.
{
  const LEVEL = en(['read_only', 'allow_changes'], { description: '`read_only` (the default): support can look at everything an Administrator sees except the deny-list, and change nothing. `allow_changes`: support may also change records (assets, people, locations, custody, stock, repairs, stocktakes, imports...) as the Administrator who granted access would; the deny-list still applies.' });
  const DURATION = en(['1h', '24h', '7d'], { default: '24h', description: 'How long the grant lasts: 1 hour, 24 hours (the default) or 7 days. It expires by itself; it can be revoked earlier.' });
  const PERSON = obj({ id: uuid(), display_name: str() }, ['id', 'display_name']);
  const nPerson = (description) => ({ oneOf: [PERSON, { type: 'null' }], description });
  const DENY = 'personal and sign-in settings (password, two-factor, sessions, notifications, saved views, switching or creating organisations, deleting an account), API keys, webhooks, Slack and Teams channels and connections to other systems, the notification rules, plan and billing, the data export and list exports, the audit log, licence keys, users and roles, the organisation\'s settings and support access itself';

  S_.SupportGrant = obj({
    id: uuid(),
    level: LEVEL,
    duration: en(['1h', '24h', '7d']),
    note: nstr({ maxLength: 500, description: 'The Administrator\'s note or ticket reference; the operator console shows it with the grant.' }),
    granted_by: nPerson('The Administrator who granted it (null if that account was erased).'),
    granted_at: dt(),
    expires_at: dt(),
    ended_at: ndt({ description: 'When it was revoked, replaced by a new grant, or (recorded by the scheduler within minutes) expired.' }),
    end_reason: { type: ['string', 'null'], enum: ['revoked', 'replaced', 'expired', null] },
    ended_by: nPerson('Who revoked or replaced it; null for an expiry.'),
    status: en(['active', 'revoked', 'replaced', 'expired'], { description: '`active` until it is revoked, replaced or its `expires_at` passed.' }),
  }, ['id', 'level', 'duration', 'note', 'granted_by', 'granted_at', 'expires_at', 'ended_at', 'end_reason', 'ended_by', 'status']);
  S_.SupportGrantCreate = obj({
    duration: DURATION,
    level: { ...LEVEL, default: 'read_only' },
    note: str({ maxLength: 500, description: 'Optional: a note or a ticket reference for support.' }),
  }, [], { additionalProperties: false });
  S_.SupportSessionSummary = obj({
    id: uuid(),
    grant_id: uuid(),
    operator_name: str({ description: 'The member of the Axemtra team who looked in.' }),
    level: LEVEL,
    reason: str({ description: 'The reason or ticket the operator gave when starting the session.' }),
    started_at: dt(),
    expires_at: dt({ description: 'At most an hour after the start (`SUPPORT_SESSION_MINUTES`), never after the grant\'s end.' }),
    ended_at: ndt(),
    end_reason: { type: ['string', 'null'], enum: ['ended', 'grant_revoked', 'grant_replaced', 'expired', 'operator_signed_out', null], description: '`ended`: support or the operator console ended it; `grant_revoked` / `grant_replaced`: the organisation revoked or replaced the grant; `expired`: its time ran out; `operator_signed_out`: the operator signed out of the console.' },
    status: en(['active', 'ended', 'expired']),
  }, ['id', 'grant_id', 'operator_name', 'level', 'reason', 'started_at', 'expires_at', 'ended_at', 'end_reason', 'status']);
  S_.SupportAccess = obj({
    active: { oneOf: [S('SupportGrant'), { type: 'null' }], description: 'The grant in force, if any.' },
    grants: arr(S('SupportGrant'), { description: 'The latest grants, newest first (at most 20), the active one included.' }),
    sessions: arr(S('SupportSessionSummary'), { description: 'The latest support sessions, newest first (at most 50): who from the Axemtra team looked, when, why and until when.' }),
    session_minutes: int({ minimum: 1, description: 'The longest a single support session lasts (`SUPPORT_SESSION_MINUTES`, 60).' }),
  }, ['active', 'grants', 'sessions', 'session_minutes']);
  S_.SupportActivity = obj({
    id: uuid('The audit log entry.'),
    at: dt(),
    action: str({ examples: ['support.request', 'asset.updated'], description: '`support.request` for every request of the session (the page or action, its answer), otherwise the action the session took (`asset.updated`, ...) or a step of the session (`support.session.started`, `support.session.ended`).' }),
    entity_type: str(),
    entity_id: nuuid(),
    method: nstr({ description: 'For `support.request`: the HTTP method.' }),
    path: nstr({ description: 'For `support.request`: what was read or changed, as the API path (ids included, no query).' }),
    status: { type: ['integer', 'null'], description: 'For `support.request`: the HTTP status of the answer.' },
    refused: nstr({ description: 'For a refused request: the problem code (`support-read-only`, `support-not-allowed`, `forbidden`...).' }),
  }, ['id', 'at', 'action', 'entity_type', 'entity_id', 'method', 'path', 'status', 'refused']);
  S_.SupportActivityList = obj({ data: arr(S('SupportActivity')), page: S('PageInfo') }, ['data', 'page']);
  S_.SupportPrincipal = obj({
    session_id: uuid(),
    operator_name: str(),
    operator_email: str({ format: 'email' }),
    organisation_name: str(),
    level: LEVEL,
    reason: str(),
    expires_at: dt({ description: 'When the session ends by itself.' }),
  }, ['session_id', 'operator_name', 'operator_email', 'organisation_name', 'level', 'reason', 'expires_at'], { description: 'Present only for a support session (`auth.method: support`, ED-82): the web shows the support banner from it.' });

  S_.Me.properties.auth.properties.method = en(['session', 'mobile', 'api_key', 'support'], { description: '`session`: browser cookie; `mobile`: the mobile app\'s access token (ED-44); `api_key`; `support`: a support session of the Axemtra team (ED-82), acting for the Administrator who granted support access, limited by its level and a deny-list.' });
  S_.Me.properties.support = { oneOf: [S('SupportPrincipal'), { type: 'null' }], description: '[ED-82] The support session, for `auth.method: support`; absent otherwise. For a support session `user` names the operator ("<name> (support)", the operator\'s email) and `permissions` leave out everything a support session may never do.' };
  S_.HistoryEvent.properties.actor_type = en(['user', 'api_key', 'integration', 'system', 'support']);
  S_.HistoryEvent.properties.actor.description += ' A support session (`actor_type: support`, ED-82) is named "<operator> (support)".';
  S_.AuditEntry.properties.actor_type = en(['user', 'api_key', 'integration', 'system', 'support'], { description: '`support`: a support session of the Axemtra team (ED-82); `actor_ref` is the session, `actor_name` "<operator> (support)".' });
  for (const p of doc.paths['/v1/audit-log'].get.parameters) {
    if (p.name === 'actor_type') p.schema = en(['user', 'api_key', 'integration', 'system', 'support']);
  }

  C.securitySchemes.supportSession = { type: 'apiKey', in: 'cookie', name: '__Host-at_support', description: 'Support session cookie (ED-82), set by `POST /v1/operator/organisations/{id}/support-sessions` in the operator\'s browser (`at_support` when `SESSION_COOKIE_SECURE=false`). At most an hour, never past the organisation\'s grant. Accepted on the tenant routes with the limits of its level and the deny-list; mutations need the `X-CSRF-Token` of `GET /v1/auth/me`. It wins over a tenant session cookie in the same browser.' };
  doc.security.push({ supportSession: [] });
  doc.info.description += `\n\n## Support sessions (ED-82)\nWith an organisation's permission (an Administrator grants support access in Settings > Support access: 1 hour, 24 hours or 7 days; read-only by default, or "allow changes"), a member of the Axemtra team starts a **support session** from the operator console: the authenticator code again and a reason. The session is its own principal (\`auth.method: support\` in \`GET /v1/auth/me\`, cookie \`__Host-at_support\`), never the customer's login; it acts for the Administrator who granted access and ends after an hour at most, when the grant ends, is revoked or replaced, or when ended. It never reaches ${DENY} (\`403 support-not-allowed\`); a read-only session is refused every change (\`403 support-read-only\`). Every request it makes is in the organisation's audit log as the operator, marked as support (\`actor_type: support\`, action \`support.request\`), and in the operator audit log; the Administrators are notified when a session starts.`;
  const FORBIDDEN_CODES = [...C.responses.Forbidden['x-problem-codes'], 'support-read-only', 'support-not-allowed'];
  C.responses.Forbidden = problemResponse('Authenticated, but the principal lacks the required permission (or MFA enrolment is required), the credential\'s organisation is suspended (`tenant-inactive`), or a support session may not do this (`support-not-allowed`) or is read-only (`support-read-only`, ED-82).', undefined, FORBIDDEN_CODES);
  C.responses.Unauthorized = {
    ...problemResponse('Missing, invalid or expired credentials.', undefined, [...C.responses.Unauthorized['x-problem-codes'], 'support-session-ended']),
    headers: C.responses.Unauthorized.headers,
  };
  doc.paths['/v1/auth/logout'].post.description += ' For a support session (ED-82): ends the session (in the organisation\'s audit log and the operator audit log) and clears its cookie; it works in a read-only session too.';
  doc.paths['/v1/auth/me'].get.description += ' For a support session (ED-82) `auth.method` is `support` and `support` describes the session (operator, level, end).';

  const ADMIN = 'organisation:manage';
  addOp('/v1/settings/support-access', 'get', {
    tag: 'Organisation', id: 'getSupportAccess', summary: 'Support access: the grant, past grants and support sessions', perm: ADMIN, hasId: false,
    description: 'Settings > Support access (ED-82): the grant in force, the latest grants and the latest support sessions (who from the Axemtra team looked in, when, why, until when). What each session did is `GET /v1/settings/support-access/sessions/{id}/activity`. A support session itself never reaches this.',
    success: { 200: okResp(200, 'Support access.', S('SupportAccess'), { replay: false }) },
  });
  addOp('/v1/settings/support-access', 'post', {
    tag: 'Organisation', id: 'grantSupportAccess', summary: 'Grant support access', perm: ADMIN, hasId: false, conflict: false,
    description: 'Lets the Axemtra team start support sessions in this organisation for `duration` (1 hour, 24 hours by default, or 7 days) at `level` (`read_only` by default; `allow_changes` only when chosen), with an optional note or ticket reference. A grant already in force is replaced (its sessions end). Without a grant no operator can look in. Audited (`support.access.granted`). Only an organisation-wide Administrator (`' + ADMIN + '`) signed in to the web app (a browser session); never an API key, the phone app\'s sign-in nor a support session (`403`, since 0.8.2).',
    body: jsonBody(S('SupportGrantCreate'), true, { duration: '24h', level: 'read_only', note: 'HD-2291: labels print blank' }),
    problems: { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Missing `' + ADMIN + '` (also a location-scoped administrator), or not a browser session: an API key or the phone app\'s sign-in never grants support access.' } },
    success: { 201: okResp(201, 'Granted.', S('SupportGrant')) },
  });
  addOp('/v1/settings/support-access', 'delete', {
    tag: 'Organisation', id: 'revokeSupportAccess', summary: 'Revoke support access', perm: ADMIN, hasId: false, conflict: false,
    description: 'Ends the grant in force at once, and with it every support session (their next request is `401 support-session-ended`). Audited (`support.access.revoked`). `404` when no grant is in force. Only an organisation-wide Administrator signed in to the web app (a browser session); an API key or the phone app\'s sign-in gets `403` (since 0.8.2).',
    problems: { 403: { codes: ['forbidden', 'csrf-invalid'], text: 'Missing `' + ADMIN + '` (also a location-scoped administrator), or not a browser session: an API key or the phone app\'s sign-in never revokes support access.' }, 404: { codes: ['not-found'], text: 'No grant is in force.' } },
    success: { 204: okResp(204, 'Revoked.') },
  });
  addOp('/v1/settings/support-access/sessions/{id}/activity', 'get', {
    tag: 'Organisation', id: 'listSupportSessionActivity', summary: 'What a support session did', perm: ADMIN, params: [ID, P('Cursor'), P('Limit')],
    description: 'Every entry of the organisation\'s audit log made by one support session (ED-82), newest first: each request (`support.request`: what was read or changed, the answer, a refusal\'s code), each change it made, and its start and end.',
    success: { 200: okResp(200, 'A page of activity.', S('SupportActivityList'), { replay: false }) },
  });

  // ---- the operator console's side
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation or session, or the operator console is not enabled on this server.' };
  S_.OperatorSupportGrant = obj({
    organisation_id: uuid(),
    grant_id: uuid(),
    level: LEVEL,
    granted_at: dt(),
    expires_at: dt(),
    note: nstr({ description: 'The Administrator\'s note or ticket reference.' }),
  }, ['organisation_id', 'grant_id', 'level', 'granted_at', 'expires_at', 'note'], { description: 'An organisation\'s support access grant in force (ED-82): ids, level and times only.' });
  S_.OperatorSupportGrantList = obj({ data: arr(S('OperatorSupportGrant')) }, ['data']);
  S_.OperatorSupportSessionStart = obj({
    code: str({ pattern: '^\\d{6}$', description: 'The current code of the operator\'s authenticator app: a support session always asks for it again.' }),
    reason: str({ minLength: 1, maxLength: 500, description: 'Why support looks in (the ticket): shown to the organisation and in both audit logs.' }),
  }, ['code', 'reason'], { additionalProperties: false });
  S_.OperatorSupportSession = obj({
    id: uuid(),
    organisation_id: uuid(),
    organisation_name: nstr(),
    operator_email: str({ format: 'email' }),
    operator_name: str(),
    level: LEVEL,
    reason: str(),
    started_at: dt(),
    expires_at: dt(),
    ended_at: ndt(),
    end_reason: { type: ['string', 'null'], enum: ['ended', 'grant_revoked', 'grant_replaced', 'expired', 'operator_signed_out', null] },
    grant_expires_at: dt(),
    status: en(['active', 'ended', 'expired']),
  }, ['id', 'organisation_id', 'organisation_name', 'operator_email', 'operator_name', 'level', 'reason', 'started_at', 'expires_at', 'ended_at', 'end_reason', 'grant_expires_at', 'status']);
  S_.OperatorSupportSessionList = obj({ data: arr(S('OperatorSupportSession')) }, ['data']);

  addOp('/v1/operator/support-grants', 'get', {
    tag: 'Operator', id: 'listOperatorSupportGrants', summary: 'Organisations that granted support access', hasId: false, extensions: OPERATOR,
    description: 'Every support access grant in force (ED-82): the organisation, level, times and the Administrator\'s note. The console shows "Support access granted until ..." on those organisations; without a grant there is no way to look in.',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The grants in force.', S('OperatorSupportGrantList'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/support-sessions', 'post', {
    tag: 'Operator', id: 'startOperatorSupportSession', summary: 'Start a support session', params: [ID], idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Starts a support session in the organisation (ED-82) while it has a grant in force: the operator\'s authenticator code again (wrong: `422 mfa-invalid-code`, counted like a failed sign-in) and a reason. Sets the `__Host-at_support` cookie in the operator\'s browser for at most `SUPPORT_SESSION_MINUTES` (60), never past the grant; the browser then opens the organisation\'s web app in support mode. Written to the organisation\'s audit log (`support.session.started`, as the operator, marked support) and the operator audit log (`operator.support.session_started`); the organisation\'s Administrators are notified (in the app and by email).',
    body: jsonBody(S('OperatorSupportSessionStart'), true, { code: '123456', reason: 'HD-2291: labels print blank' }),
    problems: { 401: OP_401, 403: { codes: ['forbidden', 'csrf-invalid', 'support-access-not-granted'], text: 'No CSRF token, or the organisation has no support access grant in force (`support-access-not-granted`).' }, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is not active.' }, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'No reason, or the authenticator code is wrong or was already used.' }, 429: THROTTLED },
    success: { 201: { description: 'Started; the support cookie is set.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') }, content: { 'application/json': { schema: S('OperatorSupportSession') } } } },
  });
  addOp('/v1/operator/support-sessions', 'get', {
    tag: 'Operator', id: 'listOperatorSupportSessions', summary: 'Recent support sessions', hasId: false, extensions: OPERATOR,
    description: 'The latest support sessions of every operator (ED-82), newest first (at most 50); `organisation_id` narrows them to one organisation.',
    params: [qp('organisation_id', uuid(), 'Only the sessions in this organisation.')],
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The sessions.', S('OperatorSupportSessionList'), { replay: false }) },
  });
  addOp('/v1/operator/support-sessions/{id}/end', 'post', {
    tag: 'Operator', id: 'endOperatorSupportSession', summary: 'End a support session', params: [ID], idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Ends a support session at once (ED-82) and clears the support cookie of this browser. Audited in both logs. Ending a session that already ended is a no-op.',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404 },
    success: { 204: { description: 'Ended; the support cookie is cleared.', headers: { 'Set-Cookie': H('SetCookie'), 'X-Request-Id': H('RequestId') } } },
  });
  const auditAction = S_.OperatorAuditEvent.properties.action;
  auditAction.description += ' Support console (ED-82): `operator.support.session_started` (a failed start too: no grant, a wrong code), `operator.support.session_ended`, `operator.support.request` (every request of a support session: method, path, status).';
}
// [M6-TOPS-04] END
// [M6-TOPS-06] BEGIN Help and support (M6-TOPS-06, ED-83): a signed-in person sends a Contact support message from the
// web app or the phone app; it is stored in the organisation (`app.support_request`), audited, and mailed through the
// outbox to the support team (`SUPPORT_EMAIL`) with a confirmation to the person. Session or phone only, never an API
// key nor a support session; at most `SUPPORT_REQUESTS_PER_HOUR` (5) per person an hour.
{
  doc.tags.push({ name: 'Support', description: 'Help and support (M6-TOPS-06, ED-83): Contact support from the app. Letting the Axemtra team look into your data is Settings > Support access (tag Organisation, ED-82).' });
  const CATEGORY = en(['question', 'problem', 'billing', 'other'], { description: 'What the message is about: `question`, `problem` ("Something is not working"), `billing` or `other`.' });
  S_.SupportRequestCreate = obj({
    category: CATEGORY,
    message: str({ minLength: 10, maxLength: 5000, description: 'What you need, in your own words: 10 to 5000 characters (after trimming). Do not send passwords or keys.' }),
    app_version: str({ minLength: 1, maxLength: 40, description: 'Optional: the version of the app the message is sent from (the phone app sends its own). Without it the `X-App-Version` header is used, if any.' }),
  }, ['category', 'message'], { additionalProperties: false });
  S_.SupportRequest = obj({
    id: uuid(),
    reference: str({ pattern: '^SR-[0-9A-HJKMNP-TV-Z]{8}$', examples: ['SR-0H2K9TQZ'], description: 'What to quote when you write to support about this message.' }),
    category: CATEGORY,
    reply_to: str({ format: 'email', description: 'Where support replies: the signed-in person\'s email address.' }),
    created_at: dt(),
  }, ['id', 'reference', 'category', 'reply_to', 'created_at']);

  addOp('/v1/support/requests', 'post', {
    tag: 'Support', id: 'createSupportRequest', summary: 'Contact support', selfService: true, hasId: false, conflict: false,
    description: 'Sends a message to the Axemtra support team (Help and support, ED-83). Stored in the organisation and audited (`support.request.created`: the reference, the category and the length of the message), then mailed through the outbox to the support address with the reference, the organisation (name, slug, id), the person (name, email, roles), the plan, the app version, the user agent, the category and the message; the person gets a confirmation ("We received your message SR-...; we reply by email"). Never secrets: no session, token, key or IP address. A signed-in person only (browser session or the phone app), never an API key nor a support session. At most `SUPPORT_REQUESTS_PER_HOUR` (5) messages per person an hour (`429 too-many-requests` with `Retry-After`). If support needs to look into your data they ask an Administrator to grant support access (`POST /v1/settings/support-access`).',
    body: jsonBody(S('SupportRequestCreate'), true, { category: 'problem', message: 'Labels print blank on our Brother QL-820 since this morning.', app_version: '0.6.7' }),
    problems: {
      403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'support-not-allowed'], text: 'Not a signed-in person (an API key, or a support session: `support-not-allowed`), a bad CSRF token, a limited session or a suspended organisation.' },
      422: { codes: ['validation', 'idempotency-key-reuse'], text: 'No category, a message shorter than 10 or longer than 5000 characters, or an unknown field.' },
      429: { codes: ['too-many-requests'], text: 'More than `SUPPORT_REQUESTS_PER_HOUR` (5) messages from this person in the last hour (or the general rate limit). See `Retry-After`; or email support.' },
    },
    success: { 201: okResp(201, 'Sent: the reference, and where support replies.', S('SupportRequest')) },
  });
}
// [M6-TOPS-06] END
// [OPS-AUDIT] BEGIN The operator audit log as useful as the organisation's (founder 2026-12-11, ED-58 amendment): every
// action as an enum (the console names each one), the user agent and request id, filters (operator, organisation,
// action, outcome, dates, one support session), the support requests of a session grouped into one entry, the CSV
// export of the filtered log and the list of operator accounts for the operator filter.
{
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked (a tenant session or API key is never an operator credential).' };
  const OP_404 = { codes: ['not-found'], text: 'The operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  // apps/api/src/operator/operator-actions.ts (OPERATOR_ACTIONS; a unit test compares the two lists)
  const ACTIONS = [
    'operator.login', 'operator.logout',
    'operator.organisation.create', 'operator.organisation.resend_invitation', 'operator.organisation.suspend', 'operator.organisation.reactivate',
    'operator.organisation.api_limit_set',
    'operator.organisation.purged', 'operator.person.erased', 'operator.retention.partitions_dropped', 'operator.retention.audit_purged', 'operator.retention.records_purged',
    'operator.organisation.plan_set', 'operator.signup.free_approved', 'operator.organisation.contract_reminder', 'operator.organisation.plan_lapsed',
    'operator.organisation.plan_checkout', 'operator.organisation.plan_payment',
    'operator.billing.unfinished_signup_swept', 'operator.billing.unfinished_signup_resolved',
    'operator.support.session_started', 'operator.support.session_ended', 'operator.support.request',
    'operator.billing.provider_added', 'operator.billing.provider_updated', 'operator.billing.provider_keys_changed', 'operator.billing.provider_tested',
    'operator.billing.provider_enabled', 'operator.billing.provider_disabled', 'operator.billing.provider_removed', 'operator.billing.routing_updated',
    'operator.billing.payment_refunded',
  ];
  const auditAction = S_.OperatorAuditEvent.properties.action;
  auditAction.enum = ACTIONS;
  auditAction.description += ' Also `operator.organisation.api_limit_set` (an organisation\'s API rate limit set by the CLI, ED-75), `operator.retention.audit_purged` (expired entries of an organisation\'s audit log deleted, ED-73), `operator.retention.records_purged` (records past their retention period deleted: ended sessions, security events, operator audit, notifications, Contact support messages, sign-ups; the table, the number and the cutoff, ED-93), `operator.billing.unfinished_signup_swept` and `operator.billing.unfinished_signup_resolved` (a paid but unfinished sign-up found by the scheduler, its refund marked by an operator, ED-81). A new action is added to this enum first.';
  Object.assign(S_.OperatorAuditEvent.properties, {
    user_agent: nstr({ description: 'The browser of the operator (null for the scheduler, the CLI and Razorpay).' }),
    request_id: nstr({ description: 'The `X-Request-Id` of the request that wrote the entry.' }),
    group: {
      ...obj({
        kind: en(['support_session']),
        session_id: str({ description: 'The support session.' }),
        count: int({ minimum: 1, description: 'Requests of the session that match the filters.' }),
        failed: int({ minimum: 0, description: 'Of those, how many were refused (`outcome: failed`: read-only, not allowed).' }),
        first_at: dt({ description: 'The first of those requests.' }),
        last_at: dt({ description: 'The latest of those requests (also the entry\'s `at`).' }),
      }, ['kind', 'session_id', 'count', 'failed', 'first_at', 'last_at']),
      type: ['object', 'null'],
      description: 'Only with `group=support_session`: this entry stands for every request (`operator.support.request`) of one support session; its other fields are those of the latest request. `null` for an ordinary entry.',
    },
  });
  S_.OperatorAuditEvent.properties.detail.description = 'What the action recorded, redacted like the organisation\'s audit log (a value under a key that names a secret is `[REDACTED]`, and so is a token-like segment of a support request\'s `path`). A plan change: `before` and `after`; a suspension: `reason`; a support session: `session_id`, `level`, `reason`, `expires_at`, `end_reason`; a support request: `session_id`, `method`, `path`, `status` and `refused` when it was refused.';
  S_.OperatorAuditEvent.required.push('user_agent', 'request_id', 'group');
  S_.OperatorList = obj({ data: arr(S('Operator')) }, ['data']);

  const filters = [
    qp('organisation_id', uuid(), 'Only the events about this organisation.'),
    qp('operator_id', uuid(), 'Only the events of this operator account (`GET /v1/operator/operators`).'),
    qp('action', en(ACTIONS), 'Only this action.'),
    qp('outcome', en(['succeeded', 'failed']), 'Only succeeded or only failed (refused) events.'),
    qp('from', dt(), 'At or after.'),
    qp('to', dt(), 'Before.'),
    qp('support_session_id', uuid(), 'Only the entries of this support session (its start, its requests, its end).'),
  ];
  const list = doc.paths['/v1/operator/audit-events'].get;
  list.parameters = [P('Cursor'), P('Limit'), ...filters, qp('group', en(['support_session']), 'Group the requests of each support session (`operator.support.request`) into one entry with `group` set. The grouping covers every matching request, not a page: a session is never split across pages.')];
  list.description = 'Every operator action and sign-in attempt (operator, action, organisation, time, IP, user agent, request id, the detail), newest first, cursor-paginated; the cursor is bound to the filters. Filter by organisation, operator, action, outcome, time and support session. With `group=support_session` the requests of each support session come back as one entry (`group`: how many, how many refused, the first and last time); list them with `support_session_id` and `action=operator.support.request`. `GET /v1/operator/audit-events/export` is the same list as a CSV file.';

  addOp('/v1/operator/audit-events/export', 'get', {
    tag: 'Operator', id: 'exportOperatorAuditEvents', summary: 'Export the operator audit log (CSV)', hasId: false, extensions: OPERATOR,
    description: 'The filtered operator audit log as a CSV file (UTF-8 with a byte order mark, RFC 4180, a leading apostrophe on a cell that could be read as a formula): one line per entry, never grouped, newest first, at most 100,000 lines. Columns: `Time (UTC)`, `Operator`, `Operator id`, `Action`, `Outcome`, `Organisation`, `Organisation id`, `IP address`, `User agent`, `Request id`, `Support session`, `Method`, `Path`, `Status` (the support request\'s), `Details` (the rest of the detail as JSON). Redacted like the list: no secret is ever written.',
    params: filters,
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: { description: 'The CSV file.', headers: { 'X-Request-Id': H('RequestId'), 'Content-Disposition': { description: 'attachment; filename="operator-audit-YYYY-MM-DD.csv"', schema: str() } }, content: { 'text/csv': { schema: str() } } } },
  });
  addOp('/v1/operator/operators', 'get', {
    tag: 'Operator', id: 'listOperators', summary: 'Operator accounts', hasId: false, extensions: OPERATOR,
    description: 'Every operator account (name, email, last sign-in), by name: the audit log\'s operator filter. Accounts are created, reset and disabled by the CLI only.',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The operator accounts.', S('OperatorList'), { replay: false }) },
  });
}
// [OPS-AUDIT] END
// [OPS-SUPPORT-REQUESTS] BEGIN The operator console's Support requests page (M6-TOPS-06 follow-up, ED-83, ED-58
// amendment of 2026-12-11): the Contact support messages of every organisation, read from their control-plane copy
// (`identity.support_request_lookup`, migration 0700); the console's role never reads the tenant table.
{
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked (a tenant session or API key is never an operator credential).' };
  const OP_404 = { codes: ['not-found'], text: 'The operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const CATEGORY = en(['question', 'problem', 'billing', 'other'], { description: 'What the message is about: `question`, `problem` ("Something is not working"), `billing` or `other`.' });
  S_.OperatorSupportRequest = obj({
    id: uuid(),
    reference: str({ pattern: '^SR-[0-9A-HJKMNP-TV-Z]{8}$', examples: ['SR-0H2K9TQZ'], description: 'What the person quotes; also in the subject of the email to support.' }),
    received_at: dt({ description: 'When the message was stored (and mailed to the support address).' }),
    organisation: obj({
      id: uuid('Organisation (tenant) id.'),
      name: str({ examples: ['Oak Valley School'], description: 'Its name now (when counted), else its name when the message was sent.' }),
      slug: str({ examples: ['oak-valley'] }),
      status: en(['active', 'suspended', 'pending_deletion']),
    }, ['id', 'name', 'slug', 'status']),
    person: obj({
      id: uuid('The login (user) that sent it.'),
      name: str({ examples: ['Maria Lopez'] }),
      email: str({ format: 'email', examples: ['maria.lopez@example.org'], description: 'Where support replies.' }),
      roles: str({ examples: ['Administrator'], description: 'The person\'s roles when the message was sent (`Technician (location)` for a role limited to a site); empty without a role.' }),
    }, ['id', 'name', 'email', 'roles']),
    category: CATEGORY,
    message: str({ minLength: 10, maxLength: 5000, examples: ['Labels print blank on our Brother QL-820 since this morning.'], description: 'The text the person sent to us, as written (also in the email to support).' }),
    app_version: nstr({ examples: ['0.6.7'], description: 'The version of the app it was sent from (the phone app\'s or the web app\'s), if given.' }),
    user_agent: nstr({ description: 'The browser or phone app that sent it.' }),
  }, ['id', 'reference', 'received_at', 'organisation', 'person', 'category', 'message', 'app_version', 'user_agent']);
  S_.OperatorSupportRequestList = obj({ data: arr(S('OperatorSupportRequest')), page: S('PageInfo') }, ['data', 'page']);

  addOp('/v1/operator/support-requests', 'get', {
    tag: 'Operator', id: 'listOperatorSupportRequests', summary: 'Contact support messages of every organisation', hasId: false, extensions: OPERATOR,
    description: 'The Contact support messages (`POST /v1/support/requests`, ED-83) of every organisation, newest first: the reference, when it was received, the organisation, the person (name, email, roles), the category, the message, the app version and the user agent. The same details as the email to the support address; nothing secret (no session, token, key or IP address). Read from the control-plane copy the api writes with each message (the console never reads an organisation\'s own tables); read only, and not written to the operator audit log (no list of the console is). **Filters**: `organisation_id`, `category` (comma-separated, OR-ed), `from` / `to` (UTC days, both inclusive). Cursor-paginated (`limit` 1-200, default 50); the cursor is bound to the filters (`400 invalid-cursor` otherwise). A bad value is `400` with the parameter in `errors[].pointer` (`query:<name>`).',
    params: [
      P('Cursor'), P('Limit'),
      qp('organisation_id', uuid(), 'Only the messages of this organisation.'),
      arrQ('category', CATEGORY, 'Only these categories.'),
      qp('from', date(), 'Received on or after this day (UTC).'),
      qp('to', date(), 'Received on or before this day (UTC); not before `from`.'),
    ],
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'A page of messages.', S('OperatorSupportRequestList'), { replay: false }) },
  });
}
// [OPS-SUPPORT-REQUESTS] END
// [M6-PAYMENTS] BEGIN Several payment providers that only receive payments (founder decision 2026-12-14, plan decision
// 36, ED-85): the operator manages the providers (keys encrypted, the authenticator code again for keys) and the routing
// rules; OUR subscriptions, renewals on a saved payment method (RBI e-mandates), "Approve your renewal" above the
// automatic-debit limit, our GST invoices and credit notes, the customer's billing details; a webhook URL per provider.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[M6-PAYMENTS] no operation ${id}`);
  };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const KINDS = ['razorpay', 'stripe', 'cashfree', 'payu', 'fake'];
  const KIND = en(KINDS, { description: 'The provider: `razorpay`, `cashfree`, `payu` (built), `stripe` (phase 2), `fake` (development and tests only: takes no money).' });
  const PROVIDER_502 = { codes: ['payment-provider-error'], text: 'The payment provider could not be reached or refused the request. Nothing was changed; try again.' };
  const SUB_STATUS = ['incomplete', 'active', 'pending_approval', 'past_due', 'grace', 'cancelled', 'lapsed', 'replaced', 'abandoned'];
  const NULL_METHOD = { type: ['string', 'null'], enum: ['card', 'upi', null] };

  // ---- the public checkout, widened (additive: new fields, new enum values; ED-76)
  const pc = S_.ProviderCheckout;
  pc.properties.provider = en(KINDS, { description: 'The provider the operator\'s routing chose for this checkout (the customer never chooses). Open its checkout: Razorpay Checkout with `key_id`, `order_id`, `customer_id` and `recurring`; Cashfree\'s hosted subscription checkout (cashfree.js) with `session_id` and `environment`. Clients must accept values they do not know.' });
  pc.properties.key_id = str({ examples: ['rzp_test_EXAMPLEonlyKeyId'], description: 'The provider\'s PUBLIC key (Razorpay: the `key` option of Razorpay Checkout; Cashfree: the app id). The secrets never leave the server.' });
  pc.properties.subscription_id = { ...pc.properties.subscription_id, deprecated: true, description: 'Deprecated (0.7.0, ED-85; removal not before 2027-06-14): our subscription\'s reference (`sub_` + 32 hex digits), no longer a Razorpay subscription. Use `checkout_id` and `order_id`.' };
  Object.assign(pc.properties, {
    provider_id: nuuid('The provider account (operator console) that takes this payment; `null` for the built-in test provider.'),
    checkout_id: uuid('Our id of this payment: send it back with the provider\'s answer to the confirming operation.'),
    order_id: nstr({ examples: ['order_EXAMPLEonly0001'], description: 'The provider\'s order of this payment (Razorpay Checkout\'s `order_id`; Cashfree: our subscription id there, `at_` + 32 hex digits).' }),
    customer_id: nstr({ examples: ['cust_EXAMPLEonly0001'], description: 'The provider\'s customer the mandate is saved for (Razorpay Checkout\'s `customer_id`).' }),
    recurring: bool({ description: '`true`: the payment also sets up the saved payment method (card e-mandate or UPI AutoPay) our renewals charge (Razorpay Checkout\'s `recurring`).' }),
    session_id: str({ examples: ['subs_session_EXAMPLEonly'], description: 'Cashfree only (0.7.1): the `subscription_session_id` to open Cashfree\'s hosted checkout with (cashfree.js `subscriptionsCheckout`, `subsSessionId`). Absent for other providers.' }),
    environment: en(['sandbox', 'production'], { description: 'Cashfree only (0.7.1): the cashfree.js `mode` of the provider account (`sandbox` for a test account). Absent for other providers.' }),
    amount: int({ minimum: 1, examples: [412882], description: 'What is charged now, in minor units (paise), GST included for customers in India.' }),
    currency: str({ pattern: '^[A-Z]{3}$', examples: ['INR'] }),
  });
  pc.required.push('provider_id', 'checkout_id', 'order_id', 'customer_id', 'recurring', 'amount', 'currency');
  pc.description = 'What the page needs to open the payment provider\'s checkout (Razorpay Checkout, `checkout.js` from checkout.razorpay.com, with `order_id`, `customer_id` and `recurring`; or Cashfree\'s hosted subscription checkout, `cashfree.js` from sdk.cashfree.com, with `session_id` and `environment`). After a successful payment the page sends the provider\'s answer (Razorpay: `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`; Cashfree: `provider_response` with `subscription_id`) with `checkout_id` to the confirming operation; the plan changes only once the server verified it (or the provider\'s signed webhook arrived).';
  const PHONE = str({ pattern: '^\\+?[0-9]{8,15}$', examples: ['+919000090000'], description: 'The payer\'s mobile number. Razorpay needs one for a card e-mandate; without it the first payment offers UPI AutoPay only.' });
  pc.properties.prefill = obj({ name: nstr({ examples: ['Maria Lopez'] }), email: nstr({ examples: ['maria.lopez@example.org'] }), contact: { ...PHONE, type: ['string', 'null'] } }, ['name', 'email']);
  S_.PlanCheckout.properties.phone = PHONE;
  for (const name of ['SignupCheckout', 'NewOrganisationCreate']) S_[name].properties.phone = PHONE;
  S_.PaymentRequired.description = 'Pay at the payment provider first: open its checkout with `checkout`, then send the same request again with the provider\'s answer (Razorpay: `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature`; or `checkout_id` with `provider_response`). Nothing was created yet.';

  // ---- the card subscription of GET /v1/plan, widened
  const cs = S_.CardSubscription;
  cs.properties.provider = en(KINDS, { description: 'The provider that takes this subscription\'s payments.' });
  cs.properties.subscription_id = { ...cs.properties.subscription_id, description: 'Our subscription\'s reference (`sub_` + 32 hex digits; ED-85).' };
  cs.properties.status = en(SUB_STATUS, { description: 'OUR subscription\'s status (ED-85): `active` (paid through `current_period_end`); `pending_approval` (the renewal needs the customer\'s approval: above the INR 15,000 limit of automatic debits, or no saved payment method); `past_due` (a renewal charge failed; it is tried again); `grace` (the period ended unpaid: the plan keeps working until `grace_ends_on`); `cancelled` (ended at the period end); `lapsed` (the grace ran out: Free limits); `replaced` (Change plan); `incomplete`, `abandoned`. Clients must accept values they do not know.' });
  cs.properties.payment_state = en(['paid', 'payment_failed', 'cancelled', 'approval_required'], { description: '`paid`; `approval_required`: approve and pay the renewal (`POST /v1/plan/subscription/approve-renewal`) before `renews_on`; `payment_failed`: a renewal charge failed, the plan works until the grace ends (`grace_ends_on`), pay now with the same operation; `cancelled`: the subscription ended.' });
  cs.properties.update_payment_url = { ...cs.properties.update_payment_url, deprecated: true, description: 'Deprecated (0.7.0, ED-85; removal not before 2027-06-14): always `null`. Use `approval_required` and `POST /v1/plan/subscription/approve-renewal`.' };
  Object.assign(cs.properties, {
    current_period_start: ndt({ description: 'The start of the period paid for.' }),
    approval_required: bool({ description: 'The renewal (or a failed one) waits for the customer: `POST /v1/plan/subscription/approve-renewal` opens a checkout for it.' }),
    renewal_in_progress: bool({ description: 'A renewal charge was asked of the saved payment method and its result is not in yet (the bank or UPI app notified the payer at least 24 hours before the debit).' }),
    next_charge_on: ndate({ description: 'When the renewal is asked for: 2 days before `renews_on` for a charge on the saved payment method (4 days with PayU, which debits only 48 hours after the pre-debit notification we send: the debit still lands 2 days before), 7 days before for an approval.' }),
    grace_ends_on: ndate({ description: 'In the grace: the last day the plan works before the Free limits apply.' }),
    renewal_amount: { type: ['integer', 'null'], minimum: 1, examples: [412882], description: 'The open renewal\'s amount in minor units, GST included where it applies.' },
    currency: str({ pattern: '^[A-Z]{3}$', examples: ['INR'] }),
    payment_method: nstr({ examples: ['Visa ending 1111'], description: 'The saved payment method our renewals charge (card or UPI AutoPay), or `null`.' }),
  });
  cs.required.push('current_period_start', 'approval_required', 'renewal_in_progress', 'next_charge_on', 'grace_ends_on', 'renewal_amount', 'currency', 'payment_method');
  cs.description = 'The card subscription behind a plan paid online (Administrators only; ED-85): OUR subscription, renewed by us on the saved payment method through the provider that took the first payment.';
  S_.OrganisationPlan.properties.payment_provider = en(['none', ...KINDS], { description: 'The provider a checkout of this organisation goes through today (the operator\'s routing), or the one of its subscription: `razorpay`, `cashfree`, `payu` (0.7.1), `fake` (development and tests: no payment), `none` (no online checkout); phase 2 adds `stripe`.' });
  S_.OrganisationPlan.properties.checkout.description = 'Only in the answer of `POST /v1/plan/checkout` and `POST /v1/plan/subscription/approve-renewal` when the customer pays at the provider: open its checkout; the plan is not changed yet.';

  // ---- confirming: the provider's answer (widened, compatible: fewer required members)
  const oldConfirm = S_.PlanCheckoutConfirm.properties;
  S_.PlanCheckoutConfirm = obj({
    checkout_id: uuid('`checkout.checkout_id`: our payment. Required unless `razorpay_order_id` is sent.'),
    razorpay_payment_id: oldConfirm.razorpay_payment_id,
    razorpay_order_id: str({ pattern: '^order_[A-Za-z0-9]{1,40}$', examples: ['order_EXAMPLEonly0001'], description: 'Razorpay Checkout\'s `razorpay_order_id` (the `order_id` of the `checkout`).' }),
    razorpay_signature: { ...oldConfirm.razorpay_signature, description: '`razorpay_signature` from Razorpay Checkout: HMAC-SHA256 of `order_id|payment_id` under the key secret, checked on the server against OUR order id.' },
    razorpay_subscription_id: { ...oldConfirm.razorpay_subscription_id, deprecated: true, description: 'Deprecated (0.7.0, ED-85; removal not before 2027-06-14): Razorpay Subscriptions are no longer used; accepted and ignored.' },
    provider_response: { type: 'object', additionalProperties: str({ maxLength: 500 }), maxProperties: 20, description: 'Another provider\'s checkout answer as it handed it over, with `checkout_id` (Cashfree: `subscription_id`, the `order_id` of the `checkout`; the server fetches the payment from Cashfree and never trusts these values alone).' },
  }, [], { additionalProperties: false, description: 'The provider\'s answer after paying: `checkout_id` (or `razorpay_order_id`) with Razorpay\'s `razorpay_payment_id` and `razorpay_signature`, or with `provider_response`.' });
  for (const name of ['SignupCheckout', 'NewOrganisationCreate']) {
    const p = S_[name].properties;
    p.razorpay_subscription_id = { ...p.razorpay_subscription_id, deprecated: true, description: 'Deprecated (0.7.0, ED-85; removal not before 2027-06-14): accepted and ignored.' };
    Object.assign(p, {
      checkout_id: uuid('The `checkout.checkout_id` of the `202` answer, sent back with the provider\'s answer.'),
      razorpay_order_id: S_.PlanCheckoutConfirm.properties.razorpay_order_id,
      provider_response: S_.PlanCheckoutConfirm.properties.provider_response,
    });
  }
  const confirm = opById('confirmOrganisationPlanCheckout');
  confirm.summary = 'Confirm a payment and change the plan';
  confirm.description = 'After the provider\'s checkout succeeded (ED-85): the server checks that the payment (`checkout_id`, or Razorpay\'s order id) is one it created for THIS organisation (another organisation\'s is refused like a bad signature), that the provider\'s signature matches OUR order id (Razorpay: HMAC-SHA256 of `order_id|payment_id` under the key secret, constant time), and that the provider reports the payment captured with our amount. Then our subscription is active (the saved payment method recorded for the renewals), the plan changes (Starter or Pro, paid by `card`), a GST tax invoice is issued and mailed, and both audit logs record it (`plan.changed`; `operator.organisation.plan_checkout`). Change plan: the replaced subscription ends and its mandate is cancelled (no proration). Sending the same answer again changes nothing. Every refusal is written to the security log. An approved renewal is confirmed the same way.';
  confirm.requestBody = jsonBody(S('PlanCheckoutConfirm'), true, { checkout_id: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f', razorpay_payment_id: 'pay_EXAMPLEonly0001', razorpay_order_id: 'order_EXAMPLEonly0001', razorpay_signature: '5f1c0a3e9b7d2c4a6e8f0b1d3c5e7a9f2b4d6c8e0a1f3b5d7c9e2a4f6b8d0c1e' });
  confirm.responses['403'] = specificProblem('403', ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'checkout-unavailable'], 'No `organisation:manage`, or no online checkout on this server.');
  const checkout = opById('checkoutOrganisationPlan');
  checkout.description = 'Starts paying for Starter or Pro (`interval` monthly or yearly) at the price of OUR catalogue (plan decision 34: Starter INR 3,499 a month or 34,990 a year, Pro INR 10,999 a month or 1,09,990 a year, GST added for customers in India: CGST + SGST in the supplier\'s state, IGST in another). The provider is chosen by the operator\'s routing rules (currency, country); the customer sees one checkout. **A real provider** (Razorpay): our subscription and its first payment are recorded and the answer is the plan, unchanged, with `checkout`: open the provider\'s checkout (it also sets up the saved payment method our renewals charge: a card e-mandate or UPI AutoPay), then send its answer to `POST /v1/plan/checkout/confirm`. **The fake provider** (development and tests only) pays at once. **Change plan** (Starter <-> Pro, or the interval) is a new subscription that replaces the current one once paid, with no proration. Without a provider or a price: `403 checkout-unavailable`; an invoiced plan too. Moving to a plan whose asset limit is below the active assets in use is `409`.';
  const cancel = opById('cancelOrganisationSubscription');
  cancel.description = 'Cancels the organisation\'s subscription at the end of the period paid for (ED-85): no renewal is asked for any more, the plan stays until `subscription.current_period_end`; then the grace (`BILLING_PAYMENT_GRACE_DAYS`, 7) and the Free limits; the saved payment method is cancelled at the provider at the end. Audited (`plan.subscription_cancelled`, and in the operator audit log). Choosing a plan again starts a new subscription.';
  cancel.responses['404'] = specificProblem('404', ['not-found'], 'Kept for compatibility; not answered any more.');
  delete cancel.responses['502'];

  addOp('/v1/plan/subscription/approve-renewal', 'post', {
    tag: 'Organisation', id: 'approveOrganisationRenewal', summary: 'Approve and pay the renewal', perm: 'organisation:manage', hasId: false, idem: 'none',
    description: '"Approve your renewal" and "Pay now" (ED-85). A renewal above the limit of automatic debits (RBI e-mandate rules: INR 15,000, e.g. a yearly plan) or without a saved payment method is never charged automatically: 7 days before the renewal date the subscription is `pending_approval` and the payer gets a mail. This answers the plan with `checkout` for the renewal payment (the customer authenticates it, and the saved payment method is renewed); confirm it with `POST /v1/plan/checkout/confirm`. After a failed renewal charge (`past_due`, `grace`) it is "Pay now". The fake provider pays at once.',
    problems: { 403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'checkout-unavailable'], text: 'No `organisation:manage`, or the subscription\'s provider is no longer usable.' }, 409: { codes: ['conflict'], text: 'No renewal waits for approval, or a charge of it is already in progress.' }, 502: PROVIDER_502 },
    success: { 200: okResp(200, 'The plan, with `checkout` when the customer pays at the provider; changed when paid at once (fake).', S('OrganisationPlan'), { replay: false }) },
  });

  // ---- billing details and our invoices
  S_.BillingDetails = obj({
    legal_name: nstr({ maxLength: 200, examples: ['Riverside School Trust'], description: 'The customer\'s legal name on the invoices.' }),
    address_line1: nstr({ maxLength: 200, examples: ['12 Park Street'] }),
    address_line2: nstr({ maxLength: 200 }),
    city: nstr({ maxLength: 100, examples: ['Kolkata'] }),
    postal_code: nstr({ maxLength: 20, examples: ['700016'] }),
    state_code: nstr({ pattern: '^[0-9]{2}$', examples: ['19'], description: 'GST state code (place of supply; required in India): the same state as the supplier gives CGST + SGST, another state IGST.' }),
    country: str({ pattern: '^[A-Z]{2}$', examples: ['IN'], description: 'ISO country; outside India the service is an export (no GST).' }),
    gstin: nstr({ pattern: '^[0-9]{2}[A-Z0-9]{13}$', examples: ['19AAACR5055K1Z4'], description: 'The customer\'s GSTIN (optional; its first two digits are the state code).' }),
    email: nstr({ format: 'email', examples: ['accounts@example.org'], description: 'Where invoices and billing mails go (else the person who paid).' }),
    phone: { ...PHONE, type: ['string', 'null'], description: 'The payer\'s mobile number for the saved payment method (Razorpay needs one for a card e-mandate).' },
    updated_at: ndt(),
  }, ['legal_name', 'address_line1', 'address_line2', 'city', 'postal_code', 'state_code', 'country', 'gstin', 'email', 'phone', 'updated_at'], { description: 'The organisation\'s billing details for its GST tax invoices (ED-85). Every member but `country` is `null` until they are entered.' });
  S_.BillingDetailsUpdate = obj({
    legal_name: str({ minLength: 1, maxLength: 200 }),
    address_line1: str({ minLength: 1, maxLength: 200 }),
    address_line2: nstr({ maxLength: 200 }),
    city: str({ minLength: 1, maxLength: 100 }),
    postal_code: nstr({ maxLength: 20 }),
    state_code: nstr({ pattern: '^[0-9]{2}$', description: 'Required when `country` is `IN`.' }),
    country: str({ pattern: '^[A-Z]{2}$', default: 'IN' }),
    gstin: nstr({ maxLength: 15, description: 'Checked: 15 characters, the check character, the state code of `state_code`.' }),
    email: nstr({ format: 'email', maxLength: 320 }),
    phone: { ...PHONE, type: ['string', 'null'] },
  }, ['legal_name', 'address_line1', 'city'], { additionalProperties: false });
  addOp('/v1/plan/billing-details', 'get', {
    tag: 'Organisation', id: 'getOrganisationBillingDetails', summary: 'The billing details for invoices', perm: 'organisation:manage', hasId: false,
    description: 'The legal name, address, place of supply (GST state) and optional GSTIN printed on the organisation\'s GST tax invoices (ED-85).',
    success: { 200: okResp(200, 'The billing details.', S('BillingDetails'), { replay: false }) },
  });
  addOp('/v1/plan/billing-details', 'put', {
    tag: 'Organisation', id: 'setOrganisationBillingDetails', summary: 'Set the billing details for invoices', perm: 'organisation:manage', hasId: false, idem: 'none', conflict: false,
    description: 'Sets the billing details printed on the next invoices (an invoice already issued keeps the details it was issued with). In India the state is required (place of supply); a GSTIN is checked (shape, check character, state). Audited (`plan.billing_details_updated`).',
    body: jsonBody(S('BillingDetailsUpdate'), true, { legal_name: 'Riverside School Trust', address_line1: '12 Park Street', city: 'Kolkata', postal_code: '700016', state_code: '19', country: 'IN', gstin: null, email: 'accounts@example.org' }),
    problems: { 422: { codes: ['validation'], text: 'A member is missing or invalid (the state in India, a GSTIN whose check character or state does not match).' } },
    success: { 200: okResp(200, 'The billing details, saved.', S('BillingDetails'), { replay: false }) },
  });
  const inv = S_.PlanInvoice;
  inv.description = 'One of OUR GST tax invoices (one per successful payment) or credit notes (a refund), numbered in a consecutive series per financial year (ED-85).';
  inv.properties.id = uuid('The invoice.');
  inv.properties.status = str({ examples: ['paid'], description: '`paid` (an invoice) or `credited` (a credit note).' });
  inv.properties.url = str({ examples: ['/v1/plan/invoices/0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f/pdf'], description: 'The PDF (`GET /v1/plan/invoices/{id}/pdf`), relative to the API.' });
  Object.assign(inv.properties, {
    number: str({ examples: ['AT/2627/00001'], description: 'The invoice or credit-note number (unique and consecutive per financial year, April to March).' }),
    kind: en(['invoice', 'credit_note']),
    amount_taxable: int({ minimum: 0, examples: [349900] }),
    cgst: int({ minimum: 0, examples: [31491] }),
    sgst: int({ minimum: 0, examples: [31491] }),
    igst: int({ minimum: 0, examples: [0] }),
    tax_rate_percent: { type: 'number', minimum: 0, examples: [18] },
    place_of_supply: str({ examples: ['West Bengal (19)'] }),
    supply_type: en(['intra_state', 'inter_state', 'export']),
    description: str({ examples: ['Axemtra Starter plan, monthly (2026-12-14 to 2027-01-13)'] }),
    issued_on: date(),
    original_invoice_id: nuuid('A credit note: the invoice it credits.'),
  });
  inv.required.push('number', 'kind', 'amount_taxable', 'cgst', 'sgst', 'igst', 'tax_rate_percent', 'place_of_supply', 'supply_type', 'description', 'issued_on', 'original_invoice_id');
  const invoices = opById('listOrganisationInvoices');
  invoices.summary = 'The GST invoices and credit notes';
  invoices.description = 'OUR GST tax invoices (one per successful payment: supplier, customer billing details, place of supply, SAC, CGST + SGST or IGST) and credit notes (refunds), newest first (ED-85). The PDF of each: `GET /v1/plan/invoices/{id}/pdf`.';
  delete invoices.responses['502'];
  addOp('/v1/plan/invoices/{id}/pdf', 'get', {
    tag: 'Organisation', id: 'downloadOrganisationInvoice', summary: 'Download an invoice (PDF)', perm: 'organisation:manage', params: [ID],
    description: 'The GST tax invoice or credit note as a PDF (A4), as stored when it was issued (rendered again from the issued details when the file is missing).',
    problems: { 404: { codes: ['not-found'], text: 'No invoice of this organisation with this id.' } },
    success: { 200: { description: 'The PDF.', headers: { 'X-Request-Id': H('RequestId'), 'Content-Disposition': { description: 'attachment; filename="AT-2627-00001.pdf"', schema: str() } }, content: { 'application/pdf': { schema: str({ format: 'binary' }) } } } },
  });

  // ---- webhooks: one URL per provider
  addOp('/v1/billing/webhooks/{providerId}', 'post', {
    tag: 'Billing', id: 'receivePaymentWebhook', summary: 'Payment provider webhook', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: true,
    params: [
      { name: 'providerId', in: 'path', required: true, description: 'The provider account (the operator console shows the URL).', schema: uuid() },
      { name: 'X-Razorpay-Signature', in: 'header', required: false, description: 'Razorpay: hex HMAC-SHA256 of the raw body under the provider\'s webhook secret, checked in constant time before anything is read.', schema: str({ pattern: '^[0-9a-fA-F]{64}$' }) },
      { name: 'X-Razorpay-Event-Id', in: 'header', required: false, description: 'Razorpay\'s event id: each is acted on once per provider (a replay answers `200` with `outcome: duplicate`).', schema: str({ maxLength: 100 }) },
    ],
    description: '**Public, called by the payment provider only** (ED-85): no session, API key, CSRF token or Idempotency-Key; the provider\'s signature over the raw body is the credential (a bad one is `400 payment-verification-failed`, security log). Event ids are recorded once per provider (`identity.payment_event`, no payload kept). For a payment this server asked for, its state is FETCHED from the provider and applied: captured = paid (the subscription\'s period advances, an invoice is issued), failed = the renewal is tried again or the grace starts; mandate events update the saved payment method. Unknown payments and other events are acknowledged and ignored. The provider could not be reached: `502`, nothing recorded, it delivers again. Unknown or removed provider: `404`.',
    body: jsonBody(S('RazorpayWebhookEvent'), true, { entity: 'event', account_id: 'acc_EXAMPLEonly0001', event: 'payment.captured', contains: ['payment'], payload: { payment: { entity: { id: 'pay_EXAMPLEonly0001', order_id: 'order_EXAMPLEonly0001', status: 'captured' } } }, created_at: 1765359000 }),
    problems: { 400: { codes: ['bad-request', 'payment-verification-failed'], text: 'No or a bad signature (`payment-verification-failed`), or not JSON.' }, 404: { codes: ['not-found'], text: 'No such payment provider (or it was removed).' }, 502: PROVIDER_502 },
    success: { 200: okResp(200, 'Received (acted on, or acknowledged and ignored).', S('RazorpayWebhookReceived'), { replay: false }) },
  });
  delete doc.paths['/v1/billing/webhooks/{providerId}'].post.responses['422'];
  S_.RazorpayWebhookEvent.properties.event.description = 'Acted on: `payment.captured`, `payment.authorized`, `payment.failed`, `order.paid` (a payment), `token.confirmed`, `token.rejected`, `token.paused`, `token.cancelled` (the saved payment method), `refund.*` (noted). Others are acknowledged and ignored.';
  S_.RazorpayWebhookReceived.properties.outcome.description = 'What was done: `paid`, `failed`, `pending`, `unchanged`, `duplicate` (an event id already received from this provider), `unknown_payment`, `mandate_<status>`, `refund_noted`, `ignored`, ...';
  const legacy = opById('receiveRazorpayWebhook');
  legacy.deprecated = true;
  legacy.description = 'Deprecated (0.7.0, ED-85; removal not before 2027-06-14): the Razorpay webhook URL of 0.6.x. It is handled like `POST /v1/billing/webhooks/{providerId}` for the oldest Razorpay provider of the operator console (its webhook secret); `404` without one. Point the Razorpay dashboard\'s webhook at the provider\'s own URL (shown in the console).';
  doc.tags.find((t) => t.name === 'Billing').description = 'The payment providers\' webhooks (ED-85): one URL per provider account. Called by the providers, never by clients.';

  // ---- [M6-PAYMENTS-PAYU] PayU India (ED-85, payments phase 2): a hosted checkout reached by a form POST (the hash
  // computed on the server; the salt never reaches the browser), the customer's browser posted back to the API
  // (surl/furl), PayU's webhooks as forms. Additive: a new member of ProviderCheckout, a new form body of the webhook,
  // a new public operation.
  pc.properties.form = {
    type: ['object', 'null'],
    additionalProperties: false,
    required: ['action', 'method', 'fields'],
    properties: {
      action: str({ format: 'uri', examples: ['https://secure.payu.in/_payment'], description: 'The provider\'s hosted checkout page the browser posts the form to (PayU: `https://secure.payu.in/_payment`, test mode `https://test.payu.in/_payment`).' }),
      method: en(['POST']),
      fields: { type: 'object', additionalProperties: str({ maxLength: 2000 }), maxProperties: 40, description: 'Every field to post, exactly as answered (PayU: `key`, `txnid`, `amount`, `productinfo`, `firstname`, `email`, `phone`, `udf1`, `udf2`, `surl`, `furl`, `hash`, and for the saved payment method `api_version`, `si`, `si_details`, `enforce_paymethod`). The hash is computed on the server; the secret never reaches the browser.', examples: [{ key: 'EXAMPL', txnid: 'atEXAMPLEonly0001', amount: '4128.82', hash: '...' }] },
    },
    description: 'A hosted checkout reached by a form POST (PayU): the page submits a form with `fields` to `action` (the browser leaves the app); PayU sends the browser back through `POST /v1/billing/checkout-return/{checkoutId}`, which lands on Settings > Plan and billing (or the sign-up) with `checkout` and `result`. `null` (or absent) for a script checkout (Razorpay Checkout).',
  };
  pc.properties.provider.description = 'The provider the operator\'s routing chose for this checkout (the customer never chooses). Open its checkout: Razorpay Checkout with `key_id`, `order_id`, `customer_id` and `recurring`; PayU by posting `form`.';

  // the webhook also takes PayU's form (its fields and reverse hash, no signature header)
  const payuHook = doc.paths['/v1/billing/webhooks/{providerId}'].post;
  payuHook.requestBody.content['application/x-www-form-urlencoded'] = {
    schema: { type: 'object', additionalProperties: str({ maxLength: 2000 }), description: 'PayU: the payment\'s fields as PayU posts them (`mihpayid`, `status`, `txnid`, `amount`, `key`, `udf1`..., `hash`); the reverse hash `sha512(SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)` is checked in constant time before anything is read.' },
    example: { mihpayid: '40311111111', status: 'success', txnid: 'atEXAMPLEonly0001', amount: '4128.82', key: 'EXAMPL', hash: '...' },
  };
  payuHook.description += ' PayU (`application/x-www-form-urlencoded`): the reverse SHA-512 hash of its fields under the salt is the credential; its mandate events (JSON) carry their own hash; its refund events carry none and are only noted.';

  addOp('/v1/billing/checkout-return/{checkoutId}', 'post', {
    tag: 'Billing', id: 'returnFromHostedCheckout', summary: 'Return from a hosted checkout (PayU)', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    params: [
      { name: 'checkoutId', in: 'path', required: true, description: 'Our payment (`checkout.checkout_id`): part of the `surl` and `furl` the server gave the provider.', schema: uuid() },
    ],
    description: '**Public, reached by the customer\'s browser from the provider\'s hosted checkout** (PayU\'s `surl`/`furl`; ED-85 phase 2): a cross-site form POST, so no session, CSRF token or Idempotency-Key. The provider\'s answer is verified like a confirmation: its reverse hash over OUR order (txnid) and amount, then the payment asked of the provider itself (`verify_payment`: success, our amount). A verified payment is marked paid here (the subscription starts, the invoice is issued); a refused or unknown answer changes nothing. Always `303 See Other` to the web app: Settings > Plan and billing (`/settings/plan/`) for an organisation, the sign-up\'s payment return (`/signup/payment-return/`) otherwise, with `checkout` and `result` (`paid`, `pending`: the bank has not confirmed yet, the provider\'s webhook completes it; `failed`). The page then confirms through the API with its session (`POST /v1/plan/checkout/confirm` with `checkout_id`, or the same sign-up call again).',
    body: { required: false, content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str({ maxLength: 2000 }) }, example: { mihpayid: '40311111111', status: 'success', txnid: 'atEXAMPLEonly0001', amount: '4128.82', key: 'EXAMPL', hash: '...' } } } },
    problems: { 400: { codes: ['bad-request'], text: 'Not a form, or the checkout id is not a uuid.' } },
    success: { 303: { description: 'To the web app\'s page that confirms the payment (`Location`), with `checkout` and `result`.', headers: { 'X-Request-Id': H('RequestId'), Location: { description: 'The web app: `/settings/plan/?checkout=...&result=paid|pending|failed` or `/signup/payment-return/?...`.', schema: str({ format: 'uri' }) } } } },
  });
  delete doc.paths['/v1/billing/checkout-return/{checkoutId}'].post.responses['422'];

  // ---- the operator's view of an organisation's subscription
  const ops = S_.OperatorPlanSubscription;
  ops.properties.provider = KIND;
  ops.properties.status = en(SUB_STATUS);
  Object.assign(ops.properties, {
    provider_id: nuuid('The provider account (`null`: the built-in test provider).'),
    provider_label: str({ examples: ['Razorpay India (live)'], description: 'The provider\'s name in the console.' }),
    next_charge_at: ndt({ description: 'When the next renewal is asked for (a charge, or an approval).' }),
    grace_ends_at: ndt(),
    payment_method: nstr({ examples: ['Visa ending 1111'] }),
  });
  ops.required.push('provider_id', 'provider_label', 'next_charge_at', 'grace_ends_at', 'payment_method');
  ops.description = 'Read-only: the organisation\'s subscription of the payments engine (ED-85) and the provider it uses.';
  S_.OperatorPlanDetail.properties.subscription.description = 'The organisation\'s newest paid subscription and its provider; `null` when it never paid online.';
  S_.OperatorUnfinishedSignup.properties.subscription_id = str({ examples: ['sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e0f'], description: 'Our subscription\'s reference.' });
  S_.OperatorUnfinishedSignup.description = 'A subscription paid for a sign-up whose organisation does not exist. No payer email.';

  // ---- the operator console: providers and routing
  S_.PaymentProviderSecret = obj({
    name: str({ examples: ['key_secret'], description: 'The secret field (`key_secret`, `webhook_secret`, ...).' }),
    set: bool(),
    last4: nstr({ examples: ['x9Qa'], description: 'The last 4 characters, the only part ever shown again.' }),
  }, ['name', 'set', 'last4']);
  S_.PaymentProvider = obj({
    id: uuid(),
    kind: KIND,
    label: str({ examples: ['Razorpay India (live)'] }),
    mode: en(['test', 'live'], { description: 'From the key id for Razorpay (`rzp_test_` / `rzp_live_`) and a Cashfree sandbox app id (`TEST...`); otherwise as chosen (Cashfree: `test` = the sandbox, `live` = production).' }),
    status: en(['enabled', 'disabled'], { description: '`disabled`: no new checkout goes through it; subscriptions already on it keep renewing.' }),
    key_id: nstr({ examples: ['rzp_live_EXAMPLEonlyKeyId'], description: 'The public key id (shown in full: it is public).' }),
    secrets: arr(S('PaymentProviderSecret')),
    settings: obj({ method: { ...NULL_METHOD, description: 'Restrict the first payment to card or UPI (null: what the account allows).' } }, ['method']),
    webhook_url: str({ format: 'uri', examples: ['https://app.example.org/v1/billing/webhooks/0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f'], description: 'Set this URL and the webhook secret on the provider\'s dashboard.' }),
    last_test: { oneOf: [obj({ at: dt(), ok: bool(), error: nstr() }, ['at', 'ok', 'error']), { type: 'null' }], description: 'The last connection test (`null`: never, or the keys changed since).' },
    usage: obj({ subscriptions: int({ minimum: 0 }), mandates: int({ minimum: 0 }), pending_payments: int({ minimum: 0 }) }, ['subscriptions', 'mandates', 'pending_payments'], { description: 'What uses it now (a removal is refused while any is above 0).' }),
    created_at: dt(), created_by: str(), updated_at: dt(), updated_by: str(),
  }, ['id', 'kind', 'label', 'mode', 'status', 'key_id', 'secrets', 'settings', 'webhook_url', 'last_test', 'usage', 'created_at', 'created_by', 'updated_at', 'updated_by'], { description: 'A payment provider account (ED-85). Its secrets are encrypted and never answered.' });
  S_.PaymentProviderList = obj({
    data: arr(S('PaymentProvider')),
    kinds: arr(obj({ kind: KIND, available: bool({ description: '`false`: coming in phase 2 (or `fake` in production).' }), key_id_label: nstr(), secrets: arr(str()) }, ['kind', 'available', 'key_id_label', 'secrets'])),
  }, ['data', 'kinds']);
  const SECRETS = { type: 'object', additionalProperties: str({ minLength: 8, maxLength: 500 }), description: 'The secret fields of the kind (Razorpay: `key_secret`, `webhook_secret`; Cashfree: `secret_key`, which also signs its webhooks). Encrypted at once; never answered again.', examples: [{ key_secret: 'EXAMPLE-only-secret', webhook_secret: 'EXAMPLE-only-webhook' }] };
  const CODE = str({ pattern: '^\\d{6}$', examples: ['123456'], description: 'The operator\'s authenticator code, asked again for keys.' });
  S_.PaymentProviderCreate = obj({
    kind: KIND, label: str({ minLength: 1, maxLength: 80 }), mode: en(['test', 'live']), key_id: nstr({ maxLength: 200 }), secrets: SECRETS,
    settings: obj({ method: NULL_METHOD }, [], { additionalProperties: false }), code: CODE,
  }, ['kind', 'label', 'secrets', 'code'], { additionalProperties: false });
  S_.PaymentProviderUpdate = obj({
    label: str({ minLength: 1, maxLength: 80 }), mode: en(['test', 'live']), key_id: str({ maxLength: 200 }), secrets: SECRETS,
    settings: obj({ method: NULL_METHOD }, [], { additionalProperties: false }), code: { ...CODE, description: 'Required when `key_id` or `secrets` change.' },
  }, [], { additionalProperties: false });
  S_.PaymentRoutingRule = obj({
    position: int({ minimum: 1 }), provider_id: uuid(), provider_label: str(), provider_status: en(['enabled', 'disabled']),
    currency: nstr({ pattern: '^[A-Z]{3}$', examples: ['INR'] }), country: nstr({ pattern: '^[A-Z]{2}$', examples: ['IN'] }),
  }, ['position', 'provider_id', 'provider_label', 'provider_status', 'currency', 'country']);
  S_.PaymentRouting = obj({ rules: arr(S('PaymentRoutingRule')), updated_at: ndt(), updated_by: nstr() }, ['rules', 'updated_at', 'updated_by'], { description: 'The routing rules in order: a new checkout goes through the first ENABLED provider whose currency and country match (`null` = any). No rule: the oldest enabled provider.' });
  S_.PaymentRoutingUpdate = obj({
    rules: arr(obj({ provider_id: uuid(), currency: nstr({ pattern: '^[A-Z]{3}$' }), country: nstr({ pattern: '^[A-Z]{2}$' }) }, ['provider_id'], { additionalProperties: false }), { maxItems: 50 }),
  }, ['rules'], { additionalProperties: false });
  const pp404 = { codes: ['not-found'], text: 'No such provider (or removed), or the operator console is off.' };
  addOp('/v1/operator/payment-providers', 'get', {
    tag: 'Operator', id: 'listOperatorPaymentProviders', summary: 'Payment providers', hasId: false, extensions: OPERATOR,
    description: 'The payment provider accounts (ED-85): kind, label, mode, status, the public key id, the secrets by their last 4 characters only, the webhook URL to set on the provider\'s dashboard, the last connection test, and what uses each. `kinds`: what can be added (Razorpay, Cashfree and PayU now; Stripe in phase 2).',
    problems: { 401: OP_401 },
    success: { 200: okResp(200, 'The providers.', S('PaymentProviderList'), { replay: false }) },
  });
  addOp('/v1/operator/payment-providers', 'post', {
    tag: 'Operator', id: 'addOperatorPaymentProvider', summary: 'Add a payment provider', hasId: false, idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Adds a provider account, DISABLED (test it, then enable it). Asks for the operator\'s authenticator code again (`422 mfa-invalid-code`; wrong codes count like failed sign-ins: `429 account-locked`). The secrets are encrypted (EnvelopeSecretBox) and never answered again. Audited (`operator.billing.provider_added`, with the last 4 characters only).',
    body: jsonBody(S('PaymentProviderCreate'), true, { kind: 'razorpay', label: 'Razorpay India (test)', key_id: 'rzp_test_EXAMPLEonlyKeyId', secrets: { key_secret: 'EXAMPLE-only-secret', webhook_secret: 'EXAMPLE-only-webhook' }, code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 422: { codes: ['validation', 'mfa-invalid-code', 'provider-not-available'], text: 'A missing or malformed key, a wrong authenticator code, or a kind not built yet.' }, 429: { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' } },
    success: { 201: okResp(201, 'The provider.', S('PaymentProvider'), { replay: false }) },
  });
  addOp('/v1/operator/payment-providers/{id}', 'get', {
    tag: 'Operator', id: 'getOperatorPaymentProvider', summary: 'A payment provider', params: [ID], extensions: OPERATOR,
    description: 'One provider account (secrets by their last 4 characters only).',
    problems: { 401: OP_401, 404: pp404 },
    success: { 200: okResp(200, 'The provider.', S('PaymentProvider'), { replay: false }) },
  });
  addOp('/v1/operator/payment-providers/{id}', 'patch', {
    tag: 'Operator', id: 'updateOperatorPaymentProvider', summary: 'Change a payment provider', params: [ID], idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Changes the label or settings; new keys (`key_id`, `secrets`: only the fields sent are replaced) need the authenticator code again and clear the last connection test. Audited (`operator.billing.provider_updated` or `operator.billing.provider_keys_changed`, last 4 characters before and after).',
    body: jsonBody(S('PaymentProviderUpdate'), true, { secrets: { webhook_secret: 'EXAMPLE-only-webhook2' }, code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: pp404, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed key, or a wrong or missing authenticator code for new keys.' }, 429: { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' } },
    success: { 200: okResp(200, 'The provider.', S('PaymentProvider'), { replay: false }) },
  });
  addOp('/v1/operator/payment-providers/{id}', 'delete', {
    tag: 'Operator', id: 'removeOperatorPaymentProvider', summary: 'Remove a payment provider', params: [ID], idem: 'none', extensions: OPERATOR,
    description: 'Removes a provider that nothing uses (its secrets are erased; its payments keep their history). While a subscription, a saved payment method or a pending payment uses it: `409 provider-in-use` with the counts: disable it instead. Its routing rules go too. Audited (`operator.billing.provider_removed`).',
    problems: { 401: OP_401, 403: OP_403, 404: pp404, 409: { codes: ['provider-in-use'], text: 'Still in use (`subscriptions`, `mandates`, `pending_payments`).' } },
    success: { 204: { description: 'Removed.', headers: { 'X-Request-Id': H('RequestId') } } },
  });
  for (const [action, summary, text] of [
    ['test', 'Test the connection', 'Calls the provider with the saved keys (a harmless authenticated read) and records the result (`last_test`). Audited (`operator.billing.provider_tested`, failed when refused).'],
    ['enable', 'Enable a payment provider', 'New checkouts may go through it (the routing rules decide). Only after a passing connection test (`409` otherwise). Audited (`operator.billing.provider_enabled`).'],
    ['disable', 'Disable a payment provider', 'No new checkout goes through it; subscriptions already on it keep renewing on their saved payment methods. Audited (`operator.billing.provider_disabled`).'],
  ]) {
    addOp(`/v1/operator/payment-providers/{id}/${action}`, 'post', {
      tag: 'Operator', id: `${action}OperatorPaymentProvider`, summary, params: [ID], idem: 'none', conflict: action === 'enable', extensions: OPERATOR,
      description: text,
      problems: { 401: OP_401, 403: OP_403, 404: pp404, ...(action === 'enable' ? { 409: { codes: ['conflict'], text: 'The last connection test did not pass (or none since the keys changed).' } } : {}) },
      success: { 200: okResp(200, 'The provider.', S('PaymentProvider'), { replay: false }) },
    });
  }
  addOp('/v1/operator/payment-routing', 'get', {
    tag: 'Operator', id: 'getOperatorPaymentRouting', summary: 'Payment routing rules', hasId: false, extensions: OPERATOR,
    description: 'The ordered routing rules (ED-85): which provider takes a new checkout, per currency and/or country.',
    problems: { 401: OP_401 },
    success: { 200: okResp(200, 'The rules.', S('PaymentRouting'), { replay: false }) },
  });
  addOp('/v1/operator/payment-routing', 'put', {
    tag: 'Operator', id: 'setOperatorPaymentRouting', summary: 'Set the payment routing rules', hasId: false, idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Replaces the routing rules, in the order given (a disabled provider is skipped when routing). Audited (`operator.billing.routing_updated`, before and after).',
    body: jsonBody(S('PaymentRoutingUpdate'), true, { rules: [{ provider_id: '0193c1a0-1a2b-7c3d-8e4f-5a6b7c8d9e0f', currency: 'INR', country: null }] }),
    problems: { 401: OP_401, 403: OP_403, 422: { codes: ['validation'], text: 'An unknown provider, or a malformed currency or country.' } },
    success: { 200: okResp(200, 'The rules.', S('PaymentRouting'), { replay: false }) },
  });

  doc.info.description += '\n\n## Payments (ED-85)\nThe payment providers only receive payments; plans, prices (INR, GST added in India), subscriptions, renewals, the grace and the invoices are ours. A checkout goes through the provider the operator\'s routing chooses and also sets up a saved payment method (card e-mandate or UPI AutoPay); each renewal is asked of it 2 days before the renewal date (the bank or UPI app notifies the payer at least 24 hours before the debit, RBI). A renewal above INR 15,000 (yearly plans) waits for the customer\'s approval (`POST /v1/plan/subscription/approve-renewal`). Every payment gets a GST tax invoice (`GET /v1/plan/invoices`); a refund a credit note.';
}
// [M6-PAYMENTS] END
// [PAYMENT-METHOD] BEGIN Card or UPI AutoPay, chosen before the checkout (0.7.1, ED-85 fix): a recurring Razorpay order
// carries ONE method (an order without one offers cards only in Razorpay Checkout), so where the operator allows both
// the customer chooses in our page first and the checkout-starting operations take `method`; the plan, the
// subscription and the sign-up step say which methods are possible (`payment_methods`). Additive only.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PAYMENT-METHOD] no operation ${id}`);
  };
  const METHOD = en(['card', 'upi'], { description: 'How the first payment sets up the saved payment method (0.7.1): `card` (a card e-mandate; needs the payer\'s mobile number: `phone`, or the billing details\' `phone`) or `upi` (UPI AutoPay: renewals are approved in the payer\'s UPI app). One of `payment_methods`; left out: the provider\'s default (a provider restricted to one method uses it). A method the provider does not offer is `422` at `/method`; `card` without a mobile number `422` at `/phone`.' });
  const METHODS = (what) => arr(en(['card', 'upi']), { uniqueItems: true, maxItems: 2, examples: [['card', 'upi']], description: `The methods the customer may choose for ${what} (0.7.1): send one as \`method\`. Two: ask "Pay by card" or "UPI AutoPay" before opening the checkout; one: the provider is restricted to it (no choice to show); none: no online checkout, or the provider's own checkout offers the methods.` });
  S_.PlanCheckout.properties.method = METHOD;
  for (const name of ['SignupCheckout', 'NewOrganisationCreate']) S_[name].properties.method = METHOD;
  S_.OrganisationPlan.properties.payment_methods = METHODS('a new checkout (`POST /v1/plan/checkout`), through the provider the operator\'s routing chooses today');
  S_.OrganisationPlan.required.push('payment_methods');
  S_.CardSubscription.properties.payment_methods = METHODS('"Approve your renewal" and "Pay now" (`POST /v1/plan/subscription/approve-renewal`), through this subscription\'s provider; `[]` once it ended');
  S_.CardSubscription.required.push('payment_methods');
  S_.CreateOrganisationStep.properties.payment_methods = METHODS('a paid plan of this step (`POST /v1/signup/checkout`, `plan` of `POST /v1/auth/new-organisation`)');
  S_.CreateOrganisationStep.required.push('payment_methods');
  S_.RenewalApproval = obj({ method: METHOD }, [], { additionalProperties: false, description: 'Optional: how the renewal payment sets up the saved payment method again (0.7.1).' });
  const approve = opById('approveOrganisationRenewal');
  approve.requestBody = jsonBody(S('RenewalApproval'), false, { method: 'upi' });
  approve.responses['422'] = specificProblem('422', ['validation'], 'A `method` the subscription\'s provider does not offer (`/method`), or `card` without a mobile number in the billing details (`/phone`).');
  const METHOD_TEXT = ' **Card or UPI AutoPay** (0.7.1): where the provider allows both (`payment_methods`), send the customer\'s choice as `method`; a recurring Razorpay order carries one method, so the choice is made before the checkout exists. `card` needs the payer\'s mobile number.';
  for (const id of ['checkoutOrganisationPlan', 'approveOrganisationRenewal', 'checkoutSignup', 'createNewOrganisation']) opById(id).description += METHOD_TEXT;
  for (const id of ['checkoutSignup', 'createNewOrganisation']) {
    const r = opById(id).responses['422'];
    if (r && r.description) r.description = r.description.replace(/ Codes:/, ' Or a `method` the provider does not offer (`/method`), or `card` without `phone` (`/phone`). Codes:');
  }
}
// [PAYMENT-METHOD] END
// [PAYMENTS-072] BEGIN Payment follow-ups of 0.7.2 (ED-85 phase 2), additive only: (1) `phone_required` beside
// `payment_methods` (the routed provider needs the payer's mobile number whatever is chosen: Cashfree, PayU); (2) the
// operator's Refund... (the organisation's paid payments in the plan settings, a refund through the provider that took
// the payment with a GST credit note); (3) the priced currencies on the routing rules (the page's warnings).
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PAYMENTS-072] no operation ${id}`);
  };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const KINDS = ['razorpay', 'stripe', 'cashfree', 'payu', 'fake'];

  // ---- (1) the mobile number
  const PHONE_REQUIRED = (what) => bool({ description: `0.7.2: \`true\` when the provider of ${what} needs the payer's mobile number whatever method is chosen (Cashfree and PayU always; Razorpay restricted to cards): ask for it with the plan (digits with the country code, for example +919000090000; the provider's notifications and the saved payment method use it) and send it as \`phone\`. \`false\`: only \`card\` needs one (where \`payment_methods\` offers the choice). Without it the checkout is \`422\` at \`/phone\` (\`phone-required\`) before anything is recorded.` });
  S_.CreateOrganisationStep.properties.phone_required = PHONE_REQUIRED('a paid plan of this step');
  S_.CreateOrganisationStep.required.push('phone_required');
  S_.OrganisationPlan.properties.phone_required = PHONE_REQUIRED('a new checkout (the operator\'s routing today; a number in the billing details, or the one given at the paid sign-up, is used)');
  S_.OrganisationPlan.required.push('phone_required');
  for (const id of ['checkoutSignup', 'createNewOrganisation']) {
    opById(id).description += ' **Mobile number** (0.7.2): where the step says `phone_required`, send `phone` with any plan; it is kept for the organisation\'s renewals and shown in its Billing details until they hold their own.';
  }

  // ---- (2) refunds by an operator
  const REFUND_STATUS = en(['requested', 'pending', 'processed', 'failed'], { description: '`requested`: sent, the provider\'s answer was lost (the amount stays reserved; do not refund again: the provider\'s webhook settles it); `pending`: accepted by the provider, the money is on its way; `processed`: given back; `failed`: refused or reported failed by the provider (the amount can be refunded again; a credit note already issued stays).' });
  S_.OperatorRefund = obj({
    id: uuid(),
    amount: int({ minimum: 1, examples: [174950], description: 'Minor units (paise), GST included.' }),
    currency: str({ pattern: '^[A-Z]{3}$', examples: ['INR'] }),
    status: REFUND_STATUS,
    reason: str({ maxLength: 500, examples: ['Charged twice by mistake.'] }),
    requested_by: str({ examples: ['ops@example.com'], description: 'The operator who refunded.' }),
    created_at: dt(),
    processed_at: ndt(),
    failure_reason: nstr({ maxLength: 300 }),
    credit_note_number: nstr({ examples: ['CN/2627/00001'], description: 'The GST credit note issued for it (its own series), mailed to the customer and in their invoice list.' }),
  }, ['id', 'amount', 'currency', 'status', 'reason', 'requested_by', 'created_at', 'processed_at', 'failure_reason', 'credit_note_number'], { description: 'A refund an operator made (0.7.2).' });
  S_.OperatorPayment = obj({
    id: uuid(),
    kind: en(['first', 'renewal']),
    subscription_id: str({ pattern: '^sub_[0-9a-f]{32}$', examples: ['sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e0f'] }),
    plan: en(['starter', 'pro']),
    interval: en(['monthly', 'yearly']),
    provider: en(KINDS),
    provider_label: str({ examples: ['Razorpay India'] }),
    currency: str({ pattern: '^[A-Z]{3}$', examples: ['INR'] }),
    amount: int({ minimum: 1, examples: [412882], description: 'What was paid, minor units, GST included.' }),
    refunded_amount: int({ minimum: 0, examples: [0], description: 'Given back so far (refunds pending or processed, and one whose answer was lost).' }),
    refundable_amount: int({ minimum: 0, examples: [412882], description: 'What can still be refunded.' }),
    paid_at: ndt(),
    invoice_number: nstr({ examples: ['AT/2627/00001'] }),
    refunds: arr(S('OperatorRefund')),
  }, ['id', 'kind', 'subscription_id', 'plan', 'interval', 'provider', 'provider_label', 'currency', 'amount', 'refunded_amount', 'refundable_amount', 'paid_at', 'invoice_number', 'refunds'], { description: 'A paid payment of the organisation and its refunds (0.7.2).' });
  S_.OperatorPlanDetail.properties.payments = arr(S('OperatorPayment'), { maxItems: 20, description: '0.7.2: the organisation\'s paid payments (newest 20) with their refunds: Refund... in the console.' });
  S_.OperatorPlanDetail.required.push('payments');
  S_.OperatorRefundCreate = obj({
    amount: int({ minimum: 1, examples: [174950], description: 'Minor units (paise), GST included; at most `refundable_amount`. Left out: all that is left (a full refund).' }),
    reason: str({ minLength: 3, maxLength: 500, examples: ['Charged twice by mistake.'], description: 'Why: kept with the refund and in the operator audit log.' }),
    code: str({ pattern: '^\\d{6}$', examples: ['123456'], description: 'The operator\'s authenticator code, asked again for a refund.' }),
    idempotency_key: str({ pattern: '^[A-Za-z0-9_-]{8,100}$', examples: ['rf-example-refund-0001'], description: 'Made once per refund (the console: when the dialog opens). A repeat with the same key answers the first refund and never refunds twice (no new code is checked).' }),
  }, ['reason', 'code', 'idempotency_key'], { additionalProperties: false });
  S_.OperatorRefundResult = obj({
    refund: S('OperatorRefund'),
    payment: S('OperatorPayment'),
    replayed: bool({ description: '`true`: this key was used before; the first refund is answered as it is now.' }),
  }, ['refund', 'payment', 'replayed']);
  addOp('/v1/operator/organisations/{id}/payments/{paymentId}/refund', 'post', {
    tag: 'Operator', id: 'refundOperatorOrganisationPayment', summary: 'Refund a payment (Refund... action)', idem: 'none', conflict: true, extensions: OPERATOR,
    params: [ID, { name: 'paymentId', in: 'path', required: true, description: 'The payment (`payments[].id` of the plan settings).', schema: uuid() }],
    description: 'Refunds a paid payment of the organisation, in full or in part (never above `refundable_amount`), through the payment provider that took it (0.7.2, ED-85 phase 2). Asks for the operator\'s authenticator code again (`422 mfa-invalid-code`; wrong codes count like failed sign-ins: `429 account-locked`). Idempotent by `idempotency_key`: a repeat answers the first refund and nothing is sent to the provider again. Once the provider accepts it, a GST credit note (its own series, CN/...; the GST of a partial refund in proportion) is issued, mailed to the customer and listed in their invoices. The subscription is NOT changed: the plan stays until its period ends (cancelling is a separate action). The refund\'s state follows the provider\'s signed refund webhooks. Audited (`operator.billing.payment_refunded`, with the amount, the reason and the credit note; `failed` for a wrong code or a refusal).',
    body: jsonBody(S('OperatorRefundCreate'), true, { amount: 174950, reason: 'Charged twice by mistake.', code: '123456', idempotency_key: 'rf-example-refund-0001' }),
    problems: {
      401: OP_401, 403: OP_403,
      404: { codes: ['not-found'], text: 'Unknown organisation or payment (or not this organisation\'s), or the operator console is off.' },
      409: { codes: ['conflict'], text: 'Not a paid payment, already refunded in full, the provider that took it was removed, or the key was used for another refund.' },
      422: { codes: ['validation', 'mfa-invalid-code'], text: 'An amount above what is left (`/amount`), a missing reason, or a wrong authenticator code.' },
      429: { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' },
      502: { codes: ['payment-provider-error'], text: 'The provider refused the refund (recorded as `failed`, nothing refunded) or could not be reached (the result is not known: do not refund again; its webhook settles it).' },
    },
    success: { 200: okResp(200, 'The refund and the payment as they are now.', S('OperatorRefundResult'), { replay: false }) },
  });

  // ---- (3) the routing rules' priced currencies
  S_.PaymentRouting.properties.priced_currencies = arr(str({ pattern: '^[A-Z]{3}$' }), { examples: [['INR']], description: '0.7.2: the currencies our price catalogue has prices in; a checkout in another currency is refused, so a rule for one is never used (the console warns).' });
  S_.PaymentRouting.required.push('priced_currencies');
}
// [PAYMENTS-072] END
// [PRICES-CHOICE] BEGIN The price list per currency and the customer's choice of payment provider (0.8.0, plan
// decision 37, ED-88), additive only: (1) the operator's price list (per plan, billing period and currency, before tax;
// an increase reaches existing subscriptions after a 30-day notice) and the currency of a paying country, with three
// new operator operations; (2) the providers a checkout offers (`payment_providers`, the first preselected) and the
// customer's choice (`provider_id`) on the four checkout-starting operations; (3) the routing rules read as the
// availability list.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PRICES-CHOICE] no operation ${id}`);
  };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const KINDS = ['razorpay', 'stripe', 'cashfree', 'payu', 'fake'];
  const CURRENCY = str({ pattern: '^[A-Z]{3}$', examples: ['INR'] });
  const COUNTRY = str({ pattern: '^[A-Z]{2}$', examples: ['DE'] });

  // ---- (2) the customer's choice of payment provider
  S_.PaymentProviderOption = obj({
    id: nuuid('The provider to send as `provider_id`; `null`: the built-in test provider of a development server (leave `provider_id` out).'),
    kind: en(KINDS),
    label: str({ examples: ['Razorpay'], description: 'The provider\'s public name, to show the customer.' }),
    methods: arr(en(['card', 'upi']), { uniqueItems: true, maxItems: 2, examples: [['card', 'upi']], description: 'The methods it takes for the first payment (send one as `method`; two: ask "Pay by card" or "UPI AutoPay"; one: restricted to it; none: its own checkout offers the methods).' }),
    phone_required: bool({ description: 'It needs the payer\'s mobile number whatever method is chosen (Cashfree, PayU): send `phone`.' }),
  }, ['id', 'kind', 'label', 'methods', 'phone_required'], { description: 'A payment provider the customer may choose (ED-88).' });
  const PROVIDERS = (what) => arr(S('PaymentProviderOption'), { maxItems: 20, description: `ED-88 (0.8.0): the payment providers the customer may choose for ${what}, in the operator's order: show them (name, the methods each takes) and preselect the FIRST; with only one there is nothing to choose. Send the chosen one's \`id\` as \`provider_id\`. \`payment_methods\` and \`phone_required\` describe the first (the 0.7.x answers).` });
  S_.OrganisationPlan.properties.payment_providers = PROVIDERS('a new checkout (`POST /v1/plan/checkout`); `[]` when no online checkout is possible');
  S_.OrganisationPlan.required.push('payment_providers');
  S_.OrganisationPlan.properties.currency = nstr({ pattern: '^[A-Z]{3}$', examples: ['INR'], description: 'ED-88 (0.8.0): the currency of the prices in `offers` and of a new checkout: the paying country\'s (the billing details\' country, else the server\'s default) as the operator\'s price list resolves it (India INR, the euro countries EUR, the United Kingdom GBP, everyone else USD, or the operator\'s exception; INR while that currency has no price at all). A plan or period whose price is `null` in it is not available in this currency. `null` when it cannot be worked out.' });
  S_.OrganisationPlan.required.push('currency');
  S_.CardSubscription.properties.payment_providers = PROVIDERS('"Approve your renewal" and "Pay now" (`POST /v1/plan/subscription/approve-renewal`): the subscription\'s own provider first (it holds the saved payment method), then the others offered for its currency; choosing another moves the subscription and its saved payment method there once paid. `[]` once it ended');
  S_.CardSubscription.required.push('payment_providers');
  S_.CreateOrganisationStep.properties.payment_providers = PROVIDERS('a paid plan of this step (`POST /v1/signup/checkout`, `plan` of `POST /v1/auth/new-organisation`)');
  S_.CreateOrganisationStep.required.push('payment_providers');
  const PROVIDER_ID = uuid('ED-88 (0.8.0): the payment provider the customer chose: the `id` of one of `payment_providers`. Left out: the first offered (the operator\'s preferred one). One not offered for this checkout is `422` at `/provider_id` (`provider-unavailable`) before anything is recorded.');
  S_.PlanCheckout.properties.provider_id = PROVIDER_ID;
  for (const name of ['SignupCheckout', 'NewOrganisationCreate', 'RenewalApproval']) S_[name].properties.provider_id = PROVIDER_ID;
  S_.PlanOfferPrices.description += ' ED-88 (0.8.0): the operator\'s price list in the customer\'s currency (`currency`), before tax; `null`: not available in this currency.';
  S_.PlanPrice.description += ' ED-88 (0.8.0): from the operator\'s price list, before tax (GST is added in India).';
  const CHOICE_TEXT = ' **Choosing the provider** (ED-88, 0.8.0): several providers may be offered (`payment_providers`); send the customer\'s choice as `provider_id` (left out: the first). The card or UPI choice and the mobile number follow the chosen provider (its `methods`, `phone_required`).';
  for (const id of ['checkoutOrganisationPlan', 'approveOrganisationRenewal', 'checkoutSignup', 'createNewOrganisation']) {
    const op = opById(id);
    op.description += CHOICE_TEXT;
    const r = op.responses['422'];
    if (r && r.description && !r.description.includes('/provider_id')) {
      r.description = r.description.includes(' Codes:')
        ? r.description.replace(/ Codes:/, ' Or a `provider_id` not offered for this checkout (`/provider_id`, `provider-unavailable`). Codes:')
        : `${r.description} Or a \`provider_id\` not offered for this checkout (\`/provider_id\`, \`provider-unavailable\`).`;
    }
  }
  if (!opById('checkoutOrganisationPlan').responses['422']) {
    opById('checkoutOrganisationPlan').responses['422'] = specificProblem('422', ['validation'], 'A `method` the provider does not offer (`/method`), a missing mobile number (`/phone`), or a `provider_id` not offered for this checkout (`/provider_id`, `provider-unavailable`).');
  }

  // ---- (3) the routing rules are the availability list
  S_.PaymentRouting.description = 'The availability list (ED-88, 0.8.0; the routing rules of ED-85): a new checkout in a currency and country OFFERS every ENABLED provider whose rule matches (`null` = any), in the order of the rules, each once; the first is preselected (the provider 0.7.x\'s "first match" chose, so nothing changes for the customer until a second provider matches). No rule: every enabled provider, oldest first.';
  S_.PaymentRouting.properties.priced_currencies.description = '0.7.2: the currencies with prices; ED-88: the operator\'s price list (`GET /v1/operator/prices`). A rule for another currency offers nothing (the console warns).';
  opById('getOperatorPaymentRouting').description = 'The availability list (ED-88; the routing rules of ED-85): which providers a new checkout offers the customer, per currency and/or country, in order (the first preselected).';
  opById('setOperatorPaymentRouting').description = 'Replaces the availability list, in the order given: every enabled provider of a matching rule is offered to the customer, in this order, the first preselected (a disabled provider is skipped). Audited (`operator.billing.routing_updated`, before and after).';

  // ---- (1) the price list
  const AMOUNT = (o = {}) => int({ minimum: 1, maximum: 100000000000, ...o });
  S_.OperatorPrice = obj({
    plan: en(['starter', 'pro']),
    interval: en(['monthly', 'yearly']),
    currency: CURRENCY,
    amount: AMOUNT({ examples: [349900], description: 'Minor units (paise, cents), BEFORE tax: what new checkouts pay.' }),
    tax: en(['before_tax'], { description: 'Always `before_tax`: GST is added in India; outside India the Merchant of Record adds its tax (step 4).' }),
    existing_amount: { ...int({ minimum: 1 }), type: ['integer', 'null'], examples: [null], description: 'An increase under notice: what EXISTING subscriptions keep paying for the renewals that start before `existing_from`. `null`: no notice running.' },
    existing_from: ndt({ description: 'The end of the 30-day notice: renewals starting on or after it pay `amount`.' }),
    notice_sent_at: ndt({ description: 'When the notice e-mails went out.' }),
    updated_at: dt(),
    updated_by: str({ examples: ['ops@example.com'] }),
  }, ['plan', 'interval', 'currency', 'amount', 'tax', 'existing_amount', 'existing_from', 'notice_sent_at', 'updated_at', 'updated_by'], { description: 'One price of the list (ED-88).' });
  S_.OperatorCountryCurrency = obj({ country: COUNTRY, currency: { ...CURRENCY, examples: ['EUR'] }, updated_at: dt(), updated_by: str() }, ['country', 'currency', 'updated_at', 'updated_by'], { description: 'The operator\'s exception: this paying country pays in this currency.' });
  S_.OperatorPriceList = obj({
    prices: arr(S('OperatorPrice')),
    currencies: arr(CURRENCY, { examples: [['INR']], description: 'The currencies with at least one price (INR first).' }),
    country_currencies: arr(S('OperatorCountryCurrency')),
    default_currencies: arr(obj({
      currency: CURRENCY,
      countries: { type: ['array', 'null'], items: COUNTRY, description: 'The paying countries (ISO 3166-1 alpha-2); `null`: every other country.' },
    }, ['currency', 'countries']), { description: 'The default currency of a paying country: India INR, the euro countries EUR, the United Kingdom GBP, every other country USD.' }),
    fallback_currency: { ...CURRENCY, description: 'While a country\'s currency has no price at all its customers pay in this one (INR, as in 0.7.x).' },
    notice_days: int({ minimum: 1, examples: [30], description: 'The notice before an increase reaches existing subscriptions.' }),
  }, ['prices', 'currencies', 'country_currencies', 'default_currencies', 'fallback_currency', 'notice_days'], { description: 'The price list per plan, billing period and currency, and the currency of each paying country (ED-88, plan decision 37).' });
  S_.OperatorPriceNotice = obj({
    plan: en(['starter', 'pro']), interval: en(['monthly', 'yearly']), currency: CURRENCY,
    from: AMOUNT({ examples: [349900], description: 'What existing subscriptions paid (before tax).' }),
    to: AMOUNT({ examples: [399900], description: 'The new price (before tax).' }),
    existing_from: dt({ description: 'Renewals starting on or after this pay `to`.' }),
    subscriptions: int({ minimum: 0, description: 'Subscriptions told.' }),
    mailed: int({ minimum: 0, description: 'Notice e-mails delivered to the mail server.' }),
  }, ['plan', 'interval', 'currency', 'from', 'to', 'existing_from', 'subscriptions', 'mailed'], { description: 'The 30-day notice of an increase, mailed to the payers of the subscriptions it reaches.' });
  S_.OperatorPriceChangeResult = obj({
    ...S_.OperatorPriceList.properties,
    notices: arr(S('OperatorPriceNotice'), { description: 'The increases of this change and their notices (`[]`: none).' }),
  }, [...S_.OperatorPriceList.required, 'notices'], { description: 'The price list after the change, and the notices sent.' });
  const PRICE = { ...int({ minimum: 1, maximum: 100000000000 }), type: ['integer', 'null'], description: 'Minor units BEFORE tax; `null`: no price (that plan and period cannot be bought in this currency).' };
  const PERIODS = obj({ monthly: PRICE, yearly: PRICE }, ['monthly', 'yearly'], { additionalProperties: false });
  S_.OperatorCurrencyPricesUpdate = obj({
    prices: obj({ starter: PERIODS, pro: PERIODS }, ['starter', 'pro'], { additionalProperties: false }),
    code: str({ pattern: '^\\d{6}$', examples: ['123456'], description: 'The operator\'s authenticator code, asked again for a price change.' }),
  }, ['prices', 'code'], { additionalProperties: false });
  S_.OperatorCountryCurrenciesUpdate = obj({
    rules: arr(obj({ country: COUNTRY, currency: { ...CURRENCY, examples: ['EUR'] } }, ['country', 'currency'], { additionalProperties: false }), { maxItems: 250 }),
  }, ['rules'], { additionalProperties: false });
  addOp('/v1/operator/prices', 'get', {
    tag: 'Operator', id: 'getOperatorPrices', summary: 'The price list', hasId: false, extensions: OPERATOR,
    description: 'The price list per plan (Starter, Pro), billing period and currency, before tax (ED-88, plan decision 37: prices are kept in the console, not in the code), with any increase under its 30-day notice; the currencies priced; the operator\'s currency per paying country and the defaults.',
    problems: { 401: OP_401 },
    success: { 200: okResp(200, 'The price list.', S('OperatorPriceList'), { replay: false }) },
  });
  addOp('/v1/operator/prices/{currency}', 'put', {
    tag: 'Operator', id: 'setOperatorCurrencyPrices', summary: 'Set the prices of a currency', hasId: false, idem: 'none', conflict: false, extensions: OPERATOR,
    params: [{ name: 'currency', in: 'path', required: true, description: 'ISO 4217 currency (a new one adds it).', schema: CURRENCY }],
    description: 'Sets the four prices of one currency (minor units, before tax; `null` removes that price; all `null` removes the currency). Asks for the operator\'s authenticator code again (`422 mfa-invalid-code`; wrong codes count like failed sign-ins: `429 account-locked`). New checkouts use the new prices at once. A DECREASE applies to existing subscriptions at their next renewal; an INCREASE only to their renewals starting 30 days or more after it: the payers of every subscription it reaches are mailed the notice now (`notices`). A subscription whose price was removed renews at the price it was bought at. Audited (`operator.billing.prices_updated`, before and after).',
    body: jsonBody(S('OperatorCurrencyPricesUpdate'), true, { prices: { starter: { monthly: 1900, yearly: 19000 }, pro: { monthly: 5900, yearly: 59000 } }, code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed currency or amount, or a wrong authenticator code.' }, 429: { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' } },
    success: { 200: okResp(200, 'The price list and the notices sent.', S('OperatorPriceChangeResult'), { replay: false }) },
  });
  addOp('/v1/operator/country-currencies', 'put', {
    tag: 'Operator', id: 'setOperatorCountryCurrencies', summary: 'Set the currency of paying countries', hasId: false, idem: 'none', conflict: false, extensions: OPERATOR,
    description: 'Replaces the operator\'s exceptions to the default currency of a paying country (India INR, the euro countries EUR, the United Kingdom GBP, everyone else USD). A country pays in its currency only while that currency has prices (else INR, as before); a plan without a price in it is not available there. Audited (`operator.billing.currency_rules_updated`, before and after).',
    body: jsonBody(S('OperatorCountryCurrenciesUpdate'), true, { rules: [{ country: 'CH', currency: 'EUR' }] }),
    problems: { 401: OP_401, 403: OP_403, 422: { codes: ['validation'], text: 'A malformed country or currency, or a country listed twice.' } },
    success: { 200: okResp(200, 'The price list.', S('OperatorPriceList'), { replay: false }) },
  });
  S_.OperatorAuditEvent.properties.action.enum.push('operator.billing.prices_updated', 'operator.billing.currency_rules_updated');

  doc.info.description += '\n\n## Prices and the choice of provider (0.8.0, ED-88)\nPrices are kept by the operator per plan, billing period and currency (before tax); the customer pays in the currency of the paying country (India INR, the euro countries EUR, the United Kingdom GBP, else USD, or the operator\'s exception; INR while that currency has no price). An increase reaches existing subscriptions after a 30-day notice; a decrease at the next renewal. A checkout offers the providers the operator enabled for the currency and country (`payment_providers`, the first preselected); the customer chooses one (`provider_id`). Renewals and refunds stay with the provider that holds the saved payment method.';
}
// [PRICES-CHOICE] END

// [ORG-INTL] BEGIN The organisation's country and details, billing details for any country (0.8.0, ED-86, plan
// decision 37), additive only: the organisation's `country`, `first_day_of_week` and `financial_year_start_month`
// (settings, `Me`, the country hint of the operations that create an organisation); billing details with `region` and
// a tax ID with its kind; the operator's country and paying country (columns and filters); the depreciation of the
// current financial year; the overview's first day of the week.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[ORG-INTL] no operation ${id}`);
  };
  const COUNTRY = (o = {}) => str({ pattern: '^[A-Z]{2}$', examples: ['IN'], ...o });
  const COUNTRY_TEXT = 'ISO 3166-1 alpha-2 country code (capitals). The apps show its name in the reader\'s language.';
  const WEEKDAY = int({ minimum: 1, maximum: 7, examples: [1], description: 'The first day of the organisation\'s weeks, as an ISO 8601 day number: 1 Monday, 2 Tuesday ... 6 Saturday, 7 Sunday. The weeks of the Reports overview start on it. A new organisation takes its country\'s (Unicode CLDR: Sunday in the US, Canada, Japan, Brazil, India ...; Saturday in much of the Middle East; else Monday); organisations from before 0.8.0 keep Monday, what the weekly buckets always used.' });
  const FY_MONTH = int({ minimum: 1, maximum: 12, examples: [4], description: 'The month (1-12) the organisation\'s financial year starts in: the year of the depreciation report\'s "Depreciated this financial year" and of the Reports overview\'s financial-year periods. A new organisation takes its country\'s usual month (April in India, the UK, Japan, New Zealand, Hong Kong, Sri Lanka; March in South Africa; July in Australia, Pakistan, Bangladesh; else January); organisations from before 0.8.0 take the one of their country.' });
  const ORG_COUNTRY = COUNTRY({ description: `[ED-86, 0.8.0] The organisation's country: the starting point of its defaults (currency, first day of the week, financial year) and shown to the operator. ${COUNTRY_TEXT} Organisations from before 0.8.0 took the country of their billing details, else \`IN\`; a new one takes the creating browser's. Not the paying country (Billing details).` });

  // ---- the organisation's settings and Me
  Object.assign(S_.OrganisationSettings.properties, {
    country: ORG_COUNTRY,
    first_day_of_week: WEEKDAY,
    financial_year_start_month: FY_MONTH,
  });
  S_.OrganisationSettings.required.push('country', 'first_day_of_week', 'financial_year_start_month');
  Object.assign(S_.OrganisationSettingsUpdate.properties, {
    country: COUNTRY({ description: `[ED-86, 0.8.0] Optional: left out, unchanged (a client written before 0.8.0 keeps working). ${COUNTRY_TEXT} A code that is not assigned is \`422\` at \`/country\`. Changing it changes no other setting: the web form proposes the new country's currency, first day of the week and financial year start, the administrator saves them.` }),
    first_day_of_week: { ...WEEKDAY, description: '[ED-86, 0.8.0] Optional: left out, unchanged. 1 Monday ... 7 Sunday.' },
    financial_year_start_month: { ...FY_MONTH, description: '[ED-86, 0.8.0] Optional: left out, unchanged. 1 January ... 12 December.' },
  });
  for (const [id, summary] of [['getOrganisationSettings', 'Get the organisation\'s settings'], ['putOrganisationSettings', 'Change the organisation\'s settings']]) {
    const op = opById(id);
    op.summary = summary;
  }
  opById('getOrganisationSettings').description += ' Since 0.8.0 (ED-86) also its country, first day of the week and financial year start (also in `GET /v1/auth/me`).';
  opById('putOrganisationSettings').description += ' Since 0.8.0 (ED-86) the country, the first day of the week and the financial year start, each optional (left out = unchanged); none of them changes stored data, only how reports group days and years. Audited in the same `tenant.updated` entry (the members that changed).';
  const me = S_.Me.properties.tenant;
  Object.assign(me.properties, {
    country: ORG_COUNTRY,
    first_day_of_week: WEEKDAY,
    financial_year_start_month: FY_MONTH,
  });
  me.required.push('country', 'first_day_of_week', 'financial_year_start_month');

  // ---- the country hint of the operations that create an organisation
  const HINT = COUNTRY({ maxLength: 10, pattern: undefined, examples: ['IN'], description: '[ED-86, 0.8.0] The creating browser\'s country (the region of `navigator.languages`), sent by the web app. Never refused: an ISO 3166-1 alpha-2 code is used, anything else is ignored; without one the request\'s `Accept-Language` (its first language with or implying a country), else `IN`. The new organisation\'s currency, first day of the week and financial year start follow from it; the administrator changes them in Settings > Organisation.' });
  delete HINT.pattern;
  for (const name of ['SignupOrganisationCreate', 'SignupCheckout', 'NewOrganisationCreate']) S_[name].properties.country = HINT;
  S_.OperatorOrganisationCreate.properties.country = COUNTRY({ description: `[ED-86, 0.8.0] The organisation's country (the console sends the operator's browser's). ${COUNTRY_TEXT} Left out: \`IN\`. The currency (unless \`base_currency\` is given), the first day of the week and the financial year start follow from it.` });
  S_.OperatorOrganisationCreate.properties.base_currency = str({ pattern: '^[A-Z]{3}$', examples: ['INR'], description: 'ISO 4217. **Changed in 0.8.0 (ED-86):** left out, the country\'s usual currency (INR for India, EUR for the euro countries ...); before, always USD.' });

  // ---- the operator console: country and paying country
  Object.assign(S_.OperatorOrganisation.properties, {
    country: { ...COUNTRY(), type: ['string', 'null'], description: `[ED-86, 0.8.0] The organisation's country (Settings > Organisation), as of the last count. ${COUNTRY_TEXT} \`null\` before its first count of 0.8.0.` },
    paying_country: { ...COUNTRY({ examples: ['IN'] }), type: ['string', 'null'], description: `[ED-86, 0.8.0] The country of its billing details (who pays; may differ from \`country\`). ${COUNTRY_TEXT} \`null\`: no billing details entered yet.` },
  });
  S_.OperatorOrganisation.required.push('country', 'paying_country');
  const list = opById('listOperatorOrganisations');
  list.parameters.splice(list.parameters.findIndex((p) => p.name === 'sort'), 0,
    arrQ('country', str({ pattern: '^[A-Z]{2}$' }), '[ED-86, 0.8.0] Only organisations in these countries (ISO 3166-1 alpha-2, as of the last count).'),
    arrQ('paying_country', str({ pattern: '^([A-Z]{2}|none)$' }), '[ED-86, 0.8.0] Only organisations whose billing details are in these countries; `none`: no billing details entered yet.'),
  );
  list.description = list.description.replace('`created_from` / `created_to` (UTC days, both inclusive).', '`created_from` / `created_to` (UTC days, both inclusive), `country` (the organisation\'s) and `paying_country` (its billing details\'; `none`: not entered; ED-86, 0.8.0).');

  // ---- billing details for any country
  const TAX_TYPES = ['in_gstin', 'eu_vat', 'gb_vat', 'au_abn', 'ca_gst_hst', 'ch_vat', 'no_vat', 'sg_gst', 'ae_trn', 'sa_vat', 'us_ein', 'other'];
  const TAX_TYPE_TEXT = '`in_gstin` India\'s GSTIN (the same as `gstin`), `eu_vat` an EU VAT number with its country prefix (Greece: EL), `gb_vat` UK VAT (GB + 9 or 12 digits), `au_abn` Australian Business Number (11 digits, ABN check), `ca_gst_hst` Canadian GST/HST (9-digit business number + RT + 4 digits), `ch_vat` Swiss or Liechtenstein VAT (CHE + 9 digits, optionally MWST/TVA/IVA/TPV), `no_vat` Norwegian VAT (9 digits + MVA), `sg_gst` Singapore GST (9-10 letters and digits), `ae_trn` UAE TRN (15 digits), `sa_vat` Saudi VAT (15 digits, first and last 3), `us_ein` US EIN (9 digits), `other` any other (1-50 characters, any script). Each kind belongs to its countries (`other` to all).';
  const bd = S_.BillingDetails;
  Object.assign(bd.properties, {
    region: nstr({ maxLength: 100, examples: ['19'], description: '[ED-86, 0.8.0] The state, province or region: in India the GST state code (the same as `state_code`); in the US, Canada, Australia, Brazil, Mexico and Japan its ISO 3166-2 code (`CA`, `ON`, `NSW`, `SP`, `CMX`, `13`); elsewhere the text entered, or `null`.' }),
    tax_id_type: { type: ['string', 'null'], enum: [...TAX_TYPES, null], examples: ['in_gstin'], description: `[ED-86, 0.8.0] The kind of \`tax_id\`: ${TAX_TYPE_TEXT} \`null\`: none.` },
    tax_id: nstr({ maxLength: 50, examples: ['19AAACR5055K1Z4'], description: '[ED-86, 0.8.0] The customer\'s tax ID, normalised (capitals, no spaces; prefixes added: `DE123456789`, `GB123456789`, `NO123456789MVA`, `12-3456789`). In India the GSTIN (also in `gstin`).' }),
  });
  bd.required.push('region', 'tax_id_type', 'tax_id');
  bd.properties.country = { ...bd.properties.country, description: '[ED-86] The paying entity\'s country (ISO 3166-1 alpha-2; may differ from the organisation\'s). India: our GST tax invoice (CGST + SGST or IGST by `state_code`); outside India the service is an export (no GST) until the Merchant of Record (0.9.0).' };
  bd.properties.state_code = { ...bd.properties.state_code, description: 'India only: the GST state code (place of supply; required in India): the same state as the supplier gives CGST + SGST, another state IGST. Also given as `region`.' };
  bd.properties.gstin = { ...bd.properties.gstin, description: 'India only: the customer\'s GSTIN (optional; its first two digits are the state code). Also given as `tax_id` with `tax_id_type` `in_gstin`.' };
  bd.properties.postal_code = { ...bd.properties.postal_code, description: '[ED-86] The postal code as entered (capitals where the country\'s format is checked): PIN code, ZIP code, postcode ...' };
  bd.description = 'The organisation\'s billing details (ED-85; any country since 0.8.0, ED-86): who pays, printed on our invoices. Every member but `country` is `null` until they are entered.';
  const bu = S_.BillingDetailsUpdate;
  Object.assign(bu.properties, {
    region: nstr({ maxLength: 100, examples: ['CA'], description: '[ED-86, 0.8.0] The state, province or region. **India:** the GST state code, the same as `state_code` (give either; both must agree). **US, Canada, Australia, Brazil, Mexico, Japan:** required, its ISO 3166-2 code without the country prefix (`CA`, `ON`, `NSW`, `SP`, `CMX`, `13`; any letter case). **Elsewhere:** optional free text, any script.' }),
    tax_id_type: { type: ['string', 'null'], enum: [...TAX_TYPES, null], description: `[ED-86, 0.8.0] Optional; with \`tax_id\`. ${TAX_TYPE_TEXT} A kind of another country than \`country\` is \`422\` at \`/tax_id_type\`.` },
    tax_id: nstr({ maxLength: 60, examples: ['DE123456789'], description: '[ED-86, 0.8.0] Optional; with `tax_id_type`. Spaces, dots, dashes and a missing prefix are forgiven; the format is checked only where it is published and stable (a wrong one is `422` at `/tax_id`). `in_gstin` is checked as `gstin` is (shape, check character, state).' }),
  });
  bu.properties.postal_code = { ...bu.properties.postal_code, description: '[ED-86] Required and checked where the country\'s format is known (US ZIP code, Canada, the UK, Germany, France, Japan, Australia, Brazil, ...: `422` at `/postal_code` with an example); optional and free elsewhere. **India: unchanged** (optional, not checked).' };
  bu.properties.state_code = { ...bu.properties.state_code, description: 'India: the GST state code, required (or give it as `region`).' };
  bu.properties.gstin = { ...bu.properties.gstin, description: 'India: checked (15 characters, the check character, the state code of `state_code`). Or give it as `tax_id` with `tax_id_type` `in_gstin`.' };
  for (const [id, text] of [
    ['getOrganisationBillingDetails', ' Since 0.8.0 (ED-86) for any country: `region` and a tax ID with its kind (`tax_id_type`, `tax_id`).'],
    ['setOrganisationBillingDetails', ' **Any country since 0.8.0 (ED-86):** the address in the country\'s shape (the state, province or region from the list where the country has one: US, Canada, Australia, Brazil, Mexico, Japan; the postal code required and checked where its format is known), any script, and an optional tax ID with its kind. **India is unchanged.** Outside India the invoice stays an export of services (no GST).'],
  ]) opById(id).description += text;
  opById('setOrganisationBillingDetails').responses['422'] = specificProblem('422', ['validation'], 'A member is missing or invalid: the state in India, a GSTIN whose check character or state does not match; outside India the region or postal code the country needs, or a tax ID of another country or format (`errors[].pointer` names the member).');

  // ---- the depreciation of the current financial year
  Object.assign(S_.AssetDepreciation.properties, {
    financial_year_start: ndate({ examples: ['2026-04-01'], description: '[ED-86, 0.8.0] The first day of the organisation\'s current financial year (Settings > Organisation, `financial_year_start_month`).' }),
    depreciated_this_financial_year: { ...nref('Money'), description: '[ED-86, 0.8.0] What the asset lost since `financial_year_start` (its book value then, or its cost when bought later, minus today\'s): the year\'s depreciation so far. `null` without a period, a cost or a purchase date.' },
  });
  S_.AssetDepreciation.required.push('financial_year_start', 'depreciated_this_financial_year');

  // ---- the overview's weeks
  S_.ReportOverview.properties.first_day_of_week = { ...WEEKDAY, description: '[ED-86, 0.8.0] The day the weeks start on (the organisation\'s setting; 1 Monday ... 7 Sunday).' };
  S_.ReportOverview.properties.interval = { ...S_.ReportOverview.properties.interval, description: 'The bucket size. Weeks start on `first_day_of_week` (Monday before 0.8.0, and for every organisation created before it).' };
  S_.ReportOverview.required.push('first_day_of_week');
}
// [ORG-INTL] END

// [LOCALE] BEGIN - ED-87 (0.8.0, plan decision 37): the organisation's language and regional format, each person's
// own, the languages the operator switched on, and the value format of CSV exports. Additive only.
{
  const LANG_CODES = ['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn'];
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const LANGUAGE_NOTE = 'A language of the list (`en`, `hi`, `es`, `fr`, `de`, `ar`; `@assettracker/schemas` `LANGUAGES`) that the operator switched on (`GET /v1/languages`, `available`): another code is `422 validation` at the field, a language that is not available `422` with the field code `language-not-available`.';
  const LOCALE_NOTE = 'A regional format: a BCP 47 tag of the shared list (`@assettracker/schemas` `REGIONAL_FORMATS`: `en-IN`, `en-US`, `en-GB`, `de-DE`, `fr-FR`, `ar-AE`...), how dates and numbers are written (15/12/2026 or 12/15/2026, 1,234.50 or 1.234,50); another letter case or `_` is stored under the canonical tag, anything else is `422`. It never changes a stored value, only how it is shown.';

  S_.Language = obj({
    code: en(LANG_CODES, { description: 'ISO 639-1 code: the value stored and the name of the clients\' message file.' }),
    name: str({ examples: ['Deutsch'], description: 'The language\'s name in itself (pickers show it, so a person finds their own language).' }),
    english_name: str({ examples: ['German'] }),
    dir: en(['ltr', 'rtl'], { description: '`rtl` for Arabic: the web sets `<html dir>` from it.' }),
    default_locale: str({ examples: ['de-DE'], description: 'The regional format a person of this language most likely uses (a starting point when nothing better is known).' }),
    available: bool({ description: 'Switched on by the operator: offered in the pickers and used. English always is. A client offers a language only when it is available AND the client carries its texts.' }),
    beta: bool({ description: 'A machine translation not yet reviewed by a native speaker: clients show "(beta)" next to its name. English never is.' }),
  }, ['code', 'name', 'english_name', 'dir', 'default_locale', 'available', 'beta'], { description: '[ED-87] One of the product\'s languages.' });
  S_.LanguageList = obj({ data: arr(S('Language')) }, ['data']);
  addOp('/v1/languages', 'get', {
    tag: 'Auth', id: 'listLanguages', summary: 'The languages of the app', anon: true, noAuthError: true, hasId: false,
    description: '[ED-87, 0.8.0] Public (the sign-in and sign-up pages use it too). The seven languages of the product with whether the operator switched each on (`available`) and marks it `beta`. Only English is available until the translations are reviewed; switching a language on needs no client release. A client offers only the languages that are `available` and whose texts it carries; a text missing from a language is shown in English. Cached for 5 minutes (`Cache-Control: public, max-age=300`).',
    success: { 200: okResp(200, 'The languages, in a fixed order (English first).', S('LanguageList'), { replay: false }) },
  });

  // ---- Me: the organisation's and the effective language and regional format (the phone app reads these too)
  Object.assign(S_.Me.properties.tenant.properties, {
    language: en(LANG_CODES, { description: '[ED-87, 0.8.0] The organisation\'s default language (Settings > Organisation). Existing organisations start on `en`; a new one takes the creating browser\'s (`Accept-Language`) when available.' }),
    locale: str({ examples: ['en-IN'], description: '[ED-87, 0.8.0] The organisation\'s regional format (BCP 47). Existing organisations start on `en-IN`; a new one takes the creating browser\'s.' }),
  });
  S_.Me.properties.tenant.required.push('language', 'locale');
  Object.assign(S_.Me.properties, {
    effective_language: en(LANG_CODES, { description: '[ED-87, 0.8.0] The language the apps show texts in for this person: their own (`user.language`, set with `PATCH /v1/auth/me`), else the organisation\'s (`tenant.language`), else `en`; always one the operator switched on. A support session reads the organisation\'s.' }),
    effective_locale: str({ examples: ['en-IN'], description: '[ED-87, 0.8.0] The regional format the apps write dates and numbers in for this person: their own (`user.locale`), else the organisation\'s (`tenant.locale`). Use it with `Intl.DateTimeFormat` / `Intl.NumberFormat`.' }),
  });
  S_.Me.required.push('effective_language', 'effective_locale');

  // ---- User: the person's own choices (read-only here; set with PATCH /v1/auth/me)
  S_.User.properties.language = ro(nstr({ maxLength: 10, examples: ['de'], description: '[ED-87, 0.8.0] The person\'s own language; `null` = the organisation\'s. Set by the person with `PATCH /v1/auth/me`.' }));
  S_.User.properties.locale = { ...S_.User.properties.locale, description: 'The person\'s own regional format (BCP 47, ED-87): how dates and numbers are shown to them; `null` = the organisation\'s. The person sets it with `PATCH /v1/auth/me` (a value of the list); a value written here that is not of the list is ignored (the organisation\'s is used).' };

  // ---- PATCH /v1/auth/me
  Object.assign(S_.MeUpdate.properties, {
    language: nstr({ maxLength: 10, examples: ['de'], description: '[ED-87, 0.8.0] Your own language; `null` = the organisation\'s ("Same as the organisation"). ' + LANGUAGE_NOTE }),
    locale: nstr({ maxLength: 35, examples: ['en-GB'], description: '[ED-87, 0.8.0] Your own regional format; `null` = the organisation\'s. ' + LOCALE_NOTE }),
  });
  {
    const op = doc.paths['/v1/auth/me'].patch;
    op.summary = 'Change your own preferences (time zone, language, regional format)';
    op.description = op.description.replace('the time zone the web and the phone app show times in, and the mails to them use (`null`: the organisation\'s).', 'the time zone the web and the phone app show times in, and the mails to them use; since 0.8.0 (ED-87) the language and the regional format of dates and numbers (`null` for any of them: the organisation\'s).').replace('the change of `timezone`', 'the change of `timezone`, `language`, `locale`').replace('(with `effective_time_zone`)', '(with `effective_time_zone`, `effective_language`, `effective_locale`)');
    op.responses['422'].description = 'Not a time zone of the list (`/timezone`), not a language of the list or not available (`/language`, code `language-not-available`), or not a regional format of the list (`/locale`).';
  }

  // ---- Settings > Organisation
  Object.assign(S_.OrganisationSettings.properties, {
    language: en(LANG_CODES, { description: '[ED-87, 0.8.0] The organisation\'s default language (texts of the apps, the mails, the invoices); each person may choose their own. Organisations from before 0.8.0 start on `en`.' }),
    locale: str({ examples: ['en-IN'], description: '[ED-87, 0.8.0] The organisation\'s regional format (BCP 47): how dates and numbers are written; each person may choose their own. It is also the default of an import\'s date and number format and the format of CSV exports in `regional` value format. Organisations from before 0.8.0 start on `en-IN`.' }),
  });
  S_.OrganisationSettings.required.push('language', 'locale');
  Object.assign(S_.OrganisationSettingsUpdate.properties, {
    language: str({ maxLength: 10, examples: ['en'], description: '[ED-87, 0.8.0] Optional: left out, unchanged. ' + LANGUAGE_NOTE }),
    locale: str({ maxLength: 35, examples: ['en-IN'], description: '[ED-87, 0.8.0] Optional: left out, unchanged. ' + LOCALE_NOTE }),
  });
  {
    const op = doc.paths['/v1/settings/organisation'].put;
    op.summary = 'Change the organisation\'s name, currency, time zone, language and regional format';
    op.description += ' Since 0.8.0 (ED-87) also the default language and regional format (each left out = unchanged); a person\'s own choices come first for them.';
  }

  // ---- a new organisation's language and regional format (sign-up, Create an organisation, the operator console)
  const NEW_LANGUAGE = str({ maxLength: 35, examples: ['en'], description: '[ED-87, 0.8.0] The new organisation\'s language (what the sign-up page shows). Left out: the first available language of the browser\'s `Accept-Language`. Never refused: a code not of the list, or a language not switched on, gives `en`.' });
  const NEW_LOCALE = str({ maxLength: 35, examples: ['en-IN'], description: '[ED-87, 0.8.0] The new organisation\'s regional format. Left out: the first format of the list that the browser\'s `Accept-Language` names, else its language\'s usual one. Never refused: a value not of the list gives `en-IN`.' });
  for (const name of ['SignupOrganisationCreate', 'SignupCheckout', 'NewOrganisationCreate', 'OperatorOrganisationCreate']) {
    Object.assign(S_[name].properties, { language: NEW_LANGUAGE, locale: NEW_LOCALE });
  }

  // ---- CSV exports in the organisation's regional format
  S_.ExportCreate.properties.value_format = en(['iso', 'regional'], { default: 'iso', description: '[ED-87, 0.8.0] How a CSV writes dates and numbers. `iso` (default, as before): machine format, `2026-12-15`, `2026-12-15T23:30:00.000+05:30`, `1234.50`. `regional`: the organisation\'s regional format (`tenant.locale`): its day order and separator (`15/12/2026`, `12/15/2026`, `15.12.2026`), times as `15/12/2026 23:30` in its time zone, its decimal separator without thousands separators (`1234,50`) and, when that separator is the comma, `;` between the columns (what spreadsheets of those regions expect). Text cells never change. Ignored for `xlsx` (typed cells). The full data export always stays ISO and UTC.' });
  S_.Export.properties.value_format = en(['iso', 'regional'], { description: '[ED-87, 0.8.0] The value format the export was requested with.' });

  // ---- the operator switches the languages
  S_.OperatorLanguage = obj({
    ...S_.Language.properties,
    updated_at: ndt({ description: 'The last change of the switches (null: never changed).' }),
    updated_by: nstr({ description: 'The email of the operator who made it.' }),
  }, [...S_.Language.required, 'updated_at', 'updated_by']);
  S_.OperatorLanguageList = obj({ data: arr(S('OperatorLanguage')) }, ['data']);
  S_.OperatorLanguageUpdate = obj({
    available: bool({ description: 'Offer the language to customers (English: always `true`, `false` is `422`).' }),
    beta: bool({ description: 'Show it as "beta" (a machine translation not yet reviewed; English: never, `true` is `422`).' }),
  }, [], { additionalProperties: false });
  addOp('/v1/operator/languages', 'get', {
    tag: 'Operator', id: 'listOperatorLanguages', summary: 'Languages', hasId: false, extensions: OPERATOR,
    description: '[ED-87, 0.8.0] The seven languages of the product, which are switched on and which are marked beta, with the last change.',
    problems: { 401: OP_401 },
    success: { 200: okResp(200, 'The languages.', S('OperatorLanguageList'), { replay: false }) },
  });
  addOp('/v1/operator/languages/{code}', 'patch', {
    tag: 'Operator', id: 'updateOperatorLanguage', summary: 'Switch a language on or off', hasId: true, idem: 'none', conflict: false, extensions: OPERATOR,
    params: [{ name: 'code', in: 'path', required: true, schema: en(LANG_CODES), description: 'The language.' }],
    description: '[ED-87, 0.8.0] Switches a language on or off (`available`) and marks it beta or not. Switched on, the clients offer it at once (they carry its texts); switched off, nobody sees it any more: a person or organisation that chose it reads the organisation\'s language, else English (their choice is kept for when it comes back). English is the source language: always on, never beta (`422`). Audited in the operator audit log (`operator.language.updated`, before and after).',
    body: jsonBody(S('OperatorLanguageUpdate'), true, { available: true, beta: true }),
    problems: { 401: OP_401, 403: OP_403, 404: { codes: ['not-found'], text: 'Not a language of the product, or the operator console is off.' }, 422: { codes: ['validation'], text: 'English switched off or marked beta (`source-language`), or a malformed body.' } },
    success: { 200: okResp(200, 'The language.', S('OperatorLanguage'), { replay: false }) },
  });
  S_.OperatorAuditEvent.properties.action.enum.push('operator.language.updated');
}
// [LOCALE] END

// [PAY-REVIEW] BEGIN - the payments security review of 2026-12-15 (0.8.1, AUDIT B.102). Additive only: a new member of
// the card subscription, `429` on the public payment URLs, descriptions.
{
  const cs = S_.CardSubscription;
  cs.properties.renewal_debit = {
    type: ['string', 'null'],
    enum: ['stopped', 'refund_when_debited', 'refunded', null],
    examples: ['refund_when_debited'],
    description: 'After Cancel subscription (0.8.1, AUDIT B.102): what happened to a renewal debit that was already under way (inside the debit window, about 2 days before `current_period_end`). `stopped`: the provider stopped it, nothing is debited; `refund_when_debited`: it could no longer be stopped (Razorpay, or a debit already made), so it is refunded in full when it comes, with a credit note, and the plan still ends at the period end; `refunded`: it came and was refunded. `null` otherwise. Clients must accept values they do not know.',
  };
  const cancelOp = doc.paths['/v1/plan/subscription/cancel'].post;
  cancelOp.description += ' A renewal debit already under way is stopped at the provider where it still can be (Cashfree, PayU, before the debit); otherwise it is refunded in full when it comes and never starts a new period (`subscription.renewal_debit` says which; 0.8.1, AUDIT B.102).';
  const LIMIT_TEXT = ' Limited per address (0.8.1, AUDIT B.102): `BILLING_PUBLIC_MAX_PER_IP` requests (3,000 by default) in a throttle window of `AUTH_THROTTLE_WINDOW_MINUTES` (15), the webhooks and the checkout returns together; over it `429 too-many-requests` with `Retry-After`.';
  for (const p of ['/v1/billing/webhooks/{providerId}', '/v1/billing/checkout-return/{checkoutId}', '/v1/billing/razorpay/webhook']) {
    const op = doc.paths[p].post;
    op.responses['429'] = R('TooManyRequests');
    op.description += LIMIT_TEXT;
  }
  const hook = doc.paths['/v1/billing/webhooks/{providerId}'].post;
  hook.description += ' Since 0.8.1 (AUDIT B.102): a notice without a signature (PayU\'s refund notices) is answered `200` and never stored, unless it names a refund we issued (then it is noted against it; it never changes a state); a payment of an earlier order of the same payment (another provider, or a checkout opened again) is still matched, and a second payment of a payment already paid is refunded (`outcome: refunded`); a payment of a checkout that expired (`BILLING_CHECKOUT_EXPIRY_HOURS`, 24) or was abandoned, or a renewal debited after Cancel subscription, is refunded and changes nothing else; a "paid" without the amount is `amount_mismatch`; a mandate event is checked against the provider where it can be and never makes a cancelled mandate active again (`mandate_stays_cancelled`).';
  S_.RazorpayWebhookReceived.properties.outcome.description = 'What was done: `paid`, `failed`, `pending`, `refunded` (a payment that must not count, or a second payment of one: given back), `refund_failed`, `unchanged`, `duplicate` (an event id already received from this provider), `unknown_payment`, `amount_mismatch`, `mandate_<status>`, `mandate_stays_cancelled`, `refund_noted`, `ignored`, ... Clients must accept values they do not know.';
}
// [PAY-REVIEW] END

// [PUBLIC-PRICES] BEGIN - the public price list for the website (0.8.1): the list prices the app charges per plan and
// billing period for every priced currency, and the currency a country pays in (the checkout's own rule), so the
// public website shows exactly what a checkout charges, in the visitor's currency. Additive only: one public operation.
{
  const CURRENCY = str({ pattern: '^[A-Z]{3}$', examples: ['INR'] });
  const PRICE = { ...int({ minimum: 1, maximum: 100000000000 }), type: ['integer', 'null'], examples: [349900], description: 'Minor units (paise, cents) BEFORE tax, what a new checkout pays; `null`: that plan and period cannot be bought in this currency.' };
  const PERIODS = obj({ monthly: PRICE, yearly: PRICE }, ['monthly', 'yearly']);
  S_.PublicCurrencyPrices = obj({
    currency: CURRENCY,
    tax: en(['gst', 'local'], { description: 'What is added on top at checkout: `gst` GST (18 %) for customers in India (INR); `local` the local tax of the customer\'s country, if any. Clients must accept values they do not know.' }),
    prices: obj({ starter: PERIODS, pro: PERIODS }, ['starter', 'pro']),
  }, ['currency', 'tax', 'prices'], { description: 'The list prices of one currency (0.8.1).' });
  S_.PublicPrices = obj({
    country: str({ pattern: '^[A-Z]{2}$', examples: ['IN'], description: 'The country the `currency` is for: the `country` asked (upper case), else the server\'s default country (`BILLING_DEFAULT_COUNTRY`).' }),
    currency: { ...CURRENCY, description: 'The currency a checkout from `country` pays in, by the checkout\'s own rule (ED-88): the operator\'s exception for the country, else India INR, the euro countries EUR, the United Kingdom GBP, everyone else USD; while that currency has no price at all, `fallback_currency`.' },
    fallback_currency: { ...CURRENCY, description: 'The currency paid while a country\'s own currency has no price at all (INR).' },
    currencies: arr(S('PublicCurrencyPrices'), { maxItems: 200, description: 'Every currency with at least one price, INR first, then by code.' }),
  }, ['country', 'currency', 'fallback_currency', 'currencies'], { description: 'The public price list (0.8.1): the operator\'s list prices (the console\'s Prices page) and the currency of a country.' });
  addOp('/v1/public/prices', 'get', {
    tag: 'Billing', id: 'getPublicPrices', summary: 'The public price list', anon: true, noAuthError: true, hasId: false,
    params: [
      qp('country', str({ pattern: '^[A-Za-z]{2}$', examples: ['DE'] }), 'ISO 3166-1 alpha-2 country (any letter case), e.g. the region of the visitor\'s browser language: `currency` is the one a checkout from it pays in. Left out: the server\'s default country.'),
      { name: 'If-None-Match', in: 'header', required: false, description: 'The `ETag` of a cached copy: unchanged, the answer is `304` with no body.', schema: str({ maxLength: 200 }) },
    ],
    description: '[0.8.1] Public and read-only (no sign-in, no private data): the list prices the app charges for Starter and Pro, monthly and yearly, in every currency the operator priced (the console\'s **Prices** page, ED-88), in minor units before tax, with whether GST (India) or the local tax is added at checkout; and the currency a checkout from `country` pays in, worked out exactly as the checkout does (INR while that currency has no price). The public website reads it in the visitor\'s browser to show the same prices as the app. Cached for 5 minutes (`Cache-Control: public, max-age=300`) with a weak `ETag` (`If-None-Match`: `304`), so a price change reaches the website within 5 minutes. CORS: `Access-Control-Allow-Origin` is sent for the website\'s origins (`SITE_URL`) only; a simple GET needs no preflight. Limited per address: `BILLING_PUBLIC_MAX_PER_IP` requests in a throttle window of `AUTH_THROTTLE_WINDOW_MINUTES`, counted apart from the payment URLs; over it `429 too-many-requests` with `Retry-After`.',
    success: { 200: okResp(200, 'The price list and the country\'s currency.', S('PublicPrices'), { replay: false }) },
  });
  const op = doc.paths['/v1/public/prices'].get;
  const PRICES_ETAG = { description: 'Weak entity tag of this answer (`W/"<hash>"`): send it back as `If-None-Match` to revalidate a cached copy.', schema: str({ examples: ['W/"example-prices-1"'] }) };
  Object.assign(op.responses['200'].headers, {
    ETag: PRICES_ETAG,
    'Cache-Control': { description: 'Always `public, max-age=300`.', schema: str({ examples: ['public, max-age=300'] }) },
    'Access-Control-Allow-Origin': { description: 'The request\'s `Origin` when it is one of the website\'s (`SITE_URL`); absent otherwise.', schema: str({ examples: ['https://axemtra.com'] }) },
  });
  op.responses['200'].content['application/json'].example = {
    country: 'DE', currency: 'EUR', fallback_currency: 'INR',
    currencies: [
      { currency: 'INR', tax: 'gst', prices: { starter: { monthly: 349900, yearly: 3499000 }, pro: { monthly: 1099900, yearly: 10999000 } } },
      { currency: 'EUR', tax: 'local', prices: { starter: { monthly: 3900, yearly: 39000 }, pro: { monthly: 11900, yearly: null } } },
    ],
  };
  op.responses['304'] = { description: 'Not modified: the cached copy (its `ETag` sent as `If-None-Match`) is current. No body.', headers: { ETag: PRICES_ETAG, 'X-Request-Id': H('RequestId') } };
  op.responses = Object.fromEntries(Object.entries(op.responses).sort(([a], [b]) => a.localeCompare(b)));
  doc.info.description += '\n\n## Public prices (0.8.1)\n`GET /v1/public/prices` answers the list prices per plan, billing period and currency (minor units, before tax) and the currency a country pays in, without a sign-in; the public website shows them in the visitor\'s currency. Cached for 5 minutes.';
}
// [PUBLIC-PRICES] END

// [PLAN-CURRENCY] BEGIN - payers outside India (0.8.2, ED-88 note), additive only: (1) why the plan page shows its
// prices in this currency and which tax sentence goes under them; (2) UPI AutoPay only for a payment in INR; (3) the
// operator's "Currencies accepted" of a provider: a checkout is offered only the providers that take its currency.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PLAN-CURRENCY] no operation ${id}`);
  };
  const CURRENCY = str({ pattern: '^[A-Z]{3}$', examples: ['USD'] });
  const P = S_.OrganisationPlan.properties;
  // ---- (1) why this currency, and the tax sentence
  P.currency_reason = { type: ['string', 'null'], enum: ['billing_country', 'default_country', 'fallback', null], examples: ['billing_country'], description: '0.8.2: why `currency`: `billing_country` (the currency of the country in the billing details), `default_country` (no billing details yet: the server\'s default country, `paying_country`), `fallback` (INR, because `wanted_currency`, the paying country\'s own currency, has no price at all yet). Say it above the plans ("Prices in USD because your billing country is United States"). `null` when it cannot be worked out. Clients must accept values they do not know.' };
  P.paying_country = nstr({ pattern: '^[A-Z]{2}$', examples: ['US'], description: '0.8.2: the paying country the currency comes from: the billing details\' country, else the server\'s default country (`BILLING_DEFAULT_COUNTRY`).' });
  P.wanted_currency = { ...CURRENCY, type: ['string', 'null'], description: '0.8.2: the paying country\'s own currency (the operator\'s exception, else India INR, the euro countries EUR, the United Kingdom GBP, everyone else USD). Differs from `currency` only when `currency_reason` is `fallback`.' };
  P.tax_note = { type: ['string', 'null'], enum: ['gst', 'before_tax', null], examples: ['before_tax'], description: '0.8.2: the tax sentence under the prices. `gst`: the prices are in INR, before GST, and GST (18 %) is added to the payment (an Indian card or UPI always pays it; a card issued outside India gets the GST part refunded at once, AUDIT B.103). `before_tax`: another currency, before tax; such a payment is taken from a card issued outside India and is an export of services without GST. Clients must accept values they do not know.' };
  P.no_payment_option = bool({ description: '0.8.2: `true` when online payment works on this server but no payment provider takes `currency` yet (no provider\'s "Currencies accepted" has it): say "There is no way to pay in USD online yet" instead of the plans\' buttons; `checkout_available` is `false`.' });
  S_.OrganisationPlan.required.push('currency_reason', 'paying_country', 'wanted_currency', 'tax_note', 'no_payment_option');
  // ---- (2) UPI AutoPay only in INR
  const UPI_TEXT = ' 0.8.2: UPI AutoPay (`upi`) only for a payment in INR: in any other currency the list holds `card` alone (nothing to choose).';
  for (const s of [P.payment_methods, S_.CardSubscription.properties.payment_methods, S_.CreateOrganisationStep.properties.payment_methods, S_.PaymentProviderOption.properties.methods]) s.description += UPI_TEXT;
  const UPI_422 = ' Or `method: upi` for a payment that is not in INR (`/method`, `method-unavailable`: UPI AutoPay takes INR only; choose `card` or leave `method` out).';
  for (const id of ['checkoutOrganisationPlan', 'approveOrganisationRenewal', 'checkoutSignup', 'createNewOrganisation']) {
    const op = opById(id);
    const r = op.responses['422'];
    if (r && r.description && !r.description.includes('INR only')) {
      r.description = r.description.includes(' Codes:') ? r.description.replace(/ Codes:/, `${UPI_422} Codes:`) : `${r.description}${UPI_422}`;
    }
    op.description += ' **Currency** (0.8.2): only the providers that take the payer\'s currency are offered, and UPI AutoPay only in INR (outside INR the first payment is by card, also when `method` is left out).';
  }
  // ---- (3) "Currencies accepted" of a provider
  const ACCEPTED = arr(str({ pattern: '^[A-Z]{3}$' }), { minItems: 1, maxItems: 30, uniqueItems: true, examples: [['INR', 'USD']], description: '0.8.2: "Currencies accepted": a new checkout in another currency is never offered this provider (renewals of subscriptions already on it continue). Not set: INR. Only currencies of the kind\'s `currencies` (`kinds[]`): Cashfree and PayU take recurring payments in INR only; Razorpay takes cards in its international currencies once International payments is activated on the Razorpay account (UPI AutoPay stays INR only). Another one is `422` at `/settings/currencies/{i}` (`currency-unsupported`).' });
  S_.PaymentProvider.properties.settings.properties.currencies = ACCEPTED;
  S_.PaymentProvider.properties.settings.required.push('currencies');
  for (const name of ['PaymentProviderCreate', 'PaymentProviderUpdate']) S_[name].properties.settings.properties.currencies = ACCEPTED;
  S_.PaymentProviderUpdate.properties.settings.description = 'The settings to change; one left out keeps its value (0.8.2).';
  const kindItem = S_.PaymentProviderList.properties.kinds.items;
  kindItem.properties.currencies = { type: ['array', 'null'], items: str({ pattern: '^[A-Z]{3}$' }), examples: [['INR']], description: '0.8.2: the currencies this kind can take for recurring payments, the choices of "Currencies accepted"; `null`: any currency the account is set up for (Razorpay, Stripe, the test provider).' };
  kindItem.required.push('currencies');
  for (const id of ['addOperatorPaymentProvider', 'updateOperatorPaymentProvider']) {
    const op = opById(id);
    op.description += ' **Currencies accepted** (0.8.2): `settings.currencies`, INR when not set; a currency the kind cannot take is `422` at `/settings/currencies/{i}` (`currency-unsupported`). Audited with the method and the currencies before and after.';
  }
  S_.PublicCurrencyPrices.properties.tax.description = 'What is added on top at checkout: `gst` GST (18 %), the INR prices (an Indian card or UPI always pays it; a card issued outside India gets it back at once); `local` another currency: the prices are before tax and nothing is added today (a payment in it is taken from a card issued outside India, an export without GST; 0.8.2). Clients must accept values they do not know.';
  S_.PaymentRouting.description += ' 0.8.2: a provider is offered only for the currencies of its "Currencies accepted" (`settings.currencies` of `GET /v1/operator/payment-providers`); the console warns about a rule for a currency its provider does not take, and about a priced currency no enabled provider takes.';
  doc.info.description += '\n\n## Payers outside India (0.8.2)\n`GET /v1/plan` says why the prices are in their currency (`currency_reason`: the billing country, the default country, or the INR fallback while the country\'s own currency has no price) and which tax sentence belongs under them (`tax_note`: GST for INR, before tax otherwise). UPI AutoPay is offered only for a payment in INR (`method: upi` outside INR is `422` at `/method`). A payment provider is offered only for the currencies of its "Currencies accepted" (`settings.currencies`, INR by default); `no_payment_option` says when no provider takes the payer\'s currency yet.';
}
// [PLAN-CURRENCY] END
// [PAY-LOCATION] BEGIN - the customer's location from the evidence of a payment (0.8.3, founder decision 2026-12-16,
// ED-88 amendment, AUDIT B.114). Additive only: a new problem code on the paying operations, new members of the plan,
// the card subscription, the operator's payments and the funnel.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PAY-LOCATION] no operation ${id}`);
  };
  const REASON = { type: 'string', enum: ['card_issued_in_india', 'located_in_india'], examples: ['card_issued_in_india'], description: '`card_issued_in_india`: the provider reported the card (or UPI) as Indian; `located_in_india`: the provider did not say, and the billing country or the client address\'s country is India. Clients must accept values they do not know.' };
  const MISMATCH_TEXT = 'The payment\'s evidence places the customer in India and the payment is not in INR (`payment-location-mismatch`, extension members `reason` and `currency`): it was refunded in full and nothing was activated or invoiced. Set India as the billing country in Billing details and pay again (in INR with GST).';
  for (const id of ['checkoutOrganisationPlan', 'confirmOrganisationPlanCheckout', 'approveOrganisationRenewal', 'checkoutSignup', 'createNewOrganisation']) {
    const op = opById(id);
    const r = op.responses['409'];
    if (r && Array.isArray(r['x-problem-codes'])) {
      r['x-problem-codes'].push('payment-location-mismatch');
      r.description = r.description.replace(/ Codes: .*$/, '') + ` Or: ${MISMATCH_TEXT} Codes: ${r['x-problem-codes'].map((c) => `\`${c}\``).join(', ')}.`;
    } else {
      op.responses['409'] = specificProblem('409', ['payment-location-mismatch'], MISMATCH_TEXT);
    }
    op.description += ' **Location evidence** (0.8.3): the client address\'s country is recorded when the checkout starts, the card\'s country when it is paid; a payment not in INR from a customer the evidence places in India is refunded in full (`409 payment-location-mismatch`).';
  }
  const P = S_.OrganisationPlan.properties;
  P.location_refusal = {
    type: ['object', 'null'],
    additionalProperties: false,
    properties: {
      reason: REASON,
      currency: str({ pattern: '^[A-Z]{3}$', examples: ['USD'], description: 'The currency of the refused payment.' }),
      at: dt({ description: 'When it was refused and refunded.' }),
    },
    required: ['reason', 'currency', 'at'],
    description: '0.8.3: the organisation\'s last checkout refused for the customer\'s location in the last 7 days (refunded in full), unless a plan was paid since; `null` otherwise and for people who are not Administrators. Say why and what to do: "Your card was issued in India, so this plan is billed in India in rupees with GST. Set India as the billing country in Billing details and pay again."',
  };
  S_.OrganisationPlan.required.push('location_refusal');
  S_.CardSubscription.properties.location_action = {
    type: ['string', 'null'],
    enum: ['card_issued_in_india', null],
    examples: [null],
    description: '0.8.3: `card_issued_in_india`: the saved card was issued in India and the subscription is not in INR, so it is never charged automatically (a customer in India pays in rupees with GST): the renewal waits for the customer, who chooses India in Billing details and the plan again (in INR), or approves the renewal with a card issued outside India. `null` otherwise. Clients must accept values they do not know.',
  };
  S_.CardSubscription.required.push('location_action');
  const COUNTRY = nstr({ pattern: '^[A-Z]{2}$', examples: ['US'] });
  S_.OperatorPaymentLocation = obj({
    billing_country: { ...COUNTRY, description: 'The billing details\' country when the payment was created (typed by the customer).' },
    ip_country: { ...COUNTRY, examples: ['IN'], description: 'The country of the client address when the checkout started (offline DB-IP Lite database); `null`: unknown, a renewal, or no database.' },
    card_country: { ...COUNTRY, examples: ['IN'], description: 'The card\'s issuing country as the provider named it (`IN` for an Indian card or UPI); `null`: not named.' },
    card_international: { type: ['boolean', 'null'], description: 'The provider reported the card as issued outside India (`true`), in India (`false`), or said nothing (`null`).' },
    decided: en(['india', 'abroad'], { description: 'Where the customer was decided to be.' }),
    basis: str({ examples: ['card_india'], description: 'How: `card_india`, `card_abroad`, `inr_unreported`, `billing_and_ip`, `billing_or_ip_india` (docs/engineering/payments.md section 6b). Clients must accept values they do not know.' }),
    mismatch: bool({ description: 'The pieces of evidence disagreed (counted on the console).' }),
  }, ['billing_country', 'ip_country', 'card_country', 'card_international', 'decided', 'basis', 'mismatch'], { description: '0.8.3: the evidence of the customer\'s location of a payment.' });
  const OP = S_.OperatorPayment;
  OP.properties.status = en(['paid', 'refused'], { description: '0.8.3: `refused`: refused for the customer\'s location and refunded in full (no invoice). Clients must accept values they do not know.' });
  OP.properties.location = { oneOf: [S('OperatorPaymentLocation'), { type: 'null' }], description: '0.8.3: the location evidence; `null` for a payment made before 0.8.3.' };
  OP.required.push('status', 'location');
  OP.description = 'A paid payment of the organisation and its refunds (0.7.2); since 0.8.3 also a payment refused for the customer\'s location (refunded in full), with the evidence.';
  S_.OperatorFunnel.properties.location_mismatches = obj({
    total: int({ minimum: 0, description: 'Payments in the period whose location evidence disagreed.' }),
    refused: int({ minimum: 0, description: 'Of them, refused and refunded in full (not INR, the customer in India).' }),
  }, ['total', 'refused'], { description: '0.8.3: location mismatches of the payments paid in the period (the founder checks them).' });
  S_.OperatorFunnel.required.push('location_mismatches');
  doc.info.description += '\n\n## The customer\'s location (0.8.3)\nThe billing country is typed by the customer, so it is never the only evidence of where the customer is: the client address\'s country (when the checkout starts) and the card\'s issuing country (when it is paid) are recorded with the payment and its invoice. An Indian card or UPI places the customer in India: a payment not in INR is refunded in full and answered `409 payment-location-mismatch` (`GET /v1/plan` `location_refusal` says it afterwards too); a saved Indian card is never charged in another currency (`subscription.location_action`).';
}
// [PAY-LOCATION] END
// [PADDLE] BEGIN - Paddle (Paddle Billing) as the Merchant of Record for customers outside India (0.8.3, ED-89,
// INTERNATIONAL-PLAN step 4, plan decision 37). Additive only: the provider kind `paddle` in every enum of provider
// kinds (responses: "Clients must accept values they do not know"; requests: one more value), new members of the card
// subscription, the invoice list and the provider settings, and descriptions.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[PADDLE] no operation ${id}`);
  };
  // ---- the kind `paddle` wherever the provider kinds are listed (each enum array once: some are shared)
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node.enum) && node.enum.includes('payu') && node.enum.includes('cashfree') && !node.enum.includes('paddle')) {
      const at = node.enum.indexOf('fake');
      node.enum.splice(at >= 0 ? at : node.enum.length, 0, 'paddle');
      if (typeof node.description === 'string' && node.description.includes('`payu`')) {
        node.description = node.description.replace('`payu`', '`payu`, `paddle` (0.8.3, a Merchant of Record outside India)');
      }
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(S_);
  walk(doc.paths);
  const MOR = 'Paddle (0.8.3, ED-89) is a **Merchant of Record**: it sells to the customer, renews and retries the subscription itself, charges and files the customer\'s local VAT or sales tax, and issues the invoice; our subscription follows its webhooks.';
  // ---- the checkout: Paddle.js's overlay with the transaction
  const pc = S_.ProviderCheckout;
  pc.properties.provider.description += ` Paddle: load Paddle.js (https://cdn.paddle.com/paddle/v2/paddle.js), \`Paddle.Environment.set('sandbox')\` when \`environment\` is \`sandbox\`, \`Paddle.Initialize({ token: key_id })\` and \`Paddle.Checkout.open({ transactionId: order_id })\`; after its \`checkout.completed\` event confirm with \`checkout_id\` (the server fetches the transaction from Paddle). ${MOR}`;
  pc.properties.key_id.description = (pc.properties.key_id.description ?? '') + ' Paddle: the client-side token (public, `test_...` or `live_...`).';
  pc.properties.order_id.description = (pc.properties.order_id.description ?? '') + ' Paddle: the transaction (`txn_...`) to open.';
  pc.properties.environment.description = 'Cashfree (0.7.1) and Paddle (0.8.3): the environment of the provider account (`sandbox` for a test account): cashfree.js\'s `mode`, Paddle.js\'s `Paddle.Environment.set`. Absent for other providers.';
  // ---- the card subscription billed by a Merchant of Record
  const CS = S_.CardSubscription;
  CS.properties.merchant_of_record = {
    type: ['string', 'null'],
    enum: ['paddle', null],
    examples: [null],
    description: `0.8.3: who bills the subscription. \`null\`: we do (our GST tax invoice; our renewals on the saved payment method). \`paddle\`: ${MOR} Its invoices are in the invoice list (\`issuer\`), Cancel and Change plan go through it (the change on the same subscription, prorated by Paddle with the next renewal), "Approve your renewal" does not apply (\`approval_required\` stays \`false\`): after a failed renewal the customer updates the payment method at \`update_payment_url\`. Clients must accept values they do not know.`,
  };
  CS.required.push('merchant_of_record');
  CS.properties.update_payment_url.description = '0.8.3: for a subscription billed by a Merchant of Record (`merchant_of_record`) whose renewal failed (`past_due`, `grace`): the provider\'s page where the customer updates the payment method (a temporary link: fetch the plan again to get a fresh one). `null` otherwise.';
  // ---- the invoice list: the Merchant of Record's invoices beside ours
  const inv = S_.PlanInvoice;
  inv.properties.issuer = en(['asset_tracker', 'paddle'], { description: '0.8.3: who issued the invoice. `asset_tracker`: our GST tax invoice or credit note. `paddle`: the Merchant of Record\'s invoice of a payment it took (its number, `amount` its total with the customer\'s local tax, `amount_taxable` our price before tax; our GST columns are 0, `supply_type` `export`: for us the sale to the Merchant of Record is an export of services; `place_of_supply` the customer\'s country as Paddle collected it). Its PDF (`url`) is fetched from the provider when asked; a refund of it is credited by the provider (`status` `credited`). Clients must accept values they do not know.' });
  inv.required.push('issuer');
  const invoices = opById('listOrganisationInvoices');
  invoices.description += ' Since 0.8.3 also the invoices of the Merchant of Record (Paddle) for the payments it took (`issuer`), newest first with ours.';
  const pdf = opById('downloadOrganisationInvoice');
  pdf.description += ' Since 0.8.3 also the Merchant of Record\'s invoice of a payment (an `issuer: paddle` entry of the list: fetched from Paddle on each request).';
  if (!pdf.responses['502']) {
    pdf.responses['502'] = specificProblem('502', ['payment-provider-error'], 'The Merchant of Record\'s invoice could not be fetched from it (an `issuer: paddle` entry). Try again in a minute.');
  }
  const cancel = opById('cancelOrganisationSubscription');
  cancel.description += ' **Merchant of Record** (0.8.3): a subscription billed by Paddle (`subscription.merchant_of_record`) is cancelled at Paddle first (at the end of the period); when Paddle refuses or cannot be reached nothing changes (`502`).';
  if (!cancel.responses['502']) {
    cancel.responses['502'] = specificProblem('502', ['payment-provider-error'], 'A subscription billed by the Merchant of Record (Paddle): Paddle refused the cancellation or could not be reached; nothing changed. Try again in a minute.');
  }
  // ---- the operator's provider settings (Paddle)
  const PS = S_.PaymentProvider.properties.settings;
  const TAX_CATEGORIES = ['saas', 'standard', 'digital-goods', 'software-programming-services'];
  PS.properties.tax_category = { type: 'string', enum: TAX_CATEGORIES, examples: ['saas'], description: '0.8.3, Paddle only (absent for the others): the tax category of the two products Paddle sells (our Starter and Pro); `saas` when not set. It must be enabled on the Paddle account.' };
  PS.properties.product_ids = { oneOf: [obj({ starter: str({ examples: ['pro_EXAMPLEonly0000000000000001'] }), pro: str({ examples: ['pro_EXAMPLEonly0000000000000002'] }) }, ['starter', 'pro']), { type: 'null' }], description: '0.8.3, Paddle only (absent for the others): the Paddle products of our two plans, prepared once by **Test connection** (found by our `custom_data` or created); `null` until then. Prices are never synchronised: each checkout carries our price list\'s price (a non-catalog price) for the plan\'s product.' };
  for (const name of ['PaymentProviderCreate', 'PaymentProviderUpdate']) {
    S_[name].properties.settings.properties.tax_category = { type: ['string', 'null'], enum: [...TAX_CATEGORIES, null], description: '0.8.3, Paddle only: the tax category of its products (`saas` when not set).' };
  }
  S_.PaymentProviderCreate.properties.secrets.description += ' Paddle (0.8.3): `api_key` (`pdl_sdbx_apikey_...` / `pdl_live_apikey_...`) and `webhook_secret` (the notification destination\'s secret key, `pdl_ntfset_...`); its `key_id` is the client-side token (public; `test_...` = sandbox, `live_...` = production, which also sets `mode`).';
  for (const id of ['addOperatorPaymentProvider', 'testOperatorPaymentProvider']) {
    const op = opById(id);
    op.description += id === 'addOperatorPaymentProvider'
      ? ' **Paddle** (0.8.3, ED-89): the client-side token as `key_id`, `secrets.api_key` and `secrets.webhook_secret`; "Currencies accepted" defaults to USD, EUR and GBP and never includes INR (a customer in India pays our GST invoice).'
      : ' **Paddle** (0.8.3): the test also prepares the two products of our plans at Paddle once (`settings.product_ids`).';
  }
  // ---- the checkout and the webhooks
  for (const id of ['checkoutOrganisationPlan']) {
    const op = opById(id);
    op.description += ` **Merchant of Record** (0.8.3): for a paying country outside India, Paddle is offered first when the operator enabled it. A customer the evidence already places in India (the billing country, the client address's country, the card of the organisation's last payment) is refused before anything is recorded (\`409 payment-location-mismatch\`); Paddle's own country of the customer is checked again after the payment (refunded through Paddle and the subscription ended when it is India). Change plan on a Paddle subscription changes the same subscription at Paddle (prorated by Paddle with the next renewal) and answers the plan at once.`;
  }
  const wh = opById('receivePaymentWebhook');
  wh.description += ' **Paddle** (0.8.3): `Paddle-Signature` (`ts=...;h1=...`, the hex HMAC-SHA256 of `ts:raw body` under the notification secret; any `h1` may match during a secret rotation), `ts` within 5 minutes; events `transaction.completed` / `.paid` / `.payment_failed` (the transaction fetched; a renewal of its subscription is recorded as our renewal payment), `subscription.*` (the subscription fetched: `past_due` starts the grace, `canceled` / `paused` / a scheduled cancellation end ours at the period end), `adjustment.created` / `.updated` of a refund (its status). Each `event_id` once.';
  doc.info.description += '\n\n## Paddle, the Merchant of Record outside India (0.8.3)\nOutside India the operator can enable **Paddle** (provider kind `paddle`): Paddle sells to the customer, renews and retries the subscription, charges and files the local VAT or sales tax and issues the invoice. The checkout answers a Paddle transaction (`order_id`) to open with Paddle.js (`key_id` is the client-side token); `subscription.merchant_of_record` says who bills a subscription; the invoice list holds Paddle\'s invoices too (`issuer: paddle`, PDF through our API). Paddle is never offered for INR or to a customer the evidence places in India.';
}
// [PADDLE] END
// [STRIPE] BEGIN - Stripe (Stripe Billing) as a payment provider for customers OUTSIDE India (0.8.7, ED-99, founder
// decisions 2026-12-18). Additive only: new optional or nullable members (the hosted page of a checkout, who renews a
// subscription, the tax Stripe Tax collected on our invoice, the Stripe settings of a provider) and descriptions. The
// kind `stripe` was in every enum of provider kinds already.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[STRIPE] no operation ${id}`);
  };
  // the old "phase 2" wording of the kind lists
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (typeof node.description === 'string') {
      node.description = node.description
        .replace('`stripe` (phase 2)', '`stripe` (0.8.7, customers outside India; we are the seller)')
        .replace('; phase 2 adds `stripe`.', '; `stripe` (0.8.7, customers outside India).');
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(S_);
  walk(doc.paths);
  const SELLER = 'Stripe (0.8.7, ED-99) runs the subscription (Stripe Checkout, its renewals and retries) but is NOT a Merchant of Record: we are the seller, so every payment gets our own invoice (`issuer: asset_tracker`, an export of services) and a refund our credit note. Stripe is offered only to customers outside India and never takes INR.';
  // ---- the checkout: Stripe Checkout's hosted page
  const pc = S_.ProviderCheckout;
  pc.properties.redirect_url = str({ format: 'uri', examples: ['https://checkout.stripe.com/c/pay/cs_test_EXAMPLEonly'], description: '0.8.7, Stripe only (absent for the others): Stripe Checkout\'s hosted page. Send the browser there (a plain navigation); Stripe brings it back to our page with `checkout` (our checkout id), `provider=stripe` and `result` (`paid` or `cancelled`) in the address; then confirm with `checkout_id` (the server fetches the session from Stripe; the address proves nothing).' });
  pc.properties.provider.description = (pc.properties.provider.description ?? '') + ` Stripe: go to \`redirect_url\`. ${SELLER}`;
  pc.properties.key_id.description = (pc.properties.key_id.description ?? '') + ' Stripe: the publishable key (public, `pk_test_...` or `pk_live_...`; not needed for the redirect).';
  pc.properties.order_id.description = (pc.properties.order_id.description ?? '') + ' Stripe: the Checkout Session (`cs_...`).';
  pc.properties.environment.description += ' Stripe (0.8.7): `sandbox` for a test-mode key.';
  // ---- who renews a card subscription
  const CS = S_.CardSubscription;
  CS.properties.renewed_by = {
    type: ['string', 'null'],
    enum: ['paddle', 'stripe', null],
    examples: [null],
    description: `0.8.7: who renews and retries the subscription. \`null\`: we do (our renewal job charges the saved payment method; "Approve your renewal" when needed). \`paddle\` or \`stripe\`: the provider renews and retries it itself, Cancel and Change plan go through it, "Approve your renewal" does not apply (\`approval_required\` stays \`false\`) and after a failed renewal the customer pays or updates the payment method at \`update_payment_url\` (Stripe: the hosted page of the unpaid invoice, also where a bank asks for authentication). Who invoices is \`merchant_of_record\` (\`null\` for Stripe: our invoice). Clients must accept values they do not know.`,
  };
  CS.required.push('renewed_by');
  CS.properties.update_payment_url.description += ' Since 0.8.7 also a Stripe subscription (`renewed_by: stripe`): Stripe\'s hosted page of the invoice that is due.';
  // ---- the tax Stripe Tax collected, on our invoice
  const inv = S_.PlanInvoice;
  inv.properties.foreign_tax = {
    oneOf: [obj({
      amount: int({ minimum: 0, examples: [1900], description: 'Minor units of `currency`.' }),
      label: str({ maxLength: 200, examples: ['VAT 19% (DE)'], description: 'The tax as Stripe named it.' }),
    }, ['amount', 'label']), { type: 'null' }],
    description: '0.8.7 (ED-99): on our invoice of a Stripe payment by a customer outside India when the operator switched on Stripe Tax: the tax of the customer\'s country that Stripe Tax calculated and collected ON TOP of `amount` (it is not GST; `amount` stays our export total). What the customer paid is `amount` + `foreign_tax.amount`. On a credit note: the share of it given back. `null` otherwise.',
  };
  inv.required.push('foreign_tax');
  // ---- the operator's provider settings (Stripe)
  const PS = S_.PaymentProvider.properties.settings;
  PS.properties.stripe_tax = bool({ examples: [false], description: '0.8.7, Stripe only (absent for the others): Stripe Tax calculates and collects the tax of the customer\'s country on top of our price (`automatic_tax`), shown on our invoice (`foreign_tax`). The company must be registered for that tax where it collects it (Stripe Tax registrations); off: our price is charged as it is (an export of services). Never GST.' });
  PS.properties.account_country = nstr({ pattern: '^[A-Z]{2}$', examples: ['IN'], description: '0.8.7, Stripe only: the Stripe account\'s country as **Test connection** read it (`IN` for Stripe India); `null` until tested or when a restricted key may not read the account.' });
  PS.properties.account_currency = nstr({ pattern: '^[A-Z]{3}$', examples: ['INR'], description: '0.8.7, Stripe only: the account\'s default (settlement) currency as **Test connection** read it.' });
  PS.properties.product_ids.description += ' Since 0.8.7 also Stripe\'s products (`prod_...`, found by our metadata `asset_tracker_plan` or created, with the SaaS tax code); each Stripe checkout carries our price list\'s price inline (`price_data`).';
  for (const name of ['PaymentProviderCreate', 'PaymentProviderUpdate']) {
    S_[name].properties.settings.properties.stripe_tax = bool({ description: '0.8.7, Stripe only: Stripe Tax on (`true`) or off (default).' });
  }
  S_.PaymentProviderCreate.properties.secrets.description += ' Stripe (0.8.7): `secret_key` (`sk_test_...` / `sk_live_...`, or a restricted key `rk_...` with the permissions in docs/engineering/payments.md) and `webhook_secret` (the webhook endpoint\'s signing secret, `whsec_...`); its `key_id` is the publishable key (`pk_test_...` = test mode, `pk_live_...` = live, which also sets `mode`).';
  for (const id of ['addOperatorPaymentProvider', 'testOperatorPaymentProvider']) {
    const op = opById(id);
    op.description += id === 'addOperatorPaymentProvider'
      ? ' **Stripe** (0.8.7, ED-99): the publishable key as `key_id`, `secrets.secret_key` and `secrets.webhook_secret`; `settings.stripe_tax`; "Currencies accepted" defaults to USD, EUR and GBP and never includes INR (Stripe is for customers outside India).'
      : ' **Stripe** (0.8.7): the test reads the account (its country and default currency; the secret key\'s mode must be the publishable key\'s) and prepares the two products of our plans once (`settings.product_ids`).';
  }
  for (const id of ['checkoutOrganisationPlan']) {
    const op = opById(id);
    op.description += ' **Stripe** (0.8.7, ED-99): offered only for a paying country outside India (never for INR); a customer the evidence already places in India is refused before anything is recorded (`409 payment-location-mismatch`), and a payment Stripe reports made with a card issued in India is refunded in full afterwards. The checkout answers `redirect_url` (Stripe Checkout). Change plan within the same billing period changes the same Stripe subscription (the difference on the next invoice) and answers the plan at once; another billing period is a new checkout.';
  }
  const wh = opById('receivePaymentWebhook');
  wh.description += ' **Stripe** (0.8.7): `Stripe-Signature` (`t=...,v1=...`, the hex HMAC-SHA256 of `t.raw body` under the endpoint\'s signing secret; any `v1` may match while a secret is rolled), `t` within 5 minutes; events `checkout.session.*` and `invoice.paid` / `.payment_failed` / `.payment_action_required` (the session or invoice fetched; a renewal is recorded as our renewal payment with our invoice), `customer.subscription.*` (fetched: `past_due` starts the grace, a cancellation ends ours at the period end), `refund.*`, `charge.refund.updated`, `charge.refunded` (a refund\'s status). Each event `id` once.';
  const invoices = opById('listOrganisationInvoices');
  invoices.description += ' Since 0.8.7 a Stripe payment has our own invoice (`issuer: asset_tracker`), with `foreign_tax` when Stripe Tax collected a tax of the customer\'s country.';
  doc.info.description += '\n\n## Stripe, for customers outside India (0.8.7)\nThe operator can enable **Stripe** (provider kind `stripe`) beside Paddle for customers outside India. Stripe runs the subscription (Stripe Checkout, renewals, retries) but we are the seller: each payment gets our own invoice (an export of services; with Stripe Tax on, the tax of the customer\'s country that Stripe collected is shown as `foreign_tax`). The checkout answers `redirect_url` (Stripe Checkout); `subscription.renewed_by` says who renews a subscription. Stripe is never offered for INR or to a customer the evidence places in India.';
}
// [STRIPE] END
// [AUTH-REVIEW] BEGIN - the independent security review of 2026-12-16, authentication and sessions (0.8.2). Additive
// only: an optional request body, a deprecated member (still sent), descriptions; and the tenant-isolation review of
// the same day: the "admins" MFA policy counts location-scoped Administrators, and the org-only list names
// `organisation:manage`.
{
  S_.MfaEnrolStartRequest = obj({
    password: str({ minLength: 1, maxLength: 1024, description: 'The current password. REQUIRED on a limited session (the organisation requires two-step verification and the login has none yet); ignored otherwise.' }),
  }, [], { additionalProperties: false, description: '[0.8.2] Optional body of `POST /v1/auth/mfa/enrol`.' });
  const enrol = doc.paths['/v1/auth/mfa/enrol'].post;
  enrol.requestBody = jsonBody(S('MfaEnrolStartRequest'), false, { password: 'your-current-password' });
  enrol.description += ' Since 0.8.2 (security review 2026-12-16): on a LIMITED session the current `password` must be sent in the body first (`422 validation` at `/password` without it, `403 reauth-failed` for a wrong one, counted like a failed sign-in, `429` when locked): the session alone is not enough to bind a second factor to the login. A full session sends no body, as before.';
  enrol.responses['400'] = R('BadRequest');
  enrol.responses['403'] = specificProblem('403', ['forbidden', 'csrf-invalid', 'reauth-failed'], 'Needs a browser session (not an API key) with a valid `X-CSRF-Token`; on a limited session, the password sent is wrong.');
  enrol.responses['422'] = specificProblem('422', ['validation'], 'A limited session sent no `password` (pointer `/password`).');
  enrol.responses = Object.fromEntries(Object.entries(enrol.responses).sort(([a], [b]) => a.localeCompare(b)));
  doc.paths['/v1/auth/mfa/enrol/confirm'].post.description += ' Since 0.8.2 (security review 2026-12-16): every OTHER sign-in of the person (browser sessions and phone sign-ins) ends at once (`sessions_revoked` in the audit row `auth.mfa.enabled`): one opened with the password alone must not become a full sign-in; they sign in again with the factor. A browser or phone sign-in that never passed the second factor is never accepted while the login has one (`401 session-expired`, the phone `401 device-signed-out`).';
  doc.paths['/v1/auth/login'].post.description += ' Since 0.8.2 (security review 2026-12-16): every attempt is counted BEFORE the password is checked (and handed back when it was right), so parallel attempts never get more than the limit checked; the same for every second-factor and re-authentication check.';
  const me = S_.Me.properties.support;
  const principal = S_.SupportPrincipal;
  principal.properties.operator_email = {
    ...principal.properties.operator_email,
    deprecated: true,
    description: '[Deprecated in 0.8.2, removed after the 6-month deprecation period] Always the Axemtra team\'s support address (`SUPPORT_EMAIL`), never the operator\'s own email (security review 2026-12-16): the organisation sees the operator\'s name (`operator_name`); the operator\'s email is kept for the operator audit log only.',
  };
  me.description += ' Since 0.8.2 `user.email` of a support session is the team\'s support address, not the operator\'s.';
  S_.Me.properties.mfa_policy.properties.scope.description = 'Who the organisation requires to use two-step verification: nobody, administrators (anyone holding a role with `*` or `user:manage`, organisation-wide OR at a location: a site Administrator counts too, since 0.8.2), or everybody.';
  const ORG_ONLY = '(`user:*`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage`, `notification:manage`, `integration:manage`, `webhook:manage`, `license:manage`, `license:reveal`)';
  const ORG_ONLY_FIXED = '(`user:*`, `role:read`, `apikey:manage`, `audit:read`, `catalog:manage`, `department:manage`, `notification:manage`, `integration:manage`, `organisation:manage`, `webhook:manage`, `license:manage`, `license:reveal`)';
  const scope = S_.RoleAssignment.properties.scope_type;
  scope.description = scope.description.replace(ORG_ONLY, ORG_ONLY_FIXED);
  doc.info.description = doc.info.description.replace(
    '`notification:manage`, `integration:manage` (ED-71),',
    '`notification:manage`, `integration:manage` (ED-71), `organisation:manage` (the organisation\'s own settings, its data export and the set-up guide),',
  );
  doc.info.description += '\n\n## Invalid credentials (0.8.2)\nA request with an unknown, revoked or expired API key, session cookie or phone access token answers `401`; from one address, more than `AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE` (120 by default) of them in a minute answer `429 too-many-requests` with `Retry-After` instead. A valid credential from the same address is never affected.';
}
// [AUTH-REVIEW] END

// [OPS-USAGE] BEGIN - per-organisation usage and errors in the operator console (M6-TOPS-03, ED-96, unreleased in
// 0.8.5). Additive only: a `usage` member and six sort keys and a filter on the organisation list, and one new operation
// (an organisation's Usage page). No personal data: counts, durations, route patterns and queue names.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`[OPS-USAGE] no operation ${id}`);
  };
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation, or the operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const count = (description) => int({ minimum: 0, examples: [1240], description });
  const nms = (description) => ({ type: ['integer', 'null'], minimum: 0, examples: [180], description });

  S_.OperatorOrganisationUsageSummary = obj({
    requests_24h: count('Requests of the last 24 hours (the current hour and the 23 before), every API key, browser and phone of the organisation together.'),
    errors_4xx_24h: count('Of those, answers 400-499 (`429` included).'),
    errors_5xx_24h: count('Of those, answers 500-599 (our errors).'),
    throttled_24h: count('Of those, `429` answers (the rate limit or a quota).'),
    p95_ms_24h: nms('95th percentile of the request duration in milliseconds, estimated from a histogram (buckets 5, 10, 25, 50, 100, 250, 500 ms, 1, 2.5, 5, 10 s); `null` without requests.'),
    requests_7d: count('Requests of the last 7 days (168 hours).'),
    errors_4xx_7d: count('Answers 400-499 of the last 7 days.'),
    errors_5xx_7d: count('Answers 500-599 of the last 7 days.'),
    throttled_7d: count('`429` answers of the last 7 days.'),
    p95_ms_7d: nms('95th percentile of the last 7 days (ms); `null` without requests.'),
    summarised_at: ndt({ description: 'When the summary was computed (every 5 minutes from the hourly usage); `null`: no usage in the last 7 days.' }),
  }, ['requests_24h', 'errors_4xx_24h', 'errors_5xx_24h', 'throttled_24h', 'p95_ms_24h', 'requests_7d', 'errors_4xx_7d', 'errors_5xx_7d', 'throttled_7d', 'p95_ms_7d', 'summarised_at'], { description: '[M6-TOPS-03, ED-96, 0.8.5] The organisation\'s usage, from the 5-minute summary. Counts only: no person, IP address or URL.' });
  S_.OperatorOrganisation.properties.usage = { ...S('OperatorOrganisationUsageSummary'), description: '[0.8.5] In the organisation list only (left out by create, suspend and reactivate).' };

  const list = opById('listOperatorOrganisations');
  const sort = list.parameters.find((p) => p.name === 'sort');
  const USAGE_SORTS = ['requests_24h', 'errors_24h', 'p95_24h', 'requests_7d', 'errors_7d', 'p95_7d'];
  sort.schema.enum.push(...USAGE_SORTS.flatMap((k) => [k, `-${k}`]));
  list.parameters.splice(list.parameters.indexOf(sort), 0,
    arrQ('usage', en(['server_errors', 'client_errors', 'throttled', 'active', 'idle']), '[ED-96, 0.8.5] By the usage of the last 24 hours: `server_errors` (a 5xx answer), `client_errors` (a 4xx answer), `throttled` (a `429`), `active` (a request); `idle`: no request in 7 days.'),
  );
  list.description += ' **Usage** (M6-TOPS-03, ED-96, 0.8.5): every organisation carries `usage`, its requests, 4xx, 5xx and `429` answers and p95 latency of the last 24 hours and 7 days (recomputed every 5 minutes; zeros without usage); sort by `requests_24h`, `errors_24h` (5xx answers), `p95_24h` and the same for `7d` to find the busiest or most failing organisations; filter with `usage`.';

  const RANGE = en(['24h', '7d', '30d', '90d', '13m'], { default: '7d', description: '`24h` and `7d`: one point per hour; `30d`, `90d` and `13m` (13 months): one point per day. Hourly detail is kept 30 days, daily totals 13 months.' });
  const totals = (extra = {}, req = []) => obj({
    ...extra,
    requests: count('Requests.'),
    errors_4xx: count('Answers 400-499 (`429` included).'),
    errors_5xx: count('Answers 500-599.'),
    throttled: count('`429` answers.'),
    avg_ms: nms('Average duration (ms); `null` without requests.'),
    p95_ms: nms('95th percentile of the duration (ms, from the histogram); `null` without requests.'),
  }, [...req, 'requests', 'errors_4xx', 'errors_5xx', 'throttled', 'avg_ms', 'p95_ms']);
  const runs = obj({ runs: count('Runs that finished (completed or failed).'), failed: count('Of those, failed attempts.') }, ['runs', 'failed']);
  S_.OperatorOrganisationUsage = obj({
    organisation: obj({ id: uuid('Organisation (tenant) id.'), name: str(), slug: str(), status: en(['active', 'suspended', 'pending_deletion']) }, ['id', 'name', 'slug', 'status']),
    range: RANGE,
    interval: en(['hour', 'day']),
    from: dt({ description: 'Start of the first point (UTC).' }),
    to: dt({ description: 'End of the last point (UTC, exclusive).' }),
    as_of: ndt({ description: 'When the newest counts of the period were stored (each process adds its counts every minute); `null`: none.' }),
    totals: totals(),
    series: arr(totals({ start: dt({ description: 'Start of the hour or UTC day.' }) }, ['start']), { description: 'Every hour or day of the period, oldest first, empty ones included.' }),
    routes: arr(obj({
      method: nstr({ examples: ['GET'], description: '`null` for `(other)`.' }),
      route: str({ examples: ['/v1/assets/:id'], description: 'The route PATTERN (never a URL with an id or a query string); `(other)` sums the routes past the 25 kept per hour.' }),
      requests: count('Requests.'),
      errors_4xx: count('Answers 400-499.'),
      errors_5xx: count('Answers 500-599.'),
      avg_ms: nms('Average duration (ms).'),
      total_ms: count('Total time spent (ms): the routes are ordered by it.'),
    }, ['method', 'route', 'requests', 'errors_4xx', 'errors_5xx', 'avg_ms', 'total_ms']), { description: 'The 10 routes that took the most time in the period.' }),
    jobs: arr(obj({
      queue: str({ examples: ['import.analyze'] }),
      completed: count('Jobs completed.'),
      failed: count('Attempts that failed (a retried job counts each failed attempt).'),
      skipped: count('Jobs skipped because the organisation was not active.'),
      avg_ms: nms('Average duration (ms).'),
    }, ['queue', 'completed', 'failed', 'skipped', 'avg_ms']), { description: 'Background jobs of the organisation per queue (our own per-minute tick is left out).' }),
    imports: { ...runs, description: 'Import runs (their analysis job).' },
    exports: { ...runs, description: 'List exports and full data exports.' },
    size: obj({
      active_assets: { type: ['integer', 'null'], minimum: 0, description: 'Active assets at the last count (as the plans count them).' },
      users: { type: ['integer', 'null'], minimum: 0, description: 'Login accounts at the last count.' },
      counted_at: ndt({ description: 'When the counts were taken.' }),
      storage_bytes: { type: ['integer', 'null'], minimum: 0, examples: [52428800], description: 'Bytes of stored files now (the plan counter); `null` when it could not be read.' },
    }, ['active_assets', 'users', 'counted_at', 'storage_bytes']),
  }, ['organisation', 'range', 'interval', 'from', 'to', 'as_of', 'totals', 'series', 'routes', 'jobs', 'imports', 'exports', 'size']);

  addOp('/v1/operator/organisations/{id}/usage', 'get', {
    tag: 'Operator', id: 'getOperatorOrganisationUsage', summary: 'An organisation\'s usage and errors', params: [ID, qp('range', RANGE, 'The period.')], extensions: OPERATOR,
    description: '[M6-TOPS-03, ED-96, 0.8.5] How much the organisation uses the service and how many errors it gets, without reading logs: requests, 4xx, 5xx and `429` answers, average and p95 duration per hour or day, the 10 route patterns that took the most time, background jobs per queue, import and export runs, and its size now (active assets and users at the last count, stored bytes). Recorded per organisation and hour by every api, worker and scheduler process in memory and stored every minute; hourly detail kept 30 days, daily totals 13 months. **No personal data**: no person, IP address, email or URL (route patterns only). Every call is written to the operator audit log (`operator.organisation.usage_viewed`, with the range). A bad `range` is `400` (`query:range`).',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The usage of the period.', S('OperatorOrganisationUsage'), { replay: false }) },
  });
  S_.OperatorAuditEvent.properties.action.enum.push('operator.organisation.usage_viewed');
}
// [OPS-USAGE] END
// [M6-MOBL-03] BEGIN push notifications on the phone and the App Review demo organisation (ED-95). Additive only: three
// self-service operations of the phone app, a `push` member of the notification preferences (the Phone column), the
// `push` channel of the delivery log, and notes on the two refusals of the App Review demo account.
{
  const opById = (id) => {
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op.operationId === id) return op;
    throw new Error(`no operation ${id}`);
  };
  S_.PushDeviceStatus = obj({
    available: bool({ description: 'Phone notifications are switched on on this server (`PUSH_ENABLED`; Cloud). When false the app does not offer the setting.' }),
    registered: bool({ description: 'This phone sign-in has a push token registered.' }),
    platform: { type: ['string', 'null'], enum: ['ios', 'android', null], description: 'The platform registered with the token.' },
    registered_at: ndt({ description: 'When the token was registered or last refreshed.' }),
  }, ['available', 'registered', 'platform', 'registered_at'], { description: '[0.8.5] Push notifications of THIS phone sign-in.' });
  S_.PushDeviceRegistration = obj({
    token: str({ minLength: 10, maxLength: 250, description: 'The Expo push token (`ExponentPushToken[...]` or `ExpoPushToken[...]`) from `getExpoPushTokenAsync`. Stored encrypted; never shown again.' }),
    platform: en(['ios', 'android']),
  }, ['token', 'platform'], { additionalProperties: false, description: '[0.8.5] The phone\'s push token.' });
  const PHONE_ONLY = { codes: ['forbidden'], text: 'Not a phone sign-in (a browser session, an API key or a support session).' };
  const PUSH_NOTE = ' Push notifications on the phone (M6-MOBL-03, ED-95; Cloud): the token belongs to THIS phone sign-in and is deleted with it (sign-out, revocation, a new sign-in on the same phone, an ended account, an erased person) and when Expo reports the app uninstalled (`DeviceNotRegistered`). What is sent follows the Phone column of the notification preferences; the text is generic ("An asset was checked out to you") and the data carries ids only (`notification_id`, `type`, `entity_type`, `entity_id`).';
  addOp('/v1/auth/push-device', 'get', {
    tag: 'Auth', id: 'getPushDevice', summary: 'Push notifications of this phone', selfService: true, hasId: false,
    description: 'Whether phone notifications are available on this server and registered for this phone sign-in.' + PUSH_NOTE,
    problems: { 403: PHONE_ONLY },
    success: { 200: okResp(200, 'The status.', S('PushDeviceStatus'), { replay: false }) },
  });
  addOp('/v1/auth/push-device', 'put', {
    tag: 'Auth', id: 'registerPushDevice', summary: 'Register this phone for push notifications', selfService: true, hasId: false, idem: 'none', conflict: false,
    description: 'Registers (or refreshes) the Expo push token of this phone sign-in; the phone calls it when the person turns phone notifications on and on each start while they are on. The same token held by another sign-in moves here. Idempotent.' + PUSH_NOTE,
    body: jsonBody(S('PushDeviceRegistration'), true, { token: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]', platform: 'android' }),
    problems: { 403: PHONE_ONLY, 409: { codes: ['conflict'], text: 'Phone notifications are not available on this server (`PUSH_ENABLED` is off).' }, 422: { codes: ['validation'], text: 'Not an Expo push token, or an unknown platform.' } },
    success: { 200: okResp(200, 'Registered.', S('PushDeviceStatus')) },
  });
  addOp('/v1/auth/push-device', 'delete', {
    tag: 'Auth', id: 'unregisterPushDevice', summary: 'Stop push notifications on this phone', selfService: true, hasId: false, idem: 'none', conflict: false,
    description: 'Deletes the push token of this phone sign-in (the person turned phone notifications off). Idempotent: `204` also when none was registered.' + PUSH_NOTE,
    problems: { 403: PHONE_ONLY },
    success: { 204: okResp(204, 'Deleted.') },
  });

  const PUSH_PREF = bool({ description: '[0.8.5] Send to the person\'s phone (push notification; ED-95). Only when phone notifications are available on the server and the person turned them on in the app. Defaults per type: on for what needs attention soon (a checkout to you, a loan due or overdue, a blocked upload, a paused webhook, the plan, an account deletion, a support session), off for reports and digests (exports, labels, imports, low stock, expiring licences and warranties).' });
  S_.NotificationPreference.properties.push = PUSH_PREF;
  S_.NotificationPreference.required.push('push');
  S_.NotificationPreferenceUpdate.properties.push = bool();
  S_.NotificationPreferenceList.properties.push_available = bool({ description: '[0.8.5] Phone notifications exist on this server (`PUSH_ENABLED`; Cloud): show the Phone column (`push`). When false `push` has no effect.' });
  S_.NotificationPreferenceList.required.push('push_available');
  opById('updateNotificationPreference').description = 'Chooses in-app, email (`immediate`, `digest`, `off`) and phone (`push`, 0.8.5) delivery for one notification type. Omitted fields keep their current value (or the default).';
  S_.NotificationDelivery.properties.channel = en(['in_app', 'email', 'push']);
  S_.NotificationDelivery.description += ' `push` (0.8.5): `queued` = waiting for the worker, `delivered` = Expo accepted it for at least one phone, `failed` = no phone took it (`reason`: `DeviceNotRegistered`, `no-phone`, `expo-refused`, `expo-unavailable` after five attempts).';
  const deliveries = opById('listNotificationDeliveries');
  const channel = deliveries.parameters.find((p) => p.name === 'channel');
  channel.schema = en(['in_app', 'email', 'push']);

  const REVIEW = ' **The App Review demo organisation** (0.8.5, ED-95; the organisation Apple\'s and Google\'s reviewers sign in to): its account is refused here with `403 forbidden`.';
  doc.paths['/v1/auth/mfa/enrol'].post.description += REVIEW + ' Two-step verification there would lock the next reviewer out; the organisation\'s MFA policy never applies to it either.';
  for (const method of ['get', 'post']) doc.paths['/v1/auth/new-organisation'][method].description += REVIEW + ' The account works only inside the demo organisation.';
  doc.paths['/v1/auth/new-organisation/join'].post.description += REVIEW;
  doc.info.description += '\n\n## Push notifications on the phone (0.8.5)\nOn Cloud the phone app can register an Expo push token for its own sign-in (`PUT /v1/auth/push-device`); the person chooses per type in the Phone column of the notification preferences (`push`). The worker sends through Expo\'s push service with generic text and ids only. Not available when `PUSH_ENABLED` is off (`available: false`).';
}
// [M6-MOBL-03] END
// [M6-LIFECYCLE] BEGIN - cancelling an organisation, its purge after the window, the legal hold (M6-TOPS-02) and the
// storage clean-up after 12 months over the plan (M6-TOPS-05), ED-94, 0.8.5. Additive only.
{
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation, or the operator console is not enabled on this server.' };
  const OP_422 = { codes: ['validation'], text: 'A missing reason, a reason over 500 characters, or a malformed body.' };

  const org = S_.OperatorOrganisation;
  org.properties.status.description += ' A cancelled organisation (ED-94, 0.8.5) is `suspended` with `cancellation` set; while its purge runs it is `pending_deletion`.';
  org.properties.cancellation = {
    oneOf: [obj({
      cancelled_at: dt(),
      purge_after: dt({ description: 'From this time the daily `tenant.lifecycle` job deletes the organisation (not before the last notice to its Administrators has been mailed at least 7 days earlier; a late notice moves this time).' }),
      reason: nstr({ description: 'The reason the operator gave.' }),
      purge_notice_sent_at: ndt({ description: 'When the last notice before the purge was mailed to the Administrators; `null` until then.' }),
    }, ['cancelled_at', 'purge_after', 'reason', 'purge_notice_sent_at']), { type: 'null' }],
    description: '[ED-94, 0.8.5] `null` unless the organisation is cancelled. Cancelled: refused like a suspension (`403 tenant-inactive`), its data kept until `purge_after`; Undo cancel brings it back.',
  };
  org.properties.legal_hold = {
    oneOf: [obj({
      reason: nstr(),
      since: dt(),
    }, ['reason', 'since']), { type: 'null' }],
    description: '[ED-94, 0.8.5] `null` unless the operator put the organisation on legal hold: then nothing of it is purged (neither by the scheduler nor by `tenant:purge`) and the storage clean-up removes none of its files.',
  };
  org.required.push('cancellation', 'legal_hold');

  S_.OperatorCancel = obj({
    reason: str({ minLength: 1, maxLength: 500, description: 'Required; recorded in the operator audit log.' }),
    retention_days: int({ minimum: 7, maximum: 365, description: 'Days until the purge; default the server\'s `ORGANISATION_CANCEL_RETENTION_DAYS` (30).' }),
  }, ['reason'], { additionalProperties: false });
  S_.OperatorLegalHold = obj({
    hold: bool({ description: '`true` puts the organisation on legal hold, `false` lifts it.' }),
    reason: str({ minLength: 1, maxLength: 500, description: 'Required when `hold` is `true`; recorded in the operator audit log.' }),
  }, ['hold'], { additionalProperties: false });

  addOp('/v1/operator/organisations/{id}/cancel', 'post', {
    tag: 'Operator', id: 'cancelOperatorOrganisation', summary: 'Cancel an organisation (purged after the window)', params: [ID], idem: 'none', extensions: OPERATOR,
    description: '[ED-94, 0.8.5] The organisation stops working at once, like a suspension (`403 tenant-inactive` for every request and sign-in, jobs skipped), and its data is kept until `cancellation.purge_after` (default 30 days, `retention_days` 7 to 365). Its Administrators are mailed (in their language) with the purge day and how to get a data export: by writing to support, who exports it with `tenant:export`. Seven days before the purge they are mailed again. Undo cancel calls the purge off. From `active` or `suspended`. Audited (`operator.organisation.cancel`).',
    body: jsonBody(S('OperatorCancel'), true, { reason: 'Customer asked to close the account (ticket 4711).' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is already cancelled, or it is being deleted.' }, 422: OP_422 },
    success: { 200: okResp(200, 'The organisation, now cancelled.', S('OperatorOrganisation'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/undo-cancel', 'post', {
    tag: 'Operator', id: 'undoCancelOperatorOrganisation', summary: 'Undo the cancellation of an organisation', params: [ID], idem: 'none', extensions: OPERATOR,
    description: '[ED-94, 0.8.5] Calls the purge off: the organisation goes back to the status it had before it was cancelled (`active`, or still `suspended`). Not once the purge has started (`pending_deletion`). Audited (`operator.organisation.cancel_undone`).',
    body: jsonBody(S('OperatorStatusChange'), false),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is not cancelled, or its purge has already started.' } },
    success: { 200: okResp(200, 'The organisation, no longer cancelled.', S('OperatorOrganisation'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/legal-hold', 'put', {
    tag: 'Operator', id: 'setOperatorOrganisationLegalHold', summary: 'Put an organisation on legal hold, or lift it', params: [ID], idem: 'none', extensions: OPERATOR,
    description: '[ED-94, 0.8.5] On legal hold nothing of the organisation is deleted by the purge (scheduler or `tenant:purge`) or by the storage clean-up, whatever its status; lifting the hold lets a due purge run on the next daily run. Audited (`operator.organisation.legal_hold`).',
    body: jsonBody(S('OperatorLegalHold'), true, { hold: true, reason: 'Litigation hold requested by counsel.' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'The organisation is being deleted.' }, 422: OP_422 },
    success: { 200: okResp(200, 'The organisation.', S('OperatorOrganisation'), { replay: false }) },
  });
  const reactivate = doc.paths['/v1/operator/organisations/{id}/reactivate'].post;
  reactivate.description += ' A cancelled organisation is `409` (use Undo cancel, ED-94).';
  S_.OperatorAuditEvent.properties.action.enum.push('operator.organisation.cancel', 'operator.organisation.cancel_undone', 'operator.organisation.legal_hold', 'operator.organisation.purge_notice');

  PROBLEM_CODES['tenant-inactive'][1] = PROBLEM_CODES['tenant-inactive'][1].replace('The organisation is suspended or being deleted (ED-58)', 'The organisation is suspended, cancelled (ED-94) or being deleted (ED-58)');

  // ---- the storage clean-up (M6-TOPS-05)
  S_.Attachment.properties.removed = ro({
    oneOf: [obj({
      at: dt(),
      reason: en(['over_storage']),
    }, ['at', 'reason']), { type: 'null' }],
    description: '[ED-94, 0.8.5] The file itself was removed by the storage clean-up (the organisation was over its plan\'s file storage for 12 months, oldest files first): the row stays, `download_url` and `thumbnail_url` are `null`. `null` otherwise.',
  });
  const plan = S_.OrganisationPlan;
  plan.properties.storage_cleanup_on = ndate({ description: '[ED-94, 0.8.5] When the organisation has been over its plan\'s file storage for 12 months and the storage clean-up is switched on on this server: the first day the oldest files may be removed, down to the limit (never further). Set from the first warning (30 days before), `null` otherwise. Files of open repairs, unfinished stocktakes and imports, signatures of open check-outs and files uploaded in the last 30 days are never removed; a data export is made first.' });
  plan.required.push('storage_cleanup_on');
}
// [M6-LIFECYCLE] END

// [OPERATOR-SETTINGS] BEGIN - the operator console's Settings (0.8.8, ED-101), additive only: Email, Branding and General
// under /v1/operator/settings, and what the apps read of them without a sign-in (/v1/public/settings, .../images)
{
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'The operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const OP_429 = { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' };
  const NOT_READY = (text) => ({ codes: ['settings-not-ready'], text });
  const EVERY = ' Needs `If-Match` and the operator\'s authenticator code again (a wrong code counts like a failed sign-in).';
  const CODE = str({ pattern: '^\\d{6}$', examples: ['123456'], description: 'The operator\'s authenticator code, asked again for every change. A code works once.' });
  const SECRET = (what) => obj({
    set: bool({ description: `Whether ${what} is stored.` }),
    last4: nstr({ examples: ['x9Qa'], description: 'Its last 4 characters, the only part ever shown again; `null` when nothing is stored or it is shorter than 12 characters.' }),
  }, ['set', 'last4']);
  const UPDATED = {
    updated_at: ndt({ description: 'The last change (`null`: never changed).' }),
    updated_by: nstr({ examples: ['priya@axemtra.com'], description: 'The operator who made it.' }),
  };

  // ---- Email
  const HOST = str({ maxLength: 253, examples: ['smtp.example.com'], description: 'The mail server\'s name or address. One on a private or reserved network is refused (`blocked-address`) unless the server allows it (`OUTBOUND_PRIVATE_ALLOWLIST`); checked again at every connection.' });
  const PORT = int({ minimum: 1, maximum: 65535, examples: [587] });
  const SECURITY = en(['tls', 'starttls'], { description: '`tls`: encrypted from the start (usually port 465). `starttls`: upgraded to an encrypted connection before anything is sent (usually port 587); a server that does not offer it is refused.' });
  const account = {
    host: HOST, port: PORT, security: SECURITY,
    username: nstr({ maxLength: 320, examples: ['mailer@example.com'], description: '`null`: the mail server takes mail without signing in.' }),
    from_name: str({ minLength: 1, maxLength: 100, examples: ['Axemtra'], description: 'The sender\'s name on every email.' }),
    from_email: str({ format: 'email', maxLength: 254, examples: ['no-reply@example.com'], description: 'The sender\'s address; the mail server must be allowed to send for it.' }),
  };
  const ACCOUNT_KEYS = ['host', 'port', 'security', 'username', 'from_name', 'from_email'];
  S_.OperatorMailAccount = obj({ ...account, password: SECRET('a password') }, [...ACCOUNT_KEYS, 'password'], { description: 'A mail account of the console. The password is encrypted and never answered.' });
  S_.OperatorEmailSettings = obj({
    source: en(['console', 'server'], { description: 'Which account sends the product\'s email now: the one switched on here, or the server\'s own (`SMTP_URL`, `MAIL_FROM`).' }),
    in_force: { oneOf: [S('OperatorMailAccount'), { type: 'null' }], description: 'The account switched on here; `null` while the server\'s is used.' },
    server: obj({
      host: nstr({ examples: ['relay.example.com:465'], description: 'The host of the server\'s own mail account; `null`: none is configured, so without one switched on here no email is sent.' }),
      from: str({ examples: ['Axemtra <no-reply@example.com>'] }),
    }, ['host', 'from']),
    draft: {
      oneOf: [obj({
        ...account, password: SECRET('a password'),
        last_test: { oneOf: [obj({ at: dt(), ok: bool(), error: nstr({ examples: ['The mail server did not accept the user name or the password.'], description: 'Why the test email was not sent, in plain words.' }) }, ['at', 'ok', 'error']), { type: 'null' }], description: 'The last test of this draft (`null`: not tested since it was saved).' },
      }, [...ACCOUNT_KEYS, 'password', 'last_test']), { type: 'null' }],
      description: 'The account saved but not switched on; nothing but test emails goes through it.',
    },
    can_switch_on: bool({ description: 'The draft passed its test and was not changed since.' }),
    test_recipient: str({ format: 'email', examples: ['priya@axemtra.com'], description: 'Where a test email goes: the signed-in operator\'s own address.' }),
    ...UPDATED,
  }, ['source', 'in_force', 'server', 'draft', 'can_switch_on', 'test_recipient', 'updated_at', 'updated_by']);
  S_.OperatorEmailDraft = obj({
    ...account,
    password: str({ minLength: 1, maxLength: 500, writeOnly: true, description: 'Left out: the stored one is kept. Needed when the host or the user name changes: a stored password only goes to the server it was entered for.' }),
    code: CODE,
  }, [...ACCOUNT_KEYS, 'code'], { additionalProperties: false });
  S_.OperatorSettingsCode = obj({ code: CODE }, ['code'], { additionalProperties: false });

  const emailOk = (text) => ({ 200: okResp(200, text, S('OperatorEmailSettings'), { etag: true, replay: false }) });
  addOp('/v1/operator/settings/email', 'get', {
    tag: 'Operator', id: 'getOperatorEmailSettings', summary: 'The mail account', hasId: false, extensions: OPERATOR,
    description: '[ED-101, 0.8.8] The mail account in force, the draft waiting to be tested or switched on, and the server\'s own. Passwords only as "set" and their last 4 characters.',
    problems: { 401: OP_401, 404: OP_404 }, success: emailOk('The email settings.'),
  });
  addOp('/v1/operator/settings/email', 'put', {
    tag: 'Operator', id: 'saveOperatorEmailDraft', summary: 'Save a mail account as a draft', ifMatch: true, idem: 'none', conflict: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] Saves the account as a draft: nothing is sent through it until a test email passed and it is switched on. Any earlier test result is cleared.${EVERY} Audited (\`operator.settings.email_saved\`, the names of the changed fields).`,
    body: jsonBody(S('OperatorEmailDraft'), true, { host: 'smtp.example.com', port: 587, security: 'starttls', username: 'mailer@example.com', password: 'EXAMPLE-only-password', from_name: 'Axemtra', from_email: 'no-reply@example.com', code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed field, a host on a private network (`blocked-address`), a password that must be entered again, or a wrong code.' }, 429: OP_429 },
    success: emailOk('The email settings with the new draft.'),
  });
  addOp('/v1/operator/settings/email/test', 'post', {
    tag: 'Operator', id: 'testOperatorEmailDraft', summary: 'Send a test email', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: '[ED-101, 0.8.8] Sends one email through the draft to the signed-in operator\'s own address and stores the result (`draft.last_test`): `200` also when it was not sent, with the reason in plain words. No code is asked: it changes no setting. Audited (`operator.settings.email_tested`).',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('There is no draft.') },
    success: emailOk('The email settings with the result of the test.'),
  });
  addOp('/v1/operator/settings/email/switch-on', 'post', {
    tag: 'Operator', id: 'switchOnOperatorEmail', summary: 'Switch the tested mail account on', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] The draft becomes the account of every outgoing email, within a minute in every process; mail already waiting in the queue goes through it too. Only a draft whose test passed.${EVERY} Audited (\`operator.settings.email_switched_on\`).`,
    body: jsonBody(S('OperatorSettingsCode'), true, { code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('There is no draft, or its test has not passed since it was saved.'), 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A wrong code.' }, 429: OP_429 },
    success: emailOk('The email settings.'),
  });
  addOp('/v1/operator/settings/email/use-server', 'post', {
    tag: 'Operator', id: 'useServerEmail', summary: 'Use the server\'s mail account again', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] Email goes through the server's own account (\`SMTP_URL\`, \`MAIL_FROM\`) again. The account that was in force is kept as a draft unless another one is waiting.${EVERY} Audited (\`operator.settings.email_switched_off\`).`,
    body: jsonBody(S('OperatorSettingsCode'), true, { code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('The server\'s account is already in use.'), 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A wrong code.' }, 429: OP_429 },
    success: emailOk('The email settings.'),
  });

  // ---- Branding
  const IMAGE_ID = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
  S_.PublicImage = obj({
    url: str({ examples: [`/v1/public/images/${IMAGE_ID}.png`], description: 'On the API\'s own origin. It changes with the image, so it may be cached for ever.' }),
    width: int({ minimum: 1, examples: [480] }), height: int({ minimum: 1, examples: [120] }),
  }, ['url', 'width', 'height'], { description: 'A logo or favicon set by the operator (a PNG encoded by the server).' });
  const IMAGE = (description) => ({ oneOf: [S('PublicImage'), { type: 'null' }], description });
  S_.OperatorBrandingSettings = obj({
    logo: IMAGE('`null`: the product\'s own mark.'), favicon: IMAGE('`null`: the product\'s own icon.'), ...UPDATED,
  }, ['logo', 'favicon', 'updated_at', 'updated_by']);
  S_.OperatorImageUpload = obj({
    content_type: en(['image/png', 'image/jpeg', 'image/webp'], { description: 'Must be what the file really is. SVG is not taken.' }),
    data_base64: str({ minLength: 1, maxLength: 960000, contentEncoding: 'base64', description: 'The file, at most 700 KB and 16 million pixels.' }),
    code: CODE,
  }, ['content_type', 'data_base64', 'code'], { additionalProperties: false });
  const KIND = { name: 'kind', in: 'path', required: true, description: 'Which image.', schema: en(['logo', 'favicon'], { examples: ['logo'] }) };
  const brandingOk = (text) => ({ 200: okResp(200, text, S('OperatorBrandingSettings'), { etag: true, replay: false }) });
  addOp('/v1/operator/settings/branding', 'get', {
    tag: 'Operator', id: 'getOperatorBrandingSettings', summary: 'The logo and the favicon', hasId: false, extensions: OPERATOR,
    description: '[ED-101, 0.8.8] The images customers see: the logo on the sign-in pages, in the side panel, on emails and on invoices and credit notes issued from now on; the favicon in the browser\'s tab.',
    problems: { 401: OP_401, 404: OP_404 }, success: brandingOk('The branding.'),
  });
  addOp('/v1/operator/settings/branding/{kind}', 'put', {
    tag: 'Operator', id: 'setOperatorBrandingImage', summary: 'Change the logo or the favicon', params: [KIND], ifMatch: true, idem: 'none', conflict: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] The picture is checked (its real type, its size), decoded and encoded again as a PNG: a logo fits into 480 by 160 pixels, a favicon becomes 96 by 96. Documents already issued keep the logo they had.${EVERY} Audited (\`operator.settings.branding_updated\`).`,
    body: jsonBody(S('OperatorImageUpload'), true, { content_type: 'image/png', data_base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'Not a picture that can be used (`unsupported-type`, `type-mismatch`, `too-large`, `too-small`, `unreadable`), or a wrong code.' }, 429: OP_429 },
    success: brandingOk('The branding.'),
  });
  addOp('/v1/operator/settings/branding/{kind}/use-default', 'post', {
    tag: 'Operator', id: 'useDefaultBrandingImage', summary: 'Use the product\'s own logo or favicon again', params: [KIND], ifMatch: true, idem: 'none', conflict: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] Removes the uploaded image from the apps, emails and new documents.${EVERY} Audited (\`operator.settings.branding_updated\`).`,
    body: jsonBody(S('OperatorSettingsCode'), true, { code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A wrong code.' }, 429: OP_429 },
    success: brandingOk('The branding.'),
  });

  // ---- General
  const SUPPORT = { format: 'email', maxLength: 254, examples: ['support@axemtra.com'] };
  const STATE = { pattern: '^[0-9]{2}$', examples: ['27'], description: 'The GST state code: decides between CGST and SGST, or IGST.' };
  const GSTIN = nstr({ pattern: '^[0-9]{2}[A-Z0-9]{13}$', examples: ['27ABCDE1234F1Z0'], description: 'Checked (its check character, and its state); `null`: not registered.' });
  const LEGAL = str({ minLength: 1, maxLength: 200, examples: ['Example Software Private Limited'] });
  const ADDRESS = str({ minLength: 1, maxLength: 400, examples: ['12 Example Road, Mumbai 400001'] });
  S_.OperatorCompany = obj({ legal_name: LEGAL, address: ADDRESS, gstin: GSTIN, state_code: str(STATE) }, ['legal_name', 'address', 'gstin', 'state_code'], { additionalProperties: false, description: 'Our company as printed on the invoices issued from now on; an issued document never changes, and a credit note keeps the company of its invoice.' });
  const CLIENT_ID = str({ minLength: 8, maxLength: 300, examples: ['example-client-id.apps.example.com'] });
  const CLIENT_SECRET = str({ minLength: 8, maxLength: 500, writeOnly: true, description: 'Left out: the stored one is kept. Needed when the client ID is new or changes.' });
  const TENANT = str({ examples: ['common'], description: '`common` (work, school and personal accounts), `organizations`, `consumers`, or the id of one directory.' });
  const SIGNUP = en(['server', 'on', 'off'], { description: 'Public sign-up: open, closed, or as the server is set (`SIGNUP_ENABLED`).' });
  S_.OperatorGeneralSettings = obj({
    support_email: nstr({ ...SUPPORT, description: 'Shown in the web and phone apps and used by the emails; `null`: the server\'s.' }),
    signup: SIGNUP,
    company: { oneOf: [S('OperatorCompany'), { type: 'null' }], description: '`null`: the server\'s.' },
    google: { oneOf: [obj({ client_id: CLIENT_ID, client_secret: SECRET('the client secret') }, ['client_id', 'client_secret']), { type: 'null' }], description: '"Sign in with Google"; `null`: as the server is set.' },
    microsoft: { oneOf: [obj({ client_id: CLIENT_ID, client_secret: SECRET('the client secret'), tenant: TENANT }, ['client_id', 'client_secret', 'tenant']), { type: 'null' }], description: '"Sign in with Microsoft"; `null`: as the server is set.' },
    server: obj({
      support_email: str(SUPPORT), signup: bool(),
      company: obj({ legal_name: LEGAL, address: ADDRESS, gstin: GSTIN, state_code: nstr(STATE) }, ['legal_name', 'address', 'gstin', 'state_code']),
      google: bool({ description: 'The server has its own Google keys.' }), microsoft: bool({ description: 'The server has its own Microsoft keys.' }),
    }, ['support_email', 'signup', 'company', 'google', 'microsoft'], { description: 'What applies where nothing is set above.' }),
    redirect_uris: obj({
      google: str({ format: 'uri', examples: ['https://app.example.org/auth/callback/google/'] }),
      microsoft: str({ format: 'uri', examples: ['https://app.example.org/auth/callback/microsoft/'] }),
    }, ['google', 'microsoft'], { description: 'To be registered with the provider, exactly as written.' }),
    ...UPDATED,
  }, ['support_email', 'signup', 'company', 'google', 'microsoft', 'server', 'redirect_uris', 'updated_at', 'updated_by']);
  S_.OperatorGeneralSettingsUpdate = obj({
    support_email: nstr(SUPPORT), signup: SIGNUP, company: { oneOf: [S('OperatorCompany'), { type: 'null' }] },
    google: { oneOf: [obj({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET }, ['client_id'], { additionalProperties: false }), { type: 'null' }] },
    microsoft: { oneOf: [obj({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, tenant: TENANT }, ['client_id', 'tenant'], { additionalProperties: false }), { type: 'null' }] },
    code: CODE,
  }, ['support_email', 'signup', 'company', 'google', 'microsoft', 'code'], { additionalProperties: false });
  const generalOk = { 200: okResp(200, 'The general settings.', S('OperatorGeneralSettings'), { etag: true, replay: false }) };
  addOp('/v1/operator/settings/general', 'get', {
    tag: 'Operator', id: 'getOperatorGeneralSettings', summary: 'General settings', hasId: false, extensions: OPERATOR,
    description: '[ED-101, 0.8.8] The support address, public sign-up, the company on the invoices and the keys of Google and Microsoft sign-in, with what the server\'s own configuration says. Client secrets only as "set" and their last 4 characters.',
    problems: { 401: OP_401, 404: OP_404 }, success: generalOk,
  });
  addOp('/v1/operator/settings/general', 'put', {
    tag: 'Operator', id: 'updateOperatorGeneralSettings', summary: 'Change the general settings', ifMatch: true, idem: 'none', conflict: false, extensions: OPERATOR,
    description: `[ED-101, 0.8.8] Replaces the whole tab; \`null\` (\`server\` for the sign-up) leaves the server's own value in force. Applies within a minute in every process. The company applies to documents issued afterwards.${EVERY} Audited (\`operator.settings.general_updated\`, the names of the changed fields).`,
    body: jsonBody(S('OperatorGeneralSettingsUpdate'), true, { support_email: 'support@axemtra.com', signup: 'on', company: { legal_name: 'Example Software Private Limited', address: '12 Example Road, Mumbai 400001', gstin: null, state_code: '27' }, google: null, microsoft: null, code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed field, a GSTIN that is not valid or of another state, a client secret that must be entered again, or a wrong code.' }, 429: OP_429 },
    success: generalOk,
  });

  S_.OperatorAuditEvent.properties.action.enum.push(
    'operator.settings.email_saved', 'operator.settings.email_tested', 'operator.settings.email_switched_on',
    'operator.settings.email_switched_off', 'operator.settings.branding_updated', 'operator.settings.general_updated',
  );

  // ---- what the apps read before anybody is signed in
  S_.PublicSettings = obj({
    support_email: str({ ...SUPPORT, description: 'Where people get help.' }),
    logo: IMAGE('`null`: show the app\'s own mark.'), favicon: IMAGE('`null`: show the app\'s own icon.'),
  }, ['support_email', 'logo', 'favicon'], { description: 'What the operator set for everybody to see (ED-101).' });
  const CACHE = (value) => ({ description: `Always \`${value}\`.`, schema: str({ examples: [value] }) });
  addOp('/v1/public/settings', 'get', {
    tag: 'System', id: 'getPublicSettings', summary: 'The support address, logo and favicon', anon: true, noAuthError: true, hasId: false,
    description: '[ED-101, 0.8.8] Public and read-only, no private data: what the web and phone apps show as the operator set it. An app keeps the last answer (offline too) and falls back to its built-in support address and mark. Cached for a minute.',
    success: { 200: okResp(200, 'The settings.', S('PublicSettings'), { replay: false }) },
  });
  doc.paths['/v1/public/settings'].get.responses['200'].headers['Cache-Control'] = CACHE('public, max-age=60');
  addOp('/v1/public/images/{file}', 'get', {
    tag: 'System', id: 'getPublicImage', summary: 'A logo or favicon', anon: true, noAuthError: true,
    params: [
      { name: 'file', in: 'path', required: true, description: 'The SHA-256 of the image with `.png`, as answered by `GET /v1/public/settings`.', schema: str({ pattern: '^[0-9a-f]{64}\\.png$', examples: [`${IMAGE_ID}.png`] }) },
      { name: 'If-None-Match', in: 'header', required: false, description: 'The `ETag` of a cached copy: the answer is `304` with no body.', schema: str({ maxLength: 200 }) },
    ],
    description: '[ED-101, 0.8.8] Public. An image the operator set, now or earlier: the address names the content, so it never changes and may be cached for ever.',
    problems: { 400: { codes: ['bad-request'], text: 'Not the address of an image.' }, 404: { codes: ['not-found'], text: 'There is no such image.' } },
    success: {
      200: { description: 'The PNG.', headers: { 'X-Request-Id': H('RequestId'), 'Cache-Control': CACHE('public, max-age=31536000, immutable'), ETag: { description: 'The image\'s id.', schema: str({ examples: [`"${IMAGE_ID}"`] }) } }, content: { 'image/png': { schema: str({ format: 'binary' }) } } },
      304: { description: 'Not modified. No body.', headers: { 'X-Request-Id': H('RequestId') } },
    },
  });

  doc.info.description += '\n\n## Operator settings (0.8.8)\nThe operator console sets the mail account, the logo and favicon, the support address, public sign-up, the company on the invoices and the sign-in keys (`/v1/operator/settings/...`) in place of the server\'s configuration. The apps read the public part at `GET /v1/public/settings`.';
}
// [OPERATOR-SETTINGS] END

// [OPERATOR-STORAGE] BEGIN - the operator console's Settings, step 2 (0.8.9, ED-102), additive only: the Storage tab
// (Cloudflare R2 or Amazon S3, one bucket) under /v1/operator/settings/storage, and `file_origins` in the public settings
{
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'The operator console is not enabled on this server (`OPERATOR_DATABASE_URL` unset).' };
  const OP_429 = { codes: ['account-locked', 'too-many-requests'], text: 'Too many wrong codes.' };
  const NOT_READY = (text) => ({ codes: ['settings-not-ready'], text: `${text} Also: this server keeps its files on its own disk, so nothing can be changed here (\`read_only\`).` });
  const CODE_422 = { codes: ['validation', 'mfa-invalid-code'], text: 'A wrong code.' };
  const EVERY = ' Needs `If-Match` and the operator\'s authenticator code again (a wrong code counts like a failed sign-in).';
  const CODE = str({ pattern: '^\\d{6}$', examples: ['123456'], description: 'The operator\'s authenticator code, asked again for every change. A code works once.' });

  const BUCKET = str({ pattern: '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$', examples: ['axemtra-files'], description: 'The name of the bucket: small letters, digits and hyphens (no dot).' });
  const KEY_ID = str({ pattern: '^[A-Za-z0-9_-]{3,128}$', examples: ['EXAMPLEKEYID'], description: 'The access key ID.' });
  const ACCOUNT = { pattern: '^[0-9a-f]{32}$', examples: ['0123456789abcdef0123456789abcdef'], description: 'R2: the Cloudflare account ID (32 characters).' };
  const JURISDICTION = ['default', 'eu'];
  const REGION = { pattern: '^(?!cn-)[a-z]{2}(-[a-z]{2,12}){1,3}-[1-9][0-9]?$', examples: ['ap-south-1'], description: 'S3: the region of the bucket.' };
  const ADDRESS = { examples: ['https://axemtra-files.s3.ap-south-1.amazonaws.com'], description: 'Where browsers load the files from. The server builds it from the other values.' };
  const account = {
    provider: en(['r2', 's3'], { description: '`r2`: Cloudflare R2. `s3`: Amazon S3.' }),
    bucket: BUCKET, access_key_id: KEY_ID,
    account_id: nstr(ACCOUNT), jurisdiction: { type: ['string', 'null'], enum: [...JURISDICTION, null], examples: ['default'], description: 'R2: `eu` for a bucket created in the EU jurisdiction.' },
    region: nstr(REGION),
    secret_key: obj({
      set: bool({ description: 'Whether the secret key is stored.' }),
      last4: nstr({ examples: ['x9Qa'], description: 'Its last 4 characters, the only part ever shown again; `null` for one shorter than 12 characters.' }),
    }, ['set', 'last4']),
    address: str(ADDRESS),
  };
  const ACCOUNT_KEYS = Object.keys(account);
  S_.OperatorStorageAccount = obj(account, ACCOUNT_KEYS, { description: 'A storage account of the console. The secret key is encrypted and never answered.' });
  const step = {
    status: en(['waiting', 'passed', 'failed', 'not_needed'], { description: '`waiting`: not done since the draft was saved. `not_needed`: the bucket is the one in use, so there are no files to compare.' }),
    code: { type: ['string', 'null'], enum: ['wrong-key', 'no-bucket', 'wrong-region', 'not-allowed', 'unreachable', 'failed', 'upload-blocked', 'download-blocked', 'not-confirmed', 'files-missing', 'files-not-compared', null], examples: ['wrong-key'], description: 'Why it failed, to translate.' },
    message: nstr({ examples: ['The storage did not accept the access key ID or the secret key. Check both.'], description: 'The same in plain words.' }),
  };
  S_.OperatorStorageStep = obj(step, ['status', 'code', 'message']);
  S_.OperatorStorageSettings = obj({
    source: en(['console', 'server'], { description: 'Where the files are now: in the account switched on here, or in the server\'s own storage (`S3_*`).' }),
    read_only: bool({ description: 'This server keeps its files on its own disk (development): nothing can be changed here.' }),
    in_force: { oneOf: [S('OperatorStorageAccount'), { type: 'null' }], description: 'The account switched on here; `null` while the server\'s is used.' },
    key_readable: bool({ description: '`false`: the stored key of the account in force cannot be decrypted (was the master key changed?), so files cannot be used. Enter the same bucket again with its key, test it and switch it on.' }),
    server: obj({
      provider: en(['r2', 's3', 'other', 'local'], { description: '`local`: on the server\'s own disk.' }),
      bucket: nstr({ examples: ['axemtra'] }),
      address: nstr({ ...ADDRESS, examples: ['https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'] }),
    }, ['provider', 'bucket', 'address'], { description: 'The server\'s own storage. Its key is not shown.' }),
    draft: {
      oneOf: [obj({
        ...account,
        same_bucket: bool({ description: 'The same bucket as the one in use (another key of it): there are no files to move.' }),
        tested_at: ndt({ description: 'The last test of this draft (`null`: not tested since it was saved).' }),
        steps: obj({
          server: S('OperatorStorageStep'), browser: S('OperatorStorageStep'),
          files: obj({ ...step, checked: int({ minimum: 0, examples: [200], description: 'Files looked for.' }), missing: int({ minimum: 0, examples: [12], description: 'Of these, how many are not in the new storage, or have another size.' }) }, ['status', 'code', 'message', 'checked', 'missing']),
        }, ['server', 'browser', 'files'], { description: '`server`: the server writes, reads and deletes a test file. `browser`: the operator\'s browser uploads and downloads one (the bucket\'s CORS rule). `files`: up to 200 files spread over the storage in use are in the new one.' }),
      }, [...ACCOUNT_KEYS, 'same_bucket', 'tested_at', 'steps']), { type: 'null' }],
      description: 'The account saved but not switched on; only test files go there.',
    },
    can_switch_on: bool({ description: 'Every step passed on this unchanged draft, at most an hour ago.' }),
    test_valid_until: ndt({ description: 'Until when the passed test counts; `null` when there is none.' }),
    browser_test: {
      oneOf: [obj({
        upload_url: str({ format: 'uri', description: 'Send `content` here with `PUT` and `upload_headers`.' }),
        upload_headers: { type: 'object', additionalProperties: { type: 'string' }, examples: [{ 'content-type': 'text/plain', 'if-none-match': '*' }] },
        download_url: str({ format: 'uri', description: 'Then read it back here with `GET`.' }),
        content: str({ examples: ['Storage test 0f8fad5b-d9cb-469f-a165-70867728950e'] }),
      }, ['upload_url', 'upload_headers', 'download_url', 'content']), { type: 'null' }],
      description: 'What the browser has to do, only in the answer of `POST .../test`: signed links that work for a few minutes. Report the result with `POST .../test/browser`.',
    },
    cors_rule: str({ examples: ['[{"AllowedOrigins":["https://app.example.org"],"AllowedMethods":["GET","PUT","HEAD"]}]'], description: 'The CORS rule to paste at the provider (JSON; R2 and S3 take the same).' }),
    updated_at: ndt({ description: 'The last change (`null`: never changed).' }),
    updated_by: nstr({ examples: ['priya@axemtra.com'], description: 'The operator who made it.' }),
  }, ['source', 'read_only', 'in_force', 'key_readable', 'server', 'draft', 'can_switch_on', 'test_valid_until', 'browser_test', 'cors_rule', 'updated_at', 'updated_by']);
  const SECRET_KEY = str({ minLength: 8, maxLength: 200, writeOnly: true, description: 'The secret key. Left out: the stored one is kept, only when nothing else changed.' });
  S_.OperatorStorageDraft = {
    oneOf: [
      obj({ provider: en(['r2']), bucket: BUCKET, access_key_id: KEY_ID, account_id: str(ACCOUNT), jurisdiction: en(JURISDICTION), secret_key: SECRET_KEY, code: CODE }, ['provider', 'bucket', 'access_key_id', 'account_id', 'jurisdiction', 'code'], { additionalProperties: false, description: 'Cloudflare R2.' }),
      obj({ provider: en(['s3']), bucket: BUCKET, access_key_id: KEY_ID, region: str(REGION), secret_key: SECRET_KEY, code: CODE }, ['provider', 'bucket', 'access_key_id', 'region', 'code'], { additionalProperties: false, description: 'Amazon S3.' }),
    ],
  };
  S_.OperatorStorageBrowserResult = obj({
    result: en(['ok', 'upload-failed', 'download-failed'], { description: '`ok`: the test file was uploaded, and read back with the same content.' }),
  }, ['result'], { additionalProperties: false });

  const ok = (text) => ({ 200: okResp(200, text, S('OperatorStorageSettings'), { etag: true, replay: false }) });
  addOp('/v1/operator/settings/storage', 'get', {
    tag: 'Operator', id: 'getOperatorStorageSettings', summary: 'The file storage', hasId: false, extensions: OPERATOR,
    description: '[ED-102, 0.8.9] Where customers\' files are: the account in force, the draft with the result of each step of its test, and the server\'s own storage. Secret keys only as "set" and their last 4 characters.',
    problems: { 401: OP_401, 404: OP_404 }, success: ok('The storage settings.'),
  });
  addOp('/v1/operator/settings/storage', 'put', {
    tag: 'Operator', id: 'saveOperatorStorageDraft', summary: 'Save a storage account as a draft', ifMatch: true, idem: 'none', conflict: false, extensions: OPERATOR,
    description: `[ED-102, 0.8.9] Saves the account as a draft: no customer's file goes there until it is tested and switched on. The address is built from the values, never typed. Any earlier test result is cleared; the web server allows the new address from now on (\`file_origins\` of \`GET /v1/public/settings\`).${EVERY} Audited (\`operator.settings.storage_saved\`, the names of the changed fields).`,
    body: jsonBody(S('OperatorStorageDraft'), true, { provider: 's3', bucket: 'axemtra-files', access_key_id: 'EXAMPLEKEYID', region: 'ap-south-1', secret_key: 'EXAMPLE-only-secret', code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['settings-not-ready'], text: 'This server keeps its files on its own disk, so nothing can be changed here (`read_only`).' }, 422: { codes: ['validation', 'mfa-invalid-code'], text: 'A malformed field, a secret key that must be entered again, or a wrong code.' }, 429: OP_429 },
    success: ok('The storage settings with the new draft.'),
  });
  addOp('/v1/operator/settings/storage/test', 'post', {
    tag: 'Operator', id: 'testOperatorStorageDraft', summary: 'Test the storage account', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: '[ED-102, 0.8.9] The server lists, writes, reads and deletes a small file in the draft\'s bucket (in a folder no organisation uses). When the bucket is not the one in use, it also looks for up to 200 files, spread over all organisations, in the new one. `200` also when a step failed, with the reason. The answer has the signed links for the browser\'s own step (`browser_test`). No code is asked: it changes no setting. Audited (`operator.settings.storage_tested`).',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('There is no draft, or its stored key cannot be read.') },
    success: ok('The storage settings with the results.'),
  });
  addOp('/v1/operator/settings/storage/test/browser', 'post', {
    tag: 'Operator', id: 'reportOperatorStorageBrowserTest', summary: 'Report the browser\'s part of the test', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: '[ED-102, 0.8.9] What happened when the operator\'s browser uploaded and downloaded the test file. The server looks at the uploaded file itself before it believes an `ok`, and deletes it. Audited (`operator.settings.storage_tested`).',
    body: jsonBody(S('OperatorStorageBrowserResult'), true, { result: 'ok' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('There is no test waiting for the browser.'), 422: { codes: ['validation'], text: 'A malformed field.' } },
    success: ok('The storage settings with the result.'),
  });
  addOp('/v1/operator/settings/storage/switch-on', 'post', {
    tag: 'Operator', id: 'switchOnOperatorStorage', summary: 'Switch the tested storage account on', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: `[ED-102, 0.8.9] Files are stored in and read from the draft's bucket, within a minute in every process, without a restart. Only a draft whose every step passed at most an hour ago; the files are looked for once more, and the switch is refused when one is missing. The app copies nothing: a developer copies the files first.${EVERY} Audited (\`operator.settings.storage_switched_on\`).`,
    body: jsonBody(S('OperatorSettingsCode'), true, { code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('There is no draft, its test has not passed in the last hour, or files are missing in the new storage.'), 422: CODE_422, 429: OP_429 },
    success: ok('The storage settings.'),
  });
  addOp('/v1/operator/settings/storage/use-server', 'post', {
    tag: 'Operator', id: 'useServerStorage', summary: 'Use the server\'s storage again', ifMatch: true, idem: 'none', hasId: false, extensions: OPERATOR,
    description: `[ED-102, 0.8.9] Back to the storage in the server's own settings (\`S3_*\`). It is tested first, and refused when that is another bucket and files are missing there: files added since the switch must be copied back first. The account that was in force is kept as a draft unless another one is waiting.${EVERY} Audited (\`operator.settings.storage_switched_off\`).`,
    body: jsonBody(S('OperatorSettingsCode'), true, { code: '123456' }),
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: NOT_READY('The server\'s storage is already in use, does not work, or files are missing there.'), 422: CODE_422, 429: OP_429 },
    success: ok('The storage settings.'),
  });

  S_.OperatorAuditEvent.properties.action.enum.push(
    'operator.settings.storage_saved', 'operator.settings.storage_tested', 'operator.settings.storage_switched_on',
    'operator.settings.storage_switched_off',
  );

  S_.PublicSettings.properties.file_origins = {
    type: ['array', 'null'], items: str({ examples: ['https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com'] }),
    description: '[ED-102, 0.8.9] The addresses signed upload and download links may point to now: the server\'s own storage, the one in use, and one being tested. The web server allows them in its security policy. `null`: not known at the moment (keep the last ones).',
  };
  S_.PublicSettings.required.push('file_origins');

  // AUDIT B.144: the favicon for a phone's home screen
  for (const name of ['PublicSettings', 'OperatorBrandingSettings']) {
    S_[name].properties.touch_icon = {
      oneOf: [S('PublicImage'), { type: 'null' }],
      description: '[AUDIT B.144, 0.8.9] The favicon for a phone\'s home screen, 180 by 180 on white, made by the server from the same upload. `null`: none, or the favicon was uploaded before 0.8.9.',
    };
    S_[name].required.push('touch_icon');
  }
}
// [OPERATOR-STORAGE] END

// [V1.1-CHANNELS] BEGIN Slack and Microsoft Teams alerts (ED-108): the channels of an organisation and "Send a test".
// The link of a channel is a secret: write-only here, never part of any answer. `notification:manage`, organisation-wide.
{
  const APPS = ['slack', 'teams'];
  const TYPES = ['loan.overdue', 'consumable.low_stock', 'accessory.low_stock', 'asset_model.low_stock', 'license.expiring', 'asset.warranty_expiring', 'attachment.infected', 'webhook_endpoint.paused'];
  const PERM = 'notification:manage';
  S_.ChannelAlertType = en(TYPES, { description: 'A team alert. `loan.overdue`, `attachment.infected` and `webhook_endpoint.paused` are posted at once; the others come in one morning summary (08:00 in the organisation\'s time zone). No post names a person, a file or an asset name.' });
  const app = en(APPS, { description: '`slack`: a Slack channel; `teams`: a Microsoft Teams channel.' });
  const name = str({ minLength: 1, maxLength: 100, description: 'What the organisation calls the channel.' });
  const LINK_HELP = 'The link of the channel. Slack: an incoming webhook (in Slack, add the "Incoming Webhooks" app to the channel and copy its link, `https://hooks.slack.com/services/...`). Teams: a Workflows link (in Teams, open the channel\'s Workflows, choose "Post to a channel when a webhook request is received" and copy its link); the retired Office 365 connector links are refused. Spaces and line breaks around a pasted link are dropped.';
  const link = str({ minLength: 8, maxLength: 2000, format: 'uri', writeOnly: true, description: `Write-only: never returned; shown as \`link_hint\`. ${LINK_HELP}` });
  const types = arr(S('ChannelAlertType'), { minItems: 1, maxItems: TYPES.length, uniqueItems: true, description: 'The alerts posted to this channel (all eight when left out on create).' });
  const props = {
    id: uuid(),
    name: str(),
    app,
    link_hint: str({ description: '`…` and the last 4 characters of the link: all that is shown of it after it is saved.' }),
    types: arr(S('ChannelAlertType')),
    status: en(['active', 'paused'], { description: '`paused`: nothing is posted, and alerts that happen meanwhile are not queued for it.' }),
    paused_reason: { type: ['string', 'null'], enum: ['manual', 'failures', null], description: '`manual`: an administrator paused it. `failures`: the system paused it after repeated failure (the administrators were notified).' },
    paused_at: ndt(),
    consecutive_failures: int({ minimum: 0, description: 'Failed posts since the last successful one (tests do not count).' }),
    failing_since: ndt({ description: 'The first failure since the last success (`null` while healthy).' }),
    last_post_at: ndt(),
    last_post_status: { type: ['string', 'null'], enum: ['succeeded', 'failed', null], description: 'The outcome of the last post (tests are not posts).' },
    last_error: nstr({ description: 'Why the last post failed, in a plain sentence; it never holds the link.' }),
    last_success_at: ndt(),
    created_by: nuuid(), created_at: dt(), updated_at: dt(),
  };
  S_.NotificationChannel = obj(props, Object.keys(props));
  S_.NotificationChannelList = obj({ data: arr(S('NotificationChannel')) }, ['data']);
  S_.NotificationChannelCreate = obj({ name, app, url: link, types }, ['name', 'app', 'url'], { additionalProperties: false });
  S_.NotificationChannelUpdate = obj({ name, url: link, types }, [], { additionalProperties: false });
  S_.NotificationChannelTest = obj({ app, url: link }, ['app', 'url'], { additionalProperties: false });
  S_.NotificationChannelTestResult = obj({
    ok: bool({ description: 'The app accepted the message.' }),
    status: { type: ['integer', 'null'], description: 'The HTTP status of the app\'s answer (`null`: no answer).' },
    message: str({ description: 'What happened, in a plain sentence; it never holds the link.' }),
  }, ['ok', 'status', 'message']);

  const tag = 'Notifications';
  const PLAN = { 403: { codes: ['forbidden', 'csrf-invalid', 'mfa-enrolment-required', 'tenant-inactive', 'plan-feature'], text: 'No permission, or the organisation\'s plan has no Slack and Teams alerts (`plan-feature` with `feature: chat_alerts`).' } };
  const EXAMPLE_LINK = 'https://hooks.slack.com/services/your-workspace/your-channel/your-secret';
  const LINK_PROBLEMS = 'A link that cannot be used is `422` at `/url`, with the code `invalid`, `https-required`, `dns`, `blocked-address`, `wrong-app` or `retired-connector`.';
  addOp('/v1/notification-channels', 'get', {
    tag, id: 'listNotificationChannels', summary: 'List the Slack and Teams channels', perm: PERM, hasId: false,
    description: 'Every channel of the organisation, oldest first (at most 20, so no paging), with its health. Works on every plan.',
    success: { 200: okResp(200, 'The channels.', S('NotificationChannelList'), { replay: false }) },
  });
  addOp('/v1/notification-channels', 'post', {
    tag, id: 'createNotificationChannel', summary: 'Add a Slack or Teams channel', perm: PERM, hasId: false,
    description: `Saves a channel. Its link is stored encrypted and never returned. ${LINK_PROBLEMS} At most 20 channels per organisation (\`409\`). Audited as \`notification_channel.created\` (without the link).`,
    body: jsonBody(S('NotificationChannelCreate'), true, { name: 'IT alerts', app: 'slack', url: EXAMPLE_LINK, types: ['loan.overdue', 'license.expiring'] }),
    problems: { ...PLAN, 409: { codes: ['conflict'], text: 'The organisation has 20 channels already.' } },
    success: { 201: okResp(201, 'The channel.', S('NotificationChannel'), { etag: true, location: true }) },
  });
  addOp('/v1/notification-channels/test', 'post', {
    tag, id: 'testNotificationChannelLink', summary: 'Send a test to a link that is not saved', perm: PERM, hasId: false, idem: 'none', conflict: false,
    description: `Posts one test message to the link while the request waits (at most 10 s), to check it before saving. Nothing is stored. ${LINK_PROBLEMS} An app that refuses the message is \`200\` with \`ok: false\`.`,
    body: jsonBody(S('NotificationChannelTest'), true, { app: 'slack', url: EXAMPLE_LINK }),
    problems: PLAN,
    success: { 200: okResp(200, 'What the app answered.', S('NotificationChannelTestResult'), { replay: false }) },
  });
  addOp('/v1/notification-channels/{id}', 'get', {
    tag, id: 'getNotificationChannel', summary: 'Get a Slack or Teams channel', perm: PERM, params: [ID],
    success: { 200: okResp(200, 'The channel.', S('NotificationChannel'), { etag: true, replay: false }) },
  });
  addOp('/v1/notification-channels/{id}', 'patch', {
    tag, id: 'updateNotificationChannel', summary: 'Edit a Slack or Teams channel', perm: PERM, params: [ID], ifMatch: true,
    description: `The name, the alerts or the link (left out = kept). The app cannot be changed. A new link replaces the stored one and resets the channel's health; a paused channel stays paused until it is resumed. ${LINK_PROBLEMS} Audited as \`notification_channel.updated\`.`,
    body: jsonBody(S('NotificationChannelUpdate'), true, { name: 'IT and lab alerts' }),
    problems: PLAN,
    success: { 200: okResp(200, 'The channel.', S('NotificationChannel'), { etag: true }) },
  });
  addOp('/v1/notification-channels/{id}', 'delete', {
    tag, id: 'deleteNotificationChannel', summary: 'Delete a Slack or Teams channel', perm: PERM, params: [ID], ifMatch: true, conflict: false,
    description: 'Deletes the channel, its link and whatever waits to be posted to it. Works on every plan. Audited as `notification_channel.deleted`.',
    success: { 204: okResp(204, 'Deleted.', null, { replay: false }) },
  });
  addOp('/v1/notification-channels/{id}/pause', 'post', {
    tag, id: 'pauseNotificationChannel', summary: 'Pause a Slack or Teams channel', perm: PERM, params: [ID], conflict: false,
    description: 'Stops posting. Pausing a paused channel changes nothing. Works on every plan. Audited as `notification_channel.paused`.',
    success: { 200: okResp(200, 'The channel.', S('NotificationChannel'), { etag: true }) },
  });
  addOp('/v1/notification-channels/{id}/resume', 'post', {
    tag, id: 'resumeNotificationChannel', summary: 'Resume a Slack or Teams channel', perm: PERM, params: [ID], conflict: false,
    description: 'Posts again from now on; the failure count starts over. Audited as `notification_channel.resumed`.',
    problems: PLAN,
    success: { 200: okResp(200, 'The channel.', S('NotificationChannel'), { etag: true }) },
  });
  addOp('/v1/notification-channels/{id}/test', 'post', {
    tag, id: 'testNotificationChannel', summary: 'Send a test to a saved channel', perm: PERM, params: [ID], conflict: false,
    description: 'Posts one test message to the channel while the request waits (at most 10 s), also when it is paused. A failed test does not count toward the automatic pause. Audited as `notification_channel.tested`.',
    problems: PLAN,
    success: { 200: okResp(200, 'What the app answered.', S('NotificationChannelTestResult')) },
  });
}
// [V1.1-CHANNELS] END

// [V1.1-RECEIPT] BEGIN - the receiver's confirmation of a hand-over (V1.1-6, ED-109): the setting "Ask the receiver
// to confirm", asking on check-out / transfer / loans, the answer on the staff member's screen or from the e-mailed
// one-time link, and the Confirmation filter.
{
  const HERE = '/v1/assignments/{id}/receipt';
  const LINK = '/v1/receipt-links';
  const answer = en(['confirmed', 'not_right'], { description: '`confirmed`: the receiver has it and it is right; `not_right`: something is wrong (reported to staff).' });
  const staffName = () => ({ oneOf: [obj({ id: uuid(), name: str({ examples: ['Ana Silva'] }) }, ['id', 'name']), { type: 'null' }] });
  const handedAsset = () => obj({ asset_tag: str(), name: nstr(), model_name: nstr() }, ['asset_tag', 'name', 'model_name']);
  const comment = (o = {}) => str({ maxLength: 500, examples: ['The charger is missing.'], ...o });

  // ---- the setting
  S_.ReceiverConfirmationSetting = obj({
    mode: en(['off', 'categories', 'always'], { description: '`off` (default): ask nobody. `categories`: ask for assets of the listed categories. `always`: ask for every asset.' }),
    category_ids: arr(uuid(), { maxItems: 200, description: 'The categories of `mode: categories` (at least one then). Each must be a live category.' }),
  }, ['mode', 'category_ids'], { description: '"Ask the receiver to confirm". Screens read it to set `acceptance_required`; the API never applies it to a plain check-out.' });
  S_.CustodySettings.properties.receiver_confirmation = S('ReceiverConfirmationSetting');
  S_.CustodySettings.required.push('receiver_confirmation');
  S_.CustodySettingsUpdate.properties.receiver_confirmation = obj({
    mode: S_.ReceiverConfirmationSetting.properties.mode,
    category_ids: arr(uuid(), { maxItems: 200, default: [], description: 'At least one with `mode: categories`; ids of live categories.' }),
  }, ['mode'], { additionalProperties: false, description: 'Kept as stored when the body omits it.' });
  S_.CustodySettingsUpdate.description = 'Replaces the settings; an omitted `default_expected_return_days` or `loan_reminder_days` is reset to its default (`null` / 2), an omitted `receiver_confirmation` is kept.';
  doc.paths['/v1/settings/custody'].get.description = doc.paths['/v1/settings/custody'].get.description.replace(
    'loaner loans).',
    'loaner loans), and `receiver_confirmation` (whom to ask to confirm a hand-over).',
  );
  doc.paths['/v1/settings/custody'].put.description = 'Replaces the settings: an omitted `default_expected_return_days` or `loan_reminder_days` is reset to its default, but the stored `receiver_confirmation` is kept when the body omits it. `mode: categories` needs at least one category, and every id must be a live category (`422` at `/receiver_confirmation/category_ids`). `If-Match` is the ETag of `GET` (the tenant settings version). Audited like the other settings.\n\nRequires permission `catalog:manage`.';

  // ---- asking: check-out, transfer, loans
  const ASK = 'Ask the receiver to confirm (a person only; ignored for a location or an asset). Sends the e-mail link when the person has an address.';
  S_.CheckoutRequest.allOf[1].properties.acceptance_required = bool({ default: false, description: ASK });
  S_.TransferRequest.allOf[1].properties.acceptance_required = bool({ default: false, description: ASK });
  const FROM_SETTING = bool({ default: false, description: 'When true, each device asks the borrower to confirm as the organisation\'s `receiver_confirmation` setting says for its category (and sends the e-mail link when the borrower has an address). Absent or false: nobody is asked.' });
  S_.LoanerCheckoutRequest.properties.acceptance_from_setting = FROM_SETTING;
  S_.QuickLoanRequest.properties.acceptance_from_setting = FROM_SETTING;
  doc.paths['/v1/assets/{id}/undo-custody'].post.description = doc.paths['/v1/assets/{id}/undo-custody'].post.description.replace(
    'Guards:',
    'A re-opened assignment keeps the receiver\'s answer (V1.1-6); the e-mailed link of the old one stays dead, and an undo sends no mail. The receipt events of the history do not stand in the way of an undo.\n\nGuards:',
  );

  // ---- what the registry and the assignments show
  S_.Assignment.properties.acceptance_state.description = 'The receiver\'s confirmation: `not_required` (not asked), `pending` (waiting), `accepted`, `declined` (reported as not right).';
  S_.Assignment.properties.acceptance_link_sent_at = ndt({ description: 'When the link to confirm was last e-mailed to the receiver; `null` when none was sent.' });
  S_.AssignmentSummary.properties.acceptance_state = en(['not_required', 'pending', 'accepted', 'declined'], { description: 'The receiver\'s confirmation of the open custody (see `Assignment.acceptance_state`).' });
  S_.AssignmentSummary.required.push('acceptance_state');
  const CONFIRMATION = 'By the receiver\'s confirmation of the open custody: `waiting` = not answered yet, `reported` = reported as not right and not marked as sorted; both = either.';
  const list = doc.paths['/v1/assets'].get.parameters;
  list.splice(list.findIndex((p) => p.name === 'in_loaner_pool') + 1, 0, arrQ('confirmation', en(['waiting', 'reported']), CONFIRMATION));
  S_.LabelAssetFilter.properties.confirmation = arr(en(['waiting', 'reported']), { description: CONFIRMATION });

  // ---- the hand-over's confirmation, for staff
  S_.ReceiptConfirmation = obj({
    assignment_id: uuid(),
    asset_id: uuid(),
    asset: handedAsset(),
    person_id: nuuid(),
    person_name: nstr(),
    checked_out_at: dt(),
    checked_out_by: staffName(),
    state: en(['pending', 'accepted', 'declined']),
    answered_at: ndt(),
    via: { type: ['string', 'null'], enum: ['email', 'on_the_spot', null], description: 'From the e-mailed link, or on the staff member\'s screen.' },
    device: { type: ['string', 'null'], enum: ['web', 'phone', null], description: 'The screen of an on-the-spot answer.' },
    typed_name: nstr({ description: 'The name the receiver typed on the staff member\'s screen.' }),
    staff_user: staffName(),
    comment: nstr({ description: 'The receiver\'s words with "not right".' }),
    sorted_at: ndt(),
    sorted_by: staffName(),
    link_sent_at: ndt(),
    can_send_link: bool({ description: 'The hand-over still waits for an answer and the receiver has an e-mail address.' }),
  }, ['assignment_id', 'asset_id', 'asset', 'person_id', 'person_name', 'checked_out_at', 'checked_out_by', 'state', 'answered_at', 'via', 'device', 'typed_name', 'staff_user', 'comment', 'sorted_at', 'sorted_by', 'link_sent_at', 'can_send_link'], { description: 'The receiver\'s confirmation of one hand-over.' });
  S_.ReceiptOnTheSpotRequest = obj({
    answer,
    typed_name: str({ minLength: 1, maxLength: 200, examples: ['Maria Lopez'], description: 'The receiver\'s name as they typed it (no control characters).' }),
    comment: comment({ description: 'What is wrong; kept with `not_right` only.' }),
    device: en(['web', 'phone'], { description: 'The screen the receiver answers on.' }),
  }, ['answer', 'typed_name', 'device'], { additionalProperties: false });

  addOp(HERE, 'get', {
    tag: 'Custody', id: 'getReceiptConfirmation', summary: 'Get the receiver\'s confirmation of a hand-over', perm: 'asset:read', params: [ID],
    description: 'The confirmation of the hand-over (assignment) `id`: waiting, confirmed or reported, how and when, and whether the report was sorted. A hand-over that has ended or was sorted stays readable.',
    problems: { 404: { codes: ['not-found'], text: 'No such hand-over of an asset inside your scope.' }, 409: { codes: ['conflict'], text: 'Confirmation was not asked for this hand-over.' } },
    success: { 200: okResp(200, 'The confirmation.', S('ReceiptConfirmation'), { replay: false }) },
  });
  const CLOSED = { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The hand-over has ended, confirmation was not asked, or the report was already marked as sorted; or a request with the same Idempotency-Key is still running.' };
  addOp(`${HERE}/confirm-here`, 'post', {
    tag: 'Custody', id: 'answerReceiptOnTheSpot', summary: 'The receiver answers on the staff member\'s screen', perm: 'asset:checkout', params: [ID], idem: 'required',
    description: 'The receiver confirms the hand-over, or says it is not right, on the screen of the signed-in staff member, typing their name. Writes history, audit and outbox; the asset (and its `ETag`) does not change. The unused e-mailed link stops working.',
    body: jsonBody(S('ReceiptOnTheSpotRequest'), true, { answer: 'confirmed', typed_name: 'Maria Lopez', device: 'phone' }),
    problems: { 409: { ...CLOSED, text: `${CLOSED.text} Also: the hand-over is already answered.` } },
    success: { 200: okResp(200, 'The answered confirmation.', S('ReceiptConfirmation')) },
  });
  addOp(`${HERE}/send-link`, 'post', {
    tag: 'Custody', id: 'sendReceiptLink', summary: 'Send the link to confirm again', perm: 'asset:checkout', params: [ID], idem: 'required',
    description: 'E-mails the receiver a new one-time link; the older unused one stops working. At most 3 per address in a throttle window.',
    problems: {
      409: { codes: ['conflict', 'idempotency-key-in-flight'], text: 'The hand-over takes no answer any more (ended, not asked, answered or sorted), the receiver has no e-mail address, or a request with the same Idempotency-Key is still running.' },
      429: { codes: ['too-many-requests'], text: 'The link was sent to this address too often, or the general rate limit. See `Retry-After`.' },
    },
    success: { 200: okResp(200, 'The confirmation, with the new `link_sent_at`.', S('ReceiptConfirmation')) },
  });
  addOp(`${HERE}/sorted`, 'post', {
    tag: 'Custody', id: 'markReceiptSorted', summary: 'Mark a reported hand-over as sorted', perm: 'asset:checkout', params: [ID], idem: 'required',
    description: 'For a hand-over reported as not right, once staff dealt with it: it leaves the `reported` filter. The report itself stays.',
    problems: { 409: { ...CLOSED, text: `${CLOSED.text} Also: the hand-over was not reported as not right.` } },
    success: { 200: okResp(200, 'The sorted confirmation.', S('ReceiptConfirmation')) },
  });

  // ---- the e-mailed link (public: the receiver has no login)
  const token = str({ minLength: 16, maxLength: 256, description: 'The token of the link in the mail.' });
  S_.ReceiptLink = obj({
    organisation_name: str(),
    language: str({ examples: ['en'] }),
    locale: str(),
    time_zone: str(),
    asset: handedAsset(),
    handed_over_by: nstr({ description: 'Name of the staff member; `null` when unknown.' }),
    handed_over_at: dt(),
    expires_at: dt({ description: 'The link works until then (14 days after it was sent).' }),
  }, ['organisation_name', 'language', 'locale', 'time_zone', 'asset', 'handed_over_by', 'handed_over_at', 'expires_at'], { description: 'What the receiver sees on the page of the link: the organisation, the asset, who handed it over and when. No name or address of the receiver.' });
  S_.ReceiptLinkAnswerRequest = obj({
    token,
    answer,
    comment: comment({ description: 'What is wrong; kept with `not_right` only.' }),
  }, ['token', 'answer'], { additionalProperties: false });
  S_.ReceiptLinkAnswerResult = obj({ answer, answered_at: dt() }, ['answer', 'answered_at']);

  const DEAD = {
    404: { codes: ['token-invalid'], text: 'Unknown link, or a newer one replaced it.' },
    410: { codes: ['receipt-link-closed'], text: 'The link no longer works: `reason` is `expired` (after 14 days), `used`, `ended` or `answered`; `ask` names whom to ask.' },
    429: { codes: ['too-many-requests'], text: 'Too many unknown links from this address, or the general rate limit. See `Retry-After`.' },
  };
  addOp(`${LINK}/{token}`, 'get', {
    tag: 'Custody', id: 'getReceiptLink', summary: 'The page of an e-mailed link to confirm', anon: true, noAuthError: true, hasId: false,
    description: 'Public. What the receiver sees when they open the link: the organisation, the asset, who handed it over and when. Opening the link changes nothing (mail scanners open links): only `POST /v1/receipt-links/answer` answers. The link works for 14 days.',
    params: [{ name: 'token', in: 'path', required: true, schema: token }],
    problems: { 400: { codes: ['bad-request'], text: 'The token is too short or too long to be one.' }, ...DEAD },
    success: { 200: okResp(200, 'The hand-over to confirm.', S('ReceiptLink'), { replay: false }) },
  });
  addOp(`${LINK}/answer`, 'post', {
    tag: 'Custody', id: 'answerReceiptLink', summary: 'Answer from an e-mailed link', anon: true, noAuthError: true, mutate: true, idem: 'none', conflict: false, hasId: false,
    description: 'Public: the receiver confirms, or says it is not right. A link answers once; sending the same answer again returns the stored one and writes nothing. It works for 14 days.',
    body: jsonBody(S('ReceiptLinkAnswerRequest'), true, { token: 'tok_from_the_email_link_example_only', answer: 'confirmed' }),
    problems: { 400: { codes: ['bad-request'], text: 'Malformed body.' }, 422: { codes: ['validation'], text: 'No token or answer, or a comment longer than 500 characters.' }, ...DEAD },
    success: { 200: okResp(200, 'The answer as stored.', S('ReceiptLinkAnswerResult'), { replay: false }) },
  });
}
// [V1.1-RECEIPT] END

// [ED-110] BEGIN - the operator console's "Reset demo data" of the sales demo organisation: two operations and which
// demo organisation a row of the list is. Additive only.
{
  const OPERATOR = { security: [{ operatorSession: [] }], 'x-operator': true };
  const OP_401 = { codes: ['unauthorized', 'session-expired'], text: 'No operator session, or it expired or was revoked.' };
  const OP_403 = { codes: ['forbidden', 'csrf-invalid'], text: 'A mutation without the operator session\'s `X-CSRF-Token`.' };
  const OP_404 = { codes: ['not-found'], text: 'Unknown organisation, or the operator console is not enabled on this server.' };

  const count = (description) => int({ minimum: 0, description });
  S_.OperatorDemoWritten = obj({
    records: count('All of the below together.'),
    assets: count('Assets.'),
    people: count('People.'),
    locations: count('Locations.'),
    loans: count('Hand-overs and loans.'),
    licences: count('Software licences.'),
  }, ['records', 'assets', 'people', 'locations', 'loans', 'licences'], { description: 'How many records a reset wrote.' });
  S_.OperatorDemoReset = obj({
    state: en(['none', 'running', 'succeeded', 'failed'], { description: '`none`: no reset was ever asked for.' }),
    requested_at: ndt({ description: 'When the newest reset was asked for.' }),
    finished_at: ndt({ description: 'When it ended; `null` while it runs, and when it never reported back.' }),
    written: { oneOf: [S('OperatorDemoWritten'), { type: 'null' }], description: '`null` unless the reset succeeded.' },
    reason: nstr({ description: 'Why the reset failed, in a sentence; `null` otherwise.' }),
  }, ['state', 'requested_at', 'finished_at', 'written', 'reason'], { description: 'The newest demo data reset of an organisation.' });

  addOp('/v1/operator/organisations/{id}/demo-reset', 'post', {
    tag: 'Operator', id: 'requestOperatorDemoReset', summary: 'Reset the demo data of the sales demo organisation', params: [ID], idem: 'none', extensions: OPERATOR,
    description: '[ED-110] Puts the sales demo organisation (`demo: sales_demo`) back to its demo data. The reset runs in the scheduler: the answer says `running`, and `GET` on the same path says how it ended. Only that organisation can be reset, one reset at a time. Written to the operator audit log.',
    problems: { 401: OP_401, 403: OP_403, 404: OP_404, 409: { codes: ['conflict'], text: 'Not the sales demo organisation, a reset of it is already running, or an earlier one is still waiting to start.' }, 503: { codes: ['unavailable'], text: 'The reset could not be queued; nothing was changed. Try again.' } },
    success: { 202: okResp(202, 'The reset is queued.', S('OperatorDemoReset'), { replay: false }) },
  });
  addOp('/v1/operator/organisations/{id}/demo-reset', 'get', {
    tag: 'Operator', id: 'getOperatorDemoReset', summary: 'The newest demo data reset of an organisation', params: [ID], extensions: OPERATOR,
    description: '[ED-110] Whether a reset is running, and how the newest one ended: how many records the scheduler wrote, or why it failed. A reset that has not reported back after 15 minutes counts as failed.',
    problems: { 401: OP_401, 404: OP_404 },
    success: { 200: okResp(200, 'The newest reset.', S('OperatorDemoReset'), { replay: false }) },
  });

  S_.OperatorOrganisation.properties.demo = { type: ['string', 'null'], enum: ['sales_demo', 'app_review', null], readOnly: true, description: '[ED-110] `sales_demo`: the organisation shown to prospective customers (its demo data can be reset here); `app_review`: the one the app stores\' reviewers use; `null`: an ordinary organisation.' };
  S_.OperatorOrganisation.required.push('demo');
  S_.OperatorAuditEvent.properties.action.enum.push('operator.organisation.demo_reset_requested', 'operator.organisation.demo_reset');
  // What the demo organisation refuses: the sentence each `403` carries.
  const refuses = (sentence, paths) => {
    for (const [path, method] of paths) {
      const operation = doc.paths[path][method];
      // an operation with the shared 403 gets its own copy of it
      if (operation.responses['403'].$ref) operation.responses['403'] = structuredClone(doc.components.responses.Forbidden);
      const response = operation.responses['403'];
      response.description = response.description.replace(' Codes: ', ` In the demo organisation: "${sentence}" Codes: `);
    }
  };
  refuses('This is the demo organisation; payments are switched off.', ['checkout', 'checkout/confirm', 'subscription/cancel', 'subscription/approve-renewal'].map((p) => [`/v1/plan/${p}`, 'post']));
  refuses('Your account cannot be deleted in the demo organisation: a reset could not bring it back.', [['/v1/auth/me/deletion', 'post']]);
  refuses('The demo organisation\'s account cannot create or join another organisation: a reset could not undo it.', [['/v1/auth/new-organisation', 'get'], ['/v1/auth/new-organisation', 'post'], ['/v1/auth/new-organisation/join', 'post']]);
  refuses('The demo organisation\'s own login cannot be changed or deleted by someone else: a reset could not undo it.', [
    ['/v1/users/{id}', 'patch'], ['/v1/users/{id}', 'delete'], ['/v1/users/{id}/deletion', 'post'], ['/v1/users/{id}/mfa', 'delete'],
    ['/v1/users/{id}/role-assignments', 'post'], ['/v1/users/{id}/role-assignments/{assignment_id}', 'delete'],
  ]);
}
// [ED-110] END

// [M5-API-DOCS] BEGIN OpenAPI polish (M5-API-04, ED-76): an example request and response for every operation, a curl
// sample (`x-codeSamples`), the fix for every problem code, and the developer-docs sections of `info.description`.
// Everything here is DERIVED from the operations above, so a new operation gets its examples without an edit:
//   - `exampleOf()` builds a value from a schema: the schema's own `example`/`examples`/`default`, else a realistic
//     value by property name (`HINTS`), by the named schema it sits in (`NAMES`), by format and pattern;
//   - `EXAMPLE_OVERRIDES` (keyed by operationId) replaces a generated request or response where a hand-written one
//     reads better; examples already written next to an operation are kept;
//   - every example is checked against its schema by apps/api/src/openapi/examples.test.ts.
// Values are made up (example.org addresses, ids of the form 0193..., no real keys or secrets).
{
  // -- contract corrections found by the conformance suite (M5-API-05): the contract now says what the API does.
  {
    // The per-row results of an import page by up to 500 rows (100 by default), not by the shared 1-200.
    const rows = doc.paths['/v1/imports/{id}/rows'].get;
    rows.parameters = rows.parameters.map((p) => (p.$ref === '#/components/parameters/Limit' ? { name: 'limit', in: 'query', description: 'Page size (rows of the file).', schema: int({ minimum: 1, maximum: 500, default: 100 }) } : p));
  }

  const hash = (s) => createHash('sha256').update(s).digest('hex');
  /** A stable, made-up UUIDv7-shaped id for a name (`category_id` always gets the same one). */
  const exampleId = (name) => { const h = hash(`id:${name}`); return `0193c1a0-${h.slice(0, 4)}-7${h.slice(4, 7)}-8${h.slice(7, 10)}-${h.slice(10, 22)}`; };
  const AT = '2026-12-08T09:30:00Z';
  const DAY = '2026-12-08';
  /** Realistic values by property name (strings unless the schema says otherwise). */
  const HINTS = {
    email: 'maria.lopez@example.org', person_email: 'maria.lopez@example.org', owner_email: 'it-admin@oakvalley.example.org', contact_email: 'it-admin@oakvalley.example.org', operator_email: 'ops@example.com', support_email: 'support@oakvalley.example.org',
    display_name: 'Maria Lopez', first_name: 'Maria', last_name: 'Lopez', person_name: 'Maria Lopez', holder_name: 'Maria Lopez', owner_name: 'Ana Silva', manager_name: 'Ana Silva', contact_name: 'Ana Silva', actor_name: 'Ana Silva', requested_by_name: 'Ana Silva', started_by_name: 'Ana Silva', counted_by_name: 'Ana Silva', completed_by_name: 'Ana Silva', flagged_by_name: 'Ana Silva', target_name: 'Maria Lopez', entity_name: 'LAP-00042', licensed_to: 'Oak Valley School',
    asset_tag: 'LAP-00042', serial: '5CG2481XYZ', model_number: '7440', order_number: 'PO-2026-118', employee_ref: 'E-10442', external_id: '1042', external_source: 'snipeit', ticket_ref: 'HD-2291', person_ref: 'E-10442', actor_ref: 'Ana Silva', ref: 'PO-2026-118',
    notes: 'Bought with the 2026 laptop refresh.', note: 'Loan for the exam week.', description: 'Laptops for the science department.', reason: 'Screen cracked.', message: 'Delivered.', help_text: 'Gold, silver or bronze, as on the purchase order.', checkin_note: 'Returned with charger.', force_note: 'Found in room 12 during the stocktake.', resolution_notes: 'Replaced the screen.', issue: 'Screen cracked', unassign_note: 'Left the school.',
    phone: '+31 20 123 4567', support_phone: '+31 20 123 4567', job_title: 'Science teacher', title: 'Axemtra',
    url: 'https://hooks.example.com/asset-tracker', base_url: 'https://snipeit.example.org', support_url: 'https://help.oakvalley.example.org', logo_url: 'https://files.example.org/logo.png', thumbnail_url: 'https://files.example.org/thumb.png', download_url: 'https://files.example.org/download/abc', redirect_uri: 'assettracker://auth/callback', provisioning_uri: 'otpauth://totp/Axemtra:maria.lopez%40example.org?secret=EXAMPLEONLY&issuer=Axemtra', href_hint: '/assets/view?id=0193c1a0-0000-7000-8000-000000000000',
    currency: 'EUR', base_currency: 'EUR', default_currency: 'EUR', currency_hint: 'EUR', country: 'NL', city: 'Utrecht', line1: 'Stationsplein 1', line2: 'Building B', postal_code: '3511 ED', region: 'Utrecht',
    slug: 'oak-valley', tenant_slug: 'oak-valley', tenant_name: 'Oak Valley School', organisation_name: 'Oak Valley School', key: 'warranty_tier', label: 'Warranty tier', q: 'latitude', prefix: 'LAP-', tag_prefix: 'LAP-', code: 'R12', label_code: 'R12',
    password: 'correct horse battery staple', totp_code: '123456', token: 'tok_from_the_email_link_example_only', secret: 'shown-once-example-only', csrf_token: 'csrf_example_only_9f2c4e', challenge_id: 'mfa_ch_example_only', key_prefix: 'Ab3dE5fG7hJ9', access_token: 'at_access_example_only', refresh_token: 'at_refresh_example_only', client_id: 'assettracker-mobile', code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    request_id: '01JEX4MPLE0REQUEST0000001', next_cursor: 'eyJrIjpbIjIwMjYtMTItMDgiXX0', cursor: 'eyJrIjpbIjIwMjYtMTItMDgiXX0', time_zone: 'Europe/Amsterdam', timezone: 'Europe/Amsterdam', locale: 'en-GB', date_format: 'YYYY-MM-DD', number_format: '1,234.56', delimiter: ',', encoding: 'utf-8',
    content_type: 'application/pdf', filename: 'invoice-2026-118.pdf', sha256: 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9', user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', ip: '203.0.113.24', device_name: 'Ana\'s iPhone', device_platform: 'ios', platform: 'ios', path: '/v1/assets',
    version: '0.5.5', server_version: '0.5.5', min_app_version: '0.4.0', latest_app_version: '0.5.5', commit: '3f2c1ab', role: 'api', api_version: 'v1', cell: 'eu-1', plan: 'pro',
    product: 'Microsoft 365 A3', vendor_name: 'CDW', pool_name: 'Library Chromebooks', category_name: 'Laptops', location_name: 'Room 12', expected_location_name: 'Room 12', scanned_location_name: 'Room 12', asset_name: 'Latitude 7440', asset_status_name: 'Ready to deploy', accessory_name: 'USB-C charger 65 W', consumable_name: 'Toner HP 59A', license_name: 'Microsoft 365 A3', saved_view_name: 'Laptops due for refresh', role_name: 'Asset manager', name_hint: 'Laptops',
    scope: 'asset:read', permission: 'asset:read',
    event_type: 'asset.checked_out', action: 'asset.checked_out', entity_type: 'asset', type: 'asset', field: 'asset_tag', column: 'Serial number', pointer: '/asset_tag', header: 'Serial number', header_line: 'Asset tag,Name,Serial', preset_key: 'assets', template_key: 'avery-l7651', error: 'The endpoint answered 500.', detail: 'Validation failed.', suggestion: 'LAP-00043', color: '#0F766E', accent_color: '#0F766E',
  };
  /** The `name` of the object a named schema describes. */
  const NAMES = [
    [/^Asset/, 'Latitude 7440 (room 12)'], [/^Category/, 'Laptops'], [/^Manufacturer/, 'Dell'], [/^Model/, 'Latitude 7440'], [/^Location/, 'Room 12'], [/^Department/, 'Science'], [/^Vendor/, 'CDW'], [/^StatusLabel/, 'Ready to deploy'], [/^Company/, 'Oak Valley School'], [/^Role/, 'Asset manager'], [/^ApiKey/, 'Helpdesk sync'], [/^LoanerPool/, 'Library Chromebooks'], [/^Accessor/, 'USB-C charger 65 W'], [/^Consumable/, 'Toner HP 59A'], [/^Licen/, 'Microsoft 365 A3'], [/^CustomField/, 'Warranty tier'], [/^(SavedView|View)/, 'Laptops due for refresh'], [/^Stocktake/, 'Room 12, December count'], [/^Webhook/, 'Helpdesk sync'], [/^Import/, 'Chromebook export'], [/^(User|Person|Me)/, 'Maria Lopez'], [/^Label/, 'Avery L7651'], [/^Integration/, 'Snipe-IT (old system)'], [/^Report/, 'Inventory'], [/^Notification/, 'Overdue loans'], [/^(Tenant|Organisation|Operator)/, 'Oak Valley School'],
  ];
  /** Values that satisfy the patterns the contract uses; the first that matches (and fits the length) is taken. */
  const PATTERN_VALUES = ['EUR', '0.5.5', 'LAP-00042', 'LAP-', 'oak-valley', 'warranty_tier', '#0F766E', 'asset.checked_out', '123456', '123 456', 'NL', 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9', 'whsec_EXAMPLEonlyEXAMPLEonlyEXAMPLEonlyEXAMPLEonl', 'EXAMPLEonlyEXAMPLEonlyEXAMPLEonlyEXAMPLEonl', 'order-2026-118', 'R12'];
  const NULL_IN_ANSWERS = /^(archived_at|revoked_at|cancelled_at|cancelled_by|dismissed_at|paused_at|paused_reason|failing_since|data_purged_at|replay_of|undone|error|resolution_error|disposal|previous_secret_expires_at|read_at|deleted_at|unassigned_at|unassigned_by|checked_in_at|checked_in_by|returned_at|completed_at|completed_by|finished_at|resolved_at|failed_phase|last_test_detail|duplicate_of)$/;
  const nameFor = (ctx) => NAMES.find(([re]) => re.test(ctx ?? ''))?.[1] ?? 'Example';

  function intFor(prop, s) {
    const lo = s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : undefined);
    const hi = s.maximum;
    let v = prop === 'seats_used' ? 40 : prop === 'seats_available' ? 20 : /amount_minor|cost|value/.test(prop) ? 129900 : /seats/.test(prop) ? 60 : /percent/.test(prop) ? 25 : /latency/.test(prop) ? 182 : /status$/.test(prop) ? 200 : /bytes/.test(prop) ? 1048576 : /days?$|days_/.test(prop) ? 14 : /months/.test(prop) ? 36 : /year/.test(prop) ? 2026 : /_mm$/.test(prop) ? 10 : /^(n|index|row_no|line_no|position)$/.test(prop) ? 1 : /version/.test(prop) ? 3 : /count|total|qty|quantity|seats|number|max|min|limit|size/.test(prop) ? 3 : 1;
    if (lo !== undefined && v < lo) v = lo;
    if (hi !== undefined && v > hi) v = hi;
    return v;
  }
  function stringFor(prop, s, ctx) {
    const fits = (v) => typeof v === 'string' && (s.minLength === undefined || v.length >= s.minLength) && (s.maxLength === undefined || v.length <= s.maxLength) && (!s.pattern || new RegExp(s.pattern, 'u').test(v));
    if (s.format === 'uuid') return exampleId(prop || ctx || 'id');
    if (s.format === 'date-time') return AT;
    if (s.format === 'date') return /expir|due|warranty_end|return|end|eol/.test(prop) ? '2027-06-30' : DAY;
    if (s.format === 'email') return HINTS[prop] && HINTS[prop].includes('@') ? HINTS[prop] : 'maria.lopez@example.org';
    if (s.format === 'uri' || s.format === 'uri-reference') return HINTS[prop] ?? (s.format === 'uri' ? 'https://files.example.org/example' : '/v1/assets/0193c1a0-0000-7000-8000-000000000000');
    const candidates = [HINTS[prop], prop === 'name' ? nameFor(ctx) : undefined, ...(s.pattern ? PATTERN_VALUES : []), prop ? `${nameFor(ctx)} ${prop.replace(/_/g, ' ')}` : nameFor(ctx)];
    const hit = candidates.find(fits);
    if (hit !== undefined) return hit;
    const base = candidates.find((c) => typeof c === 'string') ?? 'example';
    return s.maxLength ? base.slice(0, s.maxLength) : base.padEnd(s.minLength ?? 0, 'x');
  }

  /** An example value for `schema`. `mode`: 'response' (every property) or 'request' (required ones, writable only). */
  function exampleOf(schema, { mode = 'response', prop = '', ctx = '', depth = 0, seen = [] } = {}) {
    if (!schema || depth > 24) return undefined;
    if (schema.$ref) {
      const name = schema.$ref.split('/').pop();
      if (seen.includes(name)) return undefined;
      const target = C.schemas[name] ?? C.responses[name];
      return exampleOf(target, { mode, prop, ctx: name, depth: depth + 1, seen: [...seen, name] });
    }
    if (schema.example !== undefined) return schema.example;
    // Answers: the "not yet / never" timestamps and markers of a live record are null, as they usually are.
    const allowsNull = (x) => (Array.isArray(x.type) && x.type.includes('null')) || (x.oneOf ?? []).some((o) => o.type === 'null');
    if (mode === 'response' && NULL_IN_ANSWERS.test(prop) && allowsNull(schema)) return null;
    if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
    if (schema.const !== undefined) return schema.const;
    if (schema.enum) return schema.enum.find((v) => v !== null);
    if (schema.default !== undefined && mode === 'response' && typeof schema.default !== 'object') return schema.default;
    const next = (s, p) => exampleOf(s, { mode, prop: p, ctx, depth: depth + 1, seen });
    if (schema.allOf) {
      const parts = schema.allOf.map((s) => next(s, prop));
      if (parts.every((p) => p && typeof p === 'object' && !Array.isArray(p))) return Object.assign({}, ...parts);
      return parts.find((p) => p !== undefined);
    }
    const options = schema.oneOf ?? schema.anyOf;
    if (options && !schema.properties) {
      const pick = options.find((o) => o.type !== 'null') ?? options[0];
      return next(pick, prop);
    }
    const types = Array.isArray(schema.type) ? schema.type.filter((t) => t !== 'null') : [schema.type];
    const type = types[0] ?? (schema.properties ? 'object' : schema.items ? 'array' : undefined);
    if (type === 'string') return stringFor(prop, schema, ctx);
    if (type === 'integer') return intFor(prop, schema);
    if (type === 'number') { const v = /latitude/.test(prop) ? 52.0907 : /longitude/.test(prop) ? 5.1214 : 1.5; return Math.min(Math.max(v, schema.minimum ?? -Infinity), schema.maximum ?? Infinity); }
    if (type === 'boolean') return schema.default ?? !/^(is_)?(archived|deleted|revoked|expired|disabled|locked|over_assigned|truncated|has_more|replayed|dry_run|force)/.test(prop);
    if (type === 'array') {
      if (!schema.items) return [];
      const n = Math.max(1, schema.minItems ?? 0);
      const items = [];
      const enumItems = schema.items.enum ?? (schema.items.$ref ? C.schemas[schema.items.$ref.split('/').pop()]?.enum : undefined);
      for (let i = 0; i < n; i++) items.push(enumItems && schema.uniqueItems ? enumItems[i % enumItems.length] : next(schema.items, prop.replace(/s$/, '')));
      return schema.maxItems === 0 ? [] : items.filter((v) => v !== undefined);
    }
    if (type === 'object' || schema.properties) {
      const props = schema.properties ?? {};
      if (!Object.keys(props).length) {
        if (prop === 'custom_data' || prop === 'custom_fields') return { warranty_tier: 'gold' };
        if (schema.additionalProperties && typeof schema.additionalProperties === 'object') return { [prop === 'usage' ? 'assets' : 'example']: next(schema.additionalProperties, prop) };
        return {};
      }
      // `oneOf` of `required` lists (exactly one target): take the first branch, leave out the other branches' members.
      const branch = (schema.oneOf ?? []).filter((b) => Array.isArray(b.required));
      const branchRequired = branch[0]?.required ?? [];
      const excluded = new Set(branch.slice(1).flatMap((b) => b.required).filter((k) => !branchRequired.includes(k)));
      const required = new Set([...(schema.required ?? []), ...branchRequired]);
      let keys = Object.keys(props).filter((k) => !excluded.has(k));
      if (mode === 'request') {
        keys = keys.filter((k) => !props[k].readOnly);
        const chosen = keys.filter((k) => required.has(k));
        // An update with nothing required still needs something to change: the first one or two fields.
        if (!chosen.length) chosen.push(...keys.filter((k) => !/_id$/.test(k)).slice(0, 2));
        if (!chosen.length) chosen.push(...keys.slice(0, 1));
        keys = keys.filter((k) => chosen.includes(k));
      }
      const out = {};
      for (const k of keys) {
        const v = next(props[k], k);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    return undefined;
  }

  // Hand-written examples where the generated one would read poorly. Keyed by operationId; `request` is the JSON body,
  // `response` the body of the first 2xx answer.
  const ID = exampleId;
  const asset = exampleOf(S('Asset'));
  Object.assign(asset, { id: ID('asset_id'), asset_tag: 'LAP-00042', name: 'Latitude 7440 (room 12)', serial: '5CG2481XYZ', category_id: ID('category_id'), model_id: ID('model_id'), status_id: ID('status_id'), location_id: ID('location_id') });
  const EXAMPLE_OVERRIDES = {
    createAsset: { request: { asset_tag: 'LAP-00042', name: 'Latitude 7440 (room 12)', serial: '5CG2481XYZ', category_id: ID('category_id'), model_id: ID('model_id'), location_id: ID('location_id'), purchase_date: '2026-09-01', purchase_cost: { amount_minor: 129900, currency: 'EUR' }, warranty_end: '2029-08-31' }, response: asset },
    getAsset: { response: asset },
    updateAsset: { request: { name: 'Latitude 7440 (library)', location_id: ID('location_id') }, response: asset },
    createCategory: { request: { name: 'Laptops', kind: 'asset', tag_prefix: 'LAP-' } },
    createManufacturer: { request: { name: 'Dell' } },
    createModel: { request: { name: 'Latitude 7440', model_number: '7440', category_id: ID('category_id'), manufacturer_id: ID('manufacturer_id') } },
    createLocation: { request: { name: 'Room 12', kind: 'room', parent_id: ID('parent_id') } },
    createPerson: { request: { display_name: 'Maria Lopez', email: 'maria.lopez@example.org', kind: 'employee', employee_ref: 'E-10442' } },
    checkinAsset: { request: { checkin_location_id: ID('location_id'), condition: 'good', note: 'Returned with charger.' } },
    transferAsset: { request: { person_id: ID('person_id'), note: 'Moved to the new science teacher.' } },
    createWebhookEndpoint: { request: { url: 'https://hooks.example.com/asset-tracker', description: 'Helpdesk sync', events: ['asset.checked_out', 'asset.checked_in'] } },
    bulkUpdateAssets: { request: { ids: [ID('asset_id'), ID('asset_id_2')], changes: { status_id: ID('status_id') } } },
    createImportTemplate: { request: { name: 'Chromebook export', entity_type: 'asset', columns: [{ header: 'Serial Number', target: 'serial' }, { header: 'Asset Tag', target: 'asset_tag' }] } },
    updateImport: { request: { options: { match_on: 'auto', on_match: 'skip' } } },
    createStocktake: { request: { name: 'Room 12, December count', location_id: ID('location_id'), include_sublocations: true } },
    updateCustomFieldDef: { request: { label: 'Warranty tier', help_text: 'Gold, silver or bronze, as on the purchase order.' } },
    updateIntegrationConnection: { request: { label: 'Snipe-IT (old system)', rate_per_minute: 120 } },
    createRepair: { request: { asset_id: ID('asset_id'), title: 'Screen cracked' } },
  };

  // -- request and response examples, curl samples
  const isJson = (ct) => /json/.test(ct);
  const firstOk = (op) => Object.keys(op.responses).filter((s) => /^2/.test(s)).sort()[0];
  const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const resolveParam = (p) => (p.$ref ? C.parameters[p.$ref.split('/').pop()] : p);
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(item)) {
      const over = EXAMPLE_OVERRIDES[op.operationId] ?? {};
      let body;
      for (const [ct, media] of Object.entries(op.requestBody?.content ?? {})) {
        if (!isJson(ct)) continue;
        if (media.example === undefined && media.examples === undefined) media.example = over.request ?? exampleOf(media.schema, { mode: 'request' });
        body = media.example ?? Object.values(media.examples ?? {})[0]?.value;
      }
      for (const [status, res] of Object.entries(op.responses)) {
        if (!/^2/.test(status) || res.$ref) continue;
        for (const [ct, media] of Object.entries(res.content ?? {})) {
          if (media.example !== undefined || media.examples !== undefined) continue;
          if (isJson(ct)) media.example = status === firstOk(op) && over.response ? over.response : exampleOf(media.schema);
          else if (ct === 'text/csv') media.example = 'asset_tag,name,serial\nLAP-00042,Latitude 7440 (room 12),5CG2481XYZ\n';
        }
      }
      // curl: the credential the operation takes, the headers it needs, the example body.
      const params = (op.parameters ?? []).map(resolveParam);
      let url = path.replace(/\{([^}]+)\}/g, (_, n) => {
        const p = params.find((x) => x.in === 'path' && x.name === n);
        return p?.schema?.format === 'uuid' ? ID(n === 'id' ? `${op.tags[0]}_id` : n) : String(exampleOf(p?.schema ?? { type: 'string' }, { prop: n }));
      });
      if (params.some((p) => p.name === 'limit' && p.in === 'query')) url += '?limit=50';
      const lines = [`curl -X ${method.toUpperCase()} "$AT_BASE_URL${url}"`];
      const mutating = method !== 'get';
      if (op['x-operator']) lines.push('  -b "__Host-at_operator=$AT_OPERATOR_SESSION"', ...(mutating ? ['  -H "X-CSRF-Token: $AT_CSRF_TOKEN"'] : []));
      else if (op['x-self-service']) lines.push('  -b "__Host-at_session=$AT_SESSION"', ...(mutating ? ['  -H "X-CSRF-Token: $AT_CSRF_TOKEN"'] : []));
      else if (!(Array.isArray(op.security) && op.security.length === 0)) lines.push('  -H "Authorization: Bearer $AT_API_KEY"');
      if (params.some((p) => p.in === 'header' && p.name === 'Idempotency-Key' && p.required)) lines.push('  -H "Idempotency-Key: $(uuidgen)"');
      if (params.some((p) => p.in === 'header' && p.name === 'If-Match' && p.required)) lines.push('  -H \'If-Match: W/"7"\'');
      if (body !== undefined) lines.push('  -H "Content-Type: application/json"', `  -d ${shellQuote(JSON.stringify(body))}`);
      op['x-codeSamples'] = [{ lang: 'Shell', label: 'curl', source: lines.join(' \\\n') }];
    }
  }
  // Shared problem responses without an example get one built from their first code.
  for (const res of Object.values(C.responses)) {
    const media = res.content?.['application/problem+json'];
    const code = res['x-problem-codes']?.[0];
    if (media && media.example === undefined && code) {
      const [[status]] = [PROBLEM_CODES[code]];
      media.example = { type: `https://api.assettracker.test/problems/${code}`, title: code.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()), status: status[0], code, detail: PROBLEM_CODES[code][1], request_id: '01JEX4MPLE0REQUEST0000001' };
    }
  }

  // -- the error catalogue: how to fix each problem code (published in `x-problem-codes[code].fix`; the page
  // docs/developers/errors.md is generated from it by docs/engineering/tools/gen-dev-docs.mjs).
  const PROBLEM_FIXES = {
    'bad-request': 'Check the JSON syntax, the query parameters (names, types, ranges) and the headers; `detail` names the part that is wrong.',
    'invalid-cursor': 'Drop the `cursor` and read the list from the first page. Keep the same `sort` and filters while you follow `page.next_cursor`.',
    'idempotency-key-required': 'Send an `Idempotency-Key` header (a new UUID per action is fine) and keep it for the retries of that action.',
    'idempotency-key-invalid': 'Use 8-255 visible ASCII characters (a UUID works). Operations that return a secret take no key at all: leave the header out.',
    unauthorized: 'Send `Authorization: Bearer <api key>` with a valid, not revoked and not expired key, or sign in again for a browser session.',
    'invalid-credentials': 'Check the email and password. After repeated failures the account is locked for a while (`account-locked`).',
    'mfa-invalid-code': 'Use the current 6-digit code from the authenticator app (check the phone clock) or an unused recovery code.',
    'mfa-challenge-expired': 'Sign in again with email and password to get a new challenge.',
    'last-administrator': 'Make another person Administrator first (Settings > Users > the person > Roles), then delete the account. To close the whole organisation, export its data (Settings > Data export) and ask support to delete the organisation.',
    'session-expired': 'Sign in again. Sessions end after a period without use and after an absolute lifetime.',
    // [M6-TOPS-04] ED-82
    'support-read-only': 'This support session has read-only access. If a change is needed, the organisation\'s Administrator grants support access again with "Allow changes" (Settings > Support access) and support starts a new session, or the Administrator makes the change.',
    'support-not-allowed': 'A support session never does this, whatever access was granted. Ask the organisation\'s Administrator to do it while signed in to their own account.',
    'support-session-ended': 'Close the support view. While the organisation\'s grant is still active, start a new session from the operator console (the authenticator code again).',
    'support-access-not-granted': 'Ask the organisation\'s Administrator to grant support access (Settings > Support access), then start the session again.',
    'invalid-grant': 'Start the mobile sign-in again; codes and refresh tokens are single-use and short-lived.',
    'invalid-client': 'Use the registered `client_id` and one of its registered `redirect_uri` values.',
    'access-token-expired': 'Refresh the access token with `POST /v1/auth/mobile/token` (`grant_type=refresh_token`) and repeat the request.',
    'device-signed-out': 'Delete the stored tokens and sign in again on the device.',
    'refresh-token-reused': 'Sign in again. Store only the newest refresh token after each refresh.',
    forbidden: 'Use a role, or an API key with a scope, that has the permission in `x-permission` of the operation; self-service operations need a browser session.',
    'csrf-invalid': 'Send the `X-CSRF-Token` header (from the login answer or `GET /v1/auth/me`) on every cookie-authenticated change. API keys do not need it.',
    'mfa-enrolment-required': 'Enrol an authenticator app (`POST /v1/auth/mfa/enrol`, then `/confirm`); the session is limited until then.',
    'mfa-required-by-policy': 'Your organisation requires two-step verification; an administrator can change the policy.',
    'reauth-failed': 'Send the current password or a current authenticator code in the body.',
    // [M6-PLANS] ED-77, ED-78
    'plan-limit-reached': 'Retire, dispose of or archive assets you no longer use (they never count), or move to a bigger plan in Settings > Plan and billing (`upgrade_url`). For an invoiced plan ask your account manager.',
    'plan-feature': 'Move to a plan that includes the feature (Settings > Plan and billing), or leave the feature out of the request.',
    // [M6-LIMITS] ED-81
    'storage-limit-reached': 'Delete files you no longer need (attachments and photos; a deleted file stops counting within minutes), or move to a plan with more storage in Settings > Plan and billing (`upgrade_url`). For Enterprise ask your account manager.',
    'export-quota-exceeded': 'Wait until one of the organisation\'s exports has finished (usually seconds), then retry after `Retry-After` seconds.',
    'checkout-unavailable': 'Ask your account manager to change an invoiced plan; otherwise wait until online payment (and the plan\'s price) is available on this server.',
    // [M6-RAZORPAY] ED-79
    'payment-verification-failed': 'Send exactly the three values Razorpay Checkout\'s success handler gave for the checkout this organisation (or sign-up) started; do not change them. If money was taken and the plan did not change, contact support with the payment id.',
    'payment-location-mismatch': 'Set India as the billing country in Billing details (Settings > Plan and billing) and pay again: in rupees, with GST. The refused payment was refunded in full.',
    'payment-provider-error': 'Try again in a minute. If it keeps failing, the payment provider may be down (for Razorpay: status.razorpay.com) or its keys in the operator console are wrong (an operator tests the connection).',
    'provider-in-use': 'Disable the provider instead (Actions > Disable): it then takes no new checkout. Remove it once no subscription, saved payment method or pending payment uses it.',
    // [OPERATOR-SETTINGS] ED-101
    'settings-not-ready': 'Follow the order in the operator console: save the mail or storage account, test it, then switch it on. A change after the test needs a new test. When files are missing in the new storage, copy them first (`detail` says how many were missing).',
    'provider-not-available': 'Add a Razorpay, Cashfree or PayU provider; Stripe follows in phase 2.',
    'signup-disabled': "Ask us (or the server's administrator) to create the organisation for you, or try again when sign-up is open.",
    // [ED-98]
    'federated-state-invalid': 'Start the sign-in again from the same browser (`POST /v1/auth/federated/{provider}/start`), and finish it within 10 minutes. Cookies must be allowed.',
    'federated-token-invalid': 'Start the sign-in again; a code from the provider works once and only in the browser that started the sign-in.',
    'federated-not-linked': 'Sign in with your email and password, then link the provider in Account > Security. Or sign up with the email.',
    'federated-email-unverified': 'Sign up with your email and password instead (a link confirms the email); after that you can link the provider in Account > Security.',
    'federated-already-linked': 'Unlink the other account first (Account > Security), or sign in with the account that is linked.',
    'federated-provider-error': 'Try again in a minute. If it keeps failing, the provider may be down; sign in with your email and password meanwhile.',
    'signup-password-required': 'Enter the password you chose at sign-up (`POST /v1/signup/password`), or set a new one from the link (`POST /v1/signup/password/new`), then try again.',
    'signup-unfinished': 'Sign in on the web with the same email and password: confirm the email, then create your organisation or join one that invited you. Then sign in on the phone.',
    'second-free-organisation': 'Choose a paid plan for the new organisation (`POST /v1/signup/checkout`, or a `plan` in `POST /v1/auth/new-organisation`). Joining organisations that invited you is never limited.',
    'tenant-inactive': 'The organisation is suspended or being deleted. Contact the organisation\'s administrator or support.',
    'not-found': 'Check the id. A record of another organisation, outside your location scope, or archived and not asked for, also answers 404.',
    'token-invalid': 'Ask for a new password-reset email (or a new file link); each link works once. For a hand-over, use the newest mail, or ask staff to send the link again.',
    'invitation-not-found': 'Ask an administrator for a new invitation.',
    'method-not-allowed': 'Use one of the methods the reference lists for this path.',
    conflict: 'Read the resource again and check its state; for a uniqueness conflict choose another value. `usage` lists what still refers to the record.',
    'idempotency-key-in-flight': 'Wait a moment and retry with the same key; the first request is still running.',
    'cannot-revoke-current': 'Use sign out (`POST /v1/auth/logout`) to end the session you are using.',
    'mfa-already-enrolled': 'Disable the current authenticator first (`DELETE /v1/auth/mfa`), then enrol again.',
    'asset-already-checked-out': 'Check the asset in first, or transfer it (`POST /v1/assets/{id}/transfer`).',
    'asset-not-checked-out': 'Nothing to return: the asset has no open check-out. Read it again to see its holder.',
    'person-already-linked': 'Unlink the person from its current login first.',
    'login-already-linked': 'Unlink the login from its current person first.',
    'login-person-in-use': 'Check in or transfer the assets the login\'s own person record still holds (`usage.open_assignments`).',
    'undo-expired': 'Undo works for five minutes only; make the opposite action instead (check in, transfer back).',
    'undo-asset-changed': 'The asset changed after the action; make the opposite action by hand.',
    'undo-not-possible': 'Make the opposite action by hand (it was already undone, or the earlier holder or status is gone).',
    'asset-not-deployable': 'Change the asset\'s status to a deployable one (for example after a repair or when it is found) and try again.',
    'insufficient-stock': 'Lower the quantity, or receive stock first.',
    'stock-on-hand': 'Bring the stock to 0 first: a correction for a consumable, `qty_total: 0` for an accessory.',
    'integration-connection-missing': 'Start a new Snipe-IT run with the address and API token.',
    'no-free-seat': 'Free a seat (unassign one) or raise the licence\'s number of seats.',
    'no-loaner-available': 'Wait for a device to come back, or add devices to the pool.',
    'import-stale-dry-run': 'Run the dry run again and commit that one.',
    'import-wrong-state': 'Follow the import steps in order; `state` and `allowed` in the answer say what is possible now.',
    'import-quota-exceeded': 'Wait for a running import to finish; retry after `Retry-After` seconds. A bigger plan runs more imports at once.',
    'loan-limit-reached': 'Return one of the borrower\'s loans first, or raise `max_loans_per_person` of the pool.',
    'loaner-pool-inactive': 'Switch the pool on (`is_active: true`) or use another pool.',
    'stocktake-closed': 'Start a new stocktake; a completed or cancelled one takes no changes.',
    'upload-missing': 'PUT the file bytes to the upload URL first, then call complete.',
    'token-expired': 'Ask for a new password-reset email (or a new file link).',
    // [V1.1-RECEIPT] ED-109
    'receipt-link-closed': 'Ask the person named in `ask`. Staff can send a new link while the hand-over still waits for an answer (`POST /v1/assignments/{id}/receipt/send-link`), or let the receiver answer on their screen.',
    'invitation-expired': 'Ask an administrator to resend the invitation.',
    'precondition-failed': 'GET the resource again, apply your change to the new version and send its `ETag` in `If-Match`.',
    'payload-too-large': 'Send a smaller body or file; see `GET /v1/settings/files` for the upload limit.',
    'unsupported-media-type': 'Send `Content-Type: application/json`, or for a file one of the allowed types (images, PDF, Office documents, CSV).',
    validation: 'Fix the fields listed in `errors[]` (`pointer` is the JSON pointer of the field, `code` the rule) and send again.',
    'idempotency-key-reuse': 'Use a new `Idempotency-Key` for a different request; reuse a key only to retry the very same request.',
    'app-update-required': 'Update the mobile app to `min_app_version` or newer.',
    'precondition-required': 'Send `If-Match` with the `ETag` you got from GET (for example `W/"7"`).',
    'account-locked': 'Wait for the time in `Retry-After`, then try again with the right password or code.',
    'too-many-requests': 'Wait for the time in `Retry-After` and slow down; spread bulk work over time.',
    internal: 'Retry later. If it keeps happening, contact support and quote `request_id`.',
    unavailable: 'Retry later with backoff; the service or one of its dependencies is starting or down.',
  };
  for (const code of Object.keys(PROBLEM_CODES)) {
    if (!PROBLEM_FIXES[code]) throw new Error(`[M5-API-DOCS] no fix text for problem code ${code}`);
    doc['x-problem-codes'][code].fix = PROBLEM_FIXES[code];
  }
  for (const code of Object.keys(PROBLEM_FIXES)) if (!PROBLEM_CODES[code]) throw new Error(`[M5-API-DOCS] fix text for unknown problem code ${code}`);
  S_.Problem.description = 'RFC 9457 problem details. `type` is `<base>/<code>` (the base is `https://api.assettracker.test/problems` unless the installation sets `PROBLEM_TYPE_BASE`). The catalogue of codes, with what each means and how to fix it, is the root `x-problem-codes` extension and the page docs/developers/errors.md.';

  // -- info: what is current, and where the developer docs are.
  doc.info.summary = 'REST API of Axemtra: everything the web app and the mobile app do.';
  doc.info.description = doc.info.description.replace(
    /^Axemtra REST API, milestones[^\n]*/,
    'The Axemtra REST API. Everything the web app does goes through this API (a CI check, the UI-API parity gate, fails when a screen calls something not documented here), so a script can do what a person can do on screen.',
  ) + '\n\n' + [
    '## Developer documentation',
    'Plain-language guides with copy-paste examples are in the repository under `docs/developers/`: getting started (base URL, a first call with curl and PowerShell), authentication (sessions and API keys), pagination, `ETag`/`If-Match`, `Idempotency-Key`, errors (the full catalogue with fixes), verifying webhooks, the API changelog and the deprecation policy. A Postman collection generated from this document is `docs/developers/axemtra.postman_collection.json`.',
    '',
    '## Examples',
    'Every operation has an example request body (when it takes one), an example answer and a curl sample (`x-codeSamples`) that reads the base URL and the key from `$AT_BASE_URL` and `$AT_API_KEY`. Ids and values in examples are made up.',
    '',
    '## Versioning and deprecation',
    'The version is in the path (`/v1`). Within `/v1` changes are additive: new operations, new optional fields, new problem codes and new enum values may appear, so clients must ignore unknown fields and branch on the problem `code` they know. A breaking change needs a new version or a deprecation: the operation or field is marked `deprecated: true` here, listed in the API changelog, and kept working for at least **6 months** after the announcement.',
  ].join('\n');
}
// [M5-API-DOCS] END

// ---------------------------------------------------------------- prune unused components, order, emit
const text =() => JSON.stringify({ paths: doc.paths, security: doc.security });
function prune() {
  const used = { schemas: new Set(), parameters: new Set(), responses: new Set(), headers: new Set() };
  const scan = (node) => {
    const s = JSON.stringify(node);
    for (const m of s.matchAll(/#\/components\/(schemas|parameters|responses|headers)\/([A-Za-z0-9_]+)/g)) {
      const [, kind, name] = m;
      if (!used[kind].has(name)) { used[kind].add(name); if (C[kind][name]) scan(C[kind][name]); }
    }
  };
  scan(doc.paths);
  for (const kind of Object.keys(used)) {
    for (const name of Object.keys(C[kind])) if (!used[kind].has(name)) { delete C[kind][name]; }
  }
}
prune();

// stable ordering of paths
doc.paths = Object.fromEntries(Object.entries(doc.paths).sort(([a], [b]) => a.localeCompare(b)));

const ydoc = new YAML.Document(doc, { aliasDuplicateObjects: false });
YAML.visit(ydoc, { Scalar(key, node) { if (typeof node.value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(node.value)) node.type = 'QUOTE_DOUBLE'; } });
const yaml = ydoc.toString({ lineWidth: 0 });
fs.writeFileSync(OUT, yaml);

// stats
let ops = 0; const byMethod = {};
for (const p of Object.values(doc.paths)) for (const m of Object.keys(p)) { ops++; byMethod[m] = (byMethod[m] || 0) + 1; }
console.log(JSON.stringify({ paths: Object.keys(doc.paths).length, operations: ops, byMethod, schemas: Object.keys(C.schemas).length, bytes: yaml.length }));
