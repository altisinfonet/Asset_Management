# The History tab reads like a timeline (approved 2026-12-23)

The founder: the asset page's History tab looks rough next to the new Overview (screenshot of CHR-00004, 23 Dec).

## What is wrong today

- Each event repeats itself: a title ("Label printed") and a line under it saying the same ("Label printed
  (letter-30up-qr)"); "Created" over "Asset CHR-00004 created".
- An internal code shows: the label template's key (`letter-30up-qr`) instead of its name.
- The order is by when the event was recorded, while the date shown is when it happened, so a back-dated loan (3 Dec)
  appears below "Created" (8 Dec).
- A narrow column (about 780 px) with empty space beside it; the dates in a monospace font unlike the rest.
- At about 1400 px wide the page header's buttons and the top bar's search run off the right edge ("Print lab…").

## The design

```
Today
  🖨  Labels printed · Letter, 30 per sheet, QR         Acme Owner · 12:15
11 Dec 2026
  🖨  Labels printed · Letter, 30 per sheet, QR         Acme Owner · 16:54
8 Dec 2026
  ＋  Added to Axemtra                                   System · 16:28
3 Dec 2026
  ↪  Lent to Julie Dahl · due back 10 Dec               System · 15:30
```

- Events grouped under a day heading (Today, Yesterday, then the date in the user's regional format).
- One line per event: the icon, one sentence that says what happened with its details after a "·", no repeated words.
  Who did it and the time on the right in the normal font (on a phone they wrap under the sentence).
- Sorted by when it happened (newest first), the recorded order only as a tie-break. If the API already returns both
  times, sort on the happened-at time; if it can only sort by recorded time, fix the order in the API query (no schema
  change) — the builder decides with a test.
- Label templates by their display name (the template catalogue already has names).
- Uses the page's width like the Overview (no narrow column); the **Show** filter stays.
- The same list component serves the person, licence and stock item pages' history tabs, so they change together.
- Fix the header overflow: the page header's buttons wrap or fold into More before they run off the edge; the top bar's
  search shrinks.
- Seven languages, RTL, light and dark; axe clean. No new data.

Docs: VERSION and the customer changelog (unreleased, in 0.8.13); guide sentences or screenshots that show History are
noted as stale until the next `shoot.mjs` run.
