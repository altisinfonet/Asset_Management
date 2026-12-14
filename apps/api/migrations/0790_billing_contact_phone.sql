-- 0790_billing_contact_phone [M6-BILL-01; ED-85]: the payer's mobile number for the saved payment method.
--
-- Razorpay refuses a card e-mandate order for a customer without a contact number ("The contact field is required for
-- recurring links", found by scripts/razorpay-live-test.mjs against test mode on 2026-12-14): the billing details get
-- an optional mobile number, and a subscription keeps the one given at its checkout (its renewals' recurring payments
-- send it again). Without one the first payment offers UPI AutoPay only. Same grants as the tables (0780).
--
-- Expand-only (ED-64): two nullable columns.
alter table identity.billing_profile
  add column phone text check (phone is null or phone ~ '^\+?[0-9]{8,15}$');
alter table identity.plan_subscription
  add column customer_phone text check (customer_phone is null or customer_phone ~ '^\+?[0-9]{8,15}$');
