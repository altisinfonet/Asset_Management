# Webhooks: be told when something changes

Instead of asking the API every few minutes "did anything change?", let the Asset Tracker send a request to your
system when it happens: an asset is created, checked out or checked in, its status changes, a licence is about to
expire, a stocktake is completed, a loan is overdue.

Everything about webhooks for people is in the user guide
**[Webhooks: tell another system when something changes](../guides/18-webhooks.md)**:

- what can be sent and what your receiver gets (the envelope `id`, `type`, `created_at`, `data`, `context` and
  the `X-Event-Id`, `X-Event-Type`, `X-Delivery-Id`, `X-Timestamp`, `X-Signature` headers);
- **how to check the signature**, with ready-to-use code in **Node.js, Python and PowerShell**
  ([guide 18, "Check the signature"](../guides/18-webhooks.md#check-the-signature));
- retries, the delivery log, replay, secret rotation, pausing.

## For developers, in short

- Endpoints are managed with the `Webhooks` operations (`/v1/webhooks`, permission `webhook:manage`), or in the web
  app under Settings, Webhooks. The signing secret (`whsec_...`) is in the answer of create and rotate **only**.
- The signature is `X-Signature: v1=<hex>`, where `<hex>` is HMAC-SHA256 of `<X-Timestamp>.<raw body>` with the
  secret (its UTF-8 bytes) as the key. During a rotation there are two, `v1=<new>,v1=<old>`: accept the request when
  **either** matches.
- Check the signature over the **raw bytes** of the body, before any JSON parsing; compare in constant time; refuse a
  timestamp older than 5 minutes.
- Answer `2xx` within 10 seconds, and do the slow work afterwards. Anything else is retried (8 attempts over about 24
  hours). Redirects are not followed.
- The same event can arrive twice (a retry after a lost answer, a replay from the log). Ignore an `X-Event-Id` you
  have already handled.
- `data` is the resource as the API returns it (`GET /v1/assets/{id}` and so on) at the time of sending, so you
  rarely need to call back.
- Try it: `POST /v1/webhooks/{id}/test` sends a `ping` event.
