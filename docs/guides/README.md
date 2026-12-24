# User guides (drafts)

Step-by-step guides for the people who set up and run Axemtra in a school or a small organisation: IT staff and
office administrators. No technical knowledge is assumed. Each guide has the same parts: **Before you start**, numbered
**Steps** with screenshots, **If something goes wrong**, and links to related guides.

These are **drafts** (backlog story M2-DOC-01). They describe the web app as of **version 0.2.8** (add and remove access, the ED-29 fixes, the
console-style dashboard, the teal colours and the top-bar Theme menu), guide 9 as of **version 0.2.12** (model stock and receiving), guide 11 as of **version 0.3.5** (stocktake; no screenshots yet), guide 14 as of **version 0.5.1** (software licences; no screenshots yet), guides 12 and 13 as of **version 0.4.0** (the set-up guide, the data export; no screenshots yet), and use the real button and label texts. The screenshots come from the demo data and are made by a script, so they can be remade after the
screens change: see [`tools/README.md`](tools/README.md).

## The guides

| #   | Guide                                                                      | You will learn how to                                                                                                        |
| --- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1   | [Import your spreadsheet (CSV or Excel)](01-import-your-spreadsheet.md)    | bring a device list in: templates, matching columns, the dry run, fixing errors, the error report, how long details are kept |
| 2   | [Import from Google Admin (ChromeOS)](02-import-from-google-admin.md)      | export Chromebooks from Google Admin and import them, with the columns matched for you                                       |
| 3   | [Print and apply labels](03-print-and-apply-labels.md)                     | pick a label sheet, choose where to start, make the PDF, test print, stick the labels on                                     |
| 4   | [Run a loaner day](04-run-a-loaner-day.md)                                 | set up a pool, lend and take back devices by scanning, read the dashboard, understand the reminders                          |
| 5   | [Log a repair](05-log-a-repair.md)                                         | log and close a repair, and how it keeps a device from being lent                                                            |
| 6   | [Limit a user to a site](06-limit-a-user-to-a-site.md)                     | give a role for one site only, what that person sees, and how to undo it                                                     |
| 7   | [People and logins](07-people-and-logins.md)                               | tell People from Users, link and unlink a person and a login, what each role can do, passwords and lockout, sign in with Google or Microsoft (0.8.7) |
| 8   | [Schools (K-12): students, homerooms and carts](08-schools-k12-mapping.md) | map student IDs, homerooms and device and cart numbers onto the tracker                                                      |
| 9   | [Receive stock](09-receive-stock.md)                                       | receive a delivery by serial number, print its labels, read the counts of each model, set a minimum and get the low-stock alert |
| 10  | [Try the mobile app on your phone (Expo Go)](10-mobile-app-testing.md)     | run the mobile app on an iPhone or Android phone with Expo Go, point it at your PC with `apps/mobile/.env`, sign in, sign a phone out (0.3.1) |
| 11  | [Run a stocktake](11-stocktake.md)                                         | count a room or a saved filter with the phone or the web, decide about unexpected assets, finish with mark lost or move, export the variance (0.3.5) |
| 12  | [Set up your organisation](12-set-up-your-organisation.md)                 | accept the owner invitation and walk the set-up guide: name, currency, team, import, first labels; skip, hide and come back (0.4.0) |
| 13  | [Export all your data](13-export-all-your-data.md)                         | download everything as one zip, what is in it and what never is, import it into a new organisation, answer a personal-data request (0.4.0) |
| 14  | [Software licences](14-software-licences.md)                               | record licences with their key, give seats to people and devices, show a key, get expiry and warranty alerts, import licences and seats |
| 15  | [Move from Snipe-IT](15-migrate-from-snipe-it.md)                         | connect with the address and an API token, dry run the whole move, import everything (history and files optional), run it again without duplicates |
| 16  | [Reports, the dashboard and book value](16-reports.md)                     | run the eleven standard reports, filter, choose columns, sort, export CSV or XLSX; the dashboard's widgets; depreciation and book value (0.5.3) |
| 17  | [The audit log](17-audit-log.md)                                           | find who changed what and when, see the before and after of a change, export the log, choose how long entries are kept (0.5.4) |
| 18  | [Webhooks](18-webhooks.md)                                                 | send events to another system, check the signature (Node, Python, PowerShell), the delivery log, replay, rotate the secret (0.5.4) |
| 19  | [API keys](19-api-keys.md)                                                 | let a script or another system use the API: create a key with chosen permissions, use it with curl or PowerShell, revoke it, the rate limit (0.5.5) |
| 20  | [Connect a script or another system (the API)](20-use-the-api.md)         | make an API key with only the scopes it needs, a first call in PowerShell, try every request in Postman, revoke a key; the developer docs are in [`../developers/`](../developers/README.md) (0.5.5) |
| 21  | [Plans and billing](21-plans-and-billing.md)                               | see your plan and what you use of it, what happens at the limit (retired, disposed and archived assets never count), change plan, a plan managed by your account manager (0.6.1) |
| 22  | [Sign up: create your organisation](22-sign-up.md)                         | create an organisation on the Free plan from the sign-in page, confirm the email, one Free organisation per person and the two ways to a second one (0.6.1); sign up with Google or Microsoft (0.8.7) |
| 23  | [Delete your account](23-delete-your-account.md)                           | delete your own account on the web or the phone, what is deleted and kept, cancel within 7 days, the only Administrator, an Administrator deleting another person's account (0.6.5) |
| 24  | [Let support look in](24-let-support-look-in.md)                           | grant support access for 1 hour, 24 hours or 7 days, read-only or allow changes, what support can see and never do, the email when a session starts, the list of sessions and what each did, revoke (0.6.6) |
| 25  | [Get help and contact support](25-get-help.md)                             | open Help and support on the web or the phone, send a message with its reference SR-..., email support, what happens when support needs to look into your data (0.6.7) |
| 26  | [Time zones](26-time-zones.md)                                             | the organisation's time zone (what is today, due today and overdue, reports, reminder emails at about 08:00) and your own time zone (how times are shown to you), with examples and questions (0.6.9) |
| 27  | [Your organisation's country, week and financial year](27-country-week-and-financial-year.md) | the organisation's country and the defaults it suggests (first day of the week, financial year, currency); what they change in reports and depreciation; where you are vs who pays (0.8.0) |
| 28  | [Language and regional format](28-language-and-regional-format.md)       | the organisation's language and date and number format, your own, the language of the sign-in pages, how imports and exports read and write dates and numbers, and what never changes (0.8.0) |
| 29  | [Notifications on your phone](29-phone-notifications.md)                   | turn phone notifications on in Me, allow them, choose the kinds in the Phone column of Notification settings, what a notification shows (and never shows), turn them off (0.8.5) |
| 30  | [Slack and Microsoft Teams alerts](30-slack-and-teams-alerts.md)           | post the team alerts to a channel: get the link in Slack or Teams, send a test, what is posted and when, what is never shown, pause and resume (0.8.13, paid plans) |
| 31  | [The receiver's confirmation](31-receivers-confirmation.md)               | ask the person who receives a device to confirm it, by e-mail or on your screen; the report "This isn't right", sending the link again, the Confirmation filter, undo (0.8.13, every plan) |
| 32  | [The sales demo organisation](32-sales-demo-organisation.md)             | for our own team (the operator): the demo organisation with made-up data, the **Reset demo data** button, what a reset keeps, what is switched off, mail only to your own address, retiring it (0.8.13) |

A good order for a school that starts from nothing: 12 (the set-up guide of the first sign-in), 8 (decide what goes where), 1 and 2 (bring the data in), 3 (labels),
4 (carts), then 5, 6, 7 and 9 as they come up (9 when the next delivery arrives), and 11 at the end of each term.

## Good to know

- **Roles.** The built-in roles are Administrator, Asset manager, Technician, Auditor and Viewer. Each guide says who can
  do what it describes. In the demo data, `admin@acme.example` is an Asset manager and `owner@acme.example` an
  Administrator.
- **Words.** "Asset" is any device or item you track. A "person" is somebody who can hold assets; a "user" is somebody who
  signs in (see guide 7). A "pool" is a set of loaner devices.
- **Light or dark.** The **Theme** button in the top bar (the sun, moon or screen icon) chooses **Light**, **Dark** or
  **Use system setting** (follow your computer). The screenshots were taken with a light setting.
- **Drafts.** A guide that needs a screen that is still changing says so at the top. Tell us where a guide is unclear or
  wrong.

Developers: writing a script or an integration against the API starts at [`../developers/`](../developers/README.md)
(getting started, authentication, pagination, errors, webhooks, changelog, deprecation policy). The technical reference
of the code is in [`../engineering/developer-guide.md`](../engineering/developer-guide.md), the
feature list in [`../FEATURES.md`](../FEATURES.md), and how to run the whole thing in
[`../getting-started.md`](../getting-started.md).
