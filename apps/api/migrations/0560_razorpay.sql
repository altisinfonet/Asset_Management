-- 0560_razorpay [M6-BILL-01, M6-BILL-03; ED-79; plan decision 33]: card plans paid through Razorpay subscriptions.
--
-- The plan row (`identity.tenant_plan`, 0510) stays the one source of entitlements: a verified Razorpay payment writes
-- it (`payment = 'card'`, `provider = 'razorpay'`, `provider_ref` = the subscription id) exactly like the fake provider
-- did, and a failed renewal, a halt or a cancellation sets its `contract_end` and `grace_days` so that ED-77's lapse
-- rule (worked out on every read) moves the organisation to the Free limits after the grace. These two tables hold
-- what the provider adds:
--
--   - `identity.billing_subscription`: one row per Razorpay subscription WE created (a checkout): the organisation it
--     belongs to (`tenant_id`; null while a sign-up's organisation does not exist yet, then `signup_id` names the
--     sign-up request that pays), the plan and interval it was created for and the provider's plan id (checked against
--     the configuration on every verification), the provider's status and current period, whether a payment was
--     verified (`verified_at`, from the checkout's signature or a signed webhook: never from the browser's word), the
--     payment failure, a cancellation at the period end, and the newest event applied. A subscription is only ever
--     looked up by its id in THIS table, so an organisation can never take over another's subscription through the
--     notes of a payment or an id typed into a request.
--   - `identity.billing_event`: the id of every signed webhook event received (`X-Razorpay-Event-Id`), with what was
--     done with it: a replay or a second delivery of the same event is recognised and changes nothing. No payload is
--     kept (it can carry the payer's email and phone).
--
-- Who touches them (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the checkouts, the confirmation and the webhook run on the sign-in pool, which already writes the
--     plan row): SELECT, INSERT, UPDATE on both; INSERT on `identity.operator_audit`, so a plan change caused by
--     Razorpay is written to the operator audit log in the same transaction as the plan row;
--   - `app_operator` (the console shows an organisation's subscription, read-only): SELECT on both;
--   - `app_retention`: SELECT, DELETE (deleted with the organisation);
--   - no tenant role (`app_user`) has any grant.
--
-- Non-tenant tables (control plane): no RLS, classified with a reason. Expand-only (ED-64): new tables and grants.
-- Migration range 0560-0579 belongs to the Razorpay payments.

create table identity.billing_subscription (
  id                   uuid primary key,
  provider             text not null check (provider in ('razorpay')),
  subscription_id      text not null unique check (length(subscription_id) between 1 and 100),
  tenant_id            uuid references identity.tenant_directory (tenant_id),
  signup_id            uuid,
  plan_key             text not null check (plan_key in ('starter','pro')),
  billing_interval     text not null check (billing_interval in ('monthly','yearly')),
  provider_plan_id     text not null check (length(provider_plan_id) between 1 and 100),
  status               text not null default 'created'
                         check (status in ('created','authenticated','active','pending','halted','cancelled',
                                           'completed','expired','paused')),
  short_url            text check (short_url is null or length(short_url) <= 500),
  verified_at          timestamptz,
  payment_id           text check (payment_id is null or length(payment_id) <= 100),
  current_start        timestamptz,
  current_end          timestamptz,
  cancel_at_period_end boolean not null default false,
  payment_failed_at    timestamptz,
  replaces_id          uuid references identity.billing_subscription (id),
  last_event_at        timestamptz,
  created_by           text check (created_by is null or length(created_by) <= 320),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (tenant_id is not null or signup_id is not null)
);
create index billing_subscription_tenant_idx on identity.billing_subscription (tenant_id, created_at desc)
  where tenant_id is not null;
create index billing_subscription_signup_idx on identity.billing_subscription (signup_id)
  where signup_id is not null;
comment on table identity.billing_subscription is
  'non-tenant: control-plane record of a Razorpay subscription created by a checkout (organisation or sign-up it pays for, plan, provider status, verified payment); the plan row stays the entitlement source (ED-79)';

create table identity.billing_event (
  event_id         text primary key check (length(event_id) between 1 and 100),
  provider         text not null check (provider in ('razorpay')),
  event            text not null check (length(event) <= 100),
  subscription_id  text check (subscription_id is null or length(subscription_id) <= 100),
  tenant_id        uuid,
  outcome          text not null check (length(outcome) <= 60),
  event_created_at timestamptz,
  received_at      timestamptz not null default now()
);
create index billing_event_received_idx on identity.billing_event (received_at desc);
create index billing_event_tenant_idx on identity.billing_event (tenant_id) where tenant_id is not null;
comment on table identity.billing_event is
  'non-tenant: the id of every signed payment-provider webhook event received and what was done with it (replay and duplicate safety); no payload is kept (ED-79)';

-- Grants: explicit, per table.
grant select, insert, update on identity.billing_subscription, identity.billing_event to app_identity;
grant insert                 on identity.operator_audit                                to app_identity;
grant select                 on identity.billing_subscription, identity.billing_event to app_operator;
grant select, delete         on identity.billing_subscription, identity.billing_event to app_retention;
