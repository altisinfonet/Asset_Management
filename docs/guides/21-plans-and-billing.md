# Plans and billing

Every organisation is on a **plan**. The plan decides how many **active assets** you can have and a few features.
This guide shows where to see your plan and what you use of it, what happens at the limit, and how to change plan.

- Written for **version 0.6.1** (unreleased; ED-77); **Paying with Razorpay** for version 0.6.3 (unreleased; ED-79);
  **files, the audit log and imports per plan** and the new page layout for version 0.6.6 (unreleased; ED-81).
  Card plans are paid through **Razorpay**. Prices are not decided yet: until they are, the plans say **Prices are not
  set yet** and cannot be bought online. On a test stack without Razorpay, **Change plan** is a placeholder that takes
  no payment.
- Who: **Settings > Plan and billing** is for Administrators. Everybody sees the banner when the organisation is close
  to a limit.

## The plans

| | Free | Starter | Pro | Enterprise |
| --- | --- | --- | --- | --- |
| Active assets | 250 | 500 | 2,500 | by agreement (10,000 or more) |
| Users | unlimited | unlimited | unlimited | unlimited |
| Every module (register, check-out, labels, phone app, stocktakes, loans, repairs, imports, reports, audit log, API, webhooks) | yes | yes | yes | yes |
| Software licences | up to 25 | unlimited | unlimited | unlimited |
| Limit a person to a site ([guide 6](06-limit-a-user-to-a-site.md)) | no | yes | yes | yes |
| SAML single sign-on (coming soon: not built yet) | no | no | paid add-on | included |
| API requests a minute | 60 | 120 | 600 | 600 or more |
| Files and photos | 1 GB | 10 GB | 50 GB | by agreement (250 GB to start) |
| Audit log kept for | 1 month | 12 months | 36 months | 36 months, or as agreed |
| Imports running at once | 1 | 2 | 3 | 4 |
| List exports waiting at once | 3 | 5 | 8 | 12 |
| Rows in one import file | 5,000 | 25,000 | 100,000 | 100,000 |

**Only active assets count.** An asset that is **retired** (a status of type Retired), **disposed of** or **archived**
never counts. Consumables and accessory quantities never count either.

**Every organisation starts on the Free plan; an operator sets another plan.** That includes organisations that existed
before plans: after the update they are on Free until we set their plan. There is no unlimited plan.

## Before you start

- Sign in as an Administrator (in the demo data `owner@acme.example`).

## Steps

### See your plan

1. Open **Settings > Plan and billing**. Everything on the page has the same width; on a phone it is one column.
2. The **summary** at the top shows the plan's name with how it is paid (**Paid by card**, **Invoiced by us** or
   **Free**), the price and period (for example "₹3,499 a month"), when it renews or ends and whether the last payment
   went through. **Show invoices** and **Cancel subscription** are on its right. A plan arranged with us says
   **Your plan is managed by your account manager.** with the contract dates instead.
3. **Usage** shows **Active assets**, **Files and photos**, **Software licences** and **Users** against what the plan
   allows, side by side on a wide screen. A bar turns amber from 90 % and red at the limit, and its warning is written
   under it. Below: the API requests a minute and how long the audit log is kept.
4. **Change plan** lists every plan with what it includes; your plan's card is highlighted.

### When you get close to the limit

- From **90 %** a banner at the top of every page says, for example, "You are using 230 of 250 active assets on the
  Free plan." Administrators get a **See your plan** link.
- **At the limit**, adding an active asset is refused with "Your plan allows 250 active assets. Retire assets or
  upgrade." That covers a new asset, **Clone**, **Receive stock**, restoring an archived asset, moving an asset out of
  Retired, a spreadsheet import and the Snipe-IT importer. An import that would go over the limit is refused as a whole
  before anything is imported.
- **Nothing else stops.** You can always look at your assets, export them, check them out and in, retire them and
  archive them. Retiring or archiving assets you no longer use makes room again.

### Files and photos

Every photo, document and import file you upload counts against your plan's storage, from the upload until the file
is deleted (a deleted file stops counting within minutes). List exports, label sheets and full data exports never
count: they are deleted after a while anyway.

- From **90 %** the banner says so, and **Files and photos** on the page turns amber.
- **When it is full**, a new upload is refused with "Your plan includes 1 GB of files. Delete files or upgrade." and a
  **See the plans** link. Delete photos or documents you no longer need (on the record they belong to), or change plan.
- **Nothing else stops.** You can always open, download and delete files and export your data.

#### If you are over your storage (a smaller plan, a lapse)

Moving to a smaller plan (for example from Starter's 10 GB to Free's 1 GB) can leave you with more files than the new
plan includes. **Nothing is deleted.** New files cannot be uploaded until you are back under the limit, and everything
else keeps working.

