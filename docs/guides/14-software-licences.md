# 14. Software licences

Record the software your organisation pays for, give its seats to people or devices, keep the licence key safe and be
told before a licence runs out (and before a device's warranty ends). Written for **version 0.5.1** (unreleased); no
screenshots yet.

**Who can do what**

| Role          | See licences and seats | Add, edit, give and free seats | Show a licence key |
| ------------- | ---------------------- | ------------------------------ | ------------------ |
| Administrator | yes                    | yes                            | yes                |
| Asset manager | yes                    | yes                            | yes                |
| Technician    | yes                    | no                             | no                 |
| Auditor       | yes                    | no                             | no                 |
| Viewer        | yes                    | no                             | no                 |

Licences belong to the whole organisation. Somebody whose role is limited to one site (guide 6) sees every licence,
but only the seats held by the people and devices of that site, and cannot add, edit, give seats or show a key (even an
Administrator limited to a site).

## The demo licences

The demo organisations Acme and Globex (getting started, section 3) come with 13 licences, so every screen and filter
has something to show; their dates are counted from the day the demo data was created:

| Licence                             | Shows                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------- |
| Adobe Creative Cloud All Apps       | **Expiring soon**: ends in 20 days (the 30-day alert); 4 of 10 seats used, one freed seat in **History** |
| Zoom Workplace Pro                  | **Expired** 10 days ago; 5 of 15 seats still given out                    |
| AutoCAD LT                          | Full: 3 of 3 seats used, one freed seat in **History**                    |
| Visual Studio Professional 2022     | **Over-assigned**: renewed with 4 seats while 6 are in use                |
| Windows 11 Pro (volume licence), Microsoft Office LTSC Standard 2021 | Perpetual (no expiry date), seats held by devices (40 and 15 computers) |
| ESET PROTECT Entry                  | 90 of 120 seats on computers; ends in 60 days                             |
| Slack Business+                     | Ends in 45 days (the 60-day alert)                                        |
| Canva for Education                 | Costs nothing; no expiry                                                  |
| Microsoft 365 Business Standard, Google Workspace for Education Plus, Minecraft Education, JetBrains All Products Pack | Subscriptions with seats for staff or students |

Seven of them have a key (fake, starting with `DEMO-`), stored encrypted like any other: **Show key** reveals it. Two
loaner Chromebooks get a warranty ending in 12 and 25 days, so the warranty alert has something too. The scheduler raises the alerts once a day
(Adobe Creative Cloud the 30-day one, Slack Business+ and ESET PROTECT Entry the 60-day one); on a new stack the first
run is when it starts, but on the day a stack is upgraded the day's run may already have happened before the demo
licences arrived, so they alert the next day. To raise them at once: `docker compose run --rm --entrypoint node
scheduler dist/cli/main.js alerts:expiry --slug acme`. A stack created before the licences existed gets the demo licences on its next `docker compose up -d --build`.
The demo data adds a demo licence only when the organisation has no licence of that name (archived ones count) and
never changes one that is there, so your edits stay.

## Before you start

- Optional: a licence category (**Settings > Categories**, kind **Licence**), a publisher (**Manufacturers**) and the
  vendor you bought from (**Vendors**). You can add a licence without any of them, and a missing publisher can be added
  from the licence form itself (step 2 below).
- The people and devices that will get seats are already in the tracker (guides 1 and 7).

## Steps

### Add a licence

1. Open **Licences** in the menu and choose **New licence**.
2. Fill in **Product** (for example "Adobe Creative Cloud") and **Seats** (how many people or devices may use it).
   Add the **Publisher**, **Vendor**, **Order number**, **Purchase date**, **Purchase cost** and **Expiry date** if you
   have them. Leave **Expiry date** empty for a licence that does not end. A publisher that is not in the list yet:
   press **New publisher** next to **Publisher**, type the name and choose **Create publisher**. It is chosen for the
   licence at once and kept in **Settings > Manufacturers** (a publisher is a manufacturer). The button is there for
   people who may change the catalogue (Administrator and Asset manager).
3. Paste the key into **Licence key** if there is one. It is stored encrypted and is never shown in a list.
4. Choose **Create licence**.

### Give seats

1. Open the licence. The top says how many seats are used, for example "3 of 25 seats used".
2. Choose **Assign seat**, pick a **Person** or a **Device**, add a note if you like, and choose **Assign seat**.
3. A person or a device gets at most one seat of a licence. When every seat is in use the tracker says
   "All 25 seats of Adobe Creative Cloud are in use..." and gives no seat: free one first, or raise **Seats**.
4. To take a seat back choose **Free seat**; to hand it to somebody else in one step choose **Give to someone else**.
   Both stay in the **History** tab.
5. A device's page and a person's page show the licences they hold in a **Licences** card.

### Show the key

1. Open the licence and choose **Show key** (Administrators and Asset managers only).
2. The key appears with a copy button. Every time somebody shows a key the audit log records who did it and when; the
   key itself is never written to the log.

### Find the licences that need attention

On **Licences** use the filters: **Expiring** (within 30, 60 or 90 days), **Expired only**, **Over-assigned only**
(more seats in use than the licence has, after you lowered **Seats** at a renewal) and **With free seats**.

### Expiry and warranty alerts

1. **Settings > Organisation > Expiry alerts** holds the lead times: licences 60, 30 and 7 days before they end,
   warranties 30 days before, until you change them (up to 5 numbers each; empty = no alerts).
2. Once a day, at about 08:00 in your organisation's time zone (**Settings > Organisation**, guide
   [12](12-set-up-your-organisation.md)), the tracker tells the people who manage licences (and, for warranties, those
   who edit assets) when a date comes within a lead time: in the bell and in the daily email digest. Each lead time
   alerts once per date; a new expiry date (a renewal) starts them again. A licence counts as **Expired** from the day
   after its end date in that time zone.

