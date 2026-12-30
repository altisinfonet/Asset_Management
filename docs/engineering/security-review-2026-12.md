# Security review before the Cloud beta (2026-12)

Backlog **M4-SHA-04**; decision **ED-65**; verification log [AUDIT.md](../AUDIT.md) **B.62**. Scope: the whole
monorepo at `main` `b3ba934` (0.4.0 unreleased: operator console, Switch organisation, onboarding, sign-in role,
retention role, data export, the suspended-organisation fixes of B.60) plus the fixes of this review. Reviewed
2026-12-04 to 2026-12-07.

Related: [threat-model.md](threat-model.md) (updated: section 8a, the hosted Cloud beta),
[auth-security.md](auth-security.md) (the M1 ASVS checklist of authentication, sessions and access, still valid and
cited below), [database-roles.md](database-roles.md), [operator-console.md](operator-console.md).

## 1. Method

1. **Manual attack review.** Four parallel reviewers, each given only the repository and an adversarial brief for one
   area (authentication and sessions; tenant isolation and authorisation; input handling, secrets and errors; web,
   mobile and infrastructure), read the code paths end to end. Every finding they reported was then reproduced by
   the lead reviewer with a test that **failed before the fix** (against a live stack: compose project `atsec`,
   Postgres, PgBouncer, MinIO, ClamAV, Mailpit), fixed, and the test kept. Findings that could not be reproduced or
   are by design are listed as such.
2. **Scans** (section 5): `pnpm audit` and `scripts/ci/audit.mjs`, gitleaks over the whole history and the working
   tree, Trivy 0.76.2 over the API image built from `apps/api/Dockerfile`.
3. **ASVS 4.0.3 Level 2 self-assessment** (section 4): per chapter, the requirements that apply to this product,
   each with status and evidence (file:line, test name or document). Requirements of L2 that are about a feature the
   product does not have are summarised as N/A per chapter rather than listed one by one.

Severity: **High** = one tenant's data or account reachable by another tenant or by an outsider with no special
position; **Medium** = a realistic path to data beyond a credential's rights, a denial of service of shared
components by one tenant, or a phishing step the product hands out; **Low** = defence in depth, needs an unlikely
position (log access, a leaked id), or harmless state change; **Info** = noted, no change needed now.

## 2. Findings

