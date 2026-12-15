-- 0795_billing_refunds [M6-BILL-01, M6-BILL-05; ED-85 phase 2, 0.7.2]: refunds an operator makes from the console.
--
-- An operator refunds a paid payment, in full or in part (never more than is left of it), through the provider that
-- took it; a GST credit note follows (its own series, CN/...). One payment can have several partial refunds, each with
-- its own state (pending at the provider, processed, failed) that the provider's webhook updates, so a refund is a row
-- of its own; `identity.billing_payment.refunded_amount` (0780) stays the running total of what was given back
-- (reserved when the refund is asked, released when it fails), and its `refund_id` / `refunded_at` the newest refund.
--
--   identity.billing_refund   one refund of a payment: amount, reason (required, in the operator audit log too),
--                             state, the provider's refund id, the credit note, who asked; `idempotency_key` is made by
--                             the console when the dialog opens: a repeat of the same request answers the first refund
--                             and never refunds twice
--
-- Control plane (schema identity, no RLS, classified "non-tenant"): like the payments it belongs to (0780).
-- Who touches it (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the refund runs in the payments engine on the sign-in pool, which writes the payment, the
--     credit note and its series in the same transactions; the providers' webhooks update the state): SELECT, INSERT,
--     UPDATE;
--   - `app_retention`: SELECT, DELETE (with the organisation; the credit notes themselves are kept, statutory
--     retention).
-- The operator role reads and writes nothing here: the console asks the engine.
--
-- Expand-only (ED-64): a new table and its grants.

create table identity.billing_refund (
  id                  uuid primary key,
  payment_id          uuid not null references identity.billing_payment (id),
  tenant_id           uuid,
  provider_id         uuid references identity.payment_provider (id),
  provider_kind       text not null check (provider_kind in ('razorpay','stripe','cashfree','payu','fake')),
  currency            text not null check (currency ~ '^[A-Z]{3}$'),
  amount              bigint not null check (amount > 0),
  reason              text not null check (length(reason) between 1 and 500),
  status              text not null default 'requested'
                        check (status in ('requested','pending','processed','failed')),
  provider_refund_id  text check (provider_refund_id is null or length(provider_refund_id) <= 100),
  failure_reason      text check (failure_reason is null or length(failure_reason) <= 300),
  credit_note_id      uuid,
  idempotency_key     text not null unique check (length(idempotency_key) between 8 and 100),
  requested_by        text not null check (length(requested_by) <= 320),
  processed_at        timestamptz,
  failed_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index billing_refund_payment_idx on identity.billing_refund (payment_id, created_at);
create index billing_refund_tenant_idx on identity.billing_refund (tenant_id) where tenant_id is not null;
create unique index billing_refund_provider_idx on identity.billing_refund (provider_id, provider_refund_id)
  where provider_refund_id is not null;
comment on table identity.billing_refund is
  'non-tenant: a refund of a paid payment made by an operator through the provider that took it, with its state and credit note (ED-85)';

grant select, insert, update on identity.billing_refund to app_identity;
grant select, delete         on identity.billing_refund to app_retention;
