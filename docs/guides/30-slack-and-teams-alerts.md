# Slack and Microsoft Teams alerts

Axemtra can post the alerts your team acts on to a Slack channel or a Microsoft Teams channel: an overdue loan, stock
that runs low, a licence or a warranty that ends soon. The team sees them where it already talks, not only in one
person's mailbox.

- Written for **version 0.8.13** (not released yet).
- Who can do this: **Administrators** only. A site-limited Administrator cannot.
- **Plans:** Starter, Pro and Enterprise. On Free the section says so.
- No screenshots yet.

## Before you start

- You need the right to add a webhook in your Slack workspace or your Teams channel. Some organisations allow this
  only to their Slack or Teams administrator.
- Choose the channel. Everybody in it can read the alerts, also people who do not sign in to Axemtra.
- You do not install an Axemtra app in Slack or Teams. You copy one link from there into Axemtra.

**The link is a password.** Anyone who has it can post to your channel. Do not send it by chat or email. Axemtra stores
it encrypted and never shows it again, only its last 4 characters.

## Get the link in Slack

1. Create an app at [api.slack.com/apps](https://api.slack.com/apps) (or open one you already have).
2. Open **Incoming Webhooks** and turn it on.
3. Choose **Add New Webhook to Workspace** and pick the channel.
4. Copy the webhook link. It starts with `https://hooks.slack.com/services/`.

## Get the link in Microsoft Teams

1. Open the channel and choose **Workflows**.
2. Choose **Post to a channel when a webhook request is received**.
3. Finish the steps and check the team and the channel.
4. Copy the link.

**Old connector links do not work.** Microsoft has retired the Office 365 connectors (links on `webhook.office.com` or
`outlook.office.com`). Axemtra refuses them. Make a Workflows link instead.

Slack and Microsoft change their screens from time to time. If a step looks different, look for **Incoming Webhooks**
in Slack and **Workflows** in Teams.

## Add the channel

1. Open **Settings > Notification rules** and go down to **Channels**.
2. **Add a channel**.
3. Give it a **Name**, for example "IT team", and choose the **App**: Slack or Microsoft Teams.
4. Paste the link into **Link**.
5. Press **Send a test**. You see **It arrived.** or the reason it did not. The channel gets **Axemtra is connected to
   this channel**.
6. Under **Alerts** every alert is ticked. Untick what this channel should not get.
7. **Add channel**.

You can have up to 20 channels. Each has its own alerts, so the library's channel can get only loan alerts. The app of
a saved channel cannot be changed; delete the channel and add a new one.

## What a channel gets, and when

| Alert | When it is posted |
| --- | --- |
| Loan overdue (loans from a loaner pool) | At once |
| File blocked by the virus scan | At once |
| Webhook paused | At once |
| Low stock of a consumable | Morning summary |
| Low stock of an accessory | Morning summary |
| Low stock of a model | Morning summary |
| Licence expiring | Morning summary |
| Warranty ending | Morning summary |

- **At once** means as soon as Axemtra notices. Overdue loans are found by the daily check, from about 08:00 in your
  organisation's [time zone](26-time-zones.md).
- A loan is posted **once** to a channel, not every day it stays overdue.
- A loan that is **still overdue** and was never posted to a channel is posted at the next daily check after you resume
  the channel, after your organisation returns to a paid plan, or after you add the channel. A channel you have just
  added therefore gets all the loans that are overdue at that moment. A loan whose post to that channel failed or was
  cancelled is also posted again at the next daily check, as long as it is still overdue.
- The **morning summary** is one message per channel, at about 08:00, like the daily summary email. It lists up to 20
  alerts, oldest first, and then says how many more are in Axemtra. An alert waits for the next summary, so it can
  arrive up to a day after Axemtra noticed it. A day with nothing to report has no summary.
- Check-outs, check-ins and new assets are **not** posted.
- If you switch an alert off in **Settings > Notification rules** (the table above **Channels**), channels do not get
  it either.
- Messages are in your organisation's language and date and number format.

## What a message shows, and never shows

A message is one short line and a link into Axemtra. For example: **CB-014 overdue since 2 Dec 2026**. To see who has
the device, open the link and sign in.

A message **never** shows:

- a person's name (no borrower, no uploader, no user);
- the name of a file;
- the name of an asset, only its asset tag.

It **does** show the names of consumables, accessories, models and licences as you typed them, and the host of a
paused webhook. Do not put a person's name into those names.

## Change, pause or delete a channel

- **Edit:** change the name or the alerts, or paste a new link. Leave **Link** empty to keep the saved one. An alert
  you untick is left out of the next morning summary, also if it was already waiting.
- **Pause:** nothing is posted until you press **Resume**. A loan that is still overdue is then posted at the next
  daily check (see above). Other alerts that happen while the channel is paused are not sent later. Alerts that were
  already waiting for the morning summary are dropped when you pause.
- **Delete:** nothing more is posted, and the saved link is removed.

## When posting fails

If a post does not arrive, Axemtra tries again several times, waiting longer each time. The channel shows **Last post
failed** with the reason.

If the link is gone (for example, deleted in Slack) or posts keep failing, Axemtra **pauses** the channel. The
Administrators get an email and a notification. To put it right:

1. Make a new link in Slack or Teams if the old one is gone.
2. **Edit** the channel, paste the link, **Save changes**.
3. Press **Edit** again and **Send a test**.
4. Press **Resume**.

Alerts that were waiting for the morning summary are dropped when a channel is paused because of failures.

## On the Free plan

You cannot add, edit, test or resume a channel. If your organisation moves to Free, your channels stay in the list but
**nothing is posted**. You can still pause or delete them. Back on a paid plan, posting starts again: loans
still overdue are posted at the next daily check, and other alerts you missed are not sent later.
See [plans and billing](21-plans-and-billing.md).

## If something goes wrong

| What you see | What to do |
| --- | --- |
| **Channels** says it is on the Starter plan and higher | Choose a paid plan in **Settings > Plan and billing** |
| "Microsoft has retired these connector links" | Make a Workflows link in Teams |
| "This is a Slack link" or "This is a Microsoft Teams link" | Choose the matching **App** |
| "This is not a Slack incoming webhook link" or "This is not the link of a Teams Workflows webhook" | Copy the whole link again |
| The test fails | Check the channel still exists and the webhook or workflow is on; make a new link |
| Nothing arrives | Check the channel is **Active**, the alert is ticked, and the alert is on in **Notification rules**. A slow alert waits for the morning summary |

## Related guides

- [29 Notifications on your phone](29-phone-notifications.md).
- [18 Webhooks](18-webhooks.md): send events to your own systems instead.
- [04 Run a loaner day](04-run-a-loaner-day.md).
- [21 Plans and billing](21-plans-and-billing.md).
