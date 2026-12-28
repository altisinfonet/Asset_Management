# API changelog

What changed in the REST API, release by release, newest first. Only changes a script or integration can notice are
listed.

**How to read it.** Releases add to `/v1` (new operations, new optional fields, new problem codes, new enum values);
0.6.2 removed two one-day-old operations as a founder exception, and the first deprecation is in 0.6.7
(`approval_requested`, below). A deprecation is listed here with its dates, as the [deprecation policy](deprecation-policy.md) says.

The product is in beta (version `0.x`). Until the first stable release the policy is applied from the **0.5.5**
release on; earlier entries are listed for completeness.

<!-- docs-site:hide:start -->

Repository note: this page is public (the documentation site and the repository). Describe what a client can notice;
a security fix gets one neutral line, never how the weakness worked, internal limits and thresholds, infrastructure,
or audit finding numbers (founder, 2026-12-24).

<!-- docs-site:hide:end -->

## Unreleased (in 0.8.13) - Slack and Microsoft Teams channels, the receiver's confirmation

424 operations (17 added: 9 for channels, 6 for the confirmation, 2 for the operator console). Additive.

**Builds:** container images are now published for releases, not for every change. No API change.

**Contract:** `GET /v1/openapi.json` now lists the same operations as the API reference of this site.

<!-- docs-site:hide:start -->

**Operator console only: the sales demo organisation**

- **New operations:** `POST /v1/operator/organisations/{id}/demo-reset` (answers `202` with `state: running`; `404`,
  `409` when it is not the sales demo organisation or a reset is running or waiting, `503` when it cannot be queued) and
  `GET` on the same path (`state`: `none`, `running`, `succeeded`, `failed`; `requested_at`, `finished_at`, `written`,
  `reason`).
- **New field** `demo` (`sales_demo`, `app_review` or `null`) on the operator console's organisations, and two operator
  audit actions, `operator.organisation.demo_reset_requested` and `operator.organisation.demo_reset`.
- Inside the sales demo organisation, paying and changing the plan, creating or joining another organisation, deleting
  an account and changing the Owner login as somebody else answer `403` `forbidden`.

<!-- docs-site:hide:end -->

**The receiver's confirmation**

- **New operations:** `GET /v1/assignments/{id}/receipt` (`asset:read`); `POST .../receipt/confirm-here`,
  `.../receipt/send-link` and `.../receipt/sorted` (`asset:checkout`, `Idempotency-Key`); `GET /v1/receipt-links/{token}`
  and `POST /v1/receipt-links/answer` (no login: the token from the e-mail is the only credential).
- **`acceptance_required`** on a check-out or a transfer (new on transfer) to a **person** now also e-mails the person a
  one-time link when they have an address. It is ignored for a location or an asset target. Leaving it out asks nobody.
- **Loans:** `acceptance_from_setting` (boolean) on `POST /v1/loaner-pools/{id}/checkout` and on the quick loan: the
  organisation's setting decides per device.
- **`GET`/`PUT /v1/settings/custody`** has `receiver_confirmation` (`mode`: `off`, `categories`, `always`; `category_ids`).
  A `PUT` without it keeps the stored value. The `GET` now also takes `asset:checkout` (without `catalog:read`).
- **A report's `comment` stays** on `GET /v1/assignments/{id}/receipt` after a later confirmation.
- **New filter** `confirmation` (`waiting`, `reported`) on the asset list, also in saved views.
- **New fields:** `acceptance_state` on an asset's current assignment, `acceptance_link_sent_at` on an assignment.
- **New enum values:** history events `receipt_confirmed`, `receipt_reported`, `receipt_sorted` (they do not block
  `undo-custody`); notification type `assignment.receipt_reported`.
- **New problem code** `receipt-link-closed` (410, with `reason` and `ask`).

**Slack and Microsoft Teams channels**

- **New operations** (permission `notification:manage`): `GET` and `POST /v1/notification-channels`; `GET`, `PATCH`
  and `DELETE /v1/notification-channels/{id}` (`If-Match` on `PATCH` and `DELETE`); `POST .../{id}/pause`,
  `.../{id}/resume`, `.../{id}/test`; `POST /v1/notification-channels/test` (a link that is not saved; it takes no
  `Idempotency-Key`). A channel's link is write-only: answers hold only `link_hint`.
- **Plans:** new feature `chat_alerts` in a plan's `features` (`false` on Free). Adding, changing, resuming and testing
  answer `403` `plan-feature` with `feature: chat_alerts` without it; reading, pausing and deleting work on every plan.
- **New enum value** `notification_channel.paused` among the notification types (preferences, rules, notifications).
- **Support sessions** are now refused (`403` `support-not-allowed`) every operation that needs `notification:manage`:
  the channel operations, and the notification rules and deliveries operations that a session could use before.
- **Posting:** a queued post is cancelled if the plan no longer includes `chat_alerts`; a manual pause drops the alerts
  waiting for the morning summary.

## 0.8.12 - 2026-12-23 - Bengali as the seventh language

Operations unchanged. Additive.

- **New enum value `bn`** (Bengali) in the language fields: `language` of the organisation (`tenant.language` of
  `GET /v1/auth/me` and the organisation settings), `effective_language` of `GET /v1/auth/me`, the `code` of
  `GET /v1/languages`<!-- docs-site:hide:start --> and the language operations of the operator console (`PATCH /v1/operator/languages/{code}`)<!-- docs-site:hide:end -->.
  Adding an enum value is additive under the [deprecation policy](deprecation-policy.md): a client with a strict list of
  the six languages should accept `bn` (a language is offered only when `available` is true, and `bn` starts off).
- **New regional formats** `bn-IN` and `bn-BD` in `locale` (any BCP 47 tag is accepted; these two are in the list). The
  API's dates, numbers and amounts in mails, notifications and CSV or Excel exports in these formats use the digits 0-9.
- Mails, notifications and invoice PDFs take the recipient's language `bn` like the other languages (Noto Sans Bengali in
  the PDFs).

## 0.8.11 - 2026-12-22 - Sign in with Google and Microsoft in the phone app

407 operations (3 added). Additive.

- **New, public:** `POST /v1/auth/mobile/federated/{provider}/start`, `POST /v1/auth/mobile/federated/callback` and
  `POST /v1/auth/mobile/federated/continue` (ED-105): the mobile sign-in with Google or Microsoft for a native app. The
  start takes the request of `POST /v1/auth/mobile/authorize` without the email and the password and answers the
  provider's URL and a sealed `flow` (no cookie); open the URL in the system's browser window; the provider returns to
  the web app's `/auth/callback/<provider>/`, which hands `code` and `state` to `assettracker://auth/federated`; send
  them with the `flow` to the callback. The answers are those of `POST /v1/auth/mobile/authorize`. A flow works once
  (`400 federated-state-invalid` after).
