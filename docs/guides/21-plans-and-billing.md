# Plans and billing

Every organisation is on a **plan**. The plan decides how many **active assets** you can have and a few features.
This guide shows where to see your plan and what you use of it, what happens at the limit, and how to change plan.

- Written for **version 0.7.0** (ED-85): plans since 0.6.1 (ED-77), files, the audit log and imports per plan since
  0.6.6 (ED-81), and from 0.7.0 our own subscriptions, renewals and GST invoices. Card plans are paid through the
  payment provider your country uses (Razorpay in India; Cashfree can take them too from 0.7.1); the provider only
  takes the payment. From 0.8.0 (ED-88) prices are shown in your currency and, where we work with more than one
  payment company for your country, you choose which one takes the payment. On a test stack without a payment provider
  in the operator console, **Change plan** cannot take a payment.

## The plans

| | Free | Starter | Pro | Enterprise |
| --- | --- | --- | --- | --- |
| Active assets | 250 | 500 | 2,500 | by agreement (10,000 or more) |
| Users | unlimited | unlimited | unlimited | unlimited |
| Every module (register, check-out, labels, phone app, stocktakes, loans, repairs, imports, reports, audit log, API, webhooks) | yes | yes | yes | yes |
| Software licences | up to 25 | unlimited | unlimited | unlimited |
| Limit a person to a site ([guide 6](06-limit-a-user-to-a-site.md)) | no | yes | yes | yes |
| Slack and Microsoft Teams alerts ([guide 30](30-slack-and-teams-alerts.md); from 0.8.13) | no | yes | yes | yes |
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
- Getting back under the limit (deleting files, or upgrading) ends it at the next nightly check.

#### After 12 months over the limit: the oldest files are removed

Not switched on yet: until the service announces it, nothing is removed however long you stay over. Once it is on:

- If your organisation stays over its plan's storage **for 12 months without a break**, its **oldest files are removed
  until it is back at the limit**, never more.
- The Administrators are warned **30 days and 7 days before** (a notification and an email with the day and how many
  files would go). From the first warning the banner and **Settings > Plan and billing** show the day.
- With the first warning a **full data export** is made for you (**Settings > Data export**). It is kept until 30 days
  after the removal day. Nothing is removed before that export is ready.
- **Never removed:** files of a repair that is still open, of an asset in a stocktake that is not finished, the
  signature of a check-out that has not been returned, the file of an import that is not finished, and anything
  uploaded in the last 30 days.
- A removed file keeps its record: its name, size and where it belonged stay, marked **"This file was removed on
  (date): the organisation was over its plan's file storage for 12 months."** Each removal is in the audit log.
- Deleting files or upgrading at any time before the day calls it off; a later overage starts again from zero.
- Plans paid by invoice (Enterprise) are never cleaned up automatically: your account manager talks to you instead.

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
   API requests a minute. Under the name is the price + GST (Free says **Free**, Enterprise **Price on request**).
