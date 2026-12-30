# What's new

What changed in Axemtra (called Asset Tracker until 0.8.6), release by release, in plain words. Newest first.
Changes for developers (the API) are in the [API changelog](../developers/changelog.md).

<!-- docs-site:hide:start -->

Repository note: this is the **customer** changelog, published on the documentation site at `/changelog/`
(apps/docs, ADR 0013). It is written by hand, in the words of the user guides: what a person on the web or the phone
notices, never audit numbers, decisions or endpoints. The page is public: a security fix gets one neutral line (for
example "Security improvements to sign-in"), never how the weakness worked, limits and thresholds, or internal names
(founder, 2026-12-24). The release steps (docs/engineering/contributing.md, "Release")
add an entry for every release a customer can see; the engineering history stays in docs/VERSION.md.

<!-- docs-site:hide:end -->

## Coming in 0.8.14

- **More reliable billing:** a renewal or an automatic refund that is interrupted is finished later instead of being
  lost; an organisation that is closed is no longer charged; each subscription keeps its old price until 30 days after
  its own price-change e-mail; an invoice e-mail that could not be sent is sent again.
- **Your data after you leave:** a closed organisation's data is always kept at least 30 days, as our Privacy policy
  says, so you can still ask for a copy.
- **Phone app:** signing out asks first when some of your actions are not sent yet, and says how many; the Privacy
  policy link opens the published policy.
- **Faster pages:** the website, the web app and these help pages load less data.
- **Privacy policy (30 December 2026):** a clearer description of what Cloudflare does for us.
- **Reporting a security issue:** the Security page says how to tell us about a weakness.
- **Security improvements.**

## 0.8.13 (29 December 2026)

- **Our company registration number.** The website and our invoices show our company registration number (CIN).
- **New Privacy policy and Terms of service**, including our refund policy (a full refund within 14 days of your first
  payment).
- **Prices:** a higher price applies to an existing subscription only after 30 days' notice, so you can cancel
  first.
- **Delete your account:** the Privacy policy now links to the page that explains how to delete your account.
- **Security improvements.**
<!-- docs-site:hide:start -->

- **A demo organisation for showing Axemtra.** Our team can keep an organisation filled with made-up data and reset it
  with one button. [How it works](32-sales-demo-organisation.md). Nothing changes in your organisation.

<!-- docs-site:hide:end -->
- **Ask the receiver to confirm** (every plan). Switch it on in **Settings > Organisation**, for all assets or for some
  categories. A person who is handed a device gets an e-mail with a link and no login, or confirms on your screen (web
  and phone). The asset page shows who confirmed, when and how. If they press **This isn't right**, the person who
  checked it out and the Administrators are told, and the asset list can show what is still waiting. Their words stay
  on the hand-over even if they confirm later.
  [How it works](31-receivers-confirmation.md).
- **Alerts in Slack and Microsoft Teams** (Starter, Pro and Enterprise). In **Settings > Notification rules**, under
  **Channels**, an Administrator pastes a channel's link and presses **Send a test**. Overdue loans, blocked files and
  paused webhooks are posted at once; low stock, expiring licences and ending warranties come in one morning summary.
  A message never names a person. Our support team cannot see or change channels or notification rules.
  [How to set it up](30-slack-and-teams-alerts.md).
- **A calmer asset page.** The everyday actions stay at the top (Check out or Check in, Edit, Print labels); Copy tag,
  Clone, Mark as lost or stolen, Dispose and Archive are under **More**. The details sit in cards in two columns on a
  wide screen, with where the asset is and who has it on the side. Empty fields are no longer listed one by one.
- **The person, licence and stock item pages** have the same calmer look: the details in cards beside the main
  list, and the rarer actions (Archive, Erase, Adjust count) under **More**.
- **The phone app no longer signs you out by mistake.**
- **The loaner pool, model and webhook pages** follow. On a model, the units, the minimum in stock and the details
  sit in cards. On a webhook, Rotate secret and Delete are under **More**, and Health and Events sit side by side. On
  a loaner pool, **Archive** is red. Empty values are left blank instead of showing "-".
- **History reads like a timeline.** On an asset's and a person's **History** tab, events are grouped by day, each on
  one line that says what happened, with who did it and the time on the right. Label prints show the sheet's name.

## 0.8.12 (23 December 2026)

