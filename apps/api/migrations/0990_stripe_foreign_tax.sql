-- 0990_stripe_foreign_tax [0.8.7, ED-99]: Stripe as a payment provider (Stripe Billing). Stripe runs the subscription
-- (like Paddle: `plan_subscription.billed_externally`) but is NOT a Merchant of Record: we are the seller and issue
-- our own invoice for every Stripe payment. For a customer outside India the operator may let Stripe Tax calculate
-- and collect the customer's local tax on top of our price; our invoice then shows that tax apart from the GST
-- columns (which stay 0 for an export).
--
--   identity.billing_invoice.foreign_tax_amount   the tax Stripe Tax calculated and collected on top of our price
--                                                 (minor units of the invoice's currency); null: none.
--   identity.billing_invoice.foreign_tax_label    what it is, as Stripe named it ("VAT 19% (DE)"); null: none.
--
-- The provider kind `stripe` is already allowed by every kind check (0870). Numbered 0990 so that a parallel branch
-- adding a migration after 0960 does not clash.
-- Control plane (schema identity): the grants of the table are unchanged (app_identity writes it already).
-- Expand-only (ED-64): two nullable columns with checks.

alter table identity.billing_invoice
  add column foreign_tax_amount bigint check (foreign_tax_amount is null or foreign_tax_amount >= 0),
  add column foreign_tax_label text check (foreign_tax_label is null or length(foreign_tax_label) between 1 and 200);
comment on column identity.billing_invoice.foreign_tax_amount is
  'ED-99: the tax Stripe Tax calculated and collected on top of our price for a customer outside India (never GST).';
comment on column identity.billing_invoice.foreign_tax_label is
  'ED-99: the name of that tax as Stripe gave it, for example VAT 19% (DE).';
