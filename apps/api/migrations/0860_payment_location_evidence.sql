-- 0860_payment_location_evidence [0.8.3, ED-88 amendment; AUDIT B.113]: the customer's location as the evidence of a
-- payment shows it, never the typed billing country alone (founder decision 2026-12-16; IGST Act s.2(6), the EU's
-- two-evidence rule).
--
--   identity.billing_payment.billing_country   the billing details' country when the checkout (or renewal) started.
--   identity.billing_payment.ip_country        the client address's country when the checkout started (offline
--                                              DB-IP Lite database; null: unknown, a renewal, no database).
--   identity.billing_payment.card_country      the card's issuing country as the provider reported it after the
--                                              payment (IN for an Indian card or UPI; null when not named).
--   identity.billing_payment.location          what was decided: india or abroad (null before 0.8.3 or unpaid).
--   identity.billing_payment.location_basis    how (card_india, card_abroad, inr_unreported, billing_and_ip,
--                                              billing_or_ip_india).
--   identity.billing_payment.location_mismatch the evidence contradicted itself (or the currency): counted on the
--                                              operator console; a refused payment is refunded in full.
--   identity.billing_invoice.location_evidence the same evidence copied onto the invoice: kept with it for the
--                                              statutory period (invoices are never purged).
--
-- Control plane (schema identity): the grants of the tables are unchanged (app_identity writes them already).
-- Expand-only (ED-64): nullable columns and one column with a constant default; a partial index.

alter table identity.billing_payment
  add column billing_country text check (billing_country ~ '^[A-Z]{2}$'),
  add column ip_country text check (ip_country ~ '^[A-Z]{2}$'),
  add column card_country text check (card_country ~ '^[A-Z]{2}$'),
  add column location text check (location in ('india', 'abroad')),
  add column location_basis text check (location_basis in
    ('card_india', 'card_abroad', 'inr_unreported', 'billing_and_ip', 'billing_or_ip_india')),
  add column location_mismatch boolean not null default false;
comment on column identity.billing_payment.billing_country is
  '0.8.3: the billing details'' country when the payment was created (location evidence).';
comment on column identity.billing_payment.ip_country is
  '0.8.3: the client address''s country when the checkout started (offline DB-IP Lite); null = unknown.';
comment on column identity.billing_payment.card_country is
  '0.8.3: the card''s issuing country the provider reported (IN for UPI); null = not named.';
comment on column identity.billing_payment.location is
  '0.8.3: the customer''s location as decided from the evidence (india, abroad).';
comment on column identity.billing_payment.location_basis is
  '0.8.3: how the location was decided (the rule of ED-88''s amendment).';
comment on column identity.billing_payment.location_mismatch is
  '0.8.3: the evidence contradicted itself; a refused payment (not INR, located in India) is refunded in full.';
create index billing_payment_location_mismatch_idx on identity.billing_payment (paid_at)
  where location_mismatch;

alter table identity.billing_invoice
  add column location_evidence jsonb check (location_evidence is null or jsonb_typeof(location_evidence) = 'object');
comment on column identity.billing_invoice.location_evidence is
  '0.8.3: {billing_country, ip_country, card_country, card_international, location, basis, mismatch} of the payment.';
