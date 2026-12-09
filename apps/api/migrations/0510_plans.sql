-- 0510_plans [M6-BILL-02, M6-BILL-05; ED-77]: each organisation's plan in the control plane.
--
-- Until now every organisation was on the placeholder plan `beta` of the entitlements stub (M1-TEN-07): every module
-- on, no limit. There is no such exemption any more (founder decision 2026-12-09): from this migration every
-- organisation is on a plan, and one WITHOUT a row here is on **Free** (every organisation created before plans, by the
-- CLI, the seed or the operator console, and every new one) until an operator sets another plan with the Plan action. The plan DEFINITIONS (limits and modules per plan) are not data:
-- they live in one place in the code (src/control-plane/plans.ts); this table holds only what differs per
-- organisation:
--   - `plan_key`: free, starter, pro, enterprise;
--   - `payment`: how it is paid: `card` (self-service through the payment provider), `invoiced` (by us, a quote and an
--     invoice or purchase order: decision 31), `none` (Free, or a plan given without payment);
--   - limit overrides (`asset_limit`, `user_limit`; null = the plan's own) and add-ons (`saml`);
--   - the contract (`contract_start`, `contract_end`, `grace_days`; null grace = PLAN_GRACE_DAYS): after the end
--     without renewal, and the grace, the organisation gets the Free limits (worked out on every read, never by a
--     job that might not run); `reminders_sent` holds the reminder days (30, 7) already mailed to the operators for
--     the current end date, `lapse_recorded_at` when the lapse was written to the operator audit log;
--   - `note` (invoice or PO number), `signup_email` (the verified email that created the organisation through
--     self-service sign-up, for "one Free organisation per person", decision 30), the payment provider's reference.
--
-- Who touches it (ED-61, ED-58, ED-62; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_user` (every tenant request and job reads its organisation's entitlements, like the directory's status):
--     SELECT of the plan columns only, never the note, the sign-up email or the provider reference;
--   - `app_identity` (self-service sign-up creates the row; the checkout changes it): SELECT, INSERT, UPDATE;
--   - `app_operator` (the operator console's Plan action and the contract reminders): SELECT, INSERT, UPDATE;
--   - `app_retention`: SELECT, DELETE (deleted with the organisation).
--
-- `identity.free_org_approval`: an operator's approval of ONE more Free organisation for an email (decision 30: an
-- IT contractor who looks after several schools), used up by the sign-up it allowed.
--
-- Non-tenant tables (control plane): no RLS, classified with a reason. Expand-only (ED-64): new tables and grants.
-- Migration range 0510-0519 belongs to plans and entitlements.

create table identity.tenant_plan (
  tenant_id         uuid primary key references identity.tenant_directory (tenant_id),
  plan_key          text not null check (plan_key in ('free','starter','pro','enterprise')),
  payment           text not null default 'none' check (payment in ('card','invoiced','none')),
  asset_limit       integer check (asset_limit is null or asset_limit between 0 and 10000000),
  user_limit        integer check (user_limit is null or user_limit between 1 and 1000000),
  addons            text[] not null default '{}' check (addons <@ array['saml']::text[]),
  contract_start    date,
  contract_end      date,
  grace_days        integer check (grace_days is null or grace_days between 0 and 365),
  note              text check (note is null or length(note) <= 500),
  signup_email      text check (signup_email is null or (signup_email = lower(signup_email) and length(signup_email) <= 320)),
  provider          text check (provider is null or provider in ('fake','stripe','razorpay')),
  provider_ref      text check (provider_ref is null or length(provider_ref) <= 200),
  reminders_sent    integer[] not null default '{}',
  lapse_recorded_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        text check (updated_by is null or length(updated_by) <= 320),
  check (contract_end is null or contract_start is null or contract_end >= contract_start)
);
create index tenant_plan_signup_email_idx on identity.tenant_plan (signup_email) where signup_email is not null;
create index tenant_plan_contract_end_idx on identity.tenant_plan (contract_end) where contract_end is not null;
comment on table identity.tenant_plan is
  'non-tenant: control-plane plan of an organisation (plan, payment way, overrides, add-ons, contract); no row = Free; read before and during tenant work like the directory (ED-77)';
comment on column identity.tenant_plan.asset_limit is
  'Override of the plan''s active-asset limit; null = the plan''s own (src/control-plane/plans.ts).';
comment on column identity.tenant_plan.signup_email is
  'The verified email that created the organisation through self-service sign-up (one Free organisation per person, decision 30, ED-78).';

create table identity.free_org_approval (
  id             uuid primary key,
  email          text not null check (email = lower(email) and length(email) between 3 and 320),
  approved_by    uuid not null references identity.operator_account (id),
  approved_at    timestamptz not null default now(),
  note           text check (note is null or length(note) <= 500),
  used_at        timestamptz,
  used_tenant_id uuid
);
create index free_org_approval_open_idx on identity.free_org_approval (email) where used_at is null;
comment on table identity.free_org_approval is
  'non-tenant: an operator''s approval of one more Free organisation for an email (decision 30); used up by the sign-up it allowed (ED-78)';

-- Grants: explicit, per table.
grant select (tenant_id, plan_key, payment, asset_limit, user_limit, addons, contract_start, contract_end, grace_days)
                              on identity.tenant_plan       to app_user;
grant select, insert, update  on identity.tenant_plan       to app_identity;
grant select, insert, update  on identity.tenant_plan       to app_operator;
grant select, delete          on identity.tenant_plan       to app_retention;
grant select, update          on identity.free_org_approval to app_identity;
grant select, insert          on identity.free_org_approval to app_operator;
