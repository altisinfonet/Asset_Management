-- 1121_price_notices [M6-BILL-05; ED-88; AUDIT B.159]: the notice of a price increase, per subscription.
--
-- The Terms promise that a higher price reaches an existing subscription only for renewals that start at least 30 days
-- after we e-mailed the customer. Until now the notices were mailed once after the price change (nothing recorded,
-- nothing retried, at most 10,000) and the higher price applied 30 days after the CHANGE, whether the mail went out or
-- not (deep audit 2026-12-30, H3).
--
--   identity.price_notice   one notice of one increase (`change_at` = `plan_price.notice_at` of the change) to one
--                           subscription bought before it: the price it keeps (`from_amount`), the new one, when it was
--                           mailed (`sent_at`) and from when a renewal period may pay the new price (`effective_from`:
--                           30 days after the mail, never before the change's `existing_from`); the attempts. The
--                           hourly renewals job writes the missing ones and mails the unsent ones (no cap); a renewal
--                           pays at most `from_amount` while a notice of it is unsent or younger than 30 days.
--
-- Control plane (schema identity, no RLS, classified "non-tenant"): like the subscriptions it belongs to (0780).
-- Who touches it (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the payments engine on the sign-in pool: the console's price change, the renewals job):
--     SELECT, INSERT, UPDATE;
--   - `app_retention`: SELECT, DELETE (with the organisation; a notice also goes with its subscription).
--
-- Expand-only (ED-64): a new table and its grants. Migration range 1120-1139 (AUDIT B.159).

create table identity.price_notice (
  subscription_id   uuid not null references identity.plan_subscription (id) on delete cascade,
  change_at         timestamptz not null,
  tenant_id         uuid,
  plan_key          text not null check (plan_key in ('starter','pro')),
  billing_interval  text not null check (billing_interval in ('monthly','yearly')),
  currency          text not null check (currency ~ '^[A-Z]{3}$'),
  from_amount       bigint not null check (from_amount > 0),
  to_amount         bigint not null check (to_amount > from_amount),
  existing_from     timestamptz not null,
  sent_at           timestamptz,
  effective_from    timestamptz,
  attempts          integer not null default 0 check (attempts >= 0),
  last_attempt_at   timestamptz,
  created_at        timestamptz not null default now(),
  primary key (subscription_id, change_at),
  check ((sent_at is null) = (effective_from is null))
);
create index price_notice_unsent_idx on identity.price_notice (created_at) where sent_at is null;
create index price_notice_tenant_idx on identity.price_notice (tenant_id) where tenant_id is not null;
comment on table identity.price_notice is
  'non-tenant: the notice of a price increase mailed to one subscription, and from when it may pay the new price (ED-88, AUDIT B.159)';

grant select, insert, update on identity.price_notice to app_identity;
grant select, delete         on identity.price_notice to app_retention;
