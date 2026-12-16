# Your organisation's country, week and financial year

Asset Tracker is used in many countries. Your organisation tells it **where it is based**, **which day its weeks start
on** and **in which month its financial year starts**. These three settings are in **Settings**, **Organisation** (and
in the first step of the set-up guide, guide [12](12-set-up-your-organisation.md)). This guide explains each one, what
it changes, and what it never changes. The example is Riverside School in Pune, India, and its sister school in Munich,
Germany.

**Who can do this:** Administrators of the whole organisation. Everybody else sees the values in **Settings**,
**Organisation** but cannot change them.
**How long it takes:** a minute.

This guide describes version **0.8.0**. The words in **bold** are the labels on the screen. Since 0.8.2 the
**Country** is in the page's first group, **About**, and the **First day of the week** and **Financial year starts
in** are in the group **Region and time** ("applies to everyone in the organisation"). Unlike the time zone and the
language, these three have no personal version: guide [28](28-language-and-regional-format.md), "Organisation
settings or your own preferences?", shows which settings each person can change.

## The three settings at a glance

| Setting | What it is for | What a new organisation starts with |
| --- | --- | --- |
| **Country** | Where the organisation is based. It suggests the two settings below and the currency. It is also shown to us (the Asset Tracker team) so we can help you in your country. | The country of the browser it was created in (from its language settings, for example English (India) gives India). Without one: India. |
| **First day of the week** | The weeks of **Reports**: when you look at activity by week, each week starts on this day. | Your country's usual first day: **Sunday** in India, the United States, Canada, Japan, Brazil, Israel, Saudi Arabia and some others; **Saturday** in much of the Middle East; **Monday** elsewhere (Unicode CLDR, the data computers use for calendars). |
| **Financial year starts in** | The year of **Depreciated this financial year** on an asset and in the Depreciation report, and of the **This financial year** and **Last financial year** periods in **Reports**. | Your country's usual month: **April** in India, the United Kingdom, Japan, New Zealand, Hong Kong and Sri Lanka; **March** in South Africa; **July** in Australia, Pakistan and Bangladesh; **January** everywhere else. |

The **Currency of costs** (on the same page, group **Money**) also starts from the country: rupees (INR) in India, euros (EUR) in
Germany, US dollars (USD) in the United States.

**Organisations created before version 0.8.0** were given the country of their **Billing details** if they had entered
some, else India; their weeks keep starting on **Monday** (as reports always did) and their financial year starts in
their country's usual month (April for India). Check the three values once and change them if they are not right for
you.

## Change them

1. Open **Settings**, **Organisation**.
2. **Country**: type a few letters, for example "germ", and pick **Germany** from the list.
3. The page sets **First day of the week** and **Financial year starts in** to the usual values in Germany at once
   (Monday, and January to December) and says so in a blue note. It also says "The usual currency in Germany is EUR"
   with a button **Use EUR**: press it if you record prices in euros. Nothing is saved yet.
4. Change any of them if yours differ. For example a school in Germany whose accounts run from August to July picks
   **August to July** in **Financial year starts in**.
5. Choose **Save**. "Organisation saved" confirms it.

In the set-up guide the country is in the first step, **Organisation details**. Choosing a country there also proposes
its currency: the next step, **Currency**, then shows it already chosen ("The next step suggests EUR, the usual
currency in Germany").

## What changes, and what never does

- **Reports by week.** In **Reports**, when the period is long enough to be shown by week (more than a month), each week
  starts on the **First day of the week**. A week that starts on Sunday counts Sunday to Saturday.
- **This financial year.** In **Reports**, the period list has **This financial year** (from its first day until today)
  and **Last financial year** (the whole year before). With April, on 15 December 2026 "This financial year" is
  1 April 2026 to today and "Last financial year" is 1 April 2025 to 31 March 2026.
- **Depreciation.** An asset's **Book value** card shows **Depreciated this financial year**: what the asset lost since
  the first day of the financial year (or since it was bought, if it was bought later). The **Depreciation** report has
  the same amount as an optional column (**Depreciated this financial year**, in **Columns**), with a total per
  currency. The book value itself is not changed: depreciation still runs month by month from the purchase date.
- **Never changed:** nothing you recorded (assets, costs, dates, history) changes. Amounts keep their own currency and
  are never converted. The time zone (guide [26](26-time-zones.md)) is a separate setting.
- **Date pickers** (the calendar that opens on a date field) are your browser's own: the browser decides which day
  they start on, from its language.

## Where you are and who pays are two different things

The **Country** here is where your organisation works. The country of **whoever pays** for your plan is in **Settings**,
**Plan and billing**, **Billing details** (guide [21](21-plans-and-billing.md)). They can differ, for example a school
in Kenya whose fees are paid by its head office in the United Kingdom. Changing one never changes the other.

## Examples

| Organisation | Country | First day of the week | Financial year | Currency |
| --- | --- | --- | --- | --- |
| Riverside School, Pune | India | Sunday | April to March | INR |
| Riverside International, Munich | Germany | Monday | January to December | EUR |
| Harbour College, Sydney | Australia | Monday | July to June | AUD |
| Maple Academy, Toronto | Canada | Sunday | January to December | CAD |

## Questions

**We are in India but our week starts on Monday.** Pick **Monday** in **First day of the week** and save. The country
only suggests; your choice stays.

**Will changing the country change our prices or invoices?** No. The plan's price and the invoice follow the **Billing
details** (who pays), not this setting.

**Why does our existing organisation say India?** It was created before 0.8.0 without billing details in another
country. Choose your country and save.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "This is not a country code we know" | Pick the country from the list instead of typing it. |
| "Someone else changed the organisation meanwhile" | Another Administrator saved at the same time. The form shows their version: check it and save again. |
| No **Save** button, the values are text | Your role cannot change them. Ask an Administrator of the whole organisation. |

## Related guides

[12 Set up your organisation](12-set-up-your-organisation.md) · [16 Reports](16-reports.md) ·
[21 Plans and billing](21-plans-and-billing.md) · [26 Time zones](26-time-zones.md)
