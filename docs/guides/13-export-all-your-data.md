# Export all your data

You can download everything your organisation keeps in the Asset Tracker as one zip file: to keep your own copy, to
move to another system, or to answer a request from somebody who wants to see the personal data you hold about them.
The file has a spreadsheet (CSV) for every kind of record, the same data as one JSON file, ready-made files for the
**Import** wizard, and the original files and pictures.

**Who can do this:** Administrators of the whole organisation. Other roles, and an Administrator limited to one site,
do not see **Data export**.
**How long it takes:** one click; the file is usually ready in seconds (a few minutes for a very large organisation
with many pictures). You can leave the page while it is made.

This guide describes version **0.4.0**. It has no screenshots yet; the words in **bold** are the labels on the screen.

## Before you start

- The file holds **everything**, including people's names, emails and the audit log. Keep it somewhere safe and delete
  it when you no longer need it. Every request and every download is recorded in the audit log under your name.
- Times in the export are in **UTC** (they end in `Z`), whatever your organisation's time zone: the usual form for a
  backup or a move to another system. List exports (CSV, Excel) use your organisation's time zone instead (guide
  [26](26-time-zones.md)).
- Dates and numbers in the export are always in the **machine format** (`2026-12-15`, `1234.50`), whatever your
  organisation's date and number format: the full export is made to be read back by software. A list exported as CSV
  can use your format instead (guide [28](28-language-and-regional-format.md)).
- One export at a time per organisation. The file is kept for **7 days**, then deleted; you can always make a new one.

## Steps

### 1. Start the export

Open **Settings**, then **Data export** in the list on the left. **What is in the file** explains the parts of the
archive; **Never in the file** lists what is left out. Choose **Export all data**.

"Export started. We will notify you when the file is ready." appears, and **Current export** shows **Waiting to
start**, then **Making the file** with a progress bar and what is being written ("Writing data/assets.csv").

### 2. Wait for the notification

When the file is ready you get a notification in the app (the bell) and an email, both called "Your data export is
ready". On the page, "Your data export is ready" appears with the file name and its size.

### 3. Download

In **History**, the export reads **Ready**. Choose **Download**. Your browser saves a file named like
`data-export-2026-12-04.zip`. The download link itself works for two minutes only; choose **Download** again whenever
you need it, until **Available until**.

### 4. Look inside

Unzip the file. Start with `README.md`: it lists every file with its number of rows.

| Part                  | What it is                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| `README.md`           | What every file is, how to import the data again, what is not included                                  |
| `manifest.json`       | Versions, when the file was made, how many rows each file has                                           |
| `data/`               | One spreadsheet per kind of record: assets (with custom fields), categories, models, locations, people, users, check-outs and loans, repairs, stock, stocktakes, the audit log of the last 365 days, settings and more |
| `data.json`           | The same records in one JSON file, for a developer or another system                                    |
| `import/`             | Locations, departments, people and assets laid out for the **Import** wizard                            |
| `files/`              | The original files and pictures; `data/attachments.csv` says which record each one belongs to           |

The spreadsheets open in Excel, Numbers or Google Sheets. Records refer to each other by their `id` (for example
`category_id` in `assets.csv` is an `id` in `categories.csv`). A cell that starts with `=`, `+`, `-` or `@` begins with
an apostrophe, so a spreadsheet never runs it as a formula.

### 5. (Optional) Bring the data into a new organisation

In the new organisation, first create your custom fields (Settings > Custom fields, as listed in
`data/custom_fields.csv`), then use **Import** (guide [1](01-import-your-spreadsheet.md)) with the files of `import/`
in this order: `locations.csv`, `departments.csv`, `people.csv`, `assets.csv`. The columns are matched for you.
Categories, manufacturers, models and vendors are created by name; an asset that was checked out is checked out again
to the same person. History, loans, repairs, stock and stocktakes are in the file but are not imported by the wizard.

## Answering a request for personal data

Under India's data-protection law (the DPDP Act) and similar laws, a person can ask what personal data you hold about
them. Your organisation decides about such a request; we help. Make an export, then take that person's rows from
`data/people.csv`, `data/users.csv` (if they sign in), `data/assignments.csv` (what they held, by `person_id`) and
`data/audit_log.csv` (what they did, by `actor_user_id`), and send them only those rows. Do not send the whole file.

## If your organisation was cancelled

When an organisation is cancelled (you asked us to close it, or the contract ended), nobody can sign in any more: the
web and the phone show **"This workspace is not active. Contact your administrator."** with only **Sign out**, and API
keys are refused. So **Settings > Data export** is out of reach. Your data is kept until the deletion day in the email the Administrators
received (normally 30 days after the cancellation; a second email comes 7 days before it). Until then:

- **To get your data**, an Administrator writes to support from their own login address before the deletion day. We
  make the same archive this page describes and send a download link that expires.
- **To keep the organisation**, ask us to undo the cancellation before the deletion day: everything comes back as it
  was.
- On the deletion day every record, file and login of the organisation is deleted for good. It cannot be undone.

## What is never in the file

Passwords, two-step verification secrets, recovery codes, sign-in sessions, API keys and invitations that were not
accepted yet. Files still waiting for the virus scan or blocked by it, and deleted files, are not included (their
details are in `data/attachments.csv`).

## If something goes wrong

- **"An export is already being made. Wait for it to finish."** Another administrator (or you, in another tab) started
  one. Wait for it; it appears in **History**.
- **The export failed.** The notification and the history give the reason. Try again; if it fails again, tell us.
  An archive larger than 4 GB cannot be made yet: ask us for an export in parts.
- **Download says the export was deleted.** Files are kept for 7 days. Make a new export.
- **You do not see Data export.** Only Administrators of the whole organisation can export. Ask one of them.

## Related guides

- [1 Import your spreadsheet](01-import-your-spreadsheet.md)
- [12 Set up your organisation](12-set-up-your-organisation.md)
