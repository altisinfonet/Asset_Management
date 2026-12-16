-- 0870_paddle_merchant_of_record [0.8.3, ED-89; INTERNATIONAL-PLAN step 4, plan decision 37]: Paddle (Paddle
-- Billing) as the Merchant of Record for customers outside India. Paddle sells to the customer, runs the subscription
-- and its renewals, charges and files the local VAT or sales tax, and issues the invoice; our subscription follows it.
--
--   kind / provider_kind / provider   the new provider kind `paddle` (payment_provider, plan_subscription,
--                                     payment_mandate, billing_payment, billing_refund, tenant_plan).
--   identity.plan_subscription.billed_externally
--                                     the subscription is billed by a Merchant of Record (Paddle): our renewal job
--                                     never charges it and no GST invoice of ours is issued for its payments.
--   identity.billing_payment.provider_invoice_number
--                                     the Merchant of Record's invoice number of the payment (its invoice, not ours).
--   identity.billing_payment.provider_amount_total
--                                     what the Merchant of Record charged in all, its tax included (minor units).
--   identity.billing_payment.payer_country
--                                     the customer's country as the Merchant of Record collected it at its checkout
--                                     (location evidence, ED-88 amendment of 0.8.3).
--
-- Control plane (schema identity): the grants of the tables are unchanged (app_identity writes them already).
-- Expand-only (ED-64): checks widened by one value, nullable columns and one column with a constant default.

alter table identity.payment_provider drop constraint payment_provider_kind_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.payment_provider add constraint payment_provider_kind_check
  check (kind in ('razorpay','stripe','cashfree','payu','paddle','fake'));

alter table identity.plan_subscription drop constraint plan_subscription_provider_kind_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.plan_subscription add constraint plan_subscription_provider_kind_check
  check (provider_kind in ('razorpay','stripe','cashfree','payu','paddle','fake'));

alter table identity.payment_mandate drop constraint payment_mandate_provider_kind_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.payment_mandate add constraint payment_mandate_provider_kind_check
  check (provider_kind in ('razorpay','stripe','cashfree','payu','paddle','fake'));

alter table identity.billing_payment drop constraint billing_payment_provider_kind_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.billing_payment add constraint billing_payment_provider_kind_check
  check (provider_kind in ('razorpay','stripe','cashfree','payu','paddle','fake'));

alter table identity.billing_refund drop constraint billing_refund_provider_kind_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.billing_refund add constraint billing_refund_provider_kind_check
  check (provider_kind in ('razorpay','stripe','cashfree','payu','paddle','fake'));

alter table identity.tenant_plan drop constraint tenant_plan_provider_check;
-- compatible: strictly wider than the check dropped just above (every value it allowed is allowed); the previous release never writes the new kind
alter table identity.tenant_plan add constraint tenant_plan_provider_check
  check (provider is null or provider in ('fake','stripe','razorpay','cashfree','payu','paddle'));

alter table identity.plan_subscription
  add column billed_externally boolean not null default false;
comment on column identity.plan_subscription.billed_externally is
  'ED-89: billed by a Merchant of Record (Paddle): it renews, retries and invoices; our renewal job never charges it.';

alter table identity.billing_payment
  add column provider_invoice_number text check (provider_invoice_number is null or length(provider_invoice_number) between 1 and 100),
  add column provider_amount_total bigint check (provider_amount_total is null or provider_amount_total >= 0),
  add column payer_country text check (payer_country ~ '^[A-Z]{2}$');
comment on column identity.billing_payment.provider_invoice_number is
  'ED-89: the Merchant of Record''s invoice number of this payment (its invoice; no GST invoice of ours).';
comment on column identity.billing_payment.provider_amount_total is
  'ED-89: what the Merchant of Record charged in all, its own tax included (minor units).';
comment on column identity.billing_payment.payer_country is
  'ED-89: the customer''s country as the Merchant of Record collected it (location evidence).';
