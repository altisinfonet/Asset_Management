# Plans and billing

Every organisation is on a **plan**. The plan decides how many **active assets** you can have and a few features.
This guide shows where to see your plan and what you use of it, what happens at the limit, and how to change plan.

- Written for **version 0.6.1** (unreleased; ED-77). Online payment is **not** connected yet: until the payment provider
  is chosen, **Change plan** is a placeholder that takes no payment (on a test stack only).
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
| SAML single sign-on | no | no | paid add-on | included |
| API requests a minute | 60 | 120 | 600 | 600 or more |

**Only active assets count.** An asset that is **retired** (a status of type Retired), **disposed of** or **archived**
never counts. Consumables and accessory quantities never count either.

**Every organisation starts on the Free plan; an operator sets another plan.** That includes organisations that existed
before plans: after the update they are on Free until we set their plan. There is no unlimited plan.

## Before you start

- Sign in as an Administrator (in the demo data `owner@acme.example`).

## Steps

### See your plan

1. Open **Settings > Plan and billing**.
2. **Current plan** shows the plan's name and how it is paid: **Paid by card**, **Invoiced by us** or **Nothing to
   pay**.
3. **Usage** shows **Active assets**, **Users** and **Software licences** against what the plan allows. The bar turns
   amber from 90 % and red at the limit.
4. **What your plan includes** lists the plan's features and the API rate.
5. A plan arranged with us shows **Contract** with the start and end dates.

### When you get close to the limit

- From **90 %** a banner at the top of every page says, for example, "You are using 230 of 250 active assets on the
  Free plan." Administrators get a **See your plan** link.
- **At the limit**, adding an active asset is refused with "Your plan allows 250 active assets. Retire assets or
  upgrade." That covers a new asset, **Clone**, **Receive stock**, restoring an archived asset, moving an asset out of
  Retired, a spreadsheet import and the Snipe-IT importer. An import that would go over the limit is refused as a whole
  before anything is imported.
- **Nothing else stops.** You can always look at your assets, export them, check them out and in, retire them and
  archive them. Retiring or archiving assets you no longer use makes room again.

### Change plan

1. In **Settings > Plan and billing**, **Change plan** shows one card for each plan: Free, Starter, Pro and Enterprise.
   Each card lists what the plan includes with a check mark: the active assets, software licences, users, limiting a
   person to a site, SAML single sign-on (included, or as an add-on) and the API requests a minute. Under the name is the
   price; until prices are decided it says **Price coming soon** (Free says **Free**, Enterprise **Price on request**).
2. Your plan has the **Your plan** badge and no button. A bigger plan has **Upgrade to Starter** (or **Upgrade to Pro**).
   On a test stack the plan changes at once (the placeholder notice says no payment is taken). On the real service you
   will go to the payment page once it exists.
3. A smaller plan has **Move to Starter**. If you use more than that plan allows, the card says so (for example "You have
   1,200 active assets; Starter allows 500.") and the button is off: retire or archive assets first.
4. **Enterprise**: **Contact us**. Enterprise has custom limits, is invoiced and has contract terms, arranged with us.

You cannot move to a plan that allows fewer active assets than you use: retire or archive assets first.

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
| An import is refused before it starts | It would add more active assets than the plan allows: import fewer rows or make room first. |

Related: [Set up your organisation](12-set-up-your-organisation.md) · [Sign up](22-sign-up.md) ·
[Limit a user to a site](06-limit-a-user-to-a-site.md).
