# Run a stocktake

A stocktake counts what is really in a place and compares it with what the register says should be there. You start it
on the phone or in the web app, walk the room scanning labels with the phone, and finish it when you are done: the
assets nobody found can be marked lost, and assets found in the wrong room can be moved to where they were found. The
example is Room 101 at the end of a term.

**Who can do this:** Administrators, Asset managers, Technicians and Auditors. Viewers cannot, and do not see
stocktakes at all. Marking assets lost or moving them when you finish needs a role that can edit assets, so an Auditor
finishes with **Ignore** only (see [What each role sees](#what-each-role-sees)).
**How long it takes:** a minute to start; then about as long as it takes to walk the room and scan every label.

This guide describes version **0.3.5**. It has no screenshots yet; the words in **bold** are the labels on the screen.

## Before you start

- Dates on the stocktake (when it started and finished, overdue loans found during the count) follow your
  organisation's time zone (**Settings**, **Organisation**; guide [26](26-time-zones.md)).
- **The app on your phone.** Set it up with [guide 10](10-mobile-app-testing.md) and sign in. You can also count without
  a phone: the web app has a scan field that works with a USB barcode scanner, by typing tags, or with the computer's
  camera (**Scan with camera**, step 5).
- **Labels on the assets.** A stocktake recognises the label's QR code or barcode, the asset tag, or the exact serial
  number. Assets without a label can be ticked by hand (step 5).
- **Know what "expected" means.** When a stocktake starts, it writes down which assets should be there: that list is
  the **expected** list, and it does not change while you count (an asset moved in the register afterwards is still
  expected). These are **left out** of the list, because they are not on the shelf:
  - retired (archived) assets and assets already marked lost;
  - assets checked out to a person, or to another asset (a charger checked out to a laptop).

  An asset checked out to a **place** (a classroom) is expected there. An asset checked out to a person that turns
  up in the room anyway is not lost: it shows as **Checked out, found here** (step 3).
- **Several people can count the same stocktake** at once, each with a phone. A label scanned twice, by the same person
  or by two people, is counted once.

## Steps

### 1. Start the stocktake

**On the phone:** on Home tap **Stocktake** ("Audit a room by scanning"), then **+ New**.

1. **What to count**: **A place** or **A saved filter**.
2. For a place: search and choose it (a site, a building, a room). **Rooms and shelves below it**: **Include them**
   counts everything inside the place too (a whole building with its rooms); **This place only** counts just that place.
3. For a saved filter: choose one of the asset list's saved filters (your own or a shared one), for example "All
   Chromebooks". The assets that match it now are the expected list.
4. **Name (optional)**: left empty, it becomes the place or filter and today's date, for example "Room 101 2026-12-02".
5. Tap **Start**. The counting screen opens.

**In the web app:** open **Stocktakes** in the sidebar and press **New stocktake**. Choose a **Place** (with **Include
everything inside it** ticked or not), a **Saved filter**, a **Category**, or a combination (for example the Laptops of
the Library), an optional **Name** and **Note**, and press **Start stocktake**. The message says how many assets are
expected: "Stocktake started: 34 assets expected."

A stocktake can hold up to 10,000 expected assets. For more, count one building or one category at a time.

### 2. Scan on the phone

The counting screen shows the progress ("34 of 55 found" and a percentage), four counters (**Expected**: not counted
yet, **Found**, **Missing**, **Unexp.**: unexpected and unknown), the camera strip, and below it the list of what is not
counted yet. Tap a counter to see its list.

Point the camera at one label after another. The camera keeps reading; you do not need to tap anything. After each
label the phone vibrates and the **Last:** line says what happened:

| The **Last:** line says | What it means                                                                                                   | The vibration |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | ------------- |
| **Found**               | An expected asset. It leaves the not-counted list and the count goes up                                         | success       |
| **Already counted**     | This asset was counted before (by you or someone else). Nothing changes                                         | warning       |
| **Unexpected**          | An asset of your organisation that is registered somewhere else ("… is registered in Room 102"). See step 3     | warning       |
| **…: checked out to Julie Dahl, found here** | An asset that is checked out to someone, found here. See step 3                          | warning       |
| **Unknown**             | No asset you can see has this code: a label of another organisation, a product barcode, or an asset outside your locations | error  |
| **Saved**               | No connection: the scan is kept on the phone and counted when the connection is back (step 7)                   | warning       |

Tap the **Last:** line to open that asset's card. The phone does not beep; it only vibrates.

### 3. Decide about an unexpected asset

An unexpected asset opens a sheet, **Unexpected**, with:

- **Move to Room 101**: when you finish, the asset is moved in the register to the place being counted. Shown only to
  roles that can edit assets, and only for a stocktake of a place.
- **Ignore**: the asset stays registered where it is.
- **Flag for review**: you are not sure; someone should decide on the web. The flag is sent to the server (through the
  same queue as the scans) and shows on the web as **Flagged**; choosing something else for the asset later clears it.
  Submitting from the phone leaves a flagged asset where it is registered (the phone warns you before you submit).
- **Open the asset**: its card.
- **Decide later**: close the sheet. You can choose later from the **Unexp.** list.

An asset that is **registered in this place already** (on a shelf of Room 101 while you count Room 101, but not on the
expected list, for example because it was added after the start) says "… is registered in Room 101 / Shelf A, inside
this place." and offers **Ignore** and **Flag for review** only: it is never moved to where it already is.

**An asset checked out to someone** (for example a laptop lent to a teacher who left it in the room) opens the sheet
**Checked out**: "MOB00019 is checked out to Julie Dahl, but it was found here.", with the due date or an **Overdue**
badge, and:

- **Check in here**: when you finish, the asset is checked in, at the place being counted, as at the end of a loan: the
  check-out is closed and the History says "Checked in" with the stocktake's name. Needs a role that may check assets
  in (not an Auditor: the button is off and says why), and a stocktake of a place.
- **Ignore**: it stays checked out (the person is using it in the room).
- **Flag for review**, **Open the asset**, **Decide later**: as above.

There is no **Move** for such an asset. Your choices (except the flag, which is on the server) are kept on this phone
until you finish.

### 4. Assets you cannot scan

In **Expected, not yet scanned**, each row has **Found** and **Missing**: use them for an asset with a damaged label, or
one you know is gone. Under **Missing**, **Found** and **Not counted** take a mark back. A label scanned later still
counts: a missing asset that is scanned becomes found.

### 5. Follow along on the web

In the web app, **Stocktakes** lists the stocktakes **In progress**, **Completed** and **Cancelled**, with a progress
bar and the counts. Open one: the counts refresh every few seconds while the page is open.

- **Scan or type tag to confirm**: type a tag and press Enter, or scan with a USB scanner anywhere on the page. The last
  result is shown ("Found AT-00123 Dell Latitude", "Not expected here: …", "Unknown code: …").
- **Scan with camera** (0.3.7) counts with the computer's or tablet's camera: hold up one label after another; each
  answer shows in the camera window, a label left in view is counted once, and **Close** ends it. The camera needs the
  web app on `https://` or `http://localhost`; on a phone, the app is the better tool. Open **Scan timings** in the
  camera window to see how fast it reads (kept in the browser only).
- The tabs **Expected**, **Not counted**, **Found**, **Missing**, **Unexpected**, **Checked out, found here**,
  **Unknown**, **Misplaced**, **Flagged** and **Needs attention** filter the items (a checked-out or flagged item needs
  attention). A checked-out row says "Checked out to Julie Dahl, due Dec 10, 2026" or shows **Overdue**; the search finds a tag, name, serial or code. **Misplaced** lists assets found,
  but in a place that is neither where they are registered nor inside it (a stocktake of a whole building found a
  laptop of Room 101 in Room 102).
- **Found**, **Missing** and **Undo** on each row work as on the phone. Click a tag to open that asset's history.
- **Flag** / **Unflag** on each row (while the stocktake is open): the same flag as the phone's **Flag for review**;
  a flag set on a phone shows here as **Flagged**.
- **When finishing**: choose per item what finishing should do with it (**Default**, **Mark lost**, **Move here**,
  **Check in here** for a checked-out asset, **Ignore**; **Move here** only for an asset registered elsewhere), or
  select several rows and choose for all of them under **For the selected items**. These choices stay
  in this browser tab until you finish.

### 6. Finish

**On the phone:** tap **Finish…**. **Before you submit** shows **Found**, **Missing**, **Not counted yet**,
**Unexpected**, **Unknown codes** and **Found at another place**, and what you chose for the unexpected assets ("1 to
move here, 2 ignored").

1. **The 3 missing assets**: **Leave as they are**, or **Mark the 3 missing as lost**. Everything not counted counts as
   missing. Shown only to roles that can edit assets.
2. **Note (optional)**.
3. **Submit**. **Submitted** says what was applied; anything that could not be done is listed under **Not applied**.

Or **Keep open** to come back later (or let someone finish on the web), or **Cancel the stocktake** (asked twice).

**On the web:** press **Finish stocktake...**. The window shows the variance and two defaults:

- **Missing and not counted assets**: **Leave them as they are** or **Mark them lost**.
- **Assets found here that belong elsewhere**: **Leave them where they are registered** or **Move them here**.
  Checked-out assets found here are left as they are unless you chose **Check in here** for them.

Below, **Your choices per item** lists the choices you made in the table; they win over the defaults. The window says
what will happen ("Completing will mark 3 lost, move 1, check in 1 and ignore 2"). Add a **Note** and press **Complete stocktake**.

What finishing does:

- An asset **marked lost** gets the lost status, and if it was checked out the check-out is closed.
- An asset **moved** is registered at the place where it was counted. An asset that was marked lost before and is now
  found is marked found there.
- An asset **checked in here** is checked in at the place where it was counted (no condition is recorded).
- **Ignore** changes nothing.
- Every change is written to the asset's **History** with the stocktake's name.
- If one change cannot be made (someone changed that asset meanwhile), it is reported (**failed**, with the reason) and
  the other changes still happen. Fix that asset by hand.

A completed stocktake shows, on each item, what was done and whether it was **done** or **failed**.

**Cancel stocktake** (web, with an optional reason) or **Cancel the stocktake** (phone) ends it without changing any
asset. Its counts stay readable.

### 7. Export the variance

On a stocktake's page press **Export variance (CSV)** (roles that may export). The file lists the items with their
result, where each asset is registered and where it was counted, and what finishing did. It is prepared in the
background; the download link appears when it is ready, as for the other exports. Under **Dates and numbers** choose
**Your format** (your organisation's date and number format, for example `15.12.2026 14:30`) or **Machine format
(ISO)** (`2026-12-15T14:30:00.000+05:30`), best for other software (guide [27](27-language-and-regional-format.md)).

## What each role sees

| Role                       | Stocktakes                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Administrator              | Everything                                                                                                         |
| Asset manager, Technician  | Start, scan, mark, flag, finish with mark lost, move and check in here, cancel                                     |
| Auditor                    | Start, scan, mark, flag, cancel; finishes with **Ignore** only. **Mark lost** and **Move here** are off ("needs asset editing"), **Check in here** too ("needs check-in permission"), and a banner says so |
| Viewer                     | Nothing: no **Stocktake** on the phone's Home, no **Stocktakes** in the web app                                    |
| Limited to a site          | Only stocktakes of places inside the site; must choose a place to start one (a saved filter or a category alone is not allowed). Assets outside the site are not in the lists and scan as **Unknown**. See [guide 6](06-limit-a-user-to-a-site.md) |

Two people limited to different sites can look at the same stocktake and see different counts: each sees only the
assets of their own site.

## If something goes wrong

| What you see                                                                 | What to do                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stocktake** is missing on the phone's Home, or **Stocktakes** in the web   | Your role is Viewer. Ask an administrator for the Technician, Asset manager or Auditor role.                                                                       |
| A label you know is ours reads **Unknown**                                   | The asset is outside your locations (a site-limited role), retired, or the label was printed for another organisation. Look the tag up in **Assets**.            |
| **Too many unknown codes** ("Wait a minute before scanning more codes that match no asset") | More than 60 codes that match no asset within 15 minutes. Wait until the time is up (at most 15 minutes), then go on. Codes that match assets are never limited. |
| **Last: … Saved**, "1 scan saved on this phone: counted when back online"     | The phone has no connection. Keep scanning: every scan is kept, in order, and sent when the connection returns (or tap **Retry now**). Each is counted once.     |
| Finish says "No connection: the stocktake is completed when the connection is back, after the scans waiting before it" | Leave the app open until the connection is back. The completion waits for the saved scans and is applied once.                                       |
| The app was closed or the phone restarted in the middle                      | Open the app again: it opens the stocktake you were counting, or Home shows **Continue the stocktake**. Your counts are on the server; your Move / Check in here / Ignore choices are on the phone (a flag is on the server). Signing out or switching servers deletes those choices and any unsent scans. |
| "This selects more than 10,000 assets"                                       | Count a smaller place, or narrow it with a category or a saved filter.                                                                                            |
| **Stocktake closed** / "This stocktake was completed or cancelled"           | Someone finished or cancelled it. Start a new one if you still need to count.                                                                                      |
| **Not allowed**: marking assets lost or moving them needs a role that can change assets | Your role cannot change assets (an Auditor). Finish with **Ignore**, or ask an Asset manager to finish it on the web.                                     |
| An item shows **failed** after finishing                                     | That asset changed while the stocktake was being finished. Open it and mark it lost or move it by hand.                                                          |
| A flagged asset was not moved                                                | A flag only marks the asset for review. Before submitting, choose **Keep open** and decide on the web in the **Flagged** tab.                                     |
| A laptop registered in this room is "Unexpected"                             | It is checked out to someone, so it was not on the expected list: it shows as **Checked out, found here** with the holder. Choose **Check in here** or **Ignore**; stocktakes counted with 0.3.5 before this fix show it the same way without scanning again. |

## Related guides

- [Try the mobile app on your phone (Expo Go)](10-mobile-app-testing.md): set up the phone first.
- [Print and apply labels](03-print-and-apply-labels.md): label everything before the first stocktake.
- [Limit a user to a site](06-limit-a-user-to-a-site.md): stocktakes by site.