- **Bengali (বাংলা) as a seventh language.** The app, the emails, the notifications, the invoices and credit notes, the
  phone app, the website and these documentation pages' menus can now be in Bengali. It is a first machine translation,
  marked **beta**, and it appears in the language lists once the people who run the service for you switch it on; a text
  that is missing is shown in English. The help guides stay in English.
- **Bengali dates and numbers use the digits 0-9.** In Bengali, dates, times, amounts and numbers are always written with
  the digits 0 to 9, never the Bengali digits, so amounts and dates read the same as in every other language. If you type Bengali
  digits into an amount, the app reads them as 0-9.
- **Two new date and number formats:** Bengali (India) and Bengali (Bangladesh). English (India) stays the usual choice
  for India.
- **Bengali on invoices.** Invoices and credit notes in Bengali show Bengali letters correctly. A name that someone typed
  in Bengali can in rare cases show one small sign slightly out of place; the letters stay readable.
- **Stocktake items are easier to read.** In a stocktake's list, the result badges (Unexpected, Overdue, Flagged) sit on
  one line with the reason under them, and Found, Missing, Flag and Undo are all buttons of the same kind.
- **Card and UPI payment pages.** The payment page of Paddle (for customers outside India) has no Bengali yet and shows
  English.

## 0.8.11 (22 December 2026)

- **Sign in with Google or Microsoft on the phone.** When your service has them switched on, the phone app's sign-in
  screen shows **Sign in with Google** and **Sign in with Microsoft** under the form, as on the website. Your
  two-step verification is still asked. The Google or Microsoft account must already be linked to your login, or have the
  same verified email; a new account is still made on the website.
- **Support access uses the whole screen.** On a wide screen, Settings > Support access shows what support can and
  cannot do on the right of the form, and the list of earlier grants has room for your notes.

## 0.8.9 (21 December 2026)

- **Your provider's tab icon stays.** When the people who run the service for you set their own browser tab icon, it now
  stays after you reload the page. Before, the Axemtra icon came back.
- **The same logo everywhere.** The logo and the tab icon your provider sets now also show on the website and on this
  documentation site.
- **The icon on an iPhone.** When you add the web app to your iPhone's home screen, it now shows your provider's icon, if
  they have set one.

## 0.8.8 (21 December 2026)

- **Your provider's logo.** The people who run the service for you can now show their own logo next to the name Axemtra on
  the sign-in pages and in the side panel, and in emails and on new invoices and credit notes. Documents you already
  have do not change.
- **The support address is always the current one.** The web app and the phone app show the support address the service
  uses now, also when it changes between two releases of the app.

## 0.8.7 (21 December 2026)

- **Asset Tracker is now Axemtra.** The product has its final name. The web app, the phone app (the name under its
  icon), emails, invoices and credit notes, labels, the website and these guides say Axemtra, in every language. Its
  home is **axemtra.com**: the app at `https://app.axemtra.com`, these guides at `https://docs.axemtra.com`, and
  support at `support@axemtra.com`. Your sign-in, your data and your API keys stay the same. An authenticator app
  keeps the old name on the entry you already added (you can rename it there); a new entry says Axemtra.
- **Sign in with Google or Microsoft.** When the service has them switched on, the sign-in page has **Sign in with
  Google** and **Sign in with Microsoft**, and the sign-up page **Sign up with Google** and **Sign up with Microsoft**.
  Your email is then confirmed by Google or Microsoft, so signing up sends no email; you still choose a password and
  agree to the Terms. Your two-step verification is still asked. Link or unlink your accounts in **Account** >
  **Security**, section **Google and Microsoft**. The phone app still signs in with your email and password.
  Guides [7](07-people-and-logins.md) and [22](22-sign-up.md).
- **Finishing a sign-up started before the Terms box.** If you signed up before the Terms of Service box existed (or
  the texts changed since you signed up), the page **Create your organisation** asks you to tick that you agree before
  you create or join an organisation. Guide [22](22-sign-up.md).
- **Pay with Stripe from outside India.** Where we offer it for your country, you can pay for Starter or Pro on
  Stripe's secure payment page; Stripe renews the plan with the same card. Your invoice for every payment is ours, in
  Settings > Plan and billing > Invoices, in your language and currency. If your country's tax is added at checkout,
  the invoice shows it. Stripe is not offered in India: there you pay in rupees with GST, as before.

