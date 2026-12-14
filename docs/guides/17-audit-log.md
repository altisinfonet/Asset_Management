# The audit log

Version 0.5.4 (M5-AUD-01/02, decision ED-73). Who can do this: **Administrators**, **Asset managers** and
**Auditors** read and export the audit log. Only an **Administrator** for the whole organisation changes how long
entries are kept. Technicians, Viewers and anybody limited to some sites do not see it.

The audit log records every change in your organisation: who did it, when, what changed and from where (the IP
address and the browser or app). Nobody can change or delete an entry, not even an Administrator.

## Open it

**Settings** > **Audit log**. The newest entries are at the top, 25 per page; **Next** and **Previous** move between
pages.

Each row shows:

| Column         | What it says                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------- |
| **When and who** | the date and time of the change, and under it who did it: the person, **System** for automatic work, **API key** or **Integration**, or **Deleted user** when the login is gone |
| **Action**     | what happened in plain words (for example "Asset checked out"), with the exact name under it      |
| **Record**     | the kind of record and its name as it is now (for example "Asset: AT-00001 - Chromebook 3100"); an archived record keeps its name |
| **From where** | the IP address (on wide screens; always in the details)                                           |

On a phone each entry is a card instead: the action and the record, then who and when. Tap it for the details.

## Find something

Use the filters above the table. You can combine them:

- **Who**: one user.
- **Kind of actor**: people, API keys, integrations or the system.
- **Kind of record**: assets, people, licences and so on (only the kinds your log holds are listed).
- **Action**: one action (only the actions your log holds are listed).
- **From** and **To**: a date range. **To** includes that whole day.

**Clear filters** removes them all. The address in the browser keeps the filters, so you can bookmark a search or send
the link to a colleague who can also read the audit log.

## See the details of one change

Click a row. A panel opens with:

- when, who, the record, the IP address, the request ID and the browser or app;
- **Changes**: a table with each field, its value **Before** and **After**. A field that holds a secret (a password,
  a licence key, a token and similar) always shows **Hidden**, never the value;
- **Details**: extra facts recorded with the change (for example how many entries a clean-up removed);
- a link to the record, while it still exists. Records that no longer exist say **No longer exists**;
- **Show all changes to this record**: filters the log to that one record. Remove it with the cross on its chip.

## Export

**Export CSV** or **Export XLSX** exports the entries that match the current filters (at most 100,000). The file is
made in the background; a notification tells you when it is ready to download, and it is kept for 24 hours. Secrets
stay hidden in the file too. Exporting and downloading are themselves recorded in the audit log.

## How long entries are kept

The panel **How long entries are kept** at the top says how long your organisation keeps its entries and the date of
the oldest one you can still see.

By default entries are kept as long as the service keeps them: **36 months (the longest)**. An Administrator can choose a
shorter time under **Keep entries for** (1, 3, 6, 12 or 24 months) and **Save**. Shortening asks you to confirm,
because **older entries are removed for good** at the next daily clean-up (once a night). Removal works in whole
months: with 12 months, on any day of December 2026 the entries before 1 December 2025 are removed.

Each clean-up that removes something adds an entry **Audit log purged** (by **System**) that says how many entries were
removed and up to which date. Changing the setting is recorded too. Other organisations are never affected by your
setting.

## Good to know

- Times are shown in your time zone: your own if you chose one under **Account**, **Security**, otherwise the
  organisation's; the CSV and Excel exports use the organisation's time zone (guide [26](26-time-zones.md)).
- The names in **Who** and **Record** are the names as they are now. What a record was called at the time of the change
  is in **Changes**.
- The phone app has no audit log screen.
- Plans with different retention periods come with billing (later in 2027); until then every organisation can keep up
  to 36 months.
