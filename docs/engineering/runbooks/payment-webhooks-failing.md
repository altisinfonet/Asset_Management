# Payment webhooks failing

**You notice:** `PaymentWebhooksFailing`; a customer paid but the plan did not change; a renewal, cancellation or
refund at the provider did not show in the operator console; the provider's dashboard shows failed deliveries.

How webhooks work: [payments.md](../payments.md) section 7. Each provider posts to
`https://<api>/v1/billing/webhooks/<providerId>` (the URL the operator console shows on the provider). We check the
signature over the raw body, record the event id once (`identity.payment_event`, no payload), then **fetch** the
payment's state from the provider; `502` and nothing recorded when the provider cannot be reached, so the provider
retries.

## 1. What do we answer?

```bash
docker logs --since 2h "$API" 2>&1 | grep '/v1/billing/webhooks' | grep -o '"statusCode":[0-9]*' | sort | uniq -c
docker logs --since 2h "$API" 2>&1 | grep -E 'webhook|signature' | grep -E '"level":(40|50)' | tail -n 20
```

| We answer | Meaning | Fix |
| --- | --- | --- |
| `401` / `403` | Signature refused | The webhook secret in the operator console (Payment providers > the provider > keys) differs from the provider's dashboard, or the URL points at the wrong provider id. Change the secret in one place to match the other (needs the authenticator code; the provider is disabled until its connection test passes again). |
| `404` | Unknown provider id | The provider was deleted or the URL is from another environment. Copy the URL from the console into the provider's dashboard. |
| `429` | Per-address limit | `BILLING_PUBLIC_MAX_PER_IP` per throttle window; a provider never sends that many. Look for a replay storm or an attacker; raise the limit only if it is the provider. |
| `502` | We could not fetch the state from the provider | The provider's API is down or our outbound requests fail (DNS, firewall, the provider's status page). The provider retries; nothing to do once it answers again. |
| `5xx` other | Our bug | GlitchTip by request id; fix, deploy; the provider's retries complete it. |

## 2. Bring a missed event in

Every provider retries a failed delivery for hours to days (each dashboard says how long). After the cause is fixed:

- **Resend from the provider's dashboard** (Razorpay: Webhooks > the event > Resend; Paddle: Notifications > Replay;
  Cashfree / PayU: their webhook logs). An event already recorded is answered `200` and changes nothing, so resending
  is always safe.
- **Paid, but the page still says unpaid:** the customer's checkout page confirms by fetching the payment too
  (`/v1/plan/checkout/confirm`), so asking them to reopen Plan and billing often completes it. Never mark a payment paid
  by hand in the database.
- **Renewals:** our own renewal job charges saved mandates (Razorpay, Cashfree, PayU); a missed webhook of a renewal is
  caught by the job's own fetch the next time it runs. Paddle renews by itself and tells us by webhook only: replay
  from Paddle.

## 3. Escalate

Signature failures that are not explained by a changed secret (someone posting forged events), or money taken without
a plan: tell the founder at once; the operator audit log and `identity.payment_event` show what was recorded.