| ID    | Severity | Finding | Status |
| ----- | -------- | ------- | ------ |
| SR-01 | **High** | **Cross-organisation account takeover through an email change and Switch organisation.** An administrator of organisation A (`user:manage`) could `PATCH /v1/users/{own id}` to a person's address in organisation B; the session survived, `GET /v1/auth/organisations` then listed B and `POST /v1/auth/switch` gave a full session as that person in B whenever that login had no second factor (ED-59 takes the live sign-in of an email as proof of the mailbox, and no password is asked). Variants: repoint an accomplice user of A with an outstanding reset link, or a pending invitation. | **Fixed** `f7955c1` (ED-65, migration 0280). Test `organisation-switch.e2e.test.ts` "an email changed by an administrator is not proven" (failed before: B listed, 200). |
| SR-02 | Medium | **An API key could list and download the full data export.** Only `POST /v1/data-exports` refused API keys; a key with `organisation:manage` got the history and a signed link to the archive of everything (ED-63 says never an API key). | **Fixed** `1fd7e98`. Test `data-export.e2e.test.ts` "only an organisation-wide administrator ... an API key 403" (failed before: 200). |
| SR-03 | Low | **Export list and fetch did not re-check the read permission.** A requester's API key scoped `export:run` + `asset:read` could fetch the people export the requester ran from the browser; a requester who lost `person:read` kept the link. | **Fixed** `5994032`. Test `exports.e2e.test.ts` "validates the filters ... who may export what" (failed before: 200 with a link). |
| SR-04 | Low | **Label logo outside the location scope.** `logo_attachment_id` was looked up in the whole organisation, so a location-scoped `asset:label` holder could print a picture attached to a record of another site. | **Fixed** `d43b52d`. Test `labels.e2e.test.ts` "a location-scoped user's logo ..." (failed before: 202). |
| SR-05 | Medium | **ReDoS in the import number parser.** `parseNumber`'s bill-ending pattern backtracked quadratically: 330 ms per 32,000-character cell, so one CSV of a few thousand such cells held the shared import worker for many minutes (every tenant's imports wait). | **Fixed** `cc55761`. Test `values.test.ts` "answers in linear time on a hostile cell" (failed before: 331 ms). |
| SR-06 | Medium | **XLSX memory exhaustion.** The shared-string table had no byte cap and the XML parser keeps a text node whole until the next tag, so a small workbook inflating to one huge string could exhaust the worker's memory. | **Fixed** `5970ba2` (1 MiB per text node, sheet byte cap on shared strings). Test `xlsx-reader.test.ts` "stops at one text far longer than any cell" (failed before: accepted). |
| SR-07 | Low | **Bearer secrets in request paths were logged.** `GET /v1/auth/invitations/{token}` and the local driver's `/v1/files/{token}` were written in clear to the HTTP request log, the trace span name and the 5xx log; anyone with log or trace access could accept a pending invitation (7 days). | **Fixed** `21d337f`. Test `logger.test.ts` "never logs the secret of an invitation link ..." |
| SR-08 | Low | **Prototype keys accepted as lookup keys.** `?sort=constructor` passed the allow-list and ended in a 500 with a stack trace in the log; an import cell "constructor" with a value map created a record named "Object". | **Fixed** `741d136`. Test `pagination.test.ts` "rejects the names of object members as sort keys" (failed before). |
| SR-09 | Low | **No default `Cache-Control` or `nosniff` on API answers.** Lists of tenant data could be kept by a shared browser cache or a mis-set proxy. | **Fixed** `60e6cd0`. Test `api-conventions.e2e.test.ts` "every API answer is not stored ..." (failed before). |
| SR-10 | Medium | **A phone link or QR sticker silently re-pointed the app to another server.** `assettracker://connect?server=…` (or a scanned setup code) connected at once, even while signed in: tokens dropped (not revoked), the attacker's server stored, its sign-in page shown, a ready-made phishing step. | **Fixed** `144995e` (address only filled in, warning, Continue connects, old sign-in revoked). Test `screens.test.tsx` "a link or setup QR only fills in the address" (failed before). |
| SR-11 | Medium | **No anti-framing for the web app.** The static export cannot send headers and no edge definition carried `frame-ancestors` or `X-Frame-Options` (the ADR's Caddyfile had a CSP placeholder only): clickjacking of the signed-in app. | **Fixed in the repository** `e18c0e3`: one definition `apps/web/scripts/lib/security-headers.mjs`, sent by the static server, copied into the ADR's Caddyfile and CloudFront notes. **Founder/infra action:** the Cloud edge (CloudFront response-headers policy) must carry it before the beta (M4-CLD-01). Test `security-headers.test.ts`. |
| SR-12 | Low | **Password reset, invitation acceptance and the second sign-in step do not check the organisation's status.** In a suspended organisation an outstanding reset link still changes the password and an invitation still activates the user; every resulting session is refused on use (403 `tenant-inactive`), so no access results. | **Deferred** (would add a `403` to three operations of the contract; the operator console's suspend is the only path; next contract change). |
| SR-13 | Low | **Sign-in timing tells how many organisations an email has.** One argon2 verification per candidate login (a dummy one when none). | **Deferred to the M6 pen test** (constant work per sign-in; needs a design choice: verify a fixed number of hashes). |
| SR-14 | Low | **Third-party GitHub Actions and scanner images are pinned by tag, not by SHA/digest** (`actions/*@v7`, `docker/login-action@v4` in the publishing job, `zricethezav/gitleaks:v8.30.1`, `aquasec/trivy:0.76.2`). | **Founder decision** (pin by SHA with Dependabot keeping them current: recommended before the image is published to a registry the beta pulls from). |
| SR-15 | Low | **The dev compose file publishes Postgres, PgBouncer, Mailpit and MinIO on every interface** with dummy credentials (`docker-compose.yml`), so a developer on a shared LAN exposes the dev database and reset mails. | **Founder decision** (bind to `127.0.0.1` except what the LAN phone test needs, ED-30); dev only, never the beta stack. |
| SR-16 | Low | **No `script-src` in the web CSP.** The export's inline bootstrap scripts differ per page, so a script policy needs per-page hashes (a meta CSP per HTML file or a hash list at the edge). | **Fixed 2026-12-17** (ED-92, AUDIT B.119, released in 0.8.5): an enforcing policy for the web app, the website and the docs: `pnpm build` writes a meta CSP with `script-src 'self'` and the page's SHA-256 hashes into every HTML file, the static servers merge it into a `default-src 'none'` header; no `'unsafe-inline'` or `'unsafe-eval'` for scripts. |
| SR-17 | Info | `SCAN_REQUIRED=false` marks uploads clean without a scanner; `WEB_BASE_URL` defaults to `http://localhost:3001`; neither is refused in production. | **Founder decision**: the Cloud configuration (M4-CLD-01) must set `SCAN_REQUIRED=true` with clamd and the real `WEB_BASE_URL`; a production start-up check is cheap if wanted. |
| SR-18 | Info | Invitation mails carry the organisation and inviter names an administrator controls (escaped, CR/LF stripped): a content-spoofing vector only. | No change. |
| SR-19 | Info | OOXML/ODF uploads also accept a sniffed `application/zip`; stored, scanned and always served as attachment. | No change then; **reopened and fixed 2026-12-16** (section 6b, DIO-03: the zip's central directory must show the package). |
| SR-20 | Info | `.github/CODEOWNERS` still names `@OWNER`; CodeQL can be turned off by a repository variable. | Founder (F-01, already listed). |

**Count:** 1 High (fixed), 5 Medium (all fixed; SR-11's Cloud edge is a founder/infra step), 10 Low (5 fixed, 3 deferred,
2 for the founder), 4 Info (2 with a founder action). No finding of an earlier review (AUDIT B.5, B.6, B.8, B.9, B.22, B.54-B.60) was
re-opened.

Login CSRF was listed here as not reproduced ("415 for other types"). That was wrong: the framework registered its own
`application/x-www-form-urlencoded` parser, so a form reached every route. **Fixed 2026-12-30** (AUDIT B.160): a form is
read only on the two payment URLs a provider posts to; every other route answers 415 to a form, `multipart` or
`text/plain` (tested by `test/auth/body-types.e2e.test.ts`).

Not reproduced (by design or no effect): refresh-token and throttle races (the per-challenge and per-family atomic claims bound them); compromising one
login and switching into another after that login's password was reset (ED-59 by design: every login of the email is
reachable from the mailbox).

## 3. What was looked at and found sound

Summarised; the evidence is in section 4.

- **Tenant isolation:** FORCE RLS with the NULLIF policy on every tenant table, no `SECURITY DEFINER` (the lint bans
  them), functions pin `search_path`, partitions without grants, composite tenant foreign keys, the isolation suite
  with its negative control direct and through PgBouncer. Every `Prisma.raw` takes a fixed or regex-checked
  identifier; no `$queryRawUnsafe`.
- **Every new 0.4.0 surface:** operator routes never read tenant credentials and tenant routes never the operator
  cookie; Switch checks the target login, its organisation and its own factor; onboarding is org-only; the retention
  role is NOBYPASSRLS and cannot insert; the data export reads under RLS and its link is per request and audited.
- **Authentication:** argon2id, breached-password list (and, since the bug report of 2026-12-04, no short repeated
  pattern or plain sequence, AT-015), per-account and per-IP throttling (sliding, per account and address with an
  account-wide cap since AT-009, ED-68 amendment; SR-13 sign-in timing stays deferred), `__Host-` cookie,
  derived CSRF token, MFA with replay protection, single-use challenges, recovery codes and links; PKCE S256 with a
  60 s single-use code bound to client, redirect URI, device and challenge; refresh rotation with reuse detection
  revoking the family; suspended organisations refused for every credential (B.60).
- **Files:** allow-list without SVG or HTML, magic bytes checked, exact size signed into the upload, downloads only
  when clean, sanitised `Content-Disposition`, `default-src 'none'; sandbox`; tenant-prefixed object keys checked on
  every operation; HMAC local links with short expiry.
- **Exports:** CSV formula injection neutralised in every CSV the product writes (`exports/csv.ts`); zip entries
  sanitised (`archive-builder.ts` `safeName`); no XXE (saxes, no DTD).
