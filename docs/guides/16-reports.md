# Reports, the dashboard and book value

Version 0.5.3 (M5-RPT-01..04, decision ED-72). Who can do this: **Administrators**, **Asset managers** and
**Auditors** run and export reports; everyone sees the dashboard.

## Run a report

1. Open **Reports** in the menu (you do not see it without the right to run reports).
2. Choose a report in **Report**:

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
and never a formula. Every export and download is recorded in the audit log.

## The dashboard

Under the tiles, **At a glance** shows:

- **Assets by status, category and place** (click a bar to open the asset list filtered that way);
- **Expiring in the next 30 days**: warranties and licences;
- **Overdue returns**: check-outs and loans past their due date, the longest overdue first;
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
- Reports on the phone.