2. Your plan has the **Your plan** badge and no button. A bigger plan has **Upgrade to Starter** (or **Upgrade to Pro**).
   On the real service the checkout opens (see [Paying online](#paying-online)). On a test stack
   without Razorpay the plan changes at once (the placeholder notice says no payment is taken).
3. A smaller plan has **Move to Starter**. If you use more than that plan allows, the card says so (for example "You have
   1,200 active assets; Starter allows 500.") and the button is off: retire or archive assets first.
4. **Enterprise**: **Contact us**. Enterprise has custom limits, is invoiced and has contract terms, arranged with us.

You cannot move to a plan that allows fewer active assets than you use: retire or archive assets first.

### Paying online

Starter and Pro are paid online. The payment is taken by a payment company we work with (**Razorpay**, **Cashfree**
or **PayU**, Indian payment companies; outside India **Paddle**, see [Paying from outside India through Paddle](#paying-from-outside-india-through-paddle), or **Stripe**, see [Paying from outside India through Stripe](#paying-from-outside-india-through-stripe)). Where more than one takes payments for your country and currency, you choose
one (since 0.8.0, see [Choose the payment company](#choose-the-payment-company)); otherwise there is nothing to choose. We never see or keep your card details:
you type them into the payment company's own window or page. **Your subscription, its renewals and your invoices are
ours** (since 0.7.0).

**Prices.** In **Settings > Plan and billing**, above the plans, **Billing period** switches between **Monthly** and
**Yearly**. Each plan shows its price before tax in **your currency** (since 0.8.0). In India that is rupees **+ GST**
(Starter ₹3,499 a month or ₹34,990 a year; Pro ₹10,999 a month or ₹1,09,990 a year). GST (18 %) is added to every
payment in rupees by an Indian card or UPI; see [GST and payments from outside India](#gst-and-payments-from-outside-india).

**Prices in your currency** (since 0.8.0). The currency comes from the **country** in **Billing details** (before you
save them: the country our service is set up for, India on the Cloud): India pays in rupees (INR), the euro countries
in euros (EUR), the United Kingdom in pounds (GBP) and every other country in US dollars (USD), unless we agreed
another currency for your country. Until we have set prices in your currency, you pay in rupees as before. If a plan or
billing period has no price in your currency, its card says **Not available in your currency** and cannot be bought:
contact us.

**Why this currency** (since 0.8.2). Above the plans one line says which currency the prices are in and why, for
example "Prices in USD because your billing country is United States. Change it in Billing details.", "Prices in INR:
no billing details yet, so India is assumed." or, while your country's currency has no prices yet, "Prices in INR:
prices in USD are not available yet." Under it the tax: in rupees "Prices are before GST; 18% GST is added." (a payer
outside India is also told that a card issued abroad gets the GST back right after the payment); in another currency
"Prices are before tax.": such a payment is made with a card issued outside India, without GST, so to pay with an
Indian card or UPI choose India in **Billing details** and pay in rupees + GST. If no payment company we work with takes
your currency yet, the page says "There is no way to pay in USD online yet. Contact us to change your plan." and
shows the prices without buttons.

**Price changes** (since 0.8.0). A lower price applies from your next renewal. A higher price applies to new
subscriptions at once, but to yours only for the renewals that start **30 days** after we email you about it: the email
**The price of your ... plan changes on (date)** gives the old and the new price. Your saved card or UPI AutoPay was set
up for the old amount at most, so after an increase your bank asks you to **approve the renewal once** (see
**Approve your renewal** below); later renewals are taken automatically again. You can change or cancel the plan at
any time before.

**Billing details first.** Open **Billing details** on the same page and enter your organisation's legal name, address,
**state** (it decides the GST: in the same state as us the invoice shows CGST and SGST, in another state IGST), your
**GSTIN** if you have one (it is checked), the email for invoices and a **mobile number** (needed to pay by card: your
bank sends its notice before each renewal to it; without it you can pay by UPI AutoPay only). **Save.** Invoices already
issued keep the details they were issued with. The billing details are about **who pays**; a payer outside India is
explained in [Billing details for any country](#billing-details-for-any-country) below.

**Pay.**

1. <a id="choose-the-payment-company"></a>**Choose the payment company** (since 0.8.0). When more than one payment
   company takes payments for your country and currency, **Pay with** lists them, each with the ways it takes (card,
   UPI AutoPay). The one we recommend is chosen already; choose another if you prefer it. With only one, the page does
   not ask. The choices below (card or UPI, the mobile number) follow the company you chose. Your renewals are always
   taken by the company you paid with, because your saved card or UPI AutoPay is held there.
2. Under **How do you want to pay?** choose **Pay by card** (your card details are saved for the renewals: a card
   e-mandate) or **UPI AutoPay** (you approve the renewals in your UPI app). **Pay by card** needs the mobile number in
   **Billing details**; without one it is greyed out and the page says so. When we take payments one way only, the page
   does not ask. **UPI AutoPay works in rupees only** (since 0.8.2): when your prices are in another currency you pay by
   card, so the page does not ask, and it needs the mobile number in **Billing details**. Some payment companies (Cashfree and PayU) need your mobile number for **every** payment, card or UPI:
   then the page asks you to add it in **Billing details** first (since 0.7.2).
3. Press **Upgrade to Starter** (or **Upgrade to Pro**, or **Change plan**) with the period you want.
4. The checkout opens over the page with **Axemtra**, the plan and the amount including GST, for the way you
   chose (a card, debit or credit, or your UPI app); with **PayU** your browser goes to PayU's payment page instead and
   comes back afterwards. Besides paying, you **allow the renewals** to be charged the same way: your bank or UPI app
   asks you to approve this once. To pay the other way, close the window (or go back from PayU's page), choose again
   and press the button again.
5. When the payment goes through, the page checks it with our server and shows your new plan. If you close the window
   before paying, nothing was paid and your plan has not changed. Back from PayU's page, **Settings > Plan and
   billing** shows the new plan, or says "Your bank has not confirmed the payment yet" (the plan changes as soon as it
   does; do not pay again) or "The payment did not go through" (nothing changed; try again).

The plan starts at once. Your **GST tax invoice** is emailed and listed under **Invoices** (see below).

**Renewals.** The summary shows **Renews on** with the date, the amount including GST and the saved payment method
(for example "Paid with Visa ending 1111"):

- **Monthly plans** (and any renewal up to ₹15,000): two days before the renewal date we ask for the payment. Your bank
  or UPI app tells you at least 24 hours before it takes the money, and so do we by email. The summary says **Renewal in
  progress** until it is paid. You do nothing.
- **Yearly plans** (and any renewal above ₹15,000): Indian card and UPI rules require **your own approval** of each such
  payment, so we never take it automatically. Seven days before the renewal date you get an email **Approve your
  renewal**, and the page shows the same notice: choose **Pay by card** or **UPI AutoPay** again, press **Approve and
  pay**, then pay in the checkout as before. Since 0.8.0 **Pay with** also lists the other payment companies we work
  with for your country: the one that holds your saved payment method comes first. If you pay with another one, your
  subscription moves there: its new saved payment method takes the following renewals and the old one is cancelled.
  The same applies to **Pay now** after a failed payment.

**A failed payment.** When a renewal cannot be charged (an expired card, too little money, a cancelled mandate):

- you get an email, and every Administrator a notification **Plan payment failed**;
- we try again after two days and three days;
- at the renewal date, your plan keeps working for **7 days** (the grace); the summary says so, with **Pay now**;
- once paid, everything is as before. If nothing is paid by the end of the grace, the Free limits apply (see
  [When you get close to the limit](#when-you-get-close-to-the-limit)) until you pay or choose a plan again. Your data is
  never deleted or locked.

**Cancel.** **Cancel subscription** in the summary stops the renewals. Your plan keeps working until the end of the
period you already paid for (the page says **Ends on** with the date), then for the grace, then the Free limits apply.
Nothing already paid is refunded.

**Cancel close to the renewal date** (since 0.8.1). A renewal is requested about 2 days before the renewal date (your
bank or UPI app tells you before the debit). If you cancel after that, we stop the payment where the payment company
still allows it (the summary says **The renewal payment that was already requested has been stopped**). Where it can no
longer be stopped (a Razorpay payment, or a debit already made) your bank may still take it: we then **refund it in full
at once**, with a credit note under **Invoices**, and your plan still ends at the end of the paid period. The summary
says which. Nothing for the new period is ever kept.

**A payment page left open** (since 0.8.1). A payment page you opened but did not pay **expires after 24 hours**. Choose
the plan again for a new one (at today's price). If you still pay an expired page, the money is refunded in full at
once and your plan does not change.

**Change plan.** To move between Starter and Pro, or between monthly and yearly, choose the other plan in **Change
plan** and pay for it. When it is paid, it replaces your current subscription at once. **The unused days of your current
period are not refunded or credited**; the page says so before you pay. Moving to a plan that allows fewer active assets
than you use is not possible: retire or archive assets first. To go back to **Free**, cancel the subscription.

**Invoices.** **Show invoices** in the summary lists every GST tax invoice (one per payment) and credit note (a refund)
with its number (for example AT/2627/00001), date, taxable amount, CGST and SGST or IGST, and total. **PDF** downloads
it. Invoice numbers run consecutively per financial year (April to March). Questions about a charge or a refund:
contact us.

**Refunds and credit notes** (since 0.7.2). When we refund a payment (all of it or a part, for example a charge made
twice), the money goes back the way you paid, through the same payment company; your bank shows it within 5-7 working
days. You get an email **Credit note CN/2627/00001** and the credit note is listed under **Invoices** next to the
invoice it reduces (credit notes have their own numbers, CN/...). For a part refund, the GST on the credit note is the
same share of the invoice's GST. **A refund does not change your plan**: it keeps working until the end of the period;
to stop the renewals, use **Cancel subscription** (or ask us).

**The soft limit.** On Starter and Pro paid by card, going over your active-asset limit does not stop you at once.
You can keep adding for **30 days** from the day you went over, up to **20 % more** (Starter 600, Pro 3,000). During that
time the page and the banner say you are over the limit and until when. After the 30 days, or at the 20 %, adding is
refused as usual: retire or archive assets, or move to a bigger plan. Free and plans invoiced by us have no soft limit.

**Creating an organisation on a paid plan.** When you sign up, or use **Create an organisation**, and choose
**Create on Starter** or **Create on Pro**, the page may first ask which payment company to pay with (when there is a
choice, since 0.8.0; the recommended one is chosen already), how you want to pay (card or UPI AutoPay) and your
**mobile number**, with the country code (for example +91 98765 43210): the payment company sends its notices, and the
notice before each renewal, to it. A card always needs it; Cashfree and PayU need it for UPI AutoPay too (since 0.7.2).
The number is kept for the new organisation's renewals and shows in its **Billing details** until you enter them.
Then the checkout opens; the organisation is created as soon as the
payment is confirmed (with PayU your browser goes to PayU's page and comes back to **Finishing your payment**, which
creates the organisation and opens it; use the same browser tab). If the window closes after you paid, try again within 7 days: the payment you made is used and
you are not charged twice. If no organisation is created within 7 days, we cancel the subscription and refund the
payment in full, and you get an email and a credit note (your bank shows the refund within 5-7 working days).

### A plan managed by your account manager

When we invoice your organisation, the page says **Your plan is managed by your account manager.** There is no card
form; ask your account manager to change the plan. When the contract ends without renewal, the plan keeps working for a
grace period (14 days unless agreed otherwise); after that the Free limits apply until it is renewed. Your data is
never deleted or locked: only adding beyond the Free limits is refused.


## Billing details for any country

Since 0.8.0 the billing details work for a payer in any country. They describe **who pays** for the plan, which can be
another country than your organisation's (guide [27](27-country-week-and-financial-year.md)): for example a school in
Kenya paid for by its head office in the United Kingdom.

- **Country of the payer.** Type a few letters and pick it from the list. The form changes to that country's address.
- **India (unchanged).** **State (place of supply)** is required and decides the GST; the **PIN code** is optional; the
  **GSTIN** is checked as before.
- **The United States, Canada, Australia, Brazil, Mexico and Japan.** Pick the **State**, **Province or territory** or
  **Prefecture** from the list (required).
- **Every other country.** **State, province or region** is free text; leave it empty if addresses there have none.
- **Postal code.** Its name follows the country (**ZIP code** in the United States, **Postcode** in the United Kingdom
  and Australia, **CEP** in Brazil, **Eircode** in Ireland, **Postal code** elsewhere). Where the format is known (the
  United States, Canada, the United Kingdom, Germany, France, the Netherlands, Japan and others) it is required and
  checked, with an example under the field ("For example 95014"); elsewhere it is optional.
- **Any alphabet.** Names, streets and cities can be written in any script (Arabic, Chinese, Devanagari ...).
- **Tax ID** (optional). Choose its kind in **Tax ID type**: the one of the payer's country (an **EU VAT number** in the
  European Union, **UK VAT number**, **ABN** in Australia, **GST/HST number** in Canada, **VAT number** in Switzerland,
  Liechtenstein and Norway, **GST registration number** in Singapore, **TRN** in the United Arab Emirates, **VAT number**
  in Saudi Arabia, **EIN** in the United States) or **Other tax ID** for any other. Spaces, dots and dashes are fine,
  and an EU VAT number can be typed with or without its country prefix (DE123456789 or 123456789). The format is checked
  where it is published; **Other tax ID** takes any text up to 50 characters. Schools and people without one choose
  **No tax ID**.
- **GST and payers outside India** (since 0.8.1): see [GST and payments from outside India](#gst-and-payments-from-outside-india).
  Your own country's VAT or sales tax is not added by us; when you pay through **Paddle** (outside India, since 0.8.4),
  Paddle adds it and issues the invoice. When you pay through **Stripe** (outside India, since 0.8.7), the invoice is
  ours; where your country's tax applies and we collect it, Stripe adds it at checkout and our invoice shows it.

| Payer | What the form asks |
| --- | --- |
| India | State (place of supply, required), PIN code (optional), GSTIN (optional) |
| United States | State (required), ZIP code (required, 12345 or 12345-6789), EIN (optional) |
| Germany | State, province or region (optional), Postal code (required, 5 digits), EU VAT number (optional) |
| Kenya | State, province or region (optional), Postal code (optional), Other tax ID (optional) |

## GST and payments from outside India

(Since 0.8.1.) GST is decided by **how you pay**, not by the country typed in **Billing details**. We are an Indian
company, and Indian law taxes a service paid for from India; a service paid for from abroad is an export without GST.
What shows that a payment comes from abroad is the card itself: the payment company tells us whether the card was issued
in India or in another country. A country typed into a form cannot prove that, so:

- **An Indian card or UPI always pays GST** (18 %), whatever billing country you typed: CGST and SGST when your GST
  state in **Billing details** is ours, otherwise IGST. Without an Indian state on record (for example a billing address
  outside India), the invoice shows IGST.
- **A card issued outside India** is an export: no GST. Because the amount has to be known before the payment, a payment
  in rupees is first taken **with** GST; as soon as the payment company tells us the card is foreign, your invoice is
  issued as an export and **the GST part is refunded at once** to the same card, with a credit note under **Invoices**.
  Your renewals on that card are then charged without GST.
- Payments in another currency (US dollars, euros, ...) are only taken from cards issued outside India: no GST. UPI
  AutoPay works in rupees only. Since 0.8.3 a payment in another currency with an Indian card is refunded (see
  [An Indian card pays in rupees with GST](#an-indian-card-pays-in-rupees-with-gst-since-083)).

For a billing country outside India, **Billing details** says the same in one line (since 0.8.2): "GST is added when
you pay with a card or UPI from India. If you pay with a card issued outside India, the invoice is an export of services
without GST. Your own sales tax or VAT is not added." Since 0.8.4 its last sentence reads: "If you pay through Paddle,
Paddle adds your local VAT or sales tax and issues the invoice."

### An Indian card pays in rupees with GST (since 0.8.3)

**Why.** If you are in India, Indian law says you pay GST, whatever country you type. A country typed into a form
proves nothing on its own, so we look at what each payment shows: the country in **Billing details**, the country your
internet connection comes from when you start the payment, and the country the payment company reports for your card.
A card or UPI from India means you are in India: you pay in **rupees with GST**.

**You chose another country and paid with an Indian card.** For example, you set United States in **Billing details**
and paid the dollar price with a card issued in India. Then:

- the payment is **refunded in full at once** to the same card (no invoice is issued);
- your plan does **not** change;
- the page says "Your card was issued in India, so this plan is billed in India in rupees with GST. Set India as the
  billing country in Billing details and pay again." (If the payment company did not say where your card is from, but
  your billing details or your connection are in India, it says "Your billing details or your connection place you in
  India, so ...".)

What to do: open **Billing details**, choose **India** (and your state), save, then choose the plan again. The prices
are now in rupees + GST, and the same card pays them. If you really are outside India, pay with a card issued in your
country.

**A renewal with an Indian card on a plan not in rupees.** If your saved card turns out to be Indian and your plan is
in another currency, we **never charge it automatically**. Before the renewal date you get **Approve your renewal**,
which says why, and the plan page shows the same notice. Either set **India** in **Billing details** and choose the plan
again (in rupees with GST), or approve the renewal with a card issued outside India. A renewal paid with an Indian card
in another currency is refunded in full, like a first payment.

We keep the countries we saw with each payment and on its invoice, as the tax rules require.

## Paying from outside India through Paddle

(Since 0.8.4.) Outside India the plan can be paid through **Paddle**, a company that sells our plans on our behalf in
your country (a "Merchant of Record"). When your billing country is outside India and Paddle is offered, it is listed
first under **Pay with**.

- **Your price and your tax.** The plans show our price in your currency **before tax**. In Paddle's payment window
  Paddle adds your country's **VAT or sales tax** (or none, where none applies; with a valid VAT number a business may
  pay none) and shows the total before you pay.
- **Paying.** Choose a plan: Paddle's window opens over the page. Enter your email, your country (and postcode where
  asked) and pay by card or the other ways Paddle offers. When it closes, the plan changes within a few seconds. If you
  close the window without paying, nothing changes.
- **Invoices.** Paddle issues your invoice, with your local tax, and emails it to you. It is also listed under
  **Invoices** marked **Issued by Paddle**; **Download PDF** gets Paddle's invoice. There is no GST invoice from us for
  these payments.
- **Renewals.** Paddle renews the plan on the same day each month or year with the card you used. If a renewal fails,
  Paddle tries again and the plan page shows **Update payment method**, which opens Paddle's page for a new card; your
  plan keeps working for 7 days after the period ends, then the Free limits apply until a payment goes through.
  **Approve your renewal** and **Pay now** are not used with Paddle.
- **Change plan.** Choosing another plan or billing period changes your Paddle subscription at once; Paddle works out
  the difference for the rest of the period and adds it to (or takes it off) your next renewal.
- **Cancel subscription** stops Paddle's renewals: the plan stays until the end of the period you paid for, then Free.
- **Refunds** are made through Paddle; Paddle sends the credit note.
- **India.** Paddle is not offered in India. If your billing details, your internet connection or the card of your last
  payment are from India, the plan page says so and nothing is charged: set India in **Billing details** and pay in
  rupees with GST. If Paddle's window collects an address in India, the payment is refunded in full and the page says
  why.

## Paying from outside India through Stripe

(Since 0.8.7.) Outside India the plan can also be paid through **Stripe**, a payment company. Unlike Paddle, Stripe
only takes the payment: **we** sell you the plan and **we** issue your invoices. When Stripe is offered for your
country, it is listed under **Pay with** (with Paddle too, if both are offered: choose one).

- **Your price.** The plans show our price in your currency. Where your country's VAT or sales tax applies and we
  collect it, Stripe adds it on its payment page and shows the total before you pay; otherwise our price is all you
  pay.
- **Paying.** Choose a plan: your browser goes to Stripe's secure payment page (checkout.stripe.com). Enter your email,
  your billing address and your card. When you have paid, Stripe brings you back to **Plan and billing** and the plan
  changes. If you go back without paying, nothing changes.
- **Invoices.** Every payment (the first one and each renewal) gets **our** invoice, listed under **Invoices** like any
  other and downloadable as a PDF, in your language and currency. For a payer outside India it is an invoice for an
  export of services, without Indian GST; if Stripe added your country's tax, the invoice shows it on its own line and
  the total you were charged. Stripe does not send you a second invoice.
- **Renewals.** Stripe renews the plan on the same day each month or year with the card you used. If a renewal fails,
  Stripe tries again and the plan page shows **Update payment method**, which opens Stripe's page to pay with another
  card; your plan keeps working for 7 days after the period ends, then the Free limits apply until a payment goes
  through. **Approve your renewal** and **Pay now** are not used with Stripe.
- **Change plan.** Another plan with the same billing period changes your subscription at once; the difference for the
  rest of the period is added to (or taken off) your next payment. Changing between monthly and yearly is a new
  payment that starts the new period.
- **Cancel subscription** stops Stripe's renewals: the plan stays until the end of the period you paid for, then Free.
- **Refunds** are made back to your card through Stripe; we send the credit note.
- **India.** Stripe is not offered in India. If your billing details, your internet connection or the card of your last
  payment are from India, the plan page says so and nothing is charged: set India in **Billing details** and pay in
  rupees with GST. If a card issued in India is used on Stripe's page, the payment is refunded in full and the page says
  why.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "This is not a ZIP code of United States. For example 95014." (or a postcode, postal code ... of another country) | Type the postal code as the example shows it. |
| "Choose the state." / "Choose the province or territory." | Pick it from the list: in that country an address needs one. |
| "This is not a valid EU VAT number." (or another kind) | Check the number on your registration; choose **Other tax ID** if the kind does not match, or **No tax ID**. |
| "This kind of tax ID is not for the country of the billing details." | Choose the kind of the payer's country, or **Other tax ID**. |
| "Your plan allows 250 active assets. Retire assets or upgrade." | Retire or archive assets you no longer use, or change plan. |
| "This is not included in your plan." | The feature needs a bigger plan (for example limiting a person to a site needs Starter). |
| "Online payment is not available yet. Contact us to change your plan." | Payment by card is not switched on yet: contact us. |
| "Prices are not set yet, so this plan cannot be bought online yet." | No price is set in your currency yet: contact us. |
| "There is no way to pay in USD online yet" (or another currency) | No payment company we work with takes your currency yet: contact us, or pay in rupees with India as the country in **Billing details** if you pay from India. |
| **Not available in your currency** on a plan | That plan or billing period has no price in your currency: choose another, or contact us. |
| "This payment provider is not offered for this payment." | The payment company you chose no longer takes payments for your country: reload the page and choose again. |
| **The price of your ... plan changes on ...** (email) | Nothing to do: renewals before that date keep the old price. After it, approve the first renewal once (**Approve your renewal**). |
| "The payment could not be verified, so nothing was changed." | Nothing changed on your plan. If money was taken, Razorpay refunds it or we sort it out: contact us. |
| "The payment page could not be loaded. Check your connection, or allow checkout.razorpay.com and sdk.cashfree.com, and try again." | A blocker or a company firewall stops the payment company: allow `checkout.razorpay.com` and `api.razorpay.com` (Razorpay) or `sdk.cashfree.com` and `api.cashfree.com` (Cashfree), or try another network. |
| "Complete the payment at Cashfree" | Cashfree's payment page opened in a new tab: pay there and approve the saved card or UPI AutoPay, come back and press **I have paid**. No tab? Press **Open the payment page again** (allow pop-ups for this site). |
| "Enter your mobile number: the payment provider needs it ..." | Cashfree needs a mobile number for the saved payment method: add it in **Billing details** and try again. |
| The bank's or UPI app's window does not open | Allow pop-ups for this site and try again. |
| A message that the payment service could not be reached | Try again in a few minutes. Nothing was changed. |
| "The payment provider refused the request. Try again, or choose another way to pay ..." | Try again, or choose another payment company or the other way to pay (card or UPI AutoPay). If it happens again, contact us. |
| You paid a payment page you had left open for more than a day | The page had expired: the money is refunded in full at once and your plan did not change. Choose the plan again. |
| You cancelled and your bank still took the renewal | It is refunded in full at once, with a credit note under **Invoices**; your plan ends at the end of the paid period. |
| A refund of the GST part right after paying | Your card was issued outside India: the payment is an export without GST (see [GST and payments from outside India](#gst-and-payments-from-outside-india)). |
| "Your card was issued in India, so this plan is billed in India in rupees with GST. ..." | Your payment was refunded in full. Choose **India** in **Billing details** and pay again in rupees (see [An Indian card pays in rupees with GST](#an-indian-card-pays-in-rupees-with-gst-since-083)). |
| "Your billing details or your connection place you in India, so ..." | The same: your payment was refunded; choose **India** in **Billing details** and pay again in rupees, or, if you are outside India, check your billing country and pay with a card from your country. |
| **Approve your renewal** saying your saved card was issued in India | Your plan is not in rupees: choose **India** in **Billing details** and the plan again, or approve with a card issued outside India. |
| **Plan payment failed** | Press **Pay now** in the summary within the 7 days. |
| **Approve your renewal** | A yearly renewal (above ₹15,000) needs your approval: **Approve and pay** before the renewal date. |
| "The contact field is required for recurring links", or **Pay by card** is greyed out | Enter a mobile number in **Billing details**, then pay again, or choose **UPI AutoPay**. |
| The checkout shows only cards (or only UPI) | It shows the way you chose under **How do you want to pay?**: close it, choose the other way, and press the button again. |
| A GSTIN is refused | Check it (15 characters) and that its first two digits match the state you chose. |
| "Your plan includes 1 GB of files. Delete files or upgrade." | Delete files you no longer need, or move to a plan with more storage. Downloads keep working. |
| "Over your plan's file storage since ..." (banner) or "Your organisation is over its file storage" (monthly email) | Delete files you no longer need, upgrade, or download everything from **Settings > Data export**. Nothing is deleted now. |
| "From (date) the oldest files are removed" (banner) or "Your organisation's oldest files will be removed on (date)" (notification and email) | Delete files you no longer need or upgrade before that day. Download the data export made for you from **Settings > Data export**. |
| "Your audit log will be kept for 1 month from ..." (notification) | The plan keeps the log for less time from that date: upgrade before it, or export the audit log. |
| "An import is running already, and the Free plan runs one import at a time." | Wait for it to finish, then start the next one. |
| "... exports of your organisation are being written already" | Wait a minute and export again. |
| "The file has more than 5,000 data rows, which is the most one import takes on the Free plan." | Split the file and import it in parts, or upgrade. |
| An import is refused before it starts | It would add more active assets than the plan allows: import fewer rows or make room first. |

Related: [Set up your organisation](12-set-up-your-organisation.md) · [Sign up](22-sign-up.md) ·
[Limit a user to a site](06-limit-a-user-to-a-site.md).
