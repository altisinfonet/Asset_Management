# Razorpay runbook

How Razorpay is used since 0.7.0 (ED-85, plan decision 36): **recurring payments only**. Razorpay receives the
payments (and gives them back for a refund); our system owns the plans, prices, subscriptions, renewals, the grace and
the GST invoices ([payments.md](payments.md)). Razorpay Subscriptions and Razorpay Plans are **no longer used** (they
were in 0.6.3-0.6.9, ED-79). Code: `apps/api/src/billing/adapters/razorpay.ts` (the adapter) and
`apps/api/src/billing/razorpay/razorpay-api.ts` (the REST calls).

## 1. Test mode and live mode

Razorpay has two modes with their own keys (`rzp_test_...`, `rzp_live_...`), dashboards and data. Add a provider per
mode in the operator console (**Payment providers > Add provider > Razorpay**); the mode is read from the key id and
shown on the page. Use a test provider on staging and a live one in production; never route production to a test
provider (no money moves).

## 2. Adding Razorpay in the operator console

1. Razorpay dashboard (the right mode): **Account & Settings > API keys > Generate key**: copy the key id and the key
   secret (shown once).
2. Operator console, **Payment providers > Add provider**: Razorpay; a label ("Razorpay India (live)"); the key id;
   the key secret; a webhook secret you generate (`openssl rand -hex 24`); optionally restrict the first payment to
   card or UPI. The last step asks for your **authenticator code again**. The secrets are encrypted at once
   (EnvelopeSecretBox, context `payment-provider:<id>`) and only their last 4 characters are ever shown again.
3. The page shows the provider's **webhook URL** (`<API_PUBLIC_URL>/v1/billing/webhooks/<provider id>`): Razorpay
   dashboard, **Webhooks > Add new webhook**: that URL, the same webhook secret, events `payment.authorized`,
   `payment.captured`, `payment.failed`, `order.paid`, `token.confirmed`, `token.rejected`, `token.paused`,
   `token.cancelled`, `refund.processed`, `refund.failed`.
4. **Actions > Test connection** (an authenticated read; wrong keys say "Razorpay refused the key id or key secret").
5. **Routing rules**: put the provider first for INR (or leave no rule: the oldest enabled provider takes every
   checkout). **Actions > Enable** (only after a passing test).
6. Account settings Razorpay must have: **Recurring payments** (cards e-mandate, UPI AutoPay) activated for the
   account (Razorpay enables it on request); international cards only if customers abroad pay by card.

