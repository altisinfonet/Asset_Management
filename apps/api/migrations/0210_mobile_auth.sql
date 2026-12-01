-- 0210_mobile_auth [M3-AUTH-01, ED-44]: sign-in for the Expo app. Authorization code + PKCE (S256)
-- against the first-party sign-in (password, TOTP or recovery code), a short-lived access token and a
-- rotating refresh token. Every table here is a pre-authentication lookup in `identity`: NO RLS by
-- design (the tenant is not known when a token arrives), hashes and ids only, classified `non-tenant`
-- with a reason (app.schema_lint, 0008). ED-05 applies: the auth module is the only code that touches them.
--
-- A signed-in phone IS a session: one `identity.session` row per device sign-in (client_kind 'mobile'),
-- so it is listed with the browsers (GET /v1/auth/sessions, GET /v1/users/{id}/sessions) and every
-- existing revocation (sign out, sign out everywhere, revoke one, password change, MFA reset, user
-- disabled) ends it. The row is the refresh-token FAMILY: rotation keeps the row, a replayed refresh
-- token revokes it. A mobile session has no cookie token (token_hash is null); its tokens are rows of
-- identity.mobile_token that die with it.

-- ---------------------------------------------------------------------------- the session row
alter table identity.session alter column token_hash drop not null;
alter table identity.session
  add column client_kind     text not null default 'browser',
  add column client_id       text,
  add column device_id       text,
  add column device_name     text,
  add column device_platform text;
alter table identity.session add constraint session_client_kind_check
  check (client_kind in ('browser', 'mobile'));
alter table identity.session add constraint session_client_shape_check check (
  (client_kind = 'browser' and token_hash is not null and client_id is null and device_id is null
     and device_name is null and device_platform is null)
  or
  (client_kind = 'mobile' and token_hash is null and client_id is not null and device_id is not null
     and device_platform is not null));
alter table identity.session add constraint session_device_id_check
  check (device_id is null or device_id ~ '^[A-Za-z0-9._:-]{8,128}$');
alter table identity.session add constraint session_device_name_check
  check (device_name is null or length(device_name) between 1 and 100);
alter table identity.session add constraint session_device_platform_check
  check (device_platform is null or device_platform in ('ios', 'android', 'other'));
alter table identity.session add constraint session_client_id_check
  check (client_id is null or client_id ~ '^[a-z0-9][a-z0-9._-]{2,63}$');
-- A device's live sign-ins (a new sign-in on the same device ends the previous one).
create index session_device_idx on identity.session (tenant_id, user_id, device_id)
  where client_kind = 'mobile' and revoked_at is null;

-- ------------------------------------------------- the MFA challenge of a mobile sign-in in progress
-- Same challenge table as the browser login. A mobile challenge remembers the authorization request
-- (client, redirect URI, PKCE challenge, device) so that the code issued after the second factor is
-- bound to it; the browser verify endpoint refuses a mobile challenge and vice versa.
alter table identity.mfa_challenge add column mobile_request jsonb;
alter table identity.mfa_challenge add constraint mfa_challenge_mobile_request_check
  check (mobile_request is null or jsonb_typeof(mobile_request) = 'object');

-- ------------------------------------------------------------------------ authorization codes
-- Issued by POST /v1/auth/mobile/authorize (and .../authorize/mfa) after the password and, when
-- enrolled, the second factor; redeemed once by POST /v1/auth/mobile/token with the PKCE verifier.
-- Only the SHA-256 of the code is stored; 60 seconds; single use (consumed_at).
create table identity.mobile_auth_code (
  code_hash       bytea primary key,
  tenant_id       uuid not null,
  user_id         uuid not null,
  client_id       text not null check (client_id ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  redirect_uri    text not null check (length(redirect_uri) between 1 and 300),
  -- BASE64URL(SHA-256(code_verifier)), no padding: always 43 characters. Only S256 exists.
  code_challenge  text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  device_id       text not null check (device_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  device_name     text check (device_name is null or length(device_name) between 1 and 100),
  device_platform text not null check (device_platform in ('ios', 'android', 'other')),
  mfa_verified    boolean not null,
  expires_at      timestamptz not null,
  consumed_at     timestamptz,
  -- The sign-in the code was redeemed for: a second redemption (code replay) revokes it.
  session_id      uuid references identity.session (id) on delete set null,
  check (session_id is null or consumed_at is not null),
  ip              inet,
  user_agent      text,
  created_at      timestamptz not null default now(),
  foreign key (tenant_id, user_id) references app.user_account (tenant_id, id)
);
create index mobile_auth_code_expiry_idx on identity.mobile_auth_code (expires_at);
comment on table identity.mobile_auth_code is
  'non-tenant: a mobile authorization code is redeemed before any tenant context exists (hash + ids + PKCE challenge only)';

-- ----------------------------------------------------------------------- access and refresh tokens
-- The bearer access token (about 15 minutes) and the refresh token of a mobile session. Only SHA-256
-- hashes. A refresh token is used once: `rotated_at` marks it spent, and presenting a spent one again
-- (replay) revokes the session, which kills every token of the family.
create table identity.mobile_token (
  token_hash bytea primary key,
  session_id uuid not null references identity.session (id) on delete cascade,
  kind       text not null check (kind in ('access', 'refresh')),
  expires_at timestamptz not null,
  rotated_at timestamptz,
  created_at timestamptz not null default now(),
  check (kind = 'refresh' or rotated_at is null)
);
create index mobile_token_session_idx on identity.mobile_token (session_id);
create index mobile_token_expiry_idx on identity.mobile_token (expires_at);
comment on table identity.mobile_token is
  'non-tenant: a bearer token hash must resolve to its session (tenant, user) before the tenant transaction can open';

-- ------------------------------------------------------------------- security log event types
alter table identity.security_event drop constraint security_event_event_type_check;
alter table identity.security_event add constraint security_event_event_type_check check (event_type in (
  'login_failed','api_key_invalid','session_invalid','tenant_inactive','other',
  'account_locked','mfa_failed','password_reset_requested','password_reset_failed',
  'invitation_token_invalid','csrf_rejected','throttled',
  -- 0210 (M3-AUTH-01)
  'mobile_grant_invalid','refresh_token_reused','access_token_invalid'));

grant select, insert, update, delete on identity.mobile_auth_code to app_user;
grant select, insert, update, delete on identity.mobile_token     to app_user;