- The banner and **Files and photos** say **"Over your plan's file storage since (date)"**, with links to **Data
  export** and **Plan and billing**.
- The Administrators get an email and a notification **when the organisation first goes over, and then once a month**
  while it stays over. The mail says how much is used against the limit, how to fix it (delete files you no longer
  need, or upgrade) and that you can always download everything with **Settings > Data export**.
- If your organisation stays over the limit for a very long time, older files may be removed after advance warning.
  You will be warned well before, and offered a full data export first; there is no date yet.
- Getting back under the limit (deleting files, or upgrading) ends it at the next nightly check.

### How long the audit log is kept

Your plan sets the **longest** time the audit log is kept (Free 1 month, Starter 12 months, Pro 36 months). In
**Settings > Audit log** you can choose a shorter time, never a longer one: longer choices are greyed out with
"(available on Pro)" (or Starter).

When your organisation moves to a plan that keeps the log for less time (a smaller plan, or the Free limits after a
contract or a card payment ended), older entries are **not** deleted at once. Every Administrator gets a notification
and an email, the banner and **Settings > Audit log** show the date, and the shorter time applies **30 days** later.
To keep the older entries, move to a bigger plan before that day (the notice ends at once) or export the audit log
(**Settings > Audit log > Export**). Moving to a bigger plan always keeps the log longer at once.

Organisations that existed before version 0.6.6 kept 36 months; on Free or Starter they get this notice once, from the
first night after the update.

### Imports and exports

Each plan runs a few imports at once and keeps a few list exports waiting at once (see the table). One more is refused
with a message that names your plan and asks you to wait a minute; it is never a problem in normal use. An import file
can have up to 5,000 rows on Free (25,000 on Starter, 100,000 on Pro): split a bigger file and import it in parts. The
full data export (**Settings > Export all data**) has no plan limit.

### Change plan

1. In **Settings > Plan and billing**, **Change plan** shows one card for each plan: Free, Starter, Pro and Enterprise.
   Each card lists what the plan includes with a check mark: the active assets, software licences, users, limiting a
   person to a site, SAML single sign-on (included, or as an add-on; marked **(coming soon)** until it is built) and the
   API requests a minute. Under the name is the price; until prices are decided it says **Price coming soon** (Free
   says **Free**, Enterprise **Price on request**).