## 0.8.6 (18 December 2026)

- **Agreeing to the Terms when you accept an invitation.** The invitation email now links the Terms of Service and the
  Privacy policy, and accepting the invitation asks you to tick that you agree to them, as signing up does.
  Guides [7](07-people-and-logins.md) and [12](12-set-up-your-organisation.md).
- **Your main site (head office).** In **Locations**, **Edit** a place and tick **Main site (head office): new assets
  start here**. New assets on the web and the phone then start with that location, and you can still change it. One
  place per organisation; it shows a **Main site** badge. Guide [12](12-set-up-your-organisation.md).
- **The website** now says what the product is for without "small": "Everything you need to track your assets, nothing
  you don't", for schools, nonprofits and businesses. Plans and prices are the same.
- **Your agreement goes with you to a new organisation.** When you create another organisation or join one from the
  user menu, your agreement to the Terms of Service and the Privacy policy is kept for the new organisation too. If the
  texts changed since you last agreed, the window asks you to tick that you agree before you create or join.
  Guide [22](22-sign-up.md).

## 0.8.5 (17 December 2026)

- **Notifications on your phone.** In the phone app, Me > **Notifications on this phone** sends a notification to the
  phone when something needs you soon, such as an asset checked out to you or a loan that is overdue. It is off until
  you turn it on, and the phone asks for its permission only then. Choose the kinds in the new **On the phone** column
  of Notification settings on the web. A notification never shows the asset or a name, only what kind of thing
  happened; tap it to open the asset. Cloud only. Guide [29](29-phone-notifications.md).

- **Agreeing to the Terms at sign-up.** Signing up now asks you to tick that you agree to the Terms of Service and the
  Privacy policy; both open from the sign-up and sign-in pages and from **Terms and privacy** in the user menu.
  Guide [22](22-sign-up.md).
- **Erase a person without a login.** When a student, contractor or former employee asks you to delete their personal
  data, an Administrator presses **Erase** on the person's page. The record stays as "Erased person" so the asset
  history still makes sense. Guide [7](07-people-and-logins.md).
- **"New sign-in" email.** When your account is signed in from a browser or phone it has not seen in the last 90 days,
  you get an email with the time and the device, and a button to secure your account if it was not you.
  Guide [7](07-people-and-logins.md).
- **If your organisation is cancelled.** Your data is kept for 30 days after a cancellation, and the Administrators get
  an email at once and another 7 days before it is deleted. Until then we can undo the cancellation or send you a full
  export. Guide [13](13-export-all-your-data.md).

## 0.8.4 (16 December 2026)

- **Paying from outside India through Paddle.** When the service goes live with Paddle, a customer outside India pays
  in their own currency in Paddle's checkout. Paddle adds the local VAT or sales tax, issues the invoice and handles the
  renewals. Paddle's invoices appear in Settings > Plan and billing, marked "Issued by Paddle". Customers in India keep
  paying in rupees with GST.

## 0.8.3 (16 December 2026)

- **The documentation site**: every user guide, the developer guides and the API reference in one place, with
  search. It goes online with the product's own address.
- **Paying from India in rupees.** A payment made with a card or UPI from India is charged in rupees with GST. If you
  choose another billing country but pay with an Indian card, the payment is refunded at once and Settings > Plan and
  billing explains how to pay in rupees.

## 0.8.2 (16 December 2026)

- **Arabic (beta).** The web app, the emails and the invoices can be shown in Arabic, written right to left. It is a
  first draft until a native speaker has reviewed it, and your organisation sees it only once it is switched on.
- **Paying from outside India.** Settings > Plan and billing says which currency your prices are in and why, shows
  the tax sentence that fits that currency, and offers only the payment providers and methods that take it (UPI
  AutoPay only in rupees).
- **Amounts follow your regional format** everywhere: lists, reports, exports and invoices.
- **Settings > Organisation is tidier**: four groups (About, Region and time, Defaults for people, Money), each with a
  short hint, and Account > Preferences says that your own preferences apply only to you
  ([Language and regional format](28-language-and-regional-format.md)).
- Security improvements.

## 0.8.1 (15 December 2026)

- **Hindi, Spanish, French and German (beta).** The web app, the phone app, the emails, the notifications and the
  invoices in four more languages, each a first draft shown as beta until it is reviewed.