Development only: `cli billing:provider-import-env` copies `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and
`RAZORPAY_WEBHOOK_SECRET` (or `_FILE`) from the environment into a disabled console provider (refused when
`NODE_ENV=production`). The api itself never reads those settings.

## 3. How a payment works

**First payment (the authorisation transaction).** `POST /v1/plan/checkout` (and the paid sign-up and Create an
organisation) records our subscription and its first payment, then:

1. `POST /v1/customers` with the payer's name, email and **mobile number** (`fail_existing: 0`). A card mandate needs
   the number (Razorpay: "The contact field is required for recurring links", found by the live check on 2026-12-14);
   without one the order is limited to UPI AutoPay.
2. `POST /v1/orders` with the amount (GST included), `INR`, `receipt` = our payment id, `customer_id`,
   `payment_capture: true` and the `token` object: `max_amount` = the renewal amount, `expire_at` = 10 years,
   `frequency` = `monthly` or `yearly`, and `method` = `card` or `upi`. **A recurring order carries ONE method**:
   without `method` Razorpay Checkout offers cards only for the recurring payment (found by the founder in test mode on
   0.7.0; with `method: upi` UPI AutoPay shows). So since 0.7.1 the customer chooses **Pay by card** or **UPI
   AutoPay** in our page BEFORE the order is created, and the checkout request carries it (`method`); a provider
   restricted to one method ("First payment by" in the operator console) uses that one and the page asks nothing.
   `card` needs the payer's mobile number (step 1): refused with `422` at `/phone` before anything is recorded. An older
   client that sends no method gets 0.7.0's behaviour (no `method` with a mobile number, else `upi`).
3. The page opens Razorpay Checkout with `key`, `order_id`, `customer_id`, `recurring: '1'`, the amount and the
   prefill. The customer pays and approves the mandate (card e-mandate or UPI AutoPay).
4. The page sends `checkout_id`, `razorpay_payment_id`, `razorpay_order_id`, `razorpay_signature` to
   `POST /v1/plan/checkout/confirm`. The server: the payment is one it created for this organisation (looked up by its
   own ids), the signature is HMAC-SHA256 of `order_id|payment_id` under the key secret with **our** order id
   (constant time), and `GET /v1/payments/{id}` reports it `captured` (or `authorized`) on our order with our amount.
   The payment's `token_id` is saved as the mandate. If the page closed, the `payment.captured` webhook completes it.

**Renewals.** Our scheduler (`billing.renewals`, hourly) asks for a renewal **48 hours** before the renewal date
(`BILLING_DEBIT_LEAD_HOURS`): `POST /v1/orders` (no token) then `POST /v1/payments/create/recurring` with the
customer, the token, the amount and the order. Razorpay sends the **pre-debit notification** to the customer and
debits after it (RBI: at least 24 hours later; Razorpay: about 24-36 hours for cards, T+1 for UPI). The result comes by
the `payment.captured` / `payment.failed` webhook, or our scheduler polls the order an hour later and every hour while
it is pending. A recurring call whose answer was lost is never repeated: the order is polled.

**Above INR 15,000** (a yearly plan with GST; `BILLING_AFA_LIMIT_MINOR`) RBI requires the customer's authentication of
each debit: we never call the recurring API. Seven days before the renewal the customer gets "Approve your renewal" and
pays in Razorpay Checkout (a new order with a token: the mandate is renewed at the same time; the old token is cancelled).

**Cancelling a mandate**: card tokens by `DELETE /v1/customers/{customer}/tokens/{token}`, UPI tokens by
`PUT .../tokens/{token}/cancel` (Razorpay's FAQ: deleting a UPI token does not cancel the mandate).

**Refunds**: `POST /v1/payments/{id}/refund` (full, `speed: normal`), only for the sweep of paid but unfinished
sign-ups (ED-81); a credit note is issued.

## 4. The edge headers

Razorpay Checkout loads `https://checkout.razorpay.com/v1/checkout.js`, renders in a frame from
`https://api.razorpay.com` and may open popups (3-D Secure, UPI apps). The web's headers
(`apps/web/scripts/lib/security-headers.mjs`, copied into the Caddyfile of ADR 0002) allow it:

- `Permissions-Policy: payment=(self "https://api.razorpay.com" "https://buy.paddle.com" "https://sandbox-buy.paddle.com")`;
- `Cross-Origin-Opener-Policy: same-origin-allow-popups`.

- since 2026-12-17 (SR-16, ED-92) the enforcing CSP allows `script-src https://checkout.razorpay.com`, `frame-src
https://api.razorpay.com`, `connect-src https://api.razorpay.com https://lumberjack.razorpay.com` and `img-src
https://cdn.razorpay.com`. Checked against a stand-in checkout from those hosts in the mock e2e (`e2e/csp.spec.ts`); the
real test-mode checkout under the policy is still to be opened once (FOUNDER-TODO).

## 5. The opt-in live check

`apps/api/scripts/razorpay-live-test.mjs` runs the api's own Razorpay adapter against Razorpay's **test** mode. Never
part of CI. Put the test key id, key secret (and optionally the webhook secret) in a file outside the repository, then:

```bash
pnpm build
RAZORPAY_LIVE_TEST=1 RAZORPAY_ENV_FILE=/path/outside/the/repo/razorpay-test.env node apps/api/scripts/razorpay-live-test.mjs
```

It refuses a key that is not a test key, prints no secret (ids shortened) and exits 0 when every check passed: the
connection test, a customer and an order with a mandate token, the order fetched back, an unpaid order is pending,
the checkout signature accepted and refused (another order, a flipped character), the webhook signature both ways, an
unknown payment is a 4xx. No money moves (an unpaid test order expires). **Last run: 2026-12-14, 10 of 10 passed.**

