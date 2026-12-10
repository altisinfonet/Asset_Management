# Razorpay runbook

Card plans (Starter and Pro, monthly or yearly) are paid through **Razorpay subscriptions** (plan decision 33,
M6-BILL-01, M6-BILL-03, decision [ED-79](decisions.md)). This runbook is for **us**, the people who run the Cloud
service: how to configure Razorpay, create the plans, rotate the secrets and handle what goes wrong. What
organisations see is in [guide 21](../guides/21-plans-and-billing.md); the founder's test-mode check is in the
[M6 checklist](../acceptance/m6-checklist.md), "Razorpay test mode".

- API: `POST /v1/plan/checkout`, `POST /v1/plan/checkout/confirm`, `POST /v1/plan/subscription/cancel`,
  `GET /v1/plan/invoices`, and Razorpay's own `POST /v1/billing/razorpay/webhook` ([API.md](../API.md), tags Organisation and
  Billing).
- Data: `identity.billing_subscription` (one row per subscription we created) and `identity.billing_event` (every
  webhook event id, once; no payload) in the control plane (migration 0560). The plan row
  (`identity.tenant_plan`) stays the only source of what an organisation may do.
- Code: `apps/api/src/billing/` (`card-billing.service.ts`, `razorpay/`, `razorpay-webhook.controller.ts`).

**Never** put a key, a secret or a real Razorpay id in the repository, an issue, a chat or a log line.

## 1. Test mode and live mode

Razorpay has two separate modes, switched at the top of the dashboard. Each mode has its **own** API keys, webhooks,
plans, subscriptions and customers; nothing is shared between them.

