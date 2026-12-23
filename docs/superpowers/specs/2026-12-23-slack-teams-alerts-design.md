# Slack and Microsoft Teams alerts (V1.1-3)

Founder 2026-12-23: plan M7 (v1.1) while the launch waits for DNS and e-mail; option A (small and safe first: Slack and
Teams, the receiver's confirmation, import undo, the installable web app, in that order); for Slack and Teams, choice
(a): **team alerts only, urgent ones at once, slow ones in one morning summary.**

## Why

The IT team lives in Slack or Teams. An overdue loan or a licence that ends next week is seen sooner in the team's
channel than in one person's mailbox. Snipe-IT has it; customers comparing the two ask for it (product plan V1.1-3, a
v2 Must).

## What the customer sees

- **Settings > Notifications > Channels** (administrators; paid plans: on Free the section says which plan has it).
  **Add a channel**: a name ("IT team"), the app (Slack or Microsoft Teams), the link copied from the app, and **Send a
  test**, which posts "Axemtra is connected to this channel" and says whether it arrived. Step-by-step help for each
  app: Slack's incoming webhook; for Teams, a **Workflows** "post to a channel when a webhook request is received" link
  (Microsoft retired the old Office 365 connectors).
- Several channels per organisation. Each lists the team alerts, all ticked; an administrator may untick some per
  channel (our call: so the library's channel can carry only loan alerts). Pause and delete.
- **The team alerts** (existing notification kinds): `loan.overdue`, `consumable.low_stock`, `accessory.low_stock`,
  `asset_model.low_stock`, `license.expiring`, `asset.warranty_expiring`, `attachment.infected`,
  `webhook_endpoint.paused`. Not every check-out, check-in or new asset (choice a).
- **When:** urgent ones at once (loan overdue, infected file, paused webhook); slow ones (low stock,
  expiring licence, warranty ending) in **one morning summary** per channel, at the hour of the e-mail summary.
- **The message:** a short line, the asset tag or licence name, and a **link into the app**. **Our call (privacy):** no
  person's name in the channel; an overdue loan says "CB-014 overdue since 2 Dec" and the link shows who has it after
  sign-in. A channel is read by more people than the alert's recipients, and a student's name should not leave the
  product.
- A channel whose posts keep failing (the link was deleted in Slack) is paused after repeated failures, and the
  administrators are told by e-mail and bell, as for a paused webhook (`webhook_endpoint.paused`).

## How it is built (for the builder)

- A new delivery channel on the existing notification engine (`apps/api/src/notifications`): the outbox events and
  the morning summary job already exist; a channel is an organisation-level recipient, not a user.
- Posts go through `apps/api/src/outbound` (its SSRF protection), with retries like the webhooks feature. The link is
  a secret: stored encrypted like the webhook secrets, never shown again in full (the last characters only), never
  logged.
- Slack: JSON `text` plus simple blocks. Teams Workflows: an Adaptive Card. Both from one message model with the
  organisation's language (seven languages, Latin digits in Bengali).
- A migration for the channel table (RLS like every organisation table), API endpoints in the contract, the web
  settings screen, tests against fake Slack and Teams servers (no real account needed), guides and changelogs.

## Not in this

Everyday activity in channels; replies or buttons in Slack/Teams (acting from the chat); a Slack app from the Slack
directory (needs Slack's review; the incoming-webhook link needs none); the phone app (no change).