- **Mobile:** tokens in SecureStore `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; HTTPS required outside development; the
  authorisation code comes back in a JSON body, never through the custom scheme.
- **Image:** non-root (`uid=1000(node)`), digest-pinned base, production dependencies only, npm/npx removed.

## 4. ASVS 4.0.3 Level 2 self-assessment

Status: **met**, **partly**, **not met**, **N/A**. Paths are relative to the repository root. "M1 checklist" =
[auth-security.md](auth-security.md) section 5, whose rows still hold and are not repeated here.

### V1 Architecture, design and threat modelling

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 1.1.2 | Threat modelling for each design change | met | [threat-model.md](threat-model.md) (M1, updated here with section 8a); the PR template asks for it |
| 1.1.4 | Trust boundaries documented | met | threat-model.md section 1; [03_system_architecture.md](../03_system_architecture.md) sections 5, 8 |
| 1.1.6 | Centralised, reusable security controls | met | global `AuthGuard` `apps/api/src/auth/auth.guard.ts:52-57`; `PolicyService.can`; `withTenantTx` only entry to the database (`apps/api/src/tenancy/boundaries.test.ts`) |
| 1.2.1 | Components run with least-privilege OS / database accounts | met | five roles (`app_user`, `app_identity`, `app_operator`, `app_retention`, `app_owner`), exact grants checked by the role audit `apps/api/src/db/maintenance.ts:190-380`; images run as `node`; **since 2026-12-17** every container read-only, all capabilities dropped, `no-new-privileges` (`docker-compose.yml` `x-locked-down`, asserted by `scripts/ci/compose-smoke.sh`; ED-92) |
| 1.2.2 | Communications between components authenticated | partly | database roles authenticate per role; PgBouncer `userlist`; TLS between services is the Cloud network's (M4-CLD-01, section 8a) |
| 1.4.1 | Access control enforced at a trusted enforcement point | met | M1 checklist 4.1.1; operator `apps/api/src/auth/access.ts:72-89` |
| 1.4.4 | Single, well-vetted access control mechanism | met | `decideAccess` + `PolicyService` (`apps/api/src/auth/policy.service.ts:38-43, 86-102`) |
| 1.5.1 | Input and output requirements defined | met | contract `docs/engineering/openapi.yaml` (strict zod per route) |
| 1.6.1 | Explicit key-management policy | partly | master key file + rotation (`apps/api/src/crypto/key-provider.ts`), threat-model T-SEC-3/4; Cloud secrets manager not built (section 8a) |
| 1.7.1 | Common logging format and approach | met | `apps/api/src/logging/logger.ts` (pino JSON, correlation fields) |
| 1.8.1 | Sensitive data identified and classified | met | data export catalogue classifies every `app` table (`apps/api/src/data-export/catalogue.ts`, tested); identity tables commented `non-tenant: <reason>` (lint) |
| 1.14.1 | Segregation of components of differing trust levels | met | api / worker / scheduler roles; ops server :9464 internal only (T-SH-1) |
| 1.14.6 | No unsupported, insecure or deprecated client-side tech | met | no Flash/applets; static export |

### V2 Authentication

All M1 checklist rows (2.1.1-2.10.x) hold. New or re-checked:

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 2.1.x | Password policy, breached list | met | M1 checklist; `apps/api/src/auth/password.service.ts` |
| 2.2.1 | Anti-automation on every path that verifies a secret | met | login, MFA step, reauth (`account-security.service.ts:148-176`), switch (`organisation-switch.service.ts:290-315`), operator (`operator-auth.service.ts:101-125`), reset and invitation tokens per IP |
| 2.2.3 | Notify the user after updates to authentication details | partly | password reset ends every session; no mail on an email or factor change yet (M6) |
| 2.5.1 / 2.5.4 | Recovery secrets; no shared accounts | met | M1 checklist; operator accounts CLI-only (ED-58) |
| 2.5.5 | Changing an authentication factor (here: the email that identifies the login) requires proof | met **since SR-01** | `apps/api/src/auth/users.service.ts:544-551, 664-683`; test `organisation-switch.e2e.test.ts` "an email changed by an administrator is not proven" |
| 2.7.x / 2.9.x | Out-of-band and cryptographic authenticators | N/A | not offered |
| 2.8.x | TOTP | met | M1 checklist; `mfa.service.ts:109-116` atomic step claim |
| 2.10.1-2.10.4 | Service authentication (API keys) | met | `api-keys.service.ts` 12-byte prefix + 32-byte secret, SHA-256 compared constant-time (`authentication.service.ts:283-311`), scopes re-intersected per request (`policy.service.ts:86-101`) |

### V3 Session management

M1 checklist rows 3.1.1-3.7.1 hold. Mobile tokens (3.5) are now in scope:

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 3.2.1 | New session on authentication, MFA, invitation and switch | met | `auth.service.ts:278, 444, 922`; `session.service.ts:170-188`; switch keeps the absolute end (`organisation-switch.service.ts:139`) |
| 3.3.1 | Logout and expiry end the session | met | M1; refresh tokens revoked on sign-out (`apps/mobile/src/lib/auth-client.ts:442-458`) |
| 3.3.3 | Option to end other sessions after changing the credential | met | password reset, role change, disable, archive, **email change (SR-01)** revoke every session incl. phones (one `identity.session` table) |
| 3.4.x | Cookie attributes, `__Host-`; operator cookie `SameSite=Strict` | met | M1; `operator-auth.service.ts:65-83, 287-291` |
| 3.5.1 | Revocation of OAuth-style refresh tokens | met | `/v1/auth/mobile/revoke`; family revocation on reuse `mobile-token.service.ts:516-541` |
| 3.5.2 | Session tokens rather than static API secrets for people | met | API keys never switch, export or reach the operator; mobile uses rotating tokens (ED-44) |
| 3.5.3 | Stateless tokens protected | N/A | opaque tokens, looked up by hash |
| 3.7.1 | Re-authentication before sensitive actions | met | M1; switch asks the target's own factor (ED-59) |

### V4 Access control

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 4.1.1-4.1.5 | Trusted enforcement, deny by default, least privilege | met | M1 checklist; `route-rules.test.ts`, `role-matrix.test.ts`; operator separation `access.ts:83-85` |
| 4.2.1 | IDOR: records of another tenant or scope look missing | met | RLS + `assetScopeSql` (`registry/asset-queries.ts:260-274`), attachments `files/owners.ts:84`, **label logo since SR-04** (`tagging/labels.service.ts:470`); tests `test/isolation/*` (route-replay, scope-replay) |
| 4.2.2 | CSRF | met | `auth.guard.ts:88-100`; operator own derivation |
| 4.3.1 | MFA for administrative interfaces | met | tenant policy `admins`; operator console always MFA (ED-58) |
| 4.3.2 | Directory browsing / metadata disclosure | met | static export has no listing; `/metrics` internal only (T-SH-1) |
| 4.3.3 | Additional authorisation for sensitive operations | met | data export org-only `organisation:manage`, **never an API key on any of its operations (SR-02)**; exports re-check the read permission (SR-03) |

### V5 Validation, sanitisation and encoding

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 5.1.1 | HTTP parameter pollution | met | strict zod schemas; Fastify parses one value per key; unknown body keys rejected |
| 5.1.3 | All input validated (allow-list) | met | zod per route (contract-generated), `maxParamLength` 1024, pagination limits `platform/pagination.ts:13-24`, sort keys own-only **(SR-08)** |
| 5.1.4 | Structured data strongly typed | met | zod; CSV/XLSX importer types per field (`importer/values.ts`) |
| 5.1.5 | URL redirects only to allowed destinations | met | web `safeNext` `apps/web/src/lib/auth/next-url.ts:11-20`; mail links from `WEB_BASE_URL` only (T-MAIL-3) |
| 5.2.1 / 5.2.2 | Untrusted HTML sanitised; unstructured data sanitised | met | React escaping; the only `dangerouslySetInnerHTML` is a static constant (`apps/web/src/app/layout.tsx:26`); mail templates escape every value (`apps/api/src/mail/templates.ts:191-233`) |
| 5.2.4 / 5.2.5 | No eval / template injection | met | none |
| 5.2.6 | SSRF | met | the only outbound fetch is HIBP to a configured URL with a 2 s timeout (`auth/password.service.ts:117`); label rendering fetches nothing |
| 5.2.7 | SVG scriptable content | met | SVG not accepted as an upload (`files/content.ts`) |
| 5.3.1 / 5.3.3 | Output encoding for the context | met | JSON only; problem+json; `Content-Disposition` sanitised (`storage/headers.ts:37-68`) |
| 5.3.4 | Parameterised queries | met | tagged templates only, `$queryRawUnsafe` banned by lint (T-ISO-7); `Prisma.raw` only fixed/regex-checked identifiers |
| 5.3.8 | OS command injection | N/A | no shell-outs |
| 5.3.9 / 5.3.10 | LFI / XPath / XML injection | met | storage keys regex-checked and resolved inside the root (`storage/keys.ts:15, 69`, `local-storage.ts:63`); saxes without DTD |
| 5.5.2 | XML parsers without external entities | met | saxes (`importer/xlsx-reader.ts`) |
| (CSV) | Formula injection in CSV exports | met | `apps/api/src/exports/csv.ts:12-43` used by every CSV (exports, data export, import reports and templates) |
| (DoS) | Resource limits on parsers | met **since SR-05, SR-06** | `importer/values.ts` 64-character number cap; `xlsx-reader.ts` 1 MiB per text node, part and sheet caps, 2,000 entries; CSV 500 cells × 32k chars (`csv-reader.ts:20-21`) |

### V6 Stored cryptography

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 6.1.1 | Regulated data encrypted at rest | partly | storage-layer encryption (managed Postgres, S3) in the Cloud (section 8a); envelope encryption for TOTP secrets and mail envelopes; no per-tenant key (threat-model exposure 6) |
| 6.2.1 | Crypto modules fail securely | met | AES-256-GCM, any tamper fails (`crypto/secret-box.test.ts` "fails on a tampered ciphertext") |
| 6.2.2 | Industry-proven algorithms | met | AES-256-GCM, argon2id, SHA-256, HMAC (HKDF-derived) for local links (`storage/tokens.ts:47-66`) |
| 6.2.5 | No insecure modes / padding | met | GCM only |
| 6.3.1 / 6.3.2 | CSPRNG for tokens, ids, keys | met | `crypto.randomBytes` (`identity/tokens.ts:4-5`), PKCE 32 bytes (mobile `pkce.ts:12-18`) |
| 6.4.1 / 6.4.2 | Key management; keys not exposed | partly | master key from a file, refused missing in production (`crypto/secrets.ts`), rotation with `MASTER_KEY_PREVIOUS`; Cloud secrets manager and key backup are M4-CLD-01 (section 8a) |

### V7 Error handling and logging

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 7.1.1 / 7.1.2 | No credentials, tokens or payment data in logs | met **since SR-07** | redaction `logging/logger.ts:12-55` (tested per field); secret path segments masked `logging/secret-paths.ts`, request serializer, span names, 5xx log |
| 7.1.3 | Security events logged | met | tenant audit + `identity.security_event` + operator audit (T-AUTH-9, ED-58) |
| 7.1.4 | Each event has the information needed for investigation | met | request id, actor, ip, user agent (`audit_log`) |
| 7.2.1 / 7.2.2 | Authentication and access-control decisions logged | met | login failures, refused switches (`organisation_switch_refused`), inactive tenant |
| 7.3.1 | Log injection | met | structured JSON only |
| 7.3.3 / 7.3.4 | Logs protected; time synchronised | partly | audit log append-only for the runtime role (T-ISO-11); log shipping and retention in the Cloud are M4-CLD-01 |
| 7.4.1 | Generic error message with an id | met | `platform/problem.filter.ts` (500 is generic, stack only in the log; unique/foreign-key violations as 409) |

### V8 Data protection

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 8.1.1 | Sensitive data not cached on server components | met **since SR-09** | `apps/api/src/app.ts:77-84` default `no-store`; file responses `private, no-store` |
| 8.2.1 | Anti-caching headers for sensitive data | met | same; web HTML `no-cache` at the edge (ADR 0002) |
| 8.2.2 | Data in browser storage | met | no tokens in localStorage, CSRF token in memory (`apps/web/src/lib/auth/http.ts:6-15`); org-specific keys cleared on switch |
| 8.2.3 | Authenticated data cleared after session end | met | switch and sign-out clear the web caches (ED-59); phone wipes tokens |
| 8.3.1 | Sensitive data in the body, not the URL | partly | invitation and local file links carry the token in the path by design (link from a mail / a short-lived capability); masked in logs since SR-07 |
| 8.3.4 | Sensitive data identified and policy defined | partly | retention periods (ED-62), data export catalogue; DPDP documents are M4-CLD-03 |
| 8.3.7 | Encryption of sensitive data | partly | see V6 |
| 8.3.8 | Personal data subject to retention/deletion | met | `cli person:erase`, `tenant:purge`, partition drops (ED-62) |

### V9 Communications

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 9.1.1 | TLS for all client connectivity | partly | `__Host-` Secure cookies, HSTS (one year, subdomains) and `upgrade-insecure-requests` sent by the three static servers behind HTTPS (tested); production refuses the insecure dev cookie (ED-30); TLS termination is the Cloud edge (M4-CLD-01, section 8a) |
| 9.1.2 / 9.1.3 | Strong TLS configuration | not yet assessable | the Cloud load balancer's policy (M4-CLD-01) |
| 9.2.1 | Trusted certificates for outbound connections | met | Node defaults; HIBP over HTTPS |
| 9.2.2 | TLS to back-end services | partly | managed Postgres TLS and SMTP TLS are configuration (M4-CLD-01) |
| (mobile) | Cleartext only in development | met | `apps/mobile/src/lib/config.ts:16`, `packages/schemas/src/mobile.ts:73-78`; no `usesCleartextTraffic` |

### V10 Malicious code

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 10.2.1-10.2.4 | No back doors, time bombs, phone-home | met | code review; the only outbound call is the optional HIBP check |
| 10.3.1 | Auto-update integrity | met | the phone app updates through the stores / Expo; no self-updater in the API |
| 10.3.2 | Integrity of dependencies | met | lockfile, exact pins, `minimumReleaseAge`, audit gate (section 5), SBOM per image |

### V11 Business logic

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 11.1.1 | Sequential processing of business flows | met | custody state machine, If-Match versions, Idempotency-Key (M1-PLAT-02, `api-conventions.e2e.test.ts`) |
| 11.1.2 | Business limits (rate) | met **since 0.5.5** | auth throttles, one data export at a time, 5 pending exports, `IMPORT_MAX_CONCURRENT`; per-organisation request limit for API keys (ED-75, `RATE_LIMIT_PER_MINUTE`) |
| 11.1.4 | Anti-automation for excessive calls | partly | as above; the Cloud edge/WAF rate limit is M4-CLD-01 |
| 11.1.5 | Business logic limits and validation | met | last-administrator protection, grants never above the grantor (`users.service.ts:295-318`) |

### V12 Files and resources

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 12.1.1 | Large files refused | met | exact size signed into the presign (`storage/s3-storage.ts:107-118`), tiers (`files/settings.ts`) |
| 12.1.2 | Compressed files checked against decompression limits | met **since SR-06** | XLSX caps (`importer/xlsx-reader.ts`); images `limitInputPixels` (`files/pipeline.ts:308-345`) |
| 12.2.1 | File content matches type | met | magic-byte sniff on confirm, extension must match (`files/content.ts`) |
| 12.3.1-12.3.6 | Path traversal, LFI, RFI, SSRF via file names | met | tenant-prefixed regex keys (`storage/keys.ts:15, 66-76`), `safeName` in the archive (`data-export/archive-builder.ts:79-92`) |
| 12.4.1 | Files stored outside the web root, not executable | met | S3 / storage root; served as attachment with `default-src 'none'; sandbox` |
| 12.4.2 | Anti-virus | met | ClamAV, downloads only when `clean` (`attachments.service.ts:510-517`); see SR-17 for the production flag |
| 12.5.1 / 12.5.2 | Only intended file types served; Content-Disposition | met | `storage/headers.ts:23-45` |
| 12.6.1 | SSRF allow-list for outbound URLs | met | no user-controlled outbound URL |

### V13 API and web services

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 13.1.1 | Same encoding and parsers across components | met | JSON only (forms on the two payment URLs); 415 for other bodies (`app.ts`, since B.160) |
| 13.1.3 | No sensitive data in API URLs | partly | see 8.3.1 |
| 13.1.4 | Authorisation decisions at the URI and resource level | met | route rule + resource checks (V4) |
| 13.1.5 | Requests with unexpected content types rejected | met | `app.ts`, `body-types.e2e.test.ts` (B.160) |
| 13.2.1 | RESTful methods authorised per method | met | rule per route and method (`route-rules.test.ts`) |
| 13.2.2 | JSON schema validation | met | zod from the contract |
| 13.2.3 | CSRF for cookie-authenticated RESTful services | met | V4 4.2.2 |
| 13.2.5 | Content-Type checked | met | 415 |
| 13.2.6 | Headers and payload trustworthy | met | tenant only from the credential (T-ISO-9); `TRUST_PROXY` default false (T-AUTH-3) |
| 13.4.x | GraphQL | N/A | none |

### V14 Configuration

| Req | Requirement | Status | Evidence |
| --- | ----------- | ------ | -------- |
| 14.1.1 | Secure, repeatable build | met | CI builds the image once, scans it, SBOM (`.github/workflows/ci.yml:400-455`) |
| 14.1.2 | Compiler flags / hardening | N/A | Node |
| 14.1.5 | Integrity verification of the deployment | partly | image digest; signed images are with the Self-hosted edition (section 7a of the backlog) |
| 14.2.1 | Components up to date | met | Dependabot (grouped, cooldown), audit gate; scans section 5 |
| 14.2.2 | Unneeded features removed | met | runtime images without npm/npx, prod dependencies only (`apps/api/Dockerfile:42-74`; the web runtime image holds the export and the static server only); the static servers answer GET and HEAD only (405 otherwise) |
| 14.2.3 | Third-party assets from external hosts with SRI | partly (accepted) | our code is self-hosted; the payment providers' checkout scripts (Razorpay, Cashfree, Paddle) load from their hosts on the plan page only. They are unversioned and change without notice, so SRI would break payments; the CSP limits scripts to exactly those hosts (ED-92) |
| 14.2.4 / 14.2.5 / 14.2.6 | SBOM, component inventory | met | CycloneDX per build |
| 14.3.2 | Debug modes off in production | met | `NODE_ENV=production` start-up checks (insecure cookie, master key, demo seed refuse) |
| 14.3.3 | No version disclosure in headers | met | Fastify sends no `Server`/`X-Powered-By`; `/v1/version` is intentional |
| 14.4.1 | Content-Type with charset | met | JSON and problem+json |
| 14.4.2 | Attachment disposition for API downloads | met | V12 |
| 14.4.3 | CSP | met **since SR-16** (2026-12-17) | API and files `default-src 'none'` (files also `sandbox`); web app, website and docs: enforcing, `default-src 'none'`, per-page script hashes, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action` limited (ED-92); `style-src 'unsafe-inline'` kept for the web app and docs (accepted). Every mock and real e2e run fails on a violation |
| 14.4.4 | `nosniff` | met **since SR-09** | API default; web edge definition; files |
| 14.4.5 | HSTS | met in the repository | `max-age=31536000; includeSubDomains` by the three static servers and the web image behind HTTPS (also on proxied `/v1` answers), tested; to be checked on the real domain (M6-SEC-03) |
| 14.4.6 | Referrer-Policy | met | edge definition; files `no-referrer` |
| 14.4.7 | Anti-framing | met in the repository (SR-11) | `frame-ancestors 'none'` + `X-Frame-Options: DENY` on the three sites and the API; the production web image sends them itself (ED-92) |
| 14.5.1 | Only allowed HTTP methods | met | routes declared per method |
| 14.5.2 | Origin header not used for auth | met | credential only |
| 14.5.3 | CORS allow-list | met | single origin (the web and `/v1` share it at the edge); no CORS opened by the API |
| 14.x (DAST) | Dynamic scan | met for the local stack | OWASP ZAP baseline + API scan nightly (`.github/workflows/dast.yml`, AUDIT B.119); every finding triaged in `docker/zap/*.conf` |

**Not covered by this review** (N/A or out of scope): the Cloud account, network, load balancer, WAF and secrets
manager (not built yet, M4-CLD-01); denial of service at the network layer; physical security; a device-level test
of the phone app (code review and screen tests only); browser-level clickjacking test against the real edge.

### Re-walk 2026-12-17 (AUDIT B.119)

The table above was walked again after the CSP, container and DAST work. Changed: 1.2.1, 9.1.1, 11.1.2, 14.2.2, 14.2.3,
14.4.3, 14.4.5, 14.4.7 and the DAST row. Still **partly** or not assessable, with owners:

| Req | What is missing | Owner |
| --- | --------------- | ----- |
| 1.2.2, 9.1.1, 9.1.2/9.1.3, 9.2.2 | TLS between services and at the load balancer: the Cloud network and Coolify set-up | Claude with the Cloud set-up (M4-CLD-01, plan decision 35); founder provides the server |
| 1.6.1, 6.4.1/6.4.2 | A secrets manager and key backup for the master key | Claude (M4-CLD-01); founder chooses where backups live |
| 2.2.3 | A mail when the email address or a sign-in factor changes | Claude (M6) |
| 6.1.1, 8.3.7 | Storage encryption of the managed database and R2 (configuration), no per-organisation key | Claude with the Cloud set-up |
| 7.3.3/7.3.4 | Log shipping and retention in the Cloud | Claude (M4-CLD-01, GlitchTip) |
| 8.3.1, 13.1.3 | Tokens in invitation and file links (by design, masked in logs) | accepted |
| 8.3.4 | DPDP documents | Founder (M4-CLD-03) |
| 11.1.4 | Rate limit and bot control at the edge (WAF) | Claude with the Cloud edge (M6-SEC-03); founder decides on a WAF service |
| 14.1.5 | Signed images | Self-hosted edition (backlog 7a) |
| 14.2.3 | SRI for the providers' scripts (impossible; host allow-list instead) | accepted |
| 14.4.3 | `style-src 'unsafe-inline'` in the web app and docs | accepted (ED-92) |
| SR-12, SR-13 | Deferred findings (section 2) | Claude at the next contract change (SR-12); the M6 pen test (SR-13) |
| (all) | An independent pen test | Founder books it (M6-SEC-02, F-21) |

## 5. Scans (2026-12-04, at `94505e9`, before the fixes; dependencies unchanged since)

| Scan | Result |
| ---- | ------ |
| `pnpm audit --prod --audit-level high` | **0 high, 0 critical**; 2 moderate (minimatch GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) |
| `node scripts/ci/audit.mjs` (all dependencies, expiring allow-list) | **audit OK**: 4 moderate below the gate (minimatch ×2 prod, glob ×2 dev); the allow-list holds no entry that matches |
| gitleaks 8.30.1, history (`.gitleaks.toml`, baseline) | **no leaks**, 816 commits, 28.9 MB |
| gitleaks 8.30.1, working tree (tracked files) | **no leaks**, 17.1 MB |
| Trivy 0.76.2, API image, fixable HIGH/CRITICAL (the CI gate) | **0** (Debian 12.15, 88 packages; every Node package 0) |
| Trivy 0.76.2, secrets and misconfiguration in the image | **0** |
| Image user | `uid=1000(node)`; base image by digest; no npm/npx |

Moderate advisories: minimatch (ReDoS in pattern compilation; patterns come from code, not users) and glob (CLI only,
dev tooling): no exposure; Dependabot will bump them.

## 6. Interim external review before the beta (F-29): recommendation

**Recommended: yes, a short, scoped external test (3-5 days) before the first partner's real data, not instead of the
M6 pen test.**

Reasons:

1. **The highest-severity finding of this review was in the newest feature.** SR-01 combined two features that were
   each correct on their own (an administrator editing an email; Switch organisation trusting the email). That kind
   of cross-feature path is what an outside tester finds and an author's review misses; 0.4.0 added five such surfaces
   at once (operator console, switch, onboarding, two database roles, data export).
2. **Real partner data arrives before M6.** Once a partner's asset and people data is in the shared database, a
   cross-tenant flaw is a reportable incident under the DPDP Act for that partner (M4-CLD-03); the cost of finding it
   after is much higher than a few days of testing now.
3. **This review cannot see the Cloud stack.** TLS, the trusted proxy setting, the edge headers (SR-11), the secrets
   manager, backups and the operator's network access are configuration that does not exist in the repository yet.
   An external test against the staging Cloud stack covers exactly what this review lists as "not covered".
4. **One reviewer, one model family.** Every reviewer of this review, and the authors of the code, are the same kind of
   reviewer; an independent human tester gives the diversity ASVS L2 and partners' procurement questionnaires expect.

Suggested scope, in order: (a) tenant isolation and cross-tenant paths on the staging Cloud stack with two test
organisations (incl. switch, operator console, data export, files and signed links); (b) authentication (web and
phone tokens, MFA, reset, invitations); (c) the edge (TLS, headers, trusted proxy, rate limits). Out of scope: load
and DoS. If the founder decides against it (cost, timing), the compensating controls are: at most 5 design partners
under a written beta agreement, no student or health data in the beta, the M6 pen test kept, and this document's
deferred items closed before general availability.

## 6a. Support console review (ED-82, 2026-12-10)

A new credential type and a cross-organisation feature, so section 7 applies: the support console (M6-TOPS-04,
unreleased in 0.6.6) was reviewed against this document's method before it was built and again on the finished code.
Threats T-SUP-1 to T-SUP-10 in [threat-model.md](threat-model.md) section 8b; verification [AUDIT.md](../AUDIT.md)
B.83.

- **Consent before access (V4).** The only path from the operator console to tenant data is a support session, and a
  session starts and lives only while the organisation's own grant is in force; the console's role cannot write a
  grant (SELECT only on `identity.support_grant_lookup`) and a support session cannot reach Settings > Support access.
  Revocation is checked on the next request, not at the next token refresh.
- **A new credential (V3).** The support cookie follows the tenant and operator cookies (`__Host-`, HttpOnly, Secure,
  opaque 256-bit, SHA-256 at rest) and is stricter: `SameSite=Strict`, no idle extension, at most an hour, never past
  the grant, its own CSRF derivation. Its table is on the sign-in role only (ED-61): the tenant role cannot read a hash
  or forge a session.
- **Re-authentication (V2).** The operator's TOTP is asked again at every start, the time step is spent once, and
  failures are counted like the operator sign-in's; SSO for staff is not available (no vendor) and is recorded as a
  later step; until then this is the same second factor as ED-58, used twice.
- **Least privilege (V4).** The ceiling is the granting Administrator (the API keys' intersection, ED-75); the deny-list
  is fixed in code at every level and checked before the permission; read-only is decided by the HTTP method, so a
  new write route is refused without being listed. Both are tested over every operation of the contract, not a sample.
- **Accountability (V7).** Every request of a support session, reads included, is in the organisation's audit log as
  the named operator marked support and in the operator audit log; changes made with "allow changes" carry
  `actor_type: support`; the customer sees the sessions and their activity and is emailed at each start.
- **Not covered by this review:** abuse by an operator inside a legitimate, customer-approved "allow changes" session
  (mitigated by the defaults, the deny-list and the audit trail, not prevented); the staff identity provider (no vendor);
  the Cloud network controls around the console (T-CL-5, M4-CLD-01).

No finding was opened by this review.

## 6b. Independent security review 2026-12-16: data input and output

An independent reviewer attacked the paths where data enters and leaves the service (outbound HTTP, the Snipe-IT
importer, uploads and the virus scan, presigned URLs, the data export) with throwaway scripts against a live stack.
Every confirmed finding was turned into a regression test that **failed before the fix** and passes after; details,
commits and numbers in [AUDIT.md](../AUDIT.md) (the entry "Independent security review 2026-12-16: data input and
output").

| ID     | Severity | Finding | Status |
| ------ | -------- | ------- | ------ |
| DIO-01 | Medium | **Outbound HTTP had no total deadline.** `timeout` was the socket's idle timeout: a server dripping a byte every 9 s held a webhook attempt for hours inside the job's tenant transaction; the 30 s transaction timeout rolled the attempt back, so failures, backoff and auto-pause never moved and the sweep re-queued it every 5 minutes; two Free organisations could fill every `webhook.deliver` slot. | **Fixed:** a hard total deadline on every outbound request (connect, headers, body; webhooks 10 s, Snipe-IT 30 s); `webhook.deliver` claims in one short transaction, POSTs with none open and records the attempt once in a second (a timed-out attempt is a failure like any other). Tests `outbound.test.ts` (drip), `webhooks.e2e.test.ts` (drip, row not locked during the POST, two jobs of one attempt). |
| DIO-02 | Medium | **The Snipe-IT importer staged unlimited data.** Rows were staged as sent (more than the page size), fetching went on while the source announced full pages and a larger total, answers up to 64 MiB of JSON were parsed. | **Fixed:** rows cut to the page size; 8 MiB answers; per run at most the plan's import rows per kind of object (history ten times that), 1,000,000 records, and the organisation's unfinished runs together at most its file storage or 512 MiB; the run fails with a plain sentence (translated on the web); reading stops when a full page brings nothing new. Tests `client.test.ts`, `snipeit.e2e.test.ts` (flood, bytes, a source ignoring the offset). |
| DIO-03 | Medium | **ClamAV answered OK when its scan limits were exceeded; OOXML/ODF accepted a plain zip.** EICAR inside 21 nested zips, or after 10,050 tiny entries, was marked clean (`AlertExceedsMax` off by default). | **Fixed:** `AlertExceedsMax yes` and `AlertEncryptedArchive yes` in compose, CI and the deployment docs (`Heuristics.Limits.Exceeded.*` / `Heuristics.Encrypted.*` FOUND rejects the upload); an OOXML/ODF upload must show its package in the zip's central directory (read without extracting). Tests `attachments.e2e.test.ts` (both ClamAV cases with a real clamd, EICAR assembled at run time; plain zip as docx and odt), `content.test.ts`, `clamd.test.ts`. |
| DIO-04 | Low | **A presigned upload URL could replace a file after its scan, and the data export shipped it** (read by `scan_status` only). | **Fixed:** the URL signs `If-None-Match: *` (AWS S3 conditional writes, Cloudflare R2 and MinIO answer 412 to a second PUT; a PUT without the header fails the signature); the clients send the listed headers, the phone takes a 412 of a replayed PUT as "already stored"; the export compares the object's ETag with the scanned one and lists a mismatch in `manifest.json` (`files.changed`). Tests `attachments.e2e.test.ts` (second PUT refused, the file unchanged), `data-export.e2e.test.ts`. The bucket's CORS rule must allow the `if-none-match` request header (developer guide). |
| DIO-05 | Info | **IPv4-embedded IPv6 forms** (`::7f00:1`, `::ffff:0:7f00:1`) were not on the private-address list. | **Fixed:** `::/96` and `::ffff:0:0:0/96` refused. Tests `outbound.test.ts`. |
| DIO-06 | Info | **Web photo uploads kept EXIF including GPS** in the stored original (`strip_exif_original` off by default). | **Fixed:** on by default (re-encoded with the orientation applied, every EXIF/GPS field dropped); an organisation that needs the camera's original turns it off. Tests `settings.test.ts`, `attachments.e2e.test.ts`. |
| DIO-07 | Info | **`pnpm audit --prod`: 5 moderate advisories** in the phone's build tooling: minimatch (GHSA-c859-jr93-m5j4) through `@expo/fingerprint` (`^10.2.6`; fixed only in 11.0.8, a major), and css-what (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff) through `react-native-svg` > `css-select@5` (`css-what@^6`; fixed only in 8.1.0, a major released 2026-12-02). | **Not changed:** both fixes are major versions outside their parents' ranges (an override could break the Expo fingerprint and SVG rendering). Not reachable: `@expo/fingerprint` runs at build time over our own project files (no attacker-supplied glob or `escape()` input), and the app renders only its own bundled SVGs (no `SvgXml`/`SvgCss` with outside content), so css-what never parses an attacker's selector. Neither is in the API, web or website runtime. Re-check when Expo SDK and react-native-svg move to the fixed majors. |

## 6c. Independent review: authentication and sessions (2026-12-16)

An independent review of authentication and sessions (part (b) of section 6's recommendation) ran the reviewer's own
scripts against a running stack. Every confirmed finding is fixed with a regression test that failed before the fix;
details, tests and numbers in [AUDIT.md](../AUDIT.md) B.110; design notes in [auth-security.md](auth-security.md).

| Id | Severity | Finding | Fix |
| --- | --- | --- | --- |
| H1 | High | A browser or phone sign-in opened with the password alone (limited while the organisation required MFA) became a full sign-in once the real person enrolled; the phone could refresh for 90 days. Same after an Administrator's MFA reset and a new enrolment. | A sign-in that never passed the second factor is refused (and revoked) while the login has one; confirming an enrolment ends every other sign-in of the person. |
| M1 | Medium | Every lockout was check-then-count: 100 parallel guesses were all evaluated (login, second factor, switch of organisation, deletion confirmation, re-authentication, enrolment, operator sign-in and support start). | `ThrottleService.attempt` reserves the attempt in every counter atomically (per-bucket advisory lock) before the check; a success hands it back. A switch of organisation also gets a cap of 5 codes per source sign-in. |
| M2 | Medium | The person's cancel link re-activated a login an Administrator had disabled during the deletion. | The disable is kept on the deletion (`previous_status = disabled`); the Administrators are notified when a person cancels (`user.account_deletion_cancelled`). |
| M3 | Medium | Anybody knowing an operator's email locked the operator console from any address; tenants saw the operator's email. | Operator sign-in counted per email and address, a much higher account-wide cap, and a low lock fed only by wrong codes after the right password; tenants see the operator's name and the team's support address (`operator_email` deprecated). |
| M4 | Medium | The one-Free-organisation rule and the daily limit per email could be raced. | Check and creation run one at a time per email (`ThrottleService.lease`); plus-addressing is one mailbox for that rule (INFO 4). |
| L1 | Low | Invalid credentials were not throttled and each wrote a security-log row. | Per address and minute: `429` over `AUTH_INVALID_CREDENTIALS_PER_IP_PER_MINUTE`, one log row per kind plus one count. |
| L2 | Low | The first MFA enrolment on a limited session needed no re-authentication. | The password is asked again; the "MFA enabled" mail says what to do if it was not you. Residual: a password holder can still enrol first (mail and reset are the remedy; a mailbox step is a follow-up). |
| INFO 1 | Info | Open redirect in the local static server's `--redirect-slash`. | `Location` from the encoded path; a path decoding to `//` or `/\` is refused. |
| INFO 3 | Info | The website's static server lacked anti-framing and HSTS. | The app's header set (HSTS over HTTPS), documented for the production edge in ADR 0002. |
| INFO 5, 6 | Info | A password reset keeps the API keys; an idle operator console does not end a support session. | Documented (auth-security.md, guide 07, operator-console.md); behaviour unchanged. |

The tenant-isolation review of the same day found that the MFA policy "admins" missed location-scoped
Administrators; fixed in the same change (the policy reads the roles as stored, whatever the scope).

## 6d. Independent review: tenant isolation and authorisation (2026-12-16)

An independent reviewer read `main` at `783884fd` (0.8.2 unreleased) with an adversarial brief for tenant isolation
and authorisation and confirmed each finding with a throwaway test against a live stack. The authentication findings
and the file, webhook and import findings of the same review are fixed and recorded separately. Fixed and verified
in [AUDIT.md](../AUDIT.md) **B.111**; every fix has a regression test that failed before it.

| Id | Severity | Finding | Fix |
| -- | -------- | ------- | --- |
| TI-1 | Medium | **A location administrator received organisation-only notifications.** The recipients of a notification "for the holders of a permission" were matched against the role's raw permission list, ignoring the assignment's scope, and `keepInScope` filtered only assets, stock, models and licences. A location-scoped Administrator (`*` at one site) got `webhook_endpoint.paused` with the endpoint's full URL (which can carry the receiver's token), `user.account_deleted`, the plan notices and `support.session_started`, in the bell and by e-mail. | Holders are resolved through `grantPermissions` (a location-scoped grant never holds an org-only permission, as in authorisation); `keepInScope` keeps only org-wide users, and the users an entry addresses personally, for every subject that is not location-bound, also when an administrator re-addresses a type to roles. The webhook notification names the host only. Test: `test/isolation/notification-scope.e2e.test.ts`, a replay over every entry of `NOTIFICATION_SUBSCRIPTIONS` that fails for a subscription without a case. |
| TI-2 | Low | **An API key could grant and revoke support access.** A key with `organisation:manage` granted `allow_changes` for 7 days (`201`) and revoked a grant (`204`). | The writes of Settings > Support access need a browser session; an API key or the phone app's sign-in gets `403` (documented in the contract), like the data export (SR-02). |
| TI-3 | Low | **`operator:reset` left the operator's support sessions running, and the authentication of a support session never looked at the operator account.** | A reset ends the operator's support sessions (as `operator:disable` does); the session lookup joins `identity.operator_account` and accepts a session only while its operator is `active` (migration 0850: the sign-in role reads the id and status columns only). |
| TI-4 | Info | **`app_user` reads every organisation's directory row and plan columns.** | Needed (pre-tenant resolution, the scheduler's and worker's fan-out, entitlements read outside a tenant transaction, provisioning); no change. Reasons in [database-roles.md](database-roles.md). |

Still open (founder decision): the operator console is served from the same origin as the customers' web app; a
separate origin for it would keep a script injected into the web app away from an operator's session. Recorded in
AUDIT section C. The web CSP's `script-src` (SR-16) is in place since 2026-12-17 (ED-92) and lowers that risk.

## 7. Keeping this current

Re-run sections 2 to 5 before general availability (M6) and after any new credential type, cross-organisation
feature or outbound integration; the threat model's section 10 applies.