- **Test mode**: no real money; Razorpay's test cards and UPI ids
  ([test cards](https://razorpay.com/docs/payments/payments/test-card-details/),
  [test UPI](https://razorpay.com/docs/payments/payments/test-upi-details/)). Use it for development, staging and the
  founder's checklist.
- **Live mode**: real payments. Available once the account's verification (KYC) is complete and Subscriptions is
  enabled on the account. Before switching the Cloud to live mode: the prices are decided (F-23), the GSTIN and GST
  settings are complete in the dashboard (invoices carry GST only then), and the live plans are created (section 4).

A test key on the production Cloud would take no money; a live key on staging would take real money. Check which key
each environment has.

## 2. Settings

Every setting with its default (`apps/api/src/config/env.ts`; `.env.example` and `docker-compose.yml` list them). Give
them to **api, worker and scheduler** alike (the same configuration is validated in each role).

| Setting                                    | Default                    | Meaning                                                                                                         |
| ------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `PAYMENT_PROVIDER`                         | `fake` outside production, `none` in production | `razorpay` for real payments. `fake` (no payment, the plan changes at once) is refused when `NODE_ENV=production`; `none` refuses every checkout |
| `RAZORPAY_KEY_ID`                          | none                       | The key id of the mode in use. **Public**: Razorpay Checkout in the browser receives it                         |
| `RAZORPAY_KEY_SECRET` / `RAZORPAY_KEY_SECRET_FILE` | none               | The key secret. **Secret**: in the Cloud as a secret file (`_FILE` wins), never logged                          |
| `RAZORPAY_WEBHOOK_SECRET` / `RAZORPAY_WEBHOOK_SECRET_FILE` | none       | The secret set on the dashboard's webhook. **Secret**, a different value from the key secret                     |
| `RAZORPAY_API_BASE_URL`                    | `https://api.razorpay.com` | Only the tests change it (the fake Razorpay); `https` is required in production                                 |
| `RAZORPAY_PLAN_STARTER_MONTHLY`, `RAZORPAY_PLAN_STARTER_YEARLY`, `RAZORPAY_PLAN_PRO_MONTHLY`, `RAZORPAY_PLAN_PRO_YEARLY` | none | The Razorpay plan of each card plan and interval (section 4). Unset: that plan and interval has no price and cannot be bought ("Prices are not set yet") |
| `BILLING_PAYMENT_GRACE_DAYS`               | `7`                        | Days a card plan keeps working after a failed renewal, a halt or the end of a subscription, then the Free limits |
| `PLAN_SOFT_LIMIT_DAYS`                     | `30`                       | Days a Starter or Pro organisation paid by card may stay over its active-asset limit (`0` = hard limit)          |
| `PLAN_SOFT_LIMIT_PERCENT`                  | `20`                       | How far over the limit, in per cent, during those days (Starter 600, Pro 3,000)                                  |

With `PAYMENT_PROVIDER=razorpay` the api refuses to start without the key id, the key secret and the webhook secret.
Calls to Razorpay time out after at most 15 seconds (`OUTBOUND_TIMEOUT_MS`).

## 3. Configure the dashboard

1. Choose the mode (test or live) at the top of the dashboard.
2. **Account & Settings > API keys**: generate a key. Copy the key id into `RAZORPAY_KEY_ID`; store the key secret
   (shown once) as the secret file of `RAZORPAY_KEY_SECRET_FILE` (in Docker: a `secrets:` entry, like the master key;
   in the Cloud: the platform's secret store mounted as a file).
3. **Account & Settings > Webhooks > Add new webhook**:
   - **Webhook URL**: `https://<api host>/v1/billing/razorpay/webhook` (the API's public host, `https` only);
   - **Secret**: a long random value you generate (for example `openssl rand -hex 32`), stored as the secret file of
     `RAZORPAY_WEBHOOK_SECRET_FILE`;
   - **Active events**: `subscription.authenticated`, `subscription.activated`, `subscription.charged`,
     `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`,
     `subscription.paused`, `subscription.resumed`, `subscription.updated`, `payment.failed`. Other events are
     acknowledged and ignored, so ticking more does no harm.
4. Set `PAYMENT_PROVIDER=razorpay` and restart api, worker and scheduler.
5. Create the plans (section 4), set the `RAZORPAY_PLAN_*` settings, restart again.

## 4. Plans and prices: `billing:razorpay-sync-plans`

No price is in the code (F-23). Each price is a Razorpay plan (INR, every 1 month or every 1 year); the CLI creates
them from the amounts you give, in **paise** (whole numbers: 100 paise = 1.00 INR):

```bash
# local Docker stack (the scheduler's image has the CLI and the settings)
docker compose run --rm --entrypoint node scheduler dist/cli/main.js billing:razorpay-sync-plans \
  --starter-monthly <paise> --starter-yearly <paise> --pro-monthly <paise> --pro-yearly <paise> --dry-run
```

- At least one amount is required; it refuses anything but a positive whole number of paise.
- `--dry-run` prints what it would create and changes nothing at Razorpay. Run it first.
- A slot whose configured plan (`RAZORPAY_PLAN_<PLAN>_<INTERVAL>`) already has exactly that amount is kept: running
  it again creates nothing new.
- Razorpay plans cannot be edited. A new price is a **new plan**; subscriptions that exist keep the plan (and the
  price) they were made on until they are changed or cancelled.
- It prints one `RAZORPAY_PLAN_...=plan_...` line per plan: put them in the settings and restart.
- It uses `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` (or `_FILE`) of the environment it runs in, so the plans are
  created in that key's mode. Run it once per mode.

The api sells a configured plan only when Razorpay reports it with the right period (monthly or yearly), interval 1,
INR and a positive amount; a plan id pasted into the wrong setting has no price (and an error is logged).

Free has no Razorpay plan (it costs nothing); Enterprise is invoiced by us (the operator's **Plan** action, ED-77).

## 5. The edge headers

Razorpay Checkout loads `https://checkout.razorpay.com/v1/checkout.js`, renders in a frame from
`https://api.razorpay.com` and may open popups (3-D Secure, UPI apps). The web's headers
(`apps/web/scripts/lib/security-headers.mjs`, copied into the Caddyfile of ADR 0002 and the CloudFront policy) allow it:

- `Permissions-Policy: payment=(self "https://api.razorpay.com")` (the frame may use the Payment Request API);
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` (`same-origin` would cut the popups off from Checkout).

There is no `script-src` / `frame-src` in the CSP yet (SR-16). When one is added it must allow
`script-src https://checkout.razorpay.com`, `frame-src https://api.razorpay.com` and
`connect-src https://lumberjack.razorpay.com` (Razorpay's telemetry), or Checkout stops working. If a hosting layer
sets its own headers, they must match these.

## 6. The opt-in live check

`apps/api/scripts/razorpay-live-test.mjs` checks our Razorpay calls against Razorpay's **test** mode. It is never part
of CI. Put the test key id and key secret in a file outside the repository (two lines, `RAZORPAY_KEY_ID=...` and
`RAZORPAY_KEY_SECRET=...`), then:

```bash
pnpm build
RAZORPAY_LIVE_TEST=1 RAZORPAY_ENV_FILE=/path/outside/the/repo/razorpay-test.env node apps/api/scripts/razorpay-live-test.mjs
```

It refuses a key that is not a test key, prints no secret (ids shortened) and exits 0 when every check passed. It
creates a "TEST ONLY" plan of 1.00 INR (or uses `RAZORPAY_LIVE_PLAN_ID`), creates and fetches a subscription with our
notes, lists its invoices, checks the checkout and webhook signatures both ways, cancels the subscription and checks
an unknown subscription is `404`. Last run: 2026-12-10, 17 of 17 passed.

## 7. Rotating the secrets

**Key secret** (when it may have leaked, when someone with access leaves, or yearly):

1. Dashboard, the same mode: **API keys > Regenerate key**. Razorpay gives a new key id and secret; check the
   dashboard for how long the old key keeps working.
2. Replace `RAZORPAY_KEY_ID` and the secret file of `RAZORPAY_KEY_SECRET_FILE`; restart api, worker and scheduler.
3. Subscriptions and plans are not tied to the key: nothing else changes. A checkout opened in a browser just before
   the switch may fail to confirm (its signature was made with the old secret): the person tries again.

**Webhook secret:**

1. Generate a new value; dashboard, **Webhooks**, edit the webhook, set the new secret, save.
2. At once replace the secret file of `RAZORPAY_WEBHOOK_SECRET_FILE` and restart.
3. Deliveries signed in between are refused (`400`) and Razorpay retries them; they are applied once the secrets
   match. Check the dashboard's webhook deliveries afterwards.

## 8. Failed webhook deliveries

Our answers to Razorpay:

- `200`: done, a duplicate (the event id was seen before), or ignored (an event we do not act on, a subscription
  that is not ours: another integration on the same account). Nothing to do.
- `400`: the signature did not match (wrong webhook secret, or not Razorpay). It is in the security log
  (`payment_verification_failed`, reason `webhook_signature`). Check the secret (section 7).
- `502`: **we could not reach Razorpay** to fetch the subscription (we never act on the event's body alone). Nothing
  was recorded; Razorpay retries the delivery, and it is applied then.

Razorpay retries failed deliveries for a while and may disable a webhook that keeps failing; check the dashboard's
webhook page after an outage and re-enable it if needed. A missed event is not lost state: the next event of the same
subscription fetches its current state from Razorpay and applies it. To see what we received:

```sql
select event, subscription_id, outcome, received_at
  from identity.billing_event order by received_at desc limit 50;   -- as the owner or app_operator
```

`outcome` is `activated`, `grace`, `unchanged`, `superseded`, `not_current`, `in_grace`, `invoiced_plan`, `ignored`,
`unknown_subscription`, `no_organisation_yet` or a mismatch reason (`plan_mismatch`, `notes_mismatch`: also in the security log as `payment_webhook_mismatch`).

## 9. Refunds, disputes, cancellations by hand

The product never refunds. Refunds, disputes (chargebacks) and settlements are handled in the **Razorpay dashboard**.

- **A refund** (for example the unused part of a period after a Change plan, ED-79 question 2: there is no
  proration): dashboard, **Payments**, the payment, **Refund** (full or partial). The plan is not changed by a refund.
- **Cancel a subscription by hand**: dashboard, **Subscriptions**, the subscription, cancel. The webhook
  (`subscription.cancelled`) applies the end of the period and the grace like the organisation's own **Cancel
  subscription**.
- **A replaced subscription not cancelled**: when Change plan cannot cancel the old subscription at Razorpay, the
  api logs "subscription ... (replaced by ...) could not be cancelled at Razorpay: cancel it on the dashboard". Do so;
  its late events change nothing on the plan.
- **Paid but unfinished sign-ups** (ED-79 question 5): a subscription paid for a sign-up whose organisation was never
  created is reused by the person's next try for 7 days. Since 0.6.6 (ED-81) the scheduler's daily
  `billing.unfinished-signups` job then cancels it and refunds the payment in full through the refund API
  (`BILLING_UNFINISHED_REFUND=auto`), and mails the person. A refund Razorpay refuses (or every refund, with
  `manual`) appears in the operator console's **Sign-ups** page as **Refund to do**: refund it here in the dashboard
  (Payments > the payment > Refund), then press **Mark refunded** there.
- The operator console shows each organisation's subscription read-only (**Plan**, **Razorpay subscription**). To give
  someone a plan without payment, use the **Plan** action (invoiced or none), not Razorpay.

## 10. Troubleshooting

| What you see | Why, and what to do |
| --- | --- |
| The api does not start: "RAZORPAY_KEY_ID ... required when PAYMENT_PROVIDER=razorpay" (or the secrets) | Set all three: key id, key secret (or `_FILE`), webhook secret (or `_FILE`) |
| "must be a Razorpay key id (it starts with rzp_)" | The key id was pasted wrongly (a secret in its place, spaces) |
| A plan says **Prices are not set yet** | Its `RAZORPAY_PLAN_*` is unset, or the plan does not match (period, INR; see the error log), or belongs to the other mode |
| Checkout answers `502 payment-provider-error` | Razorpay unreachable or refused our call (wrong key, wrong mode, plan of the other mode). The error log says which; nothing was changed |
| The page says "The payment could not be verified, so nothing was changed." | `400 payment-verification-failed`: the security log has the reason (`signature`, `unknown_subscription`, `plan_mismatch`, `status_...`). A rotated key secret during a checkout gives `signature`. If money was taken, refund it in the dashboard |
| Razorpay Checkout does not open | The browser could not load `checkout.razorpay.com` (a blocker, a firewall), or the edge headers were changed (section 5) |
| The 3-D Secure or UPI window opens blank or never returns | `Cross-Origin-Opener-Policy` is not `same-origin-allow-popups`, or a pop-up blocker |
| A payment shows in the dashboard but the plan did not change | The browser closed before the confirmation: the webhook (`subscription.activated` / `.charged`) applies it within minutes. If not, check the webhook deliveries (section 8) |
| An organisation is in grace although the customer paid | The renewal webhook did not arrive or was refused; check the deliveries and `identity.billing_event`; a resend applies the current state |
| The organisation's audit has no `plan.changed` although the plan changed | The organisation's entry is written after the plan row and is best effort (the operator audit has the change); the error log says why |