2. Your plan has the **Your plan** badge and no button. A bigger plan has **Upgrade to Starter** (or **Upgrade to Pro**).
   On the real service Razorpay Checkout opens (see [Paying with Razorpay](#paying-with-razorpay)). On a test stack
   without Razorpay the plan changes at once (the placeholder notice says no payment is taken).
3. A smaller plan has **Move to Starter**. If you use more than that plan allows, the card says so (for example "You have
   1,200 active assets; Starter allows 500.") and the button is off: retire or archive assets first.
4. **Enterprise**: **Contact us**. Enterprise has custom limits, is invoiced and has contract terms, arranged with us.

You cannot move to a plan that allows fewer active assets than you use: retire or archive assets first.

### Paying with Razorpay

Starter and Pro are paid by **subscription** through Razorpay, an Indian payment company. We never see or keep your
card details: you type them into Razorpay's own window.

**Choose monthly or yearly.** In **Settings > Plan and billing**, above the plans, **Billing period** switches between
**Monthly** and **Yearly**, and each plan shows its price for it in rupees ("₹3,499 a month" or "₹34,990 a year", with
the monthly equivalent of a yearly price in small print) once prices are set. A plan without a price says **Prices are
not set yet**.

**Pay.**

1. Press **Upgrade to Starter** (or **Upgrade to Pro**, or **Change plan**) with the interval you want.
2. Razorpay Checkout opens over the page. It shows **Asset Tracker** and the plan (for example "Starter plan,
   monthly") and has your name and email filled in. Choose how to pay: a **card** (debit or credit), **UPI** (UPI
   AutoPay through your UPI app) or **net banking**, or another method Razorpay offers you. Your bank may ask for a
   one-time password, or your UPI app for approval, in a separate window.
3. When Razorpay says the payment went through, the page checks it with our server and shows your new plan. If you
   close Razorpay's window before paying, the page says "The payment page was closed. Nothing was paid and your plan
   has not changed."

The plan starts at once: the new limits apply as soon as the page says so. The invoice is listed under **Show
invoices** (see below).

**Renewals.** Razorpay charges the same card, UPI mandate or account every month (or every year) on the renewal
date. The summary at the top of the page shows **Paid** and the date the plan **renews on**. You do nothing.

**A failed payment.** When a renewal cannot be charged (an expired card, too little money, a cancelled mandate):

- every Administrator gets a notification and an email, **Plan payment failed**;
- your plan keeps working for **7 days** (the grace) while Razorpay tries again;
- the summary says the payment failed and shows **Update the payment method**: it opens Razorpay's page
  where you pay with another card or method;
- once paid, everything is as before. If nothing is paid by the end of the grace, the Free limits apply (see
  [When you get close to the limit](#when-you-get-close-to-the-limit)) until you pay or choose a plan again. Your data is
  never deleted or locked.

**Cancel.** **Cancel subscription** in the summary stops the renewals. Your plan keeps working until the end
of the period you already paid for (the page says **Ends on** with the date), then for the grace, then the Free limits
apply. Nothing already paid is refunded.

**Change plan.** To move between Starter and Pro, or between monthly and yearly, choose the other plan in **Change
plan** and pay for it in Razorpay Checkout. When it is paid, it replaces your current subscription, which is cancelled
at once. **The unused days of your current period are not refunded or credited**; the page says so before you pay.
Moving to a plan that allows fewer active assets than you use is not possible: retire or archive assets first. To
go back to **Free**, cancel the subscription.

**Invoices and receipts.** **Show invoices** in the summary opens the list of every invoice of your subscription with
its date, amount and status (**Paid**, **Issued**, ...). **View** opens Razorpay's invoice page in a new tab, where you can
download or print it. Questions about a charge or a refund: contact us.

**The soft limit.** On Starter and Pro paid by card, going over your active-asset limit does not stop you at once.
You can keep adding for **30 days** from the day you went over, up to **20 % more** (Starter 600, Pro 3,000). During that
time the page and the banner say you are over the limit and until when. After the 30 days, or at the 20 %, adding is
refused as usual: retire or archive assets, or move to a bigger plan. Free and plans invoiced by us have no soft limit.

**Creating an organisation on a paid plan.** When you sign up, or use **Create an organisation**, and choose
**Create on Starter** or **Create on Pro**, Razorpay Checkout opens first; the organisation is created as soon as the
payment is confirmed. If the window closes after you paid, try again within 7 days: the payment you made is used and
you are not charged twice. If no organisation is created within 7 days, we cancel the subscription and refund the
payment in full through Razorpay, and you get an email (your bank shows the refund within 5-7 working days).

### A plan managed by your account manager

When we invoice your organisation, the page says **Your plan is managed by your account manager.** There is no card
form; ask your account manager to change the plan. When the contract ends without renewal, the plan keeps working for a
grace period (14 days unless agreed otherwise); after that the Free limits apply until it is renewed. Your data is
never deleted or locked: only adding beyond the Free limits is refused.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "Your plan allows 250 active assets. Retire assets or upgrade." | Retire or archive assets you no longer use, or change plan. |
| "This is not included in your plan." | The feature needs a bigger plan (for example limiting a person to a site needs Starter). |
| "Online payment is not available yet. Contact us to change your plan." | Payment by card is not switched on yet: contact us. |
| "Prices are not set yet, so this plan cannot be bought online yet." | Prices are not decided yet: contact us. |
| "The payment could not be verified, so nothing was changed." | Nothing changed on your plan. If money was taken, Razorpay refunds it or we sort it out: contact us. |
| "The payment page could not be loaded. Check your connection, or allow checkout.razorpay.com, and try again." | A blocker or a company firewall stops Razorpay: allow `checkout.razorpay.com` and `api.razorpay.com`, or try another network. |
| The bank's or UPI app's window does not open | Allow pop-ups for this site and try again. |
| A message that the payment service could not be reached | Try again in a few minutes. Nothing was changed. |
| **Plan payment failed** | Press **Update the payment method** in the summary within the 7 days. |
| "Your plan includes 1 GB of files. Delete files or upgrade." | Delete files you no longer need, or move to a plan with more storage. Downloads keep working. |
| "Over your plan's file storage since ..." (banner) or "Your organisation is over its file storage" (monthly email) | Delete files you no longer need, upgrade, or download everything from **Settings > Data export**. Nothing is deleted now. |
| "Your audit log will be kept for 1 month from ..." (notification) | The plan keeps the log for less time from that date: upgrade before it, or export the audit log. |
| "An import is running already, and the Free plan runs one import at a time." | Wait for it to finish, then start the next one. |
| "... exports of your organisation are being written already" | Wait a minute and export again. |
| "The file has more than 5,000 data rows, which is the most one import takes on the Free plan." | Split the file and import it in parts, or upgrade. |
| An import is refused before it starts | It would add more active assets than the plan allows: import fewer rows or make room first. |

Related: [Set up your organisation](12-set-up-your-organisation.md) · [Sign up](22-sign-up.md) ·
[Limit a user to a site](06-limit-a-user-to-a-site.md).
