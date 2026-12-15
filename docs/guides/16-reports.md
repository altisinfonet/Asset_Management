# Reports, the dashboard and book value

Version 0.5.3 (M5-RPT-01..04, decision ED-72). Who can do this: **Administrators**, **Asset managers** and
**Auditors** run and export reports; everyone sees the dashboard.

## Overview

**Reports** in the menu opens the overview (since 2026-12-08). You do not see it without the right to run reports
(Technicians and Viewers have none, founder decision 2026-12-08).

1. **Period** at the top: **Last 7 days**, **Last 30 days** (the default), **Last 90 days**, **Last 12 months** or
   **Custom** (a start and an end, at most two years, not after today; **Show**). The address keeps the period, so a
   bookmark or a reload opens the same one. Under it: the dates and the period they are compared with (the same
   number of days just before). Days, weeks and months are those of your organisation's time zone (**Settings**,
   **Organisation**), and the page says which zone it is: an event just after midnight there counts on the new day.
2. **Summary**: six cards, each with its number, the change and the number it is compared with. Click a card to open
   the matching report already filtered (or the list when no report covers it):

   | Card                             | Counts                                                                            | Opens                                       |
   | -------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------- |
   | **Overdue returns**              | assets checked out past their due date                                            | **Assets by assignee**, overdue only        |
   | **Licences with no free seats**  | licences with seats whose seats are all in use                                   | the licence list                            |
   | **Licences expiring in 30 days** | licences ending within 30 days                                                    | **Licence expiry**, 30 days                 |
   | **Warranties ending in 30 days** | asset warranties ending within 30 days                                            | **Warranty expiry**, 30 days                |
   | **Open repairs**                 | repairs and maintenance open or in progress                                       | the repairs list                            |
   | **Missing in stocktakes**        | assets marked missing in the stocktakes completed in the period                  | **Stocktake differences**, missing items    |

   The first five count **at the end of the period** (now, when the period ends today) and are compared with **its
   first day**; **Missing in stocktakes** counts **within** the period and is compared with the period before. When
   there was nothing to compare with, the card says "none ..." instead of a percentage. A card about the past still
   opens today's report.
3. **Activity**: a chart each for **Assets** (check-outs, check-ins, new assets, repairs logged), **People** (added,
   archived), **Stock** (accessories and consumables handed out, consumable units received) and **Licences** (seats
   given, seats freed). Up to 31 days a point is a day, up to about six months a week (Monday first), beyond that a
   month. The previous period is the faint dashed line. Point at a chart (or focus it with Tab and use the arrow keys)
   to read every number of that day. **Show the numbers** opens them as a table; **Download CSV** saves them.
4. **All reports**: every report you may run as a card, in five groups (Assets, Custody and loans, Licences, Money,
   Stocktake). A card opens the report.

You only see the cards and lines you may read (for example no licence card without the right to read licences), and
a site-limited user's numbers cover their sites only; licences are organisation-wide, so the licence cards count them
all (the seat lines count the seats of people and assets in your sites).

## Run a report

1. Open **Reports** in the menu and click a report under **All reports** (the report pages are at `/reports/run`; an
   older link `/reports?report=...` still opens the report).
2. Choose another report in **Report**:

   | Report                    | What it lists                                                                                     |
   | ------------------------- | ------------------------------------------------------------------------------------------------- |
   | **Inventory**             | Every asset with category, model, status, place, holder, purchase and warranty                    |
   | **Assets by location**    | How many assets each place holds, by status, with the ones checked out and overdue               |
   | **Assets by assignee**    | Every asset checked out, by who or what holds it, with the due date                               |
   | **Asset age**             | How old each asset is from its purchase date, in bands, with the model's end of life              |
   | **Warranty expiry**       | Warranties that end in the next 90 days (or the days you choose); ended ones on request           |
   | **Licence expiry**        | Licences that end in the next 90 days with their seats in use                                     |
   | **Check-out history**     | Every check-out (loans included): to whom, when, when it came back, late or not                   |
   | **Stocktake differences** | What stocktakes did not find where expected: missing, not yet counted, unexpected, elsewhere      |
   | **Cost summary**          | Purchase and repair costs by category, place, department, model, vendor or status, per currency   |
   | **Loaners and overdue**   | Loaner devices out now and every check-out past its due date                                      |
   | **Depreciation**          | Today's book value of every asset with a cost, a purchase date and a depreciation period          |

3. Narrow it with the **Filters** above the table (they differ per report). **Clear filters** starts again.
4. **Columns** shows or hides columns; **Default columns** puts them back.
5. Click a column heading to sort by it (again for the other direction). Empty values always come last.
6. **Previous** / **Next** move through the pages. The address keeps the report, filters, sort and columns: bookmark
   it or send it to a colleague.

### Money and currencies

Every amount is shown in its own currency. The **Totals** under the table cover every page, one line per currency:
amounts in different currencies are never added together ("each currency counted separately"). The **Cost summary**
has one row per group and currency; assets without a cost are a row of their own with no currency.

### Site-limited users

Someone whose role is limited to a site sees only that site's assets in every report and widget, and exports only
those rows. Licences are organisation-wide, so the licence expiry report shows them all.

## Export a report

**Export CSV** or **Export XLSX** exports every row of the report for the current filters, with the columns shown.
The file is made in the background: wait in the dialog or close it; the bell tells you when it is ready, and the
download link lasts a short time (the file itself 24 hours). In the file a money column is a plain number in its
currency, always next to a **Currency** column. XLSX has real numbers and dates, a bold header that stays in view,
and never a formula. A CSV is written in **Your format** (the organisation's date and number format: `15.12.2026`,
`1234,50`, with `;` between the columns where the decimal sign is a comma) or, if you choose it under **Dates and
numbers**, in the **Machine format (ISO)** (`2026-12-15`, `1234.50`); see guide
[27](27-language-and-regional-format.md). Every export and download is recorded in the audit log.

## The dashboard

**Needs attention** lists the **Overdue check-outs**: each asset past its due date with who holds it (a loan or a
check-out), the due date and how many days late, the longest overdue first, with **Open the report** for people who
may run reports. (Since 2026-12-08 this is the only overdue list on the dashboard.)

Under it, **At a glance** shows:

- **Assets by status, category and place** (click a bar to open the asset list filtered that way);
- **Expiring in the next 30 days**: warranties and licences;
- **Recent activity**: the last changes to assets in the last 30 days;
- **Low stock**: consumables and accessories at or below their minimum, and models below their minimum in stock.

Each part loads on its own as you scroll to it. **Open the report** links appear for people who may run reports.

## Depreciation and book value

The book value falls in a straight line from the purchase cost on the purchase date to the residual value at the
end of the period, month by month.

1. Set a default on the model: **Settings > Models**, edit a model, **Depreciation (months)** (for example `36`) and
   **Residual value (%)** (for example `10`).
2. Or on one asset: edit it and fill **Depreciation period (months)** and **Residual value** (in the asset's
   currency, not more than its cost). An asset's own values come before its model's.
3. The asset's page shows **Book value**: today's value, the cost, the residual value, what has been depreciated so
   far and when it is fully depreciated. It needs a purchase cost and a purchase date.
4. The **Depreciation** report lists every asset that depreciates, with totals per currency.

Formula: book value = cost - round((cost - residual) x whole months since purchase / months); once the months are
over (or with a period of 0) it is the residual value.

## Not yet

- Your own reports and dashboards (v2); other depreciation methods (v2).
- Reports on the phone (the overview too).