- **The website in five languages**, and its prices are the ones the app charges, in your currency.
- Invoices and credit notes print Hindi correctly.

## 0.8.0 (15 December 2026)

- **Your organisation's country, first day of the week and financial year.** Reports and depreciation follow them
  ([Your organisation's country, week and financial year](27-country-week-and-financial-year.md)).
- **Language and regional format** for the organisation and for each person: how dates and numbers are written, the
  language of the screens and the emails
  ([Language and regional format](28-language-and-regional-format.md)).
- **Imports read other regions' dates and numbers**, and CSV exports are written in your format.
- **Billing details for any country**, and you choose the payment provider at checkout.
- Dates and numbers in the phone app follow the phone's region.

## 0.7.2 (15 December 2026)

- Paid sign-ups ask for a mobile number for the payment provider.
- Refunds are handled by our support team.

## 0.7.1 (14 December 2026)

- **Pay with Cashfree or PayU**, by card or UPI AutoPay, as well as Razorpay.

## 0.7.0 (14 December 2026)

- **Our own renewals and GST tax invoices.** Paid plans renew through the provider you chose, and every payment
  gets a GST tax invoice to download ([Plans and billing](21-plans-and-billing.md)).

## 0.6.9 (14 December 2026)

- **Time zones.** The organisation's time zone decides what "today", "due today" and "overdue" mean and when the
  daily emails arrive (about 08:00); each person can choose how times are shown to them
  ([Time zones](26-time-zones.md)).
- Imports and reports are faster.

## 0.6.8 (11 December 2026)

- **Contact support** emails reach the team again, and Help in the app links every guide.

## 0.6.7 (11 December 2026)

- **Help and support** on the web and the phone: the guides, the support address, and a message form whose answer
  comes by email with a reference SR-... ([Get help and contact support](25-get-help.md)).
- The public website, with the guides, pricing and security pages.

## 0.6.6 (11 December 2026)

- **Plan limits**: file storage, how long the audit log is kept, and fair limits for imports and exports per plan,
  shown on Settings > Plan and billing.
- **Let support look in**: an Administrator can let our team look at the organisation for 1 hour, 24 hours or 7 days,
  read-only or with changes ([Let support look in](24-let-support-look-in.md)).

## 0.6.5 (10 December 2026)

- **Delete my account**, on the web and in the phone app, with 7 days to change your mind
  ([Delete your account](23-delete-your-account.md)).

## 0.6.3 (10 December 2026)

- **Pay by card, UPI or net banking** for Starter and Pro, monthly or yearly, with a grace period when a renewal
  fails and a short soft limit when you go over your plan.

## 0.6.1 (9 December 2026)

- **Plans**: Free, Starter, Pro and Enterprise, counted by active assets (retired, disposed and archived assets never
  count), with Settings > Plan and billing ([Plans and billing](21-plans-and-billing.md)).
- **Sign up yourself** and create an organisation on the Free plan ([Sign up](22-sign-up.md)).
- The phone app opens straight on Sign in.

## 0.5.5 (8 December 2026)

- **API keys** with chosen permissions, and the developer documentation: everything you do on screen, a script can do
  too ([API keys](19-api-keys.md), [Connect a script or another system](20-use-the-api.md)).

## 0.5.4 (8 December 2026)

- **Webhooks**: tell another system when something changes ([Webhooks](18-webhooks.md)).
- **The audit log** screen: who changed what and when, with the before and after ([The audit log](17-audit-log.md)).

## 0.5.3 (8 December 2026)

- **Reports and the dashboard**: eleven standard reports, exported as CSV or Excel, and straight-line depreciation
  ([Reports, the dashboard and book value](16-reports.md)).
- **Move from Snipe-IT** with everything, history included, and run it again without duplicates
  ([Move from Snipe-IT](15-migrate-from-snipe-it.md)).

## 0.5.1 (7 December 2026)

- **Software licences**: keys kept secret, seats for people and devices, expiry and warranty alerts
  ([Software licences](14-software-licences.md)).
- **The set-up guide** of the first sign-in, **export all your data** as one zip, and switching between
  organisations ([Set up your organisation](12-set-up-your-organisation.md),
  [Export all your data](13-export-all-your-data.md)).
- **Scan with the camera** in the web app.
