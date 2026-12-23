# Let support look in

When you ask the Axemtra team for help, it is often quicker if they can see what you see. You decide whether
they may, for how long and whether they may change anything. Nobody from our side can look into your organisation
without it, everything they look at or do is recorded, and you can stop it at any time. This guide shows how.

- Written for **version 0.6.6** (unreleased; ED-82).
- Only an **Administrator** of the whole organisation can grant support access (Settings > Support access), signed
  in to the **web app**. An API key or the phone app cannot grant or revoke it, even with the permission to manage the
  organisation (since 0.8.2).
- Never send anybody your password or your authenticator code: support never needs them.

## Grant support access

1. Open **Settings > Support access**.
2. Under **Grant support access**, choose **For how long**: **1 hour**, **24 hours** (the default) or **7 days**.
3. Choose the **Access**:
   - **Read-only (recommended)**: support can look at your data but change nothing.
   - **Allow changes**: support can also change records (assets, people, locations, check-outs, stock, repairs,
     stocktakes, imports), as an Administrator would. Choose this only when you asked support to fix something for you.
4. Optionally type a **Note or ticket reference** (for example the number of your support ticket); support sees it.
5. Press **Grant support access**. The page shows **Support access is on until ...** with the access you chose.

Support access ends by itself at that time. To change the duration or the access, grant again: the new grant
**replaces** the old one (support sessions of the old grant end).

## What support can see and never do

During a support session a member of the Axemtra team sees the web app as an Administrator of your organisation
sees it, with a banner at the top that says who they are and when the session ends. A session lasts at most **one
hour** and never beyond your grant.

Whatever you choose, support can **never**:

- see or change passwords, two-step verification or sign-ins, notifications or saved views, or delete an account;
- create or see API keys, webhooks, Slack and Teams channels or connections to other systems;
- see or change the notification rules;
- change the plan or billing, or your organisation's settings;
- export lists or download the data export;
- open the audit log screen or reveal licence keys;
- add, change or remove users and their roles;
- change Settings > Support access itself.

Changes made with **Allow changes** show the name of the Administrator who granted access as the person who made them,
and the audit log names the member of our team, marked **Support**.

## The email when support looks in

When a support session starts, every Administrator gets a notification and an email: who from the Axemtra team
started it (their name; their own email address is not shown, since 0.8.2), why (the reason they typed) and until when.

## See what support did

**Settings > Support access** lists:

- **Earlier grants**: who granted them, when, the access, and whether they were revoked, replaced or expired;
- **Support sessions**: who from our team looked in, the reason, the access, when it started and ended. Press **Show
  activity** to see everything that session did: each page it opened and each change, with the answer (a refused
  attempt shows **Refused** and the reason).

The same entries are in **Settings > Audit log**, with a **Support** badge (filter **Support**).

## Revoke support access

Press **Revoke support access**, then confirm. Support access ends at once, and any support session in progress ends
with it.

## The phone app

The phone app has no support mode: support looks in through the web app only, and your phone sign-ins are not
affected. Granting and revoking support access is done in the web app too.