- **New optional field:** `federated` on `MobileAuthorizeResponse`, only with `tenant_selection_required` from the
  phone's callback (send its `ticket` to `POST /v1/auth/mobile/federated/continue`).
- `POST /v1/auth/federated/continue` refuses a phone's ticket (`400 federated-state-invalid`), and the phone's continue a
  website's ticket.

## 0.8.9 - 2026-12-21 - The file storage in the operator console; an icon for the home screen

404 operations (6 added). Additive.

- **New field, public:** `file_origins` in `GET /v1/public/settings`: the addresses (scheme and host) that signed upload and
  download links can point to; `null` when the server cannot tell at the moment (keep the last answer). Useful for a web
  page of your own with a Content Security Policy.
- **New field, public:** `touch_icon` in `GET /v1/public/settings`: the operator's icon for an iPhone's home screen
  (180 x 180 pixels, white background); `null` when
  there is none, or when the tab icon was uploaded before 0.8.9.
- **Keep following the links you are given.** The host of a signed link can change when the service moves its files to
  another storage: never store a link or its host.
<!-- docs-site:hide:start -->
- **New, operator console only:** `/v1/operator/settings/storage` (read, save, test, the browser's part of the test, switch
  on, back to the server's storage) and the audit actions `operator.settings.storage_*`.
<!-- docs-site:hide:end -->
- File operations can answer `503` `unavailable` with `Retry-After: 60` while the file storage is not available.

## 0.8.8 - 2026-12-21 - Settings in the operator console; the public settings

398 operations (12 added). Additive.

- **New, public:** `GET /v1/public/settings` (no sign-in, cached for a minute): `support_email`, and the `logo` and
  `favicon` with their address and size, or `null` for the built-in ones. `GET /v1/public/images/{file}`: such an image;
  its address changes with the image, so it can be cached for good.
<!-- docs-site:hide:start -->
- **New, operator console only:** `/v1/operator/settings/*` (email, branding, general), six audit actions
  `operator.settings.*`, and the problem code `settings-not-ready` (409: a mail account is switched on before a test
  mail went through it).
<!-- docs-site:hide:end -->

## 0.8.7 - 2026-12-21 - The product is Axemtra; Sign in with Google and Microsoft; Stripe for customers outside India; the Terms for an old sign-up

386 operations (9 added: Sign in with Google and Microsoft). Additive: new operations, a new `LoginResponse` status and
property, six problem codes; request bodies and responses gained optional fields (the sign-up's `accept_terms`,
Stripe's fields); one field's meaning widened.

- **Changed: the product name is Axemtra and the domain axemtra.com** (was Asset Tracker; ED-100). The
  Cloud's API is `https://app.axemtra.com/v1`; the contract's server host defaults to `app.axemtra.com` and the Postman
  collection's `baseUrl` to `https://app.axemtra.com`. The contract's `info.title` is "Axemtra API" and the Postman
  collection's name "Axemtra API"; descriptions and examples say Axemtra. The Postman file is now
  `axemtra.postman_collection.json` (download `/downloads/axemtra.postman_collection.json` on the documentation site;
  was `asset-tracker.postman_collection.json`). Webhook requests now send `User-Agent: Axemtra-Webhooks/1` (was
  `AssetTracker-Webhooks/1`): a receiver that checks the user agent must accept the new value (the signature check is
  unchanged); the Snipe-IT importer sends `Axemtra-SnipeIT-Importer/1`. The authenticator issuer of new enrolments
  (`provisioning_uri`) is `Axemtra`. No operation, field or value changed: the problem `type` URLs, the data export's
  `format` (`asset-tracker-data-export`), an invoice's `issuer` (`asset_tracker`) and the package
  `@assettracker/api-client` stay as they are.
- **Changed (sign-up second step):** `SignupOrganisationCreate`, `SignupJoin` and
  `SignupCheckout` gain the optional `accept_terms` (`true` only). `CreateOrganisationStep.terms_acceptance_required`
  can now be `true` in a sign-up's own step (`POST /v1/signup/verify`, `/password`, `/password/new`, and the
  sign-in's `signup.step`): the sign-up holds no acceptance of the Terms of Service and the Privacy policy in force (a
  sign-up from before 0.8.5, or the texts changed since). Then `POST /v1/signup/organisation`, `/join` and
  `/checkout` need `accept_terms: true`; without it `422 validation` at `/accept_terms` and nothing is created, paid
  for or used up. A sign-up of the texts in force is unchanged (no field needed).
<!-- docs-site:hide:start -->
- **Stripe** (ED-99): the payment provider kind `stripe` can be added (`POST /v1/operator/payment-providers`: `key_id`
  the publishable key, `secrets.secret_key`, `secrets.webhook_secret`, `settings.stripe_tax`); its `settings` answer
  `stripe_tax`, `product_ids`, `account_country`, `account_currency`. Its currencies (`kinds[].currencies`) never
  include INR.
<!-- docs-site:hide:end -->
- `ProviderCheckout.redirect_url` (new, optional): for Stripe, go to this address (Stripe Checkout); the browser comes
  back to Settings > Plan and billing (or `/signup/payment-return/`) with `checkout`, `provider=stripe` and `result`.
- `CardSubscription.renewed_by` (new): `paddle`, `stripe` or null: who renews the subscription (our scheduler when
  null). `merchant_of_record` stays `paddle` or null.
- `PlanInvoice.foreign_tax` (new): `{ amount, label }` of the tax Stripe Tax added on top of our invoice, or null.
- `409 payment-location-mismatch` also for Stripe (a customer the evidence places in India).
- **Added (ED-98):** `GET /v1/auth/federated/providers` (public: the providers switched on),
  `POST /v1/auth/federated/{provider}/start` (sets the flow cookie, answers the provider's `authorization_url`),
  `POST /v1/auth/federated/callback` (`provider`, `code`, `state` from the provider's redirect; answers a
  `LoginResponse` and sets the session cookie like `POST /v1/auth/login`), `POST /v1/auth/federated/continue` (the
  ticket and the chosen organisation), `GET /v1/auth/federated-identities`,
  `POST /v1/auth/federated-identities/{provider}/start` (with `password`), `POST /v1/auth/federated-identities/{provider}`
  (the link's callback, same browser session) and `DELETE /v1/auth/federated-identities/{provider}`; and
  `POST /v1/signup/federated` (the ticket, `display_name`, `password`, `accept_terms: true`; answers
  `signup_organisation_required`). `{provider}` is `google` or `microsoft`. Browser flows: they use cookies and are
  not meant for API keys or scripts.
- **Added:** `LoginResponse.status` gains `signup_details_required` (only from the callback) and `LoginResponse` the
  optional `federated` (`FederatedTicket`: `provider`, `ticket`, `ticket_expires_at`, `email`, `display_name`), also
  on `tenant_selection_required` from the callback. A client that switches on `status` should treat an unknown value
  as an error, as before.
- **Added problem codes:** `federated-state-invalid` (400), `federated-token-invalid` (401), `federated-not-linked`
  (401), `federated-email-unverified` (403), `federated-already-linked` (409), `federated-provider-error` (502)
  ([errors.md](errors.md)).
- **Audit actions:** `auth.federated_signin`, `auth.federated_identity.linked`, `auth.federated_identity.unlinked`
  (Settings > Audit log).

## 0.8.6 - 2026-12-18 - Invited people agree to the Terms; the Terms carried to a new organisation; the main site of an organisation; the Cloud server set-up

377 operations (none added). One request body changed (breaking for scripts that accept invitations); the rest is additive (two request bodies and one response gained a field, `Location` gained `is_main_site`).

- **Changed (breaking for scripts that accept invitations):** `POST /v1/auth/invitations/accept` requires
  `accept_terms: true` in `AcceptInvitationRequest` (the invitee agreed to the Terms of Service and the Privacy
  policy, as at `POST /v1/signup`); without it the answer is `422 validation` with the pointer `/accept_terms` and the
  invitation stays open. The acceptance time and version are kept on the login (the data export's `users` file,
  `terms_accepted_at`, `terms_version`) and the `invitation.accepted` audit entry's `meta` has `terms_version`. The
  web app's invitation page is the usual caller; a script or test that accepts invitations must send the field.
- **Changed (mail):** the `auth.invitation` email links the Terms of Service and the Privacy policy on the website.
- **Added (Create an organisation, signed in):** `CreateOrganisationStep` gains
  `terms_acceptance_required` (boolean; always `false` in a sign-up's own step), and `NewOrganisationCreate` and
  `NewOrganisationJoin` gain an optional `accept_terms` (`true` only). When none of the signed-in person's logins
  accepted the Terms of Service and the Privacy policy in force, `POST /v1/auth/new-organisation` and
  `POST /v1/auth/new-organisation/join` answer `422 validation` with the pointer `/accept_terms` without it, before
  anything is created, paid for or used up; otherwise the earlier acceptance is copied to the new login with its own
  time. The `invitation.accepted` audit entry's `meta` adds `terms_source` (`carried` or `accepted`). These routes
  take browser sessions only; existing callers keep working while the person's acceptance is current.
- **Hosting:** the Cloud's server set-up (ED-97) serves the API on `https://app.<domain>/v1`; `/healthz` and
  `/readyz` answer on the same address for uptime checks. Nothing changes for API clients.
- **Added:** `Location.is_main_site` (boolean, default `false`): the organisation's main site (head office), at most one
  location of an organisation and never an archived one. Writable on `POST /v1/locations` and `PATCH
  /v1/locations/{id}`: `true` moves the mark from the previous main site (that location is updated too: new version,
  its own `location.updated` audit entry and event), `false` leaves the organisation without one; archiving the main
  site clears it. A principal limited to some locations gets `403 forbidden` when it would change it. The API never
  fills an asset's location in from it: the web and phone forms preselect it.
- **Added:** the filter `main_site=true|false` on `GET /v1/locations` (`true`: the main site only, none when there is
  none or it is outside the caller's location scope).

## 0.8.5 - 2026-12-17 - Security hardening, privacy fixes, cancelling an organisation, the storage clean-up, phone push notifications, the App Review organisation, usage per organisation

377 operations (8 added: one for erasing a person, 4 in the operator console, 3 for the phone's push token). Additive only.

- **Added:** `POST /v1/people/{id}/erase` (`erasePerson`, `organisation:manage`, signed-in Administrators only: an API
  key is `403`): erases a person without a login, the same as the operators' `person:erase`. Answers `202` with
  `{ "status": "scheduled", "requested_at": ... }`; the erasure runs within minutes (asking again answers the same).
  `409 conflict` for a person with a login (delete the account instead), a person already erased, or while a full data
  export is being made. `If-Match` is optional.
- **Changed (sign-up):** `POST /v1/signup` requires `accept_terms: true` (the person agreed to the Terms of Service and
  the Privacy policy); without it the answer is `422 validation` with the pointer `/accept_terms`. The acceptance time
  and version are kept on the login and are in the data export's `users` file (`terms_accepted_at`, `terms_version`).
  The public sign-up form is the only caller; a script that signs up must send the field.
- **Changed (sign-in):** `POST /v1/auth/login` and `POST /v1/auth/mfa/verify` may set a second cookie,
  `__Host-at_device` (`at_device` without HTTPS), that recognises the browser for the "New sign-in" email. A sign-in
  from a new browser or phone (not seen for the login in 90 days) emails the person; nothing in the answers changed.
<!-- docs-site:hide:start -->
- **Added:** the operator audit action `operator.retention.records_purged` (`OperatorAuditEvent.action`).
<!-- docs-site:hide:end -->
<!-- docs-site:hide:start -->
- **Added (operator console, ED-94):** `POST /v1/operator/organisations/{id}/cancel` (reason required,
  `retention_days` 7-365), `POST /v1/operator/organisations/{id}/undo-cancel` and
  `PUT /v1/operator/organisations/{id}/legal-hold`; `OperatorOrganisation` gains `cancellation` and `legal_hold`
  (nullable); four operator audit actions (`operator.organisation.cancel`, `.cancel_undone`, `.legal_hold`,
  `.purge_notice`). `POST .../reactivate` of a cancelled organisation is `409`.
<!-- docs-site:hide:end -->
- **Changed:** a cancelled organisation answers like a suspended one: `403 tenant-inactive` on sign-in and on every
  request of its sessions, phone tokens and API keys, until the cancellation is undone or the organisation is deleted.
- **Added (ED-94, the storage clean-up, off unless the server switches it on):** `Attachment.removed`
  (`{ at, reason: "over_storage" }` or `null`): the stored file was removed because the organisation stayed over its
  plan's file storage for 12 months; the record stays, `download_url` and `thumbnail_url` are `null`.
  `GET /v1/plan` gains `storage_cleanup_on` (date or `null`). A new notification type
  `plan.storage_cleanup_warning`.
<!-- docs-site:hide:start -->
- **Added:** `GET /v1/operator/organisations/{id}/usage` (operator console only): one organisation's usage over
  `range` `24h`, `7d` (default), `30d`, `90d` or `13m`: totals, a series by hour or day, the 10 slowest route
  patterns, jobs per queue, import and export runs and its size; audited as `operator.organisation.usage_viewed` (a new
  value of `OperatorAuditEvent.action`).
<!-- docs-site:hide:end -->
<!-- docs-site:hide:start -->
- **Added:** `GET /v1/operator/organisations`: an optional `usage` object on each item (24 h and 7 d requests, 4xx,
  5xx, 429 and p95), the `usage` filter (`server_errors`, `client_errors`, `throttled`, `active`, `idle`; a comma
  list) and the sorts `requests_24h`, `errors_24h`, `p95_24h`, `requests_7d`, `errors_7d`, `p95_7d` (each with `-`).
<!-- docs-site:hide:end -->
- **Added:** `GET`, `PUT` and `DELETE /v1/auth/push-device` (`getPushDevice`, `registerPushDevice`,
  `unregisterPushDevice`; tag Auth): the phone app registers the Expo push token of its own sign-in (`{ token,
  platform }`) and reads `PushDeviceStatus` (`available`, `registered`, `platform`, `registered_at`). A phone sign-in
  only: a browser session, an API key or a support session gets `403 forbidden`; `409 conflict` when the server has no
  phone notifications (`available: false`); `422` for a token that is not an Expo push token.
- **Added:** `push` (boolean) on `NotificationPreference` (always sent) and `NotificationPreferenceUpdate`
  (optional): the Phone column. `push_available` on `NotificationPreferenceList`: whether the server sends phone
  notifications at all.
- **Added:** the channel `push` in `NotificationDelivery.channel` and in the `channel` filter of
  `GET /v1/notification-deliveries` (`queued`, `delivered`, `failed` with `reason` `DeviceNotRegistered`, `no-phone`,
  `expo-refused` or `expo-unavailable`). Clients must accept enum values they do not know.
- **Changed:** in the App Review demo organisation (ED-95) `POST /v1/auth/mfa/enrol` and the three
  `/v1/auth/new-organisation` operations answer `403 forbidden` (documented on the operations).
- **Changed:** a text holding the NUL character (U+0000) anywhere in a request body, query or path parameter is
  refused with `422 validation` (body) or `400 bad-request` (query, path), with `errors[].code` `invalid`. It used to
  answer `500`.
- **Changed:** the Snipe-IT `token` (`POST /v1/integrations/connections`, `PATCH /v1/integrations/connections/{id}`,
  `POST /v1/integrations/snipeit/test`) is trimmed and must be visible ASCII; a control or non-ASCII character is `422`
  (was `500` on Test connection).
- **Added:** every API answer carries `Cross-Origin-Resource-Policy: same-origin` and
  `X-Permitted-Cross-Domain-Policies: none` (a CORS `fetch` is not affected).

## 0.8.4 - 2026-12-16 - Paddle, the Merchant of Record outside India

369 operations (none added). All changes are additive.

- **Added:** the payment provider kind `paddle` in every list of provider kinds (`ProviderCheckout.provider`,
  `CardSubscription.provider`, `OrganisationPlan.payment_provider`, `PaymentProviderOption.kind`, the operator's
  providers). Paddle is a Merchant of Record: its checkout answers `order_id` (a Paddle transaction `txn_...` to open
  with Paddle.js), `key_id` (Paddle's client-side token) and `environment`; confirm with `checkout_id` after
  Paddle.js's `checkout.completed`.
- **Added:** `merchant_of_record` (`paddle` or `null`) on `CardSubscription`; `update_payment_url` (deprecated since
  0.7.0 and always `null` until now) is Paddle's page to update the payment method of a Paddle subscription whose
  renewal failed.
- **Added:** `issuer` (`asset_tracker` or `paddle`) on `PlanInvoice` (`GET /v1/plan/invoices`, which now also lists
  Paddle's invoices; `GET /v1/plan/invoices/{id}/pdf` downloads them, `502` when Paddle cannot be reached).
- **Added:** `502 payment-provider-error` on `POST /v1/plan/subscription/cancel` (a Paddle subscription is cancelled at
  Paddle first).
<!-- docs-site:hide:start -->
- **Added (operator):** `settings.tax_category` and `settings.product_ids` of a Paddle provider; Paddle's secrets
  `api_key` and `webhook_secret`.
<!-- docs-site:hide:end -->
- **Changed (behaviour):** `POST /v1/plan/checkout` on a live Paddle subscription changes the plan at Paddle and answers
  the plan without `checkout`; through Paddle, a customer the evidence places in India gets `409
  payment-location-mismatch` before anything is charged.

## 0.8.3 - 2026-12-16 - The customer's location from evidence

369 operations (none added). All changes are additive; a payment that was taken before is now refused in one case.

- **Added:** the problem `payment-location-mismatch` (`409`, extension members `reason`: `card_issued_in_india` or
  `located_in_india`, and `currency`) on `POST /v1/plan/checkout`, `POST /v1/plan/checkout/confirm`,
  `POST /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and `POST /v1/auth/new-organisation`: the
  payment is not in INR and its evidence places the customer in India. It was refunded in full and
  nothing was activated or invoiced; set India as the billing country and pay again in INR.
- **Added:** `location_refusal` (`reason`, `currency`, `at`; `null` otherwise) on `OrganisationPlan`
  (`GET /v1/plan`): the last first payment refused for its location in the last 7 days, unless a plan was paid since.
- **Added:** `location_action` (`card_issued_in_india` or `null`) on `CardSubscription`: the saved card was issued in
  India and the subscription is not in INR, so it is never charged automatically; the renewal waits for the customer.
<!-- docs-site:hide:start -->
- **Added (operator):** `status` (`paid`, `refused`) and `location` (`OperatorPaymentLocation`: `billing_country`,
  `ip_country`, `card_country`, `card_international`, `decided`, `basis`, `mismatch`; `null` before 0.8.3) on
  `OperatorPayment` (`payments[]` of `GET /v1/operator/organisations/{id}/plan`, which now also lists refused
  payments); `location_mismatches` (`total`, `refused`) on `OperatorFunnel` (`GET /v1/operator/funnel`).
<!-- docs-site:hide:end -->
- **Changed (behaviour):** a payment in another currency than INR made with a card or UPI issued in India is refunded
  in full instead of being kept as an export.

## 0.8.2 - 2026-12-16 - Payers outside India: currency, tax note, methods and providers by currency

369 operations (none added). All changes are additive, except that `method: upi` is now refused outside INR.

- **Added:** `currency_reason` (`billing_country`, `default_country`, `fallback`), `paying_country`,
  `wanted_currency`, `tax_note` (`gst`, `before_tax`) and `no_payment_option` on `OrganisationPlan`
  (`GET /v1/plan`): why the prices are in their currency, the tax sentence under them, and whether online payment
  works but no payment provider takes the payer's currency yet.
- **Changed:** UPI AutoPay is offered only for a payment in INR. `payment_methods` (of the plan, the card
  subscription, the sign-up step) and `methods` of `PaymentProviderOption` hold `card` alone in any other currency, and
  `method: upi` for a checkout or renewal approval that is not in INR is `422` at `/method` (`method-unavailable`).
  Outside INR the first payment is by card also when `method` is left out (so a provider whose card needs the mobile
  number answers `phone_required: true`).
- <!-- docs-site:hide:start -->**Added (operator):** `settings.currencies` ("Currencies accepted", INR when not set) on `PaymentProvider`,
  `PaymentProviderCreate` and `PaymentProviderUpdate`, and `currencies` on `PaymentProviderList.kinds[]` (the kind's
  own list; `null`: any). A currency the kind cannot take is `422` at `/settings/currencies/{i}`
  (`currency-unsupported`); Cashfree and PayU take INR only. <!-- docs-site:hide:end -->**Changed:** a new checkout is offered only the
  providers whose "Currencies accepted" hold its currency (renewals of existing subscriptions are not affected)<!-- docs-site:hide:start -->, and
  `PATCH /v1/operator/payment-providers/{id}` keeps a setting left out of `settings` (it used to replace them all)<!-- docs-site:hide:end -->.
- **Changed (description only):** `tax: local` of `GET /v1/public/prices` means "before tax, no GST for a card issued
  outside India"; nothing local is added.

## 0.8.1 - 2026-12-15 - The public price list

369 operations (one added). All changes are additive.

- **Added:** `GET /v1/public/prices` (tag Billing, `getPublicPrices`, no authentication): the list prices per plan
  (Starter, Pro) and billing period for every priced currency, in minor units before tax, with `tax` (`gst` for INR:
  GST is added at checkout; `local`: the local tax), and the `currency` a country pays in (`?country=DE`; left out:
  the server's default country), the same as a checkout works it out. `Cache-Control: public, max-age=300`, a weak
  `ETag` (`If-None-Match`: `304`), `Access-Control-Allow-Origin` for the public website's origins only, limited per
  address (`429` with `Retry-After`). Schemas `PublicPrices`, `PublicCurrencyPrices`.

## 0.8.0 - 2026-12-15 - The organisation's country, billing details for any country

ED-86, plan decision 37. No operation added (365 with the prices of ED-88). All changes are additive.

- **Added:** `country`, `first_day_of_week` (ISO day 1-7) and `financial_year_start_month` (1-12) on
  `OrganisationSettings` (`GET/PUT /v1/settings/organisation`; optional in the update, left out = unchanged) and on
  `Me.tenant` (`GET /v1/auth/me`). An unknown country is `422` at `/country`.
- **Added:** an optional `country` hint on `SignupOrganisationCreate`, `SignupCheckout`, `NewOrganisationCreate` and
  `OperatorOrganisationCreate` (never refused; without it the request's `Accept-Language`, else IN). **Changed:** a new
  organisation's `base_currency` is its country's usual currency when none is given (before: always USD).
- **Added:** `region`, `tax_id_type` and `tax_id` on `BillingDetails` and `BillingDetailsUpdate`
  (`/v1/plan/billing-details`). India: `region` is the GST state (`state_code`) and `tax_id` the GSTIN (`gstin`,
  `tax_id_type` `in_gstin`); both old fields keep working and are not deprecated. **Changed:** outside India the update
  needs the region and the postal code where the country has them (`422` at `/region`, `/postal_code`).
- **Added:** `financial_year_start` and `depreciated_this_financial_year` on `AssetDepreciation`; the optional
  `depreciated_this_year` column of the `depreciation` report; `first_day_of_week` on `ReportOverview` (weeks start on
  it; Monday for organisations from before 0.8.0).
<!-- docs-site:hide:start -->
- **Added (operator):** `country` and `paying_country` on `OperatorOrganisation`; the `country` and `paying_country`
  filters of `GET /v1/operator/organisations` (ISO codes; `none`: no billing details).
<!-- docs-site:hide:end -->

## 0.8.0 - 2026-12-15 - Prices per currency, the customer chooses the payment provider

Plan decision 37, ED-88. 365 operations (three added, all for the operator). All changes are additive.

- **Added:** `payment_providers` (`PaymentProviderOption[]`: `id`, `kind`, `label`, `methods`, `phone_required`) on
  `OrganisationPlan` (`GET /v1/plan`, a new checkout), on `CardSubscription` (for `POST
  /v1/plan/subscription/approve-renewal`: the subscription's own provider first) and on `CreateOrganisationStep`: the
  payment providers the customer may choose, in the operator's order; preselect the first; with one there is nothing
  to choose. `payment_methods` and `phone_required` stay and describe the first.
- **Added:** `currency` on `OrganisationPlan`: the currency of `offers[].prices` and of a new checkout (the paying
  country's: India INR, the euro countries EUR, the United Kingdom GBP, else USD, or the operator's exception; INR
  while that currency has no price). A price `null` in it: not available in this currency.
- **Added:** the optional `provider_id` (one of `payment_providers[].id`) on `POST /v1/plan/checkout`, `POST
  /v1/plan/subscription/approve-renewal`, `POST /v1/signup/checkout` and `POST /v1/auth/new-organisation`; left out,
  the first offered. One not offered for this checkout answers `422 validation` at `/provider_id` with the code
  `provider-unavailable`, before anything is recorded.
- **Changed, compatible:** prices come from the operator's price list (before tax), no longer from the code; the
  amounts are unchanged for INR.
<!-- docs-site:hide:start -->
- **Added (operator):** `GET /v1/operator/prices` (`getOperatorPrices`, `OperatorPriceList`), `PUT
  /v1/operator/prices/{currency}` (`setOperatorCurrencyPrices`, the authenticator code again,
  `OperatorPriceChangeResult` with the `notices` of an increase) and `PUT /v1/operator/country-currencies`
  (`setOperatorCountryCurrencies`); the audit actions `operator.billing.prices_updated` and
  `operator.billing.currency_rules_updated`. `PaymentRouting` is now described as the availability list (same
  fields); its `priced_currencies` come from the price list.
<!-- docs-site:hide:end -->
## 0.8.0 - 2026-12-15 - Language and regional format

ED-87 (plan decision 37). Three operations added (368 with those of ED-88). All changes are additive.

- **Added:** `GET /v1/languages` (`listLanguages`, public, `LanguageList`): the six languages (`en`, `hi`, `es`, `fr`,
  `de`, `ar`) with `name` (in the language itself), `english_name`, `dir` (`ltr` / `rtl`), `default_locale`,
  `available` (switched on by the operator; only `en` today) and `beta`. Cached 5 minutes. A client offers only the
  languages that are `available` and whose texts it carries.
- **Added to `Me`** (`GET /v1/auth/me`, and every answer that is a `Me`): `effective_language` (the person's own
  language, else the organisation's, else `en`; always an available one) and `effective_locale` (the person's own
  regional format, else the organisation's; a BCP 47 tag such as `en-IN`, `de-DE`: use it with `Intl.DateTimeFormat`
  and `Intl.NumberFormat`); `tenant.language` and `tenant.locale` (the organisation's defaults); `user.language`
  (read-only in `User`, `null` = the organisation's). `user.locale` (since M1) is the person's own regional format.
  **For the phone app:** show texts in `effective_language` (fall back to English for a key the app lacks) and format
  dates and numbers with `effective_locale`; a person changes both with `PATCH /v1/auth/me`.
- **Added to `PATCH /v1/auth/me`** (`MeUpdate`): `language` and `locale`, each `null` for "Same as the organisation".
  An unknown language or format is `422 validation` at `/language` / `/locale`; a language not switched on is `422`
  with the field code `language-not-available`. Audited as `user.updated`.
- **Added to `GET`/`PUT /v1/settings/organisation`**: `language` and `locale` (optional on `PUT`: left out =
  unchanged; same `422` rules).
- **Added:** optional `language` and `locale` on `SignupOrganisationCreate`, `SignupCheckout`, `NewOrganisationCreate`
  and `OperatorOrganisationCreate`: the new organisation's language and format. Left out, the request's
  `Accept-Language` decides; never refused (a value not of the lists, or a language not switched on, gives `en` /
  `en-IN`).
- **Added:** `value_format` (`iso` default, or `regional`) on `ExportCreate` and `Export`: a CSV in the organisation's
  regional format (its day order and separator, its decimal sign without thousands separators, `;` between the columns
  when the decimal sign is a comma; datetimes as `15.12.2026 23:30` in the organisation's time zone) instead of ISO.
  Ignored for `xlsx`. The default keeps every existing script's files as they were.
<!-- docs-site:hide:start -->
- **Added (operator):** `GET /v1/operator/languages` (`listOperatorLanguages`) and `PATCH /v1/operator/languages/{code}`
  (`updateOperatorLanguage`, `OperatorLanguageUpdate` with `available` and `beta`); the operator audit action
  `operator.language.updated`.
<!-- docs-site:hide:end -->
- **Unchanged:** API error messages stay English, with their stable `code`.

## 0.7.2 - 2026-12-15 - Payment follow-ups

ED-85 phase 2. 362 operations (one added). All changes are additive.

- **Added:** `phone_required` (boolean) on `CreateOrganisationStep` (`POST /v1/signup/verify`, the sign-in's
  `signup.step`, `GET /v1/auth/new-organisation`) and on `OrganisationPlan` (`GET /v1/plan`): the routed provider
  needs the payer's mobile number whatever method is chosen (Cashfree, PayU): send `phone` with the plan. A checkout
  without a number such a provider needs answers `422 validation` at `/phone` with the code `phone-required` (before,
  Cashfree's answered `/phone` with `required`; PayU's UPI AutoPay went without). `GET /v1/plan/billing-details`
  shows the number given at a paid sign-up until the details are saved.
<!-- docs-site:hide:start -->
- **Added (operator):** `POST /v1/operator/organisations/{id}/payments/{paymentId}/refund`
  (`refundOperatorOrganisationPayment`, `OperatorRefundCreate` -> `OperatorRefundResult`); `payments`
  (`OperatorPayment[]`, with `refunds`) on `OperatorPlanDetail`; `priced_currencies` on `PaymentRouting`; the
  operator audit action `operator.billing.payment_refunded`.
<!-- docs-site:hide:end -->

## 0.7.1 - 2026-12-14 - Cashfree, PayU; card or UPI AutoPay chosen before the checkout

ED-85 phase 2. 361 operations (PayU adds one).

- **Changed, compatible:** `ProviderCheckout` gains the optional `session_id` and `environment` (`sandbox`,
  `production`), present only when `provider` is `cashfree` (open Cashfree's hosted subscription checkout with
  cashfree.js `subscriptionsCheckout`); confirm a Cashfree payment with `checkout_id` and
  `provider_response: { subscription_id }`.<!-- docs-site:hide:start --> The operator's `cashfree` kind is now `available` (app id, `secret_key`,
  `mode` as chosen; a `TEST...` app id is test).<!-- docs-site:hide:end --> A Cashfree checkout without a payer's mobile number answers `422
  validation` with the pointer `/phone`. `provider-not-available` now names Stripe only.

**Card or UPI AutoPay chosen before the checkout.** A recurring Razorpay order carries one payment method (without one, Razorpay Checkout offers cards only), so the
method is chosen before the checkout is created. 360 operations.

- **Added, compatible:** `method` (`card` or `upi`, optional) on `PlanCheckout` (`POST /v1/plan/checkout`),
  `SignupCheckout`, `NewOrganisationCreate`, and an optional request body `RenewalApproval` `{ method }` on
  `POST /v1/plan/subscription/approve-renewal` (which gains a `422`). `payment_methods` (the methods a client may send;
  two: ask the customer, one: no choice, none: no choice to make) on `OrganisationPlan`, `CardSubscription` and
  `CreateOrganisationStep`.
- **Behaviour:** a `method` the provider does not take is `422 validation` at `/method` (field code
  `method-unavailable`); `card` without the payer's mobile number (`phone`, or the billing details') is `422` at
  `/phone` (`phone-required`). Nothing is recorded then. Without `method` nothing changes from 0.7.0.

**PayU.** A hosted checkout reached by a form POST.

- **Added:** `POST /v1/billing/checkout-return/{checkoutId}` (`returnFromHostedCheckout`): public, called by the
  customer's browser from PayU's hosted page (form-encoded); always `303` to the web app with `checkout` and
  `result`. `ProviderCheckout.form` (`action`, `method`, `fields`, or `null`): a hosted checkout the page submits as a
  form (PayU); `provider` and `payment_provider` may now be `payu`.
- **Changed, compatible:** `POST /v1/billing/webhooks/{providerId}` also takes `application/x-www-form-urlencoded`
  (PayU's payment webhook, verified).
- Integrations that open the checkout themselves: when `form` is present, post its `fields` to its `action` instead
  of opening Razorpay Checkout; afterwards confirm with `checkout_id` alone (`POST /v1/plan/checkout/confirm`, or the
  same sign-up or new-organisation call with `checkout_id` and an empty `provider_response`).

## 0.7.0 - 2026-12-14 - Payments: several providers, our renewals and GST invoices

ED-85. 360 operations.

- **Added:** `POST /v1/plan/subscription/approve-renewal` (`approveOrganisationRenewal`), `GET`/`PUT
  /v1/plan/billing-details` (`BillingDetails`, `BillingDetailsUpdate`), `GET /v1/plan/invoices/{id}/pdf`
  (`application/pdf`), `POST /v1/billing/webhooks/{providerId}` (a provider's webhook); problem codes
  `provider-in-use` (409) and `provider-not-available` (422)<!-- docs-site:hide:start -->; ten operator operations (`/v1/operator/payment-providers`,
  `/v1/operator/payment-routing`)<!-- docs-site:hide:end -->.
- **Changed, compatible:** `ProviderCheckout` gains `provider_id`, `checkout_id`, `order_id`, `customer_id`,
  `recurring`, `amount`, `currency`, `prefill.contact`; `provider` and `payment_provider` gain values.
  `CardSubscription` gains `current_period_start`, `approval_required`, `renewal_in_progress`, `next_charge_on`,
  `grace_ends_on`, `renewal_amount`, `currency`, `payment_method`, new `status` values and the `payment_state`
  `approval_required`. `PlanCheckoutConfirm` needs `checkout_id` or `razorpay_order_id` (instead of
  `razorpay_subscription_id`) and takes `provider_response`; `PlanCheckout`, `SignupCheckout` and
  `NewOrganisationCreate` take `phone` (and the latter two `checkout_id`, `razorpay_order_id`, `provider_response`).
  `PlanInvoice` is now our GST invoice or credit note (`number`, `kind`, taxes; `url` = its PDF).
- **Deprecated** (removal not before **2027-06-14**): `ProviderCheckout.subscription_id` (now our reference),
  `CardSubscription.update_payment_url` (always `null`), the `razorpay_subscription_id` request members (ignored),
  `POST /v1/billing/razorpay/webhook` (use the provider's own URL).

## 0.6.9 - 2026-12-14 - Time zones

Every organisation has a time zone (ED-84): its day ("today", overdue, due today, the days of reports and date
filters) and the hour of its daily mails (about 08:00) follow it, and a person may choose their own zone for how times
are shown. Stored instants stay UTC everywhere in the API (`date-time` values end in `Z` as before); dates without a
time (`date`) are the organisation's calendar days. 345 operations.

- **Changed, compatible:** `ReportOverview.time_zone` (`GET /v1/reports/overview`) was an enum of the one value `UTC`;
  it is now a string holding the organisation's IANA zone (for example `Asia/Kolkata`), and `from`, `to` and the
  buckets are that zone's days. Under the [deprecation policy](deprecation-policy.md) this needs no deprecation
  period: the field keeps its name, type (a string) and meaning (the zone the days are counted in), and a widened set
  of values is like a new enum value, which clients must accept. A client that compared it with `UTC` should read it
  as a zone name.
- **Added:** `PATCH /v1/auth/me` (`updateMe`, body `MeUpdate` `{ timezone }`): the signed-in person's own time zone
  (`null` = the organisation's). A browser session (with `X-CSRF-Token`) or the phone app only; `403 forbidden` for an
  API key or a support session; `422` at `/timezone` for an unknown zone. Answers the new `Me`. Audited
  (`user.updated`).
- **Added:** `Me.tenant.time_zone` and `Me.effective_time_zone` (`GET /v1/auth/me`; the person's own zone, else the
  organisation's), both always present.
- **Added:** `OrganisationSettings.time_zone` (`GET`/`PUT /v1/settings/organisation`). Optional in the `PUT`: left out,
  the zone is unchanged, so a client written before keeps working; an unknown zone is `422` at `/time_zone`. Older
  names (`Asia/Calcutta`) and another letter case are stored under the current IANA name.
- **Added:** an optional `time_zone` on `SignupOrganisationCreate` (`POST /v1/signup/organisation`), `SignupCheckout`
  (`POST /v1/signup/checkout`), `NewOrganisationCreate` (`POST /v1/auth/new-organisation`) and
  `OperatorOrganisationCreate` (`POST /v1/operator/organisations`): the creating browser's zone. Never refused: a zone
  of the list is used, anything else (or none) gives `Asia/Kolkata`.
- **Changed:** `User.timezone` (`POST /v1/users`, `PATCH /v1/users/{id}`) must be a known IANA zone (`422` at
  `/timezone`); before, any text up to 64 characters was taken and had no effect. The field now changes how times are
  shown to the person and written in their mails.
- **Changed (exports):** CSV exports of lists, reports, the audit log and stocktake items write instants as ISO 8601
  local times with the organisation's offset (`2026-12-11T23:30:00.000+05:30`, was `2026-12-11T18:00:00.000Z`: the
  same instant); XLSX exports write the organisation's local wall clock; the file name's date is the organisation's
  day. A script that parses the CSV with an ISO 8601 parser reads the same instant. The full data export keeps UTC.

## 0.6.7 - 2026-12-11 - No approval of a second Free organisation

- **Deprecated (2026-12-11; removed not before 2027-06-11):** the `approval_requested` member of
  `403 second-free-organisation` and the `approval_requested` field of `CreateOrganisationStep`
  (`POST /v1/signup/verify`, `GET /v1/auth/new-organisation`, the sign-in's `signup`). Both are always `false` from
  0.6.7 and marked `deprecated: true`; nothing replaces them (a second Free organisation needs a paid plan, as before).
  Ignore them.
<!-- docs-site:hide:start -->
- **Removed (operator console only):** `GET /v1/operator/signup-approvals` and `POST /v1/operator/signup-approvals`
  (founder decision 2026-12-11; ED-78 amendment). `/v1/operator/*` is our internal tool and is not covered by the
  deprecation promise. 340 operations (was 342).
<!-- docs-site:hide:end -->

## Unreleased (in 0.6.2) - Sign in finishes a sign-up

- **Removed:** `POST /v1/signup/approval-request` and `POST /v1/auth/new-organisation/approval-request` (added in 0.6.1,
  2026-12-09). A second Free organisation must be paid (a paid plan: `POST /v1/signup/checkout`, or a `plan` in
  `POST /v1/auth/new-organisation`); there is no request for approval any more. Both now answer `404`. Removed at
  once, without a deprecation period, as a founder exception: one day old, no external API users yet (ED-76,
  amendment of 2026-12-10). The `approval_requested` field of the step and of `403 second-free-organisation` stays
  (`true` only for a request made before).<!-- docs-site:hide:start --> The operator's `GET`/`POST /v1/operator/signup-approvals` are unchanged.<!-- docs-site:hide:end -->
- **Changed:** the deprecation promise is **6 months** (was 12) from 2026-12-10 (ED-76, amendment). See the
  [deprecation policy](deprecation-policy.md).
- **Changed:** the `second-free-organisation` problem says "choose a paid plan" (title, detail and `fix`).
- **Changed:** `POST /v1/auth/login` can answer `signup_verification_required` or `signup_organisation_required` (with
  `signup`) for a sign-up that is not finished; new problem code `signup-unfinished` (phone sign-in), `signup-password-required`
  and `POST /v1/signup/password`, `POST /v1/signup/password/new` (ED-78 amendments of 2026-12-09).

## Unreleased (in 0.5.6) - M5 fixes

- **Added:** every report column has `labels` (`GET /v1/reports`): for a text column that holds a code (`kind`,
  `holder_type`, `age_band`, `result`, `stocktake_status`, `resolution`, `months_source`) the words of each code,
  `null` for the others. The rows keep the code and the filters take it; the CSV and XLSX exports of a report now
  write the words (`Check-out`, not `checkout`).
- **Changed:** the Snipe-IT import adds a custom field to a category when its key is already a field of other
  categories only, instead of leaving the value out (ED-71, amendment 2026-12-09). New run reasons:
  `exists-in-categories`, `custom-field-added`, `custom-field-not-added`, `custom-value-not-imported`.

## Unreleased (0.5.5) - API keys and the complete API

- **Added:** an example request and answer for every operation, and a curl sample (`x-codeSamples`).
- **Added:** the fix for every problem code (`x-problem-codes.<code>.fix`) and the error catalogue page
  ([errors](errors.md)).
- **Added:** this developer documentation, a Postman collection and a self-contained HTML reference, all generated
  from the contract.
- **Changed:** `info.summary` and `info.description` of the contract (developer docs, examples, versioning and
  deprecation).
- **Guarantee:** a CI check makes sure every action of the web app is a documented operation (UI-API parity), and a
  conformance suite checks the API conventions (errors, pagination, `ETag`, `Idempotency-Key`, bulk, audit) on every
  operation.
- **Added:** `GET /v1/api-keys/{id}`; `GET /v1/api-keys` takes `status` (`active`, `expired`, `revoked`) and every
  key has `owner`, `status` (with `disabled` for an inactive owner), `missing_scopes` and `last_used_ip` (ED-75).
- **Added:** per-organisation rate limits: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` on every
  answer to an API key, `429 too-many-requests` with `Retry-After` over the limit (ED-75).
- **Changed:** `POST /v1/api-keys` refuses an `Idempotency-Key` (`400 idempotency-key-invalid`), wildcard scopes and
  `apikey:manage` (`422`), and a 51st key in use (`409`). Existing keys are unchanged.
- **Changed:** the audit log's `actor_name` is the key's name for changes made with an API key.

## 0.5.4 (2026-12-08) - Webhooks and the audit log screen

- **Added:** tag `Webhooks`: endpoints, event catalogue, test event, pause and resume, secret rotation with an overlap,
  delivery log and replay (13 operations). Signed deliveries `X-Signature: v1=...`.
- **Added:** audit log filters (`actor_type` and more), facets, export, the organisation's audit retention
  (`/v1/settings/audit-log`).

## 0.5.3 (2026-12-08) - Reports and dashboard, Snipe-IT importer

- **Added:** tag `Reports`: eleven standard reports with filters, columns and paging, CSV and XLSX export through a job,
  the dashboard widgets, the reports overview and straight-line depreciation (`/v1/assets/{id}/depreciation`).
- **Added:** tag `Integrations`: connections with encrypted credentials, the Snipe-IT importer (test, dry run, commit,
  resume, reconciliation).

## 0.5.1 (2026-12-07) - Software licences and the Cloud beta pieces

- **Added:** tag `Licenses`: licences with an encrypted key (reveal is audited), seats for people and assets, expiry
  alerts; licences and seats in the importer.
- **Added:** organisation switching (`/v1/auth/organisations`, `/v1/auth/switch`), the first-run set-up guide
  (`/v1/onboarding`), the full data export (`/v1/data-exports`), the operator console (`/v1/operator/*`, our staff
  only), and problem code `tenant-inactive`.

## 0.3.x (2026-12-01 to 2026-12-04) - The mobile app

- **Added:** the mobile sign-in with PKCE and bearer access tokens (`/v1/auth/mobile/*`), `X-App-Version` with
  `426 app-update-required`, `GET /v1/capabilities`, scan resolution, stocktakes (tag `Stocktakes`), the asset summary
  for the phone's home screen.

## 0.2.x (2026-11-19 to 2026-11-30) - Custody, labels and import

- **Added:** locations, people, departments, check-out, check-in, transfer and undo, accessories, consumables and the
  stock ledger, loaner pools and loans, repairs, notifications, saved views, exports, files with presigned uploads,
  label templates and PDF batches, CSV and XLSX imports with a mandatory dry run, location-scoped roles.

## 0.1.0 (2026-11-18) - The first contract

- **Added:** `/v1` with sign-in, two-step verification, sessions, users and roles, API keys, the asset registry and
  its catalogue (categories, manufacturers, models, custom fields, status labels, vendors), search, the audit log.
  The conventions every later operation follows: problem documents, cursor pagination, `ETag`/`If-Match`,
  `Idempotency-Key`.
