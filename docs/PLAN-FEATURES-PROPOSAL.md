# Which features are in which plan: a proposal

_Written 2026-12-17 for the founder (FOUNDER-TODO "Which features are in which plan"). Status: a **proposal** to
confirm or change; nothing here changes the product until the founder decides. The plan table in the code is
`apps/api/src/control-plane/plans.ts` (one place: a change there changes the app, the website and the checks
together). The original price hypotheses are in [PRODUCT-V1-V2-V3.md](PRODUCT-V1-V2-V3.md) section 2.10; the prices
per currency are set in the operator console (Prices page, ED-88)._

## 1. The rule this proposal follows

**Every plan has the whole product.** Plans differ by **size** (active assets, files, how long the audit log is
kept, import and API capacity) and by a few **features larger organisations need** (site limits, single sign-on).
Nothing a small customer needs to track their assets is held back. This keeps the promises already made in the plan
(D8): no minimum band, retired and disposed assets don't count, unlimited users, the API on every plan, no add-ons for
core asset tracking.

**Recommendation: keep this rule.** It is simple to explain, simple to sell against Snipe-IT and Asset Panda, and
it is what the code already does.

## 2. What each plan includes today (built, from the code)

|                                                     | **Free**    | **Starter** | **Pro**                   | **Enterprise**            |
| --------------------------------------------------- | ----------- | ----------- | ------------------------- | ------------------------- |
| Active assets                                       | 250         | 500         | 2,500                     | 10,000+ by agreement      |
| Users                                               | Unlimited   | Unlimited   | Unlimited                 | Unlimited                 |
| Register, custom fields, locations, check-out, labels, phone app, stocktakes, loans, repairs, stock, reports, CSV and Snipe-IT import, API and webhooks | Yes | Yes | Yes | Yes |
| Software licences                                   | Up to 25    | Unlimited   | Unlimited                 | Unlimited                 |
| Limit a person to a site (location scoping)         | No          | Yes         | Yes                       | Yes                       |
| Files and photos                                    | 1 GB        | 10 GB       | 50 GB                     | By agreement (250 GB to start) |
| Audit log kept                                      | 1 month     | 12 months   | 36 months                 | 36 months or as agreed    |
| Imports at a time / rows per import                 | 1 / 5,000   | 2 / 25,000  | 3 / 100,000               | 4 / 100,000               |
| Exports at a time                                   | 3           | 5           | 8                         | 12                        |
| API requests a minute                               | 60          | 120         | 600                       | By agreement              |
| SAML single sign-on (not built yet)                 | No          | No          | Paid add-on               | Included                  |
| Over the asset limit                                | Hard stop   | 30 days' grace, up to 20 % over (paid card plans) | Same | By agreement |

## 3. Decisions for the founder

Each line has a recommendation; "yes" to all is a valid answer.

| # | Question | Recommendation | Why |
| - | --- | --- | --- |
| 1 | Keep "every plan has the whole product" (section 1)? | **Yes** | Simple, already built, and a selling point. |
| 2 | Free stays at 250 assets, 25 licences, 1 GB, 1 month of audit log, 60 API requests a minute? | **Yes** | Enough for a small school or office to rely on it; the step to Starter comes from size, not from missing features. |
| 3 | Site limits (location scoping) from Starter? | **Yes** | Only organisations with several sites need it, and they are paying customers. |
| 4 | "Sign in with Google / Microsoft" (being built for the launch) on **every plan**? | **Yes** | It is a convenience and a security gain, not a large-organisation feature. SAML stays Pro add-on / Enterprise. |
| 5 | SAML price: Pro add-on at about $199 a month per connection, included in Enterprise? | **Yes, but decide after choosing the SSO provider** (F-18) | The provider's own cost per connection must stay below our price. |
| 6 | Phone push notifications (being built) on **every plan**? | **Yes** | They replace emails for the same alerts; no cost to us beyond the free Expo push service. |
| 7 | Slack and Teams alerts (version 1.1): **paid plans only**? | **Yes** | As planned (plan 8.2); Free keeps email and phone alerts. |
| 8 | Support by plan: Free = help pages and email with no promised time; Starter = email, 2 business days; Pro = email, 1 business day; Enterprise = named contact and agreed times? | **Yes** (see [legal/support-process.md](legal/support-process.md)) | Realistic for a small team; can be improved later. |
| 9 | Pro above 2,500 assets: sell **extra blocks of 1,000 assets** (planned at about $40 a month each, up to 10,000) instead of forcing Enterprise? | **Yes, but after the launch** | Not built today (Pro stops at 2,500 plus the 30-day grace). Until then, a larger Pro customer is moved to Enterprise by hand. |
| 10 | A **14-day Pro trial** for new sign-ups? | **Not at launch** | Not built; Free already lets people try everything. Revisit with the first customers' feedback. |
| 11 | A **nonprofit and education discount** (planned 30 %)? | **Yes, by hand at launch** | Given as a coupon or an operator-set price on request; build it into checkout only if many ask. K-12 competitors are cheap or free. |
| 12 | Yearly billing cheaper than monthly (about 2 months free)? | **Yes** | Common practice; both are already set up in the providers. Confirm the yearly prices on the Prices page. |
| 13 | The **SOC 2 report** (version 2): Pro on request under NDA, Enterprise included? | **Yes** | As planned. Not needed at launch. |

## 4. Prices

Prices are not part of this proposal: they are set per currency in the operator console (Prices page) and checked
with the first customers before the public launch (F-23). For reference, the planning hypotheses were Free $0, Starter
$49 and Pro $149 a month (billed yearly), Enterprise from about $600; the provisional rupee prices are decision 34.

## 5. After the founder decides

- Any change to sections 2 or 3 is made in `apps/api/src/control-plane/plans.ts` only; the app, the website's plans
  and the checks follow.
- The website's pricing page and the documentation site read the same table.
- FOUNDER-TODO's item is ticked and this file's status changes to "decided" with the date.
