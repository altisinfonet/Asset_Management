-- 0840_payments_review [0.8.1, ED-85 / ED-88 follow-up; AUDIT B.102]: the fixes of the independent payments security
-- review of 2026-12-15, and the founder's GST rule of the same day.
--
--   identity.plan_subscription.claimed_at   a paid sign-up's or in-app creation's subscription is CLAIMED by the
--                                           creation of its organisation before anything is created (only while it
--                                           has no organisation and is not abandoned); the sweep of unfinished
--                                           sign-ups skips a claimed row, so the two exclude each other. A creation
--                                           that failed releases it; a claim older than an hour counts as released.
--   identity.billing_payment.earlier_orders every order we opened for a payment before the current one (another
--                                           provider, or the same one again), as [{provider_id, provider_kind,
--                                           order_id, at}]: a late payment of a superseded order is still matched
--                                           (credited, or refunded when the payment was already paid), never lost.
--   identity.billing_payment.payer_international
--                                           what the provider reported about the payer's card or account (true: a
--                                           card issued outside India, an export without GST; false: Indian; null:
--                                           not reported, treated as Indian).
--   identity.payment_mandate.international  the same for the saved payment method: the renewals follow it.
--
-- Control plane (schema identity): the grants of the tables are unchanged (app_identity writes them already).
-- Expand-only (ED-64): nullable columns and one column with a constant default; a partial index.

alter table identity.plan_subscription add column claimed_at timestamptz;
comment on column identity.plan_subscription.claimed_at is
  'AUDIT B.102: when the creation of the organisation claimed this paid subscription (the sweep skips it for an hour).';

alter table identity.billing_payment
  add column earlier_orders jsonb not null default '[]'::jsonb check (jsonb_typeof(earlier_orders) = 'array'),
  add column payer_international boolean;
comment on column identity.billing_payment.earlier_orders is
  'AUDIT B.102: the orders opened for this payment before its current one ({provider_id, provider_kind, order_id, at}).';
comment on column identity.billing_payment.payer_international is
  'GST rule of 2026-12-15: the provider reported a card or payer outside India (export); null = not reported (domestic).';
create index billing_payment_earlier_orders_idx on identity.billing_payment
  using gin (earlier_orders jsonb_path_ops) where earlier_orders <> '[]'::jsonb;

alter table identity.payment_mandate add column international boolean;
comment on column identity.payment_mandate.international is
  'GST rule of 2026-12-15: the saved card was issued outside India (its renewals are exports); null = Indian or unknown.';
