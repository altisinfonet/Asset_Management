-- 1140_keep_billing_records [M6-BILL-01; ED-112; AUDIT B.163]: the payment records of a deleted organisation are kept
-- for 8 financial years, without the payer's personal data, and then deleted with the invoices.
--
-- Founder decision 2026-12-30: "keep payment records for 8 years". The Privacy policy says invoices and billing records
-- are kept for 8 years (Indian tax and company law). Until now the organisation purge deleted the subscriptions,
-- payments and refunds (the invoices and credit notes stayed, with no end), and nothing ever deleted an invoice.
--
--   - The purge (src/retention/tenant-purge.ts, as `app_retention`) keeps identity.plan_subscription,
--     identity.billing_payment, identity.billing_refund and identity.payment_event. In its transaction it clears the
--     payer's name, e-mail and phone and an in-app creator's address of the subscriptions, the operator's refund note,
--     the mandate link and the next charge, abandons an unfinished checkout and marks the payments not settled yet
--     (cancelled, or "refunded when it is debited"): column UPDATE grants below.
--   - The retention (src/retention/billing-retention.ts, daily, as `app_retention`) deletes a payment with its refunds,
--     webhook event ids, invoices and credit notes (and their PDFs) 8 whole financial years after the year of the
--     group's last date, then the subscriptions of deleted organisations left without payments: SELECT and DELETE on
--     identity.billing_invoice. UPDATE on a few billing_payment columns also lets it lock the rows it deletes.
--
-- Who touches them (ED-61; the role audit in src/db/maintenance.ts checks the exact sets): `app_retention` gains the
-- grants below; nobody else changes.
--
-- Expand-only (ED-64): grants only. Migration range 1140-1159 (AUDIT B.163).

grant update (customer_name, customer_email, customer_phone, created_by, refund_note, mandate_id, next_charge_at,
              cancel_at_period_end, status, abandoned_at, ended_at, updated_at)
  on identity.plan_subscription to app_retention;
grant update (status, failure_reason, updated_at) on identity.billing_payment to app_retention;
grant select, delete on identity.billing_invoice to app_retention;