### Import licences and seats from a spreadsheet

1. **Imports > New import**, choose **Licences** (download the template if you want one) and upload your file: one row
   per licence with at least the product and the seats; a key column is imported encrypted and shows as `[hidden]`
   everywhere in the import, for everyone, you included: **Match columns** (Examples, First rows of your file), the
   dry run, the results and the error file. A column whose header names a key ("Product Key", "Serial", "Activation
   key", ...) is hidden even before you match it.
2. Then a second import of type **Licence seats**: one row per seat with the licence (its product name) and either the
   person (email or employee number) or the device (asset tag or serial number).
3. As always, the dry run shows what will happen first. Rows beyond the free seats of a licence are reported as errors.

### On the phone

The phone app (guide 10) shows licences where you already are with a device or a person; it has no licence list and
never shows a key.

1. **Scan a device** (or open it from **Assets**). When it holds licence seats, its card has a **Licences** section:
   each licence with its publisher, **Expired** or **Expiring soon** when that applies, and since when the device has
   it. A device without licences shows nothing (Asset managers see "No licences" and **Add licence**).
2. **A person's licences**: on a card of a device checked out to somebody, choose **Licences of <name>**; on the loan
   desk, **Licences** next to the borrower. The person view lists the seats they hold the same way.
3. **Add licence** (Administrators and Asset managers): a sheet slides up with the licences, each with "40 of 60 seats
   used"; a full or over-assigned licence, or one the device or person already has, cannot be chosen and says why.
   Type to search, choose a licence, then **Give a seat to <tag or name>**. The section says **Seat given**, with
   **Undo** for 10 seconds, and the seat is on the web at once.
4. **Free seat** under a licence asks first; choose **Free seat** again to confirm (**Keep** to stop). **Undo** for 10
   seconds gives it back.
5. **No connection**: the seat is saved on the phone ("Saved on this phone") and sent when the connection is back, once,
   like every other action of the app (the queue on Home and on the card shows it). If the server refuses it (for
   example the last seat went to somebody else meanwhile) the phone says so in the server's words and nothing is
   queued.

## If something goes wrong

- **"All N seats ... are in use"** (or "The only seat ... is in use"): free a seat or edit the licence and raise
  **Seats**.
- **"Over-assigned"**: the licence has fewer seats than are in use; free seats until the badge goes.
- **No Show key button**: your role cannot see keys; ask an Administrator or an Asset manager.
- **Archive refused**: seats are still in use; free them first (the history stays).
- **The uploaded import file keeps the key** until the import is removed after 30 days (like every import file;
  a failed import can be analysed again from it); only people who may show keys can download it again. Delete the file from your own computer after the
  import.

## Related

- [1. Import your spreadsheet](01-import-your-spreadsheet.md)
- [6. Limit a user to a site](06-limit-a-user-to-a-site.md)
- [13. Export all your data](13-export-all-your-data.md): licences and seats are in the export, the keys are not.
