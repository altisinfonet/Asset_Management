-- 0520_signup [M6-TOPS-01, M6-TOPS-03; ED-78]: public self-service sign-up.
--
-- A person signs up with a name, an email, a password and an organisation name. Nothing is created until the email
-- is verified: the request waits here, with the password already hashed (argon2id, the hash only) and the SHA-256 of
-- the single-use link sent by mail. Verifying the link creates the organisation (bootstrapTenant, the one code path
-- of the CLI and the operator console) on the Free plan, the person as its active Administrator, and signs them in.
--
--   - `identity.signup_request`: one row per sign-up. `status`: `pending` (mail sent, not verified), `needs_approval`
--     (verified, but the email already created a Free organisation: decision 30; a paid plan or an operator's
--     approval continues it), `approval_requested` (the person asked us to approve), `completed` (the organisation
--     exists), `expired`. The password hash and the link hash are cleared when the request completes or expires;
--     rows are deleted 30 days after they end. The daily limits (per email and per address, sign-ups and
--     organisations created) are counted from this table.
--   - `identity.signup_funnel`: the activation funnel's sign-up events (`signup_started`, `email_verified`,
--     `organisation_created`, `checkout_completed`) with the organisation when it exists: no email, no address. The
--     later steps (first asset, 100 assets, first label) are the activation timestamps the operator console already
--     copies into `identity.tenant_overview` (ED-60).
--
-- Who touches them: the sign-in role `app_identity` (the sign-up routes are public routes of the api, before any
-- organisation exists) reads and writes the requests and appends funnel events; the operator console's role reads
-- both (approvals waiting, the funnel). No tenant role has any grant. Non-tenant tables (control plane): no RLS.
-- Expand-only (ED-64). Migration range 0520-0529 belongs to self-service sign-up.

create table identity.signup_request (
  id                uuid primary key,
  email             text not null check (email = lower(email) and length(email) between 3 and 320),
  display_name      text not null check (length(display_name) between 1 and 200),
  organisation_name text not null check (length(organisation_name) between 1 and 200),
  password_hash     text,
  token_hash        bytea unique,
  status            text not null default 'pending'
                    check (status in ('pending','needs_approval','approval_requested','completed','expired')),
  plan_key          text check (plan_key is null or plan_key in ('free','starter','pro')),
  ip                inet,
  user_agent        text check (user_agent is null or length(user_agent) <= 500),
  send_count        integer not null default 1 check (send_count >= 0),
  last_sent_at      timestamptz,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  verified_at       timestamptz,
  approval_requested_at timestamptz,
  completed_at      timestamptz,
  tenant_id         uuid,
  check ((status in ('completed','expired')) or password_hash is not null)
);
create index signup_request_email_idx on identity.signup_request (email, created_at desc);
create index signup_request_ip_idx on identity.signup_request (ip, created_at desc) where ip is not null;
create index signup_request_waiting_idx on identity.signup_request (approval_requested_at desc)
  where status in ('needs_approval','approval_requested');
comment on table identity.signup_request is
  'non-tenant: a self-service sign-up waiting for its email to be verified (or for a paid plan or an operator''s approval); password hash and link hash only (ED-78)';

create table identity.signup_funnel (
  id         uuid primary key,
  at         timestamptz not null default now(),
  event      text not null check (event in ('signup_started','email_verified','organisation_created','checkout_completed')),
  signup_id  uuid,
  tenant_id  uuid
);
create index signup_funnel_at_idx on identity.signup_funnel (at desc);
comment on table identity.signup_funnel is
  'non-tenant: activation funnel events of self-service sign-up (no email, no address); the later steps are the activation timestamps of tenant_overview (ED-78)';

grant select, insert, update, delete on identity.signup_request to app_identity;
grant insert                         on identity.signup_funnel  to app_identity;
grant select                         on identity.signup_request to app_operator;
grant select                         on identity.signup_funnel  to app_operator;
-- The retention role deletes an organisation's completed sign-up and its funnel events with the organisation (ED-62).
grant select, delete                 on identity.signup_request, identity.signup_funnel to app_retention;