## 6. Rotating the secrets

**Key secret**: dashboard (same mode), **API keys > Regenerate key**; then in the console **Actions > Change keys**
(the new key id and key secret, your authenticator code), **Test connection**. Saved mandates are tied to the account,
not the key: renewals continue. A Checkout opened in a browser just before the change may fail to confirm (its
signature was made with the old secret): the person tries again, or the webhook completes it.

**Webhook secret**: generate a new value; set it on the dashboard's webhook and at once in **Change keys** (webhook
secret only). Deliveries signed in between are refused (`400`) and Razorpay retries them.

## 7. Webhook deliveries

Our answers: `200` (done, `duplicate` for an event id this provider sent before, or ignored: an unknown payment, an
event we do not act on), `400` (the signature does not match: wrong webhook secret, or not Razorpay; in the security
log as `payment_verification_failed`, reason `webhook_signature`), `404` (no such provider, or removed), `502` (we
could not reach Razorpay to fetch the payment; nothing recorded; Razorpay retries). A missed event is not lost: the
scheduler polls pending renewals. What we received:

```sql
select p.label, e.event, e.outcome, e.received_at
  from identity.payment_event e join identity.payment_provider p on p.id = e.provider_id
 order by e.received_at desc limit 50;   -- as the owner or app_operator
```

The 0.6.x URL `/v1/billing/razorpay/webhook` is deprecated: it goes to the oldest Razorpay provider of the console.
Point the dashboard at the provider's own URL.

## 8. Refunds, disputes, by hand

- A goodwill or partial refund: Razorpay dashboard, **Payments**, the payment, **Refund**; then tell the accountant to
  issue a credit note (an operator Refund action with the credit note is phase 2, ED-85 question 8).
- Paid but unfinished sign-ups are refunded by the scheduler through Razorpay with a credit note; a refused refund
  appears in the operator console's **Sign-ups** page as **Refund to do** (refund it on the dashboard, then **Mark
  refunded**).
- Disputes (chargebacks) and settlements stay in the dashboard.

## 9. The test subscriptions of 0.6.x

Razorpay Subscriptions made in test mode by 0.6.3-0.6.9 are no longer read (`identity.billing_subscription` is kept
until a later contract step). Cancel them on the **test** dashboard (**Subscriptions**, each, **Cancel**) and delete
the test plans if you like. There were no live subscriptions. Organisations on such a test plan keep their plan row;
give them a plan with the operator's Plan action or let them choose a plan again.

## 10. Troubleshooting

| What you see | Why, and what to do |
| --- | --- |
| "Online payment is not available yet" on the plan page | No enabled provider routes the organisation's currency and country (operator console: enable one, check the routing rules), or `PAYMENT_PROVIDER=none` |
| Checkout answers `502 payment-provider-error` "The contact field is required for recurring links" | A card mandate without the payer's mobile number: enter it in Billing details (then **Pay by card** can be chosen) |
| Razorpay Checkout offers only cards (or only UPI) | By design since 0.7.1: the order carries the method the customer chose (`method`); a recurring order cannot offer both. The customer closes it and chooses the other way |
| Checkout answers `422` at `/method` (`method-unavailable`) | The provider is restricted to the other method ("First payment by"); the page only offers what `payment_methods` lists |
| Checkout answers `502` otherwise | Razorpay unreachable or refused our call (wrong key, recurring payments not activated on the account). Test the connection; the error log says which |
| "The payment could not be verified, so nothing was changed." | `400 payment-verification-failed`: the security log has the reason (`signature`, `unknown_payment`, `order_mismatch`, `amount_mismatch`, `status_...`). If money was taken, the webhook usually completes it; else refund it |
| A renewal stays "in progress" | Razorpay has not debited yet (pre-debit notice, bank processing up to 36-72 hours for some banks). The scheduler polls every hour |
| A yearly customer was not charged | By design: above INR 15,000 the customer approves the renewal (mail "Approve your renewal", Settings > Plan and billing) |
| Remove answers "still used by ..." | `409 provider-in-use`: disable it instead; remove it once its subscriptions have moved or ended |
