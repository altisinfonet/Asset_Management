-- 0780_payment_providers [M6-BILL-01, M6-BILL-03, M6-BILL-05; ED-85; plan decision 36 (founder 2026-12-14)]: several
-- payment providers managed by the operator; our own subscriptions, renewals, mandates, payments, GST invoices and
-- credit notes. The providers only RECEIVE payments (and give them back for a refund): plans, prices, periods,
-- renewals, dunning, the grace, invoices and their numbers are ours.
--
-- Control plane (schema identity, no RLS, each table classified "non-tenant" with its reason): a payment belongs to an
-- organisation, but it is made before the organisation exists (sign-up pays first, ED-79), it is acted on by the
-- provider's webhook and by the scheduler (no tenant context), and the invoices are OUR records as the supplier (GST:
-- kept 8 years, so they are NOT deleted with the organisation, see below). Tenant roles (`app_user`) have no grant.
--
--   identity.payment_provider   a provider account the operator added (kind, label, mode, the PUBLIC key id, the
--                               secrets as EnvelopeSecretBox ciphertext with their last 4 characters, enabled or
--                               disabled, the last connection test); removed = `removed_at` (kept for the payments
--                               that name it; its ciphertext is cleared)
--   identity.payment_route      the operator's routing rules: an ordered list of providers, optionally per currency
--                               and/or country; the customer sees one checkout and never chooses
--   identity.plan_subscription  the subscription per organisation (or per sign-up until its organisation exists): plan,
--                               interval, currency, price, status, current period, renewal schedule, grace, the
--                               provider and mandate it renews with; the sweep of paid but unfinished sign-ups (ED-81)
--   identity.payment_mandate    the saved payment method at a provider (card e-mandate, UPI AutoPay): the provider's
--                               customer and token ids, the maximum amount, its status
--   identity.billing_payment    every payment we asked for: first, renewal, approval of a renewal; amounts (taxable,
--                               tax, total, minor units), the provider's order and payment ids, status, refunds
--   identity.payment_event      the id of every signed webhook event received PER PROVIDER (replay and duplicates);
--                               no payload kept
--   identity.billing_profile    the organisation's billing details (legal name, address, state for the place of
--                               supply, optional GSTIN, invoice email), entered in Settings > Plan and billing
--   identity.invoice_series     the next number of each invoice series (one per kind and financial year): taken in
--                               the transaction that writes the invoice, so a rolled-back invoice gives its number
--                               back and the series has no gap (GST rule 46: unique, consecutive)
--   identity.billing_invoice    our GST tax invoices and credit notes: number, the supplier's and customer's details
--                               as issued (snapshots), place of supply, CGST/SGST or IGST, the PDF's storage key
--
-- identity.tenant_plan.provider widens to the new provider kinds (the plan row stays the one entitlement source, ED-77).
--
-- Who touches them (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (checkout, confirmation, webhooks, the renewal scheduler and the customer's billing details run on
--     the sign-in pool, which already writes the plan row): SELECT on providers and routes (to route and to decrypt
--     the keys; never writes them); SELECT, INSERT, UPDATE on subscriptions, mandates, payments, events, profiles,
--     series and invoices;
--   - `app_operator` (the operator console): SELECT, INSERT, UPDATE on providers; SELECT, INSERT, UPDATE, DELETE on
--     routes; SELECT on subscriptions, mandates and payments (which provider each organisation uses; the counts that
--     refuse a removal; the paid but unfinished sign-ups) and column UPDATE of the manual refund's resolution;
--   - `app_retention`: SELECT, DELETE on subscriptions, mandates, payments, events and profiles (with the
--     organisation). Invoices, credit notes and the series are never deleted by the purge (statutory retention): they
--     carry their own copy of the customer's details and no foreign key to the organisation.
--
-- Expand-only (ED-64): new tables, a widened check, grants. Migration range 0780-0799 belongs to the payments engine.

create table identity.payment_provider (
  id                 uuid primary key,
  kind               text not null check (kind in ('razorpay','stripe','cashfree','payu','fake')),
  label              text not null check (length(label) between 1 and 80),
  mode               text not null check (mode in ('test','live')),
  status             text not null default 'disabled' check (status in ('enabled','disabled')),
  key_id             text check (key_id is null or length(key_id) between 1 and 200),
  secret_ciphertext  bytea,
  secret_hints       jsonb not null default '{}'::jsonb,
  settings           jsonb not null default '{}'::jsonb,
  last_tested_at     timestamptz,
  last_test_ok       boolean,
  last_test_error    text check (last_test_error is null or length(last_test_error) <= 300),
  created_at         timestamptz not null default now(),
  created_by         text not null check (length(created_by) <= 320),
  updated_at         timestamptz not null default now(),
  updated_by         text not null check (length(updated_by) <= 320),
  removed_at         timestamptz,
  removed_by         text check (removed_by is null or length(removed_by) <= 320),
  check (removed_at is null or (status = 'disabled' and secret_ciphertext is null))
);
comment on table identity.payment_provider is
  'non-tenant: a payment provider account added by the operator (keys as EnvelopeSecretBox ciphertext, shown only by their last 4 characters); providers only receive payments (ED-85)';

create table identity.payment_route (
  id           uuid primary key,
  position     integer not null check (position between 1 and 1000),
  provider_id  uuid not null references identity.payment_provider (id),
  currency     text check (currency is null or currency ~ '^[A-Z]{3}$'),
  country      text check (country is null or country ~ '^[A-Z]{2}$'),
  updated_at   timestamptz not null default now(),
  updated_by   text not null check (length(updated_by) <= 320),
  unique (position)
);
comment on table identity.payment_route is
  'non-tenant: the operator''s routing rules, in order: the first enabled provider whose currency and country match takes a new checkout (ED-85)';

create table identity.plan_subscription (
  id                    uuid primary key,
  reference             text not null unique check (reference ~ '^sub_[0-9a-f]{32}$'),
  tenant_id             uuid,
  signup_id             uuid,
  created_by            text not null check (length(created_by) <= 320),
  customer_name         text check (customer_name is null or length(customer_name) <= 200),
  customer_email        text check (customer_email is null or length(customer_email) <= 320),
  plan_key              text not null check (plan_key in ('starter','pro')),
  billing_interval      text not null check (billing_interval in ('monthly','yearly')),
  currency              text not null check (currency ~ '^[A-Z]{3}$'),
  price                 bigint not null check (price > 0),
  provider_id           uuid references identity.payment_provider (id),
  provider_kind         text not null check (provider_kind in ('razorpay','stripe','cashfree','payu','fake')),
  mandate_id            uuid,
  status                text not null default 'incomplete'
                          check (status in ('incomplete','active','pending_approval','past_due','grace','cancelled',
                                            'lapsed','replaced','abandoned')),
  current_period_start  timestamptz,
  current_period_end    timestamptz,
  cancel_at_period_end  boolean not null default false,
  cancel_requested_at   timestamptz,
  next_charge_at        timestamptz,
  renewal_attempts      integer not null default 0 check (renewal_attempts >= 0),
  grace_ends_at         timestamptz,
  payment_failed_at     timestamptz,
  ended_at              timestamptz,
  replaces_id           uuid references identity.plan_subscription (id),
  activated_at          timestamptz,
  abandoned_at          timestamptz,
  refund_status         text check (refund_status is null or refund_status in ('refunded','manual','not_needed')),
  refund_id             text check (refund_id is null or length(refund_id) <= 100),
  refund_note           text check (refund_note is null or length(refund_note) <= 500),
  resolved_at           timestamptz,
  resolved_by           text check (resolved_by is null or length(resolved_by) <= 320),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (tenant_id is not null or signup_id is not null),
  check (status = 'incomplete' or status = 'abandoned' or current_period_end is not null)
);
create index plan_subscription_tenant_idx on identity.plan_subscription (tenant_id, created_at desc)
  where tenant_id is not null;
create index plan_subscription_signup_idx on identity.plan_subscription (signup_id) where signup_id is not null;
create index plan_subscription_due_idx on identity.plan_subscription (next_charge_at) where next_charge_at is not null;
create index plan_subscription_period_idx on identity.plan_subscription (current_period_end)
  where status in ('active','pending_approval','past_due');
create index plan_subscription_grace_idx on identity.plan_subscription (grace_ends_at) where status = 'grace';
create index plan_subscription_unfinished_idx on identity.plan_subscription (activated_at)
  where tenant_id is null and activated_at is not null;
create index plan_subscription_provider_idx on identity.plan_subscription (provider_id, status);
comment on table identity.plan_subscription is
  'non-tenant: our subscription of an organisation (or of a sign-up until its organisation exists): plan, period, renewal, grace; renewed by us through a saved payment method (ED-85)';

create table identity.payment_mandate (
  id                    uuid primary key,
  provider_id           uuid references identity.payment_provider (id),
  provider_kind         text not null check (provider_kind in ('razorpay','stripe','cashfree','payu','fake')),
  subscription_id       uuid not null references identity.plan_subscription (id),
  tenant_id             uuid,
  provider_customer_id  text check (provider_customer_id is null or length(provider_customer_id) <= 100),
  provider_token_id     text check (provider_token_id is null or length(provider_token_id) <= 100),
  method                text not null default 'unknown' check (method in ('card','upi','emandate','unknown')),
  label                 text check (label is null or length(label) <= 100),
  max_amount            bigint not null check (max_amount > 0),
  currency              text not null check (currency ~ '^[A-Z]{3}$'),
  status                text not null default 'pending'
                          check (status in ('pending','active','paused','cancelled','rejected')),
  confirmed_at          timestamptz,
  cancelled_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index payment_mandate_subscription_idx on identity.payment_mandate (subscription_id);
create index payment_mandate_provider_idx on identity.payment_mandate (provider_id, status);
create unique index payment_mandate_token_idx on identity.payment_mandate (provider_id, provider_token_id)
  where provider_token_id is not null;
comment on table identity.payment_mandate is
  'non-tenant: a saved payment method (card e-mandate, UPI AutoPay) at a provider that our scheduler charges on renewal (ED-85)';

create table identity.billing_payment (
  id                   uuid primary key,
  subscription_id      uuid not null references identity.plan_subscription (id),
  tenant_id            uuid,
  provider_id          uuid references identity.payment_provider (id),
  provider_kind        text not null check (provider_kind in ('razorpay','stripe','cashfree','payu','fake')),
  kind                 text not null check (kind in ('first','renewal')),
  attempt              integer not null default 1 check (attempt >= 1),
  period_start         timestamptz,
  period_end           timestamptz,
  currency             text not null check (currency ~ '^[A-Z]{3}$'),
  amount_taxable       bigint not null check (amount_taxable > 0),
  amount_tax           bigint not null check (amount_tax >= 0),
  amount_total         bigint not null check (amount_total = amount_taxable + amount_tax),
  status               text not null default 'created'
                         check (status in ('created','pending','requires_approval','paid','failed','cancelled')),
  provider_order_id    text check (provider_order_id is null or length(provider_order_id) <= 100),
  provider_payment_id  text check (provider_payment_id is null or length(provider_payment_id) <= 100),
  charge_at            timestamptz,
  requested_at         timestamptz,
  checked_at           timestamptz,
  paid_at              timestamptz,
  failed_at            timestamptz,
  failure_reason       text check (failure_reason is null or length(failure_reason) <= 300),
  refunded_amount      bigint not null default 0 check (refunded_amount >= 0 and refunded_amount <= amount_total),
  refund_id            text check (refund_id is null or length(refund_id) <= 100),
  refunded_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- one open or paid payment per subscription and period: the scheduler's renewal is idempotent per period; a failed
-- or cancelled attempt leaves room for the next one
create unique index billing_payment_period_open_idx on identity.billing_payment (subscription_id, period_start)
  where status in ('created','pending','requires_approval','paid') and period_start is not null;
create unique index billing_payment_order_idx on identity.billing_payment (provider_id, provider_order_id)
  where provider_order_id is not null;
create unique index billing_payment_provider_payment_idx on identity.billing_payment (provider_id, provider_payment_id)
  where provider_payment_id is not null;
create index billing_payment_subscription_idx on identity.billing_payment (subscription_id, created_at desc);
create index billing_payment_pending_idx on identity.billing_payment (requested_at) where status = 'pending';
comment on table identity.billing_payment is
  'non-tenant: every payment we asked a provider to take (first, renewal, approved renewal) with its amounts, provider ids, status and refunds (ED-85)';

create table identity.payment_event (
  provider_id   uuid not null references identity.payment_provider (id),
  event_id      text not null check (length(event_id) between 1 and 100),
  event         text not null check (length(event) <= 100),
  payment_id    uuid,
  tenant_id     uuid,
  outcome       text not null check (length(outcome) <= 60),
  received_at   timestamptz not null default now(),
  primary key (provider_id, event_id)
);
create index payment_event_received_idx on identity.payment_event (received_at desc);
create index payment_event_tenant_idx on identity.payment_event (tenant_id) where tenant_id is not null;
comment on table identity.payment_event is
  'non-tenant: the id of every signed webhook event received, per provider, and what was done with it (replay and duplicate safety); no payload kept (ED-85)';

create table identity.billing_profile (
  tenant_id      uuid primary key references identity.tenant_directory (tenant_id),
  legal_name     text not null check (length(legal_name) between 1 and 200),
  address_line1  text not null check (length(address_line1) between 1 and 200),
  address_line2  text check (address_line2 is null or length(address_line2) <= 200),
  city           text not null check (length(city) between 1 and 100),
  postal_code    text check (postal_code is null or length(postal_code) <= 20),
  state_code     text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  country        text not null default 'IN' check (country ~ '^[A-Z]{2}$'),
  gstin          text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  email          text check (email is null or length(email) <= 320),
  updated_at     timestamptz not null default now(),
  updated_by     text not null check (length(updated_by) <= 320),
  check (country <> 'IN' or state_code is not null),
  check (gstin is null or (country = 'IN' and substr(gstin, 1, 2) = state_code))
);
comment on table identity.billing_profile is
  'non-tenant: the billing details an organisation''s Administrator entered for its GST invoices (legal name, address, place of supply, optional GSTIN) (ED-85)';

create table identity.invoice_series (
  series       text primary key check (series ~ '^(invoice|credit_note):[0-9]{4}-[0-9]{2}$'),
  next_number  integer not null check (next_number >= 1),
  updated_at   timestamptz not null default now()
);
comment on table identity.invoice_series is
  'non-tenant: the next number of each invoice and credit-note series per financial year (April to March), taken in the invoice''s own transaction: no gaps (ED-85)';

create table identity.billing_invoice (
  id                   uuid primary key,
  kind                 text not null check (kind in ('invoice','credit_note')),
  number               text not null unique check (length(number) between 1 and 40),
  financial_year       text not null check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  sequence             integer not null check (sequence >= 1),
  tenant_id            uuid,
  signup_id            uuid,
  subscription_id      uuid,
  payment_id           uuid not null,
  original_invoice_id  uuid references identity.billing_invoice (id),
  issued_on            date not null,
  supplier             jsonb not null,
  customer             jsonb not null,
  place_of_supply      text not null check (length(place_of_supply) <= 60),
  supply_type          text not null check (supply_type in ('intra_state','inter_state','export')),
  sac                  text not null check (sac ~ '^[0-9]{4,8}$'),
  description          text not null check (length(description) <= 300),
  period_start         date,
  period_end           date,
  currency             text not null check (currency ~ '^[A-Z]{3}$'),
  amount_taxable       bigint not null check (amount_taxable >= 0),
  cgst                 bigint not null default 0 check (cgst >= 0),
  sgst                 bigint not null default 0 check (sgst >= 0),
  igst                 bigint not null default 0 check (igst >= 0),
  amount_total         bigint not null check (amount_total = amount_taxable + cgst + sgst + igst),
  tax_rate_bp          integer not null check (tax_rate_bp between 0 and 10000),
  pdf_key              text check (pdf_key is null or length(pdf_key) <= 300),
  emailed_at           timestamptz,
  created_at           timestamptz not null default now(),
  unique (kind, financial_year, sequence),
  check ((kind = 'credit_note') = (original_invoice_id is not null))
);
create index billing_invoice_tenant_idx on identity.billing_invoice (tenant_id, issued_on desc) where tenant_id is not null;
create index billing_invoice_payment_idx on identity.billing_invoice (payment_id);
create index billing_invoice_signup_idx on identity.billing_invoice (signup_id) where signup_id is not null;
comment on table identity.billing_invoice is
  'non-tenant: our GST tax invoices and credit notes with the details as issued; kept for the statutory period, never deleted with the organisation (ED-85)';

-- The plan row's provider: the new provider kinds.
alter table identity.tenant_plan drop constraint tenant_plan_provider_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kinds
alter table identity.tenant_plan add constraint tenant_plan_provider_check
  check (provider is null or provider in ('fake','stripe','razorpay','cashfree','payu'));

-- Grants: explicit, per table.
grant select                         on identity.payment_provider, identity.payment_route to app_identity;
grant select, insert, update         on identity.plan_subscription, identity.payment_mandate, identity.billing_payment,
                                        identity.payment_event, identity.billing_profile, identity.invoice_series,
                                        identity.billing_invoice to app_identity;
grant select, insert, update         on identity.payment_provider to app_operator;
grant select, insert, update, delete on identity.payment_route to app_operator;
grant select                         on identity.plan_subscription, identity.payment_mandate, identity.billing_payment
                                        to app_operator;
grant update (refund_status, resolved_at, resolved_by) on identity.plan_subscription to app_operator;
grant select, delete                 on identity.plan_subscription, identity.payment_mandate, identity.billing_payment,
                                        identity.payment_event, identity.billing_profile to app_retention;
