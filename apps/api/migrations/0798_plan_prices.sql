-- 0798_plan_prices [M6-BILL-01, M6-BILL-05; ED-85, ED-88; plan decision 37 (founder 2026-12-15)]: the price list
-- per currency in the operator console, and the currency each paying country pays in.
--
-- Until 0.7.2 the plan prices were written in the code (`billing/catalogue.ts`, plan decision 34: INR only). Plan
-- decision 37 makes Asset Tracker an international product: the operator keeps a fixed price per plan, billing period
-- and currency in the console, and a price change needs no release.
--
--   identity.plan_price              one price: plan (starter, pro), billing period (monthly, yearly), ISO 4217
--                                    currency, the amount in minor units BEFORE tax (GST is added in India; outside
--                                    India the Merchant of Record adds its tax). A price INCREASE applies to new
--                                    checkouts at once and to the subscriptions that exist only after a 30-day notice:
--                                    `previous_amount` is what they keep paying for the renewals whose period starts
--                                    before `existing_from` (the notice's date + 30 days); `notice_at` is when the
--                                    notice was sent (a subscription bought after it pays the new amount). A decrease
--                                    clears the three: it applies at each subscription's next renewal.
--   identity.billing_currency_rule   the operator's exceptions to the default currency of a paying country (India INR,
--                                    the euro countries EUR, the United Kingdom GBP, everyone else USD): one row per
--                                    country.
--
-- Seeded with plan decision 34's INR prices, so nothing changes for existing customers.
--
-- Control plane (schema identity, no RLS, classified "non-tenant"): the price list is the supplier's, not an
-- organisation's.
-- Who touches them (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (checkouts, the plan page and the renewals run on the sign-in pool): SELECT;
--   - `app_operator` (the console's Prices page): SELECT, INSERT, UPDATE, DELETE.
--
-- identity.payment_route (0780) keeps its rows and columns: since 0.8.0 (ED-88) its ordered rows are the AVAILABILITY
-- LIST (every enabled provider whose rule matches the checkout's currency and country is offered to the customer, in
-- the rules' order, the first preselected); the first match of 0.7.x is the first offered, so today's behaviour is
-- what is preselected. Only its comment changes.
--
-- Expand-only (ED-64): new tables, their grants and seed rows, a comment.

create table identity.plan_price (
  plan_key          text not null check (plan_key in ('starter','pro')),
  billing_interval  text not null check (billing_interval in ('monthly','yearly')),
  currency          text not null check (currency ~ '^[A-Z]{3}$'),
  amount            bigint not null check (amount > 0 and amount <= 100000000000),
  previous_amount   bigint check (previous_amount is null or previous_amount > 0),
  existing_from     timestamptz,
  notice_at         timestamptz,
  updated_at        timestamptz not null default now(),
  updated_by        text not null check (length(updated_by) <= 320),
  primary key (plan_key, billing_interval, currency),
  check ((previous_amount is null) = (existing_from is null) and (existing_from is null) = (notice_at is null))
);
comment on table identity.plan_price is
  'non-tenant: the supplier''s price list per plan, billing period and currency, kept in the operator console (ED-88)';

create table identity.billing_currency_rule (
  country     text primary key check (country ~ '^[A-Z]{2}$'),
  currency    text not null check (currency ~ '^[A-Z]{3}$'),
  updated_at  timestamptz not null default now(),
  updated_by  text not null check (length(updated_by) <= 320)
);
comment on table identity.billing_currency_rule is
  'non-tenant: the operator''s currency for a paying country where it differs from the default (ED-88)';

comment on table identity.payment_route is
  'non-tenant: the operator''s availability list of payment providers per currency and country, in order (ED-85, ED-88)';

-- plan decision 34 (provisional, founder 2026-12-10), before GST, in paise
insert into identity.plan_price (plan_key, billing_interval, currency, amount, updated_by) values
  ('starter', 'monthly', 'INR', 349900, 'migration 0798'),
  ('starter', 'yearly',  'INR', 3499000, 'migration 0798'),
  ('pro',     'monthly', 'INR', 1099900, 'migration 0798'),
  ('pro',     'yearly',  'INR', 10999000, 'migration 0798');

grant select                         on identity.plan_price, identity.billing_currency_rule to app_identity;
grant select, insert, update, delete on identity.plan_price, identity.billing_currency_rule to app_operator;
