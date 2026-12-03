# M3 phone checklist: automated run, 2026-12-03 (0.3.4 and 0.3.5)

The [0.3.4](m3-checklist.md#034-checklist-loans-repairs-quick-create) and
[0.3.5](m3-checklist.md#035-checklist-stocktake) sections of the phone checklist run as far as they can be without a
phone, as close to the real app as possible, the same way as the [run of 2026-12-01](m3-checklist-run-2026-12-01.md).
It does not replace the checklist on a real phone: what only the phone can show is listed per step and at the end.

| Where          | What                                                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code           | branch `m3-checklist-run-034-035` from `main` `93b70d2` (0.3.5 and the 0.3.6 redesign, B.49; started on `f91a340` and moved onto the redesign, every walk re-run)                                                              |
| Stack          | fresh compose project `atchk` (ports 47000-47999, git-ignored `.env` with `SESSION_COOKIE_SECURE=false` and `S3_PUBLIC_ENDPOINT` on the LAN address, demo seed), API on `:47000`; a fresh stack (`down -v`, `up`) for each run |
| Web            | production export served by `apps/web/scripts/serve-static.mjs --proxy` on `:47080`                                                                                                                                            |
| The app's code | `pnpm --filter @assettracker/mobile test:live` with `MOBILE_IT_SERVER` = `http://192.168.1.101:47000` and `:47080` (through the web's `/v1` proxy), both fetch variants                                                        |
| Browser        | Playwright with Chrome (`PW_CHANNEL=chrome`), signed in as `admin@acme.example` and `viewer@acme.example`, run alongside the walks                                                                                             |
| Airplane mode  | the chaos proxy of `src/integration/live-kit.ts` between the app and the API (`down`: nothing reaches the API)                                                                                                                 |
| Metro          | not started (no change to the app's bundle in this run; 0.3.6 B.49 served it)                                                                                                                                                  |

**How the app was exercised.** Two new walks in the `live-screens` project (`jest.integration.config.js`):

- `src/integration/live-checklist-034.test.tsx`: the **real app** (the expo-router routes of `src/app`, the screens,
  the tabs) rendered with React Native Testing Library and walked through steps 1-17 of the 0.3.4 checklist on the
  demo pool **Chromebook cart**, as a person taps: Home, **Loaner pool**, the pool, the badge "shown" to the camera
  stand-in, three Chromebooks (QR, barcode, QR), **Bulk check-in**, **Check in** on an overdue loan, airplane mode
  and **Retry now**, the Scan tab, a card, **Log a repair**, **Close repair**, a check-out with a photo, sign-outs and
  sign-ins as the asset manager, the technician, the viewer and a location-limited technician (invited by the owner,
  the invitation read from Mailpit).
- `src/integration/live-checklist-035.test.tsx`: steps 1-13 of the 0.3.5 checklist (with 4a) on a room made as the
  checklist asks: ten "printed" assets, two never scanned, one registered in another room, one checked out to a person.
  The **second phone** of step 8 is the app's own stocktake code (`stocktake-api`, the `Outbox`) signed in as
  `admin@acme.example` on another device; "pull to refresh" is the counting screen's own refresh; "close Expo Go" is the
  app unmounted and started again from `/` with the same secure store and queue file.
- `src/integration/live-walk.ts`: what both share. A picture "chosen from the gallery" is a real JPEG put to the
  storage with the API's presigned PUT (the jest stand-in of `File.upload` is replaced), so the virus check (ClamAV)
  passes it and the web shows it.

Each walk runs twice: with Node's `fetch`, and with a `fetch` whose responses are not instances of the global
`Response` (as Expo's on a phone). With `CHECKLIST_HANDOFF_DIR` set, the walk stops at 0.3.4 step 4 and 0.3.5 step 7
(and after step 11) and waits until the browser run has checked the web pages at that moment.

**Results.** On the fresh stack directly on the API: the two walks **4 passed** (each checklist, both fetch variants),
with the browser run alongside them **5 passed** (0.3.4 step 4 at that moment; 0.3.5 step 7 in progress, steps 11 and
13 after Submit; afterwards 0.3.4 steps 8, 10, 11 and 13 and the viewer's sidebar of 0.3.5 step 12); the other live
suites on the same stack **91 passed, 2 skipped** (the two real 15-minute expiry cases), as in B.49. On a second fresh
stack through the web's `/v1` proxy (`:47080`): every live suite with the walks **95 passed, 2 skipped** (8 suites). The walks were first
written on `f91a340` (the old screens, the same findings); on the redesign they needed only the new navigation (Loaners
is a tab), the tile's label and the numbered strip labels, no change in what the app does.

## Bugs found

No bug was found in the API, the web or the app's non-UI code; nothing was changed there. Three things on the phone's
screens do not do what the checklist expects. They are in UI files (being redesigned by another branch when the run
started, now merged as 0.3.6), so they were **reported, not fixed** by this run; the line numbers are those of `main`
`93b70d2`. **All three are fixed since** on branch `phone-ui-fixes` ([AUDIT.md](../AUDIT.md) B.51): 1 and 2 in
`c94fa41`, 3 in `7bbd66a`; the checklist expects the fixed behaviour again and the walks assert it.

1. **0.3.4 step 7: the pool's Overdue badge on the loan desk does not go down.** After **Check in** on an overdue loan
   the line "CHR-00001 returned, 6 days late." appears and the loan leaves **Out now**, but the badges at the top of the
   open pool keep **Overdue 2** (the server says 1).
   `apps/mobile/src/screens/LoanDeskScreen.tsx`: the pool (its counts) is read once when the desk opens (lines
   139-145) and `send` re-reads only the open loans after a loan or a return (line 177); the badges are at lines
   403-406. Suggested fix: a `loadPool` next to `loadLoans`, called with it after every done loan or return (and on the
   desk coming back to the front). **Fixed** in `c94fa41`: the pool is read again with the open loans after every loan,
   return and bulk check-in, when a saved one is sent later, and when the desk is in front again.
2. **0.3.4 step 8 and 0.3.5 step 9: offline, a scanned QR label shows its 32-character code instead of the tag.**
   "No connection. Saved, will send: Lend f65fd013…e00ea to Alice Johansen." and "Last: 0afcfe71…f907c Saved" (the
   checklist expects AT-…). Offline the phone cannot look the label up, so it only has the code. Sent later, the right
   asset is lent / counted (exactly once). `LoanDeskScreen.tsx` line 234 (`device.tag` is the raw code; the queue's
   summary is made from it in `lib/loans-api.ts` line 87) and `StocktakeScreen.tsx` lines 411 and 434-439. Suggested
   fix: when the code is a label code (32 hex characters) say "the scanned label" (or the tag from the last card read
   for that code, if the phone has it), and show the tag once the answer arrives. **Fixed** in `c94fa41`: "Lend the
   device of the scanned label to …", "Last: the scanned label Saved", the queue's "Count the scanned label in …" (the
   tag instead when an answer in this session named that label); sent, the saved line names the tag.
3. **0.3.4 steps 13-14: back on the scanner, the old answer is still shown.** After **Create asset** opens the new
   asset's card, going back shows "No asset with that label" for the code that now is an asset, and **Cancel** on the
   create sheet returns to that answer too; the camera reads again only after **Try again**. `ScanScreen.tsx`: the
   effect that runs when the scanner is in front again (lines 116-123) resumes the gate but keeps `problem`. Suggested
   fix: clear `problem` there when the scanner comes back from the create sheet (or for every return). **Fixed** in
   `7bbd66a`: cleared on every return to the front; the label still in view waits the 2 s window as before.

## Checklist text corrected

In [m3-checklist.md](m3-checklist.md) (the app works; the text did not match it):

- 0.3.4 "Before you start" and step 4: the demo pool lends at most **2** devices to one borrower, so the third scan
  reads "AT-…: <name> already holds the most devices this pool allows." and nothing is lent; step 8 lends that third
  Chromebook.
- 0.3.4 step 7: the loan leaves **Out now** and the pool's count goes down on **Loaners**; the open pool's badges keep
  their count (bug 1). Undone with the fix (B.51): the badges go down too.
- 0.3.4 step 8 and 0.3.5 step 9: offline a scanned QR shows its label code (bug 2). Replaced with the fix (B.51): the
  tag the phone learned earlier, else "the scanned label". 0.3.5 step 9: with every printed label counted, the tenth
  again reads **Already counted** and nothing goes up.
- 0.3.4 steps 13 and 14 (B.51): **Back** from the new card and **Cancel** on the create screen return to the camera.
- 0.3.5 step 1: **Completed** is listed only once a stocktake is completed (or cancelled).
- 0.3.5 step 4: the sheet reads "AT-… is registered in <other room>." ("… is not expected here …" is what the screen
  reader announces with the scan).
- 0.3.5 step 7: the web shows **Not counted 2** at that point (the tenth label, scanned in step 8, and the one left
  alone), **Unexpected 2** (steps 4 and 4a) and **Checked out, found here 1**.
- 0.3.5 step 11: the summary also has **Checked out, found here 1** and "1 to move here, 1 to check in here".
- The page links this run next to the one of 2026-12-01.

## Steps

**OK** = verified automatically as the step says (with the corrected text where the text was wrong); **Not OK** = the
app does not do what the step expects (a bug above); **Needs the phone** = cannot be judged without a phone. Every
"scan" is a code shown to the camera stand-in of the real screen; "web" is Playwright with Chrome on the production
export (or the API the web page reads, where noted). Quotes are from the Node-fetch walk; the Expo-like walk saw the
same with the next borrower and devices.

### 0.3.4: loans, repairs, quick-create

| #   | Result              | How it was checked                                                                                                                                                                                                                                                                                                                     | Still needs the phone                           |
| --- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 1   | **OK**              | Technician, Home **Loaner pool**: **Chromebook cart** with **Available 4**, **On loan 5**, **Overdue 2** (the server's counts), "Lends for 7 days, 21 at most; up to 2 per borrower", **Bulk check-in: scan returns**                                                                                                                  | -                                               |
| 2   | **OK**              | The pool: its badges, **Quick check-out** selected, the strip read "1. The borrower" with the camera, **Badge number or email**, **Or search people**; **Out now** first row CHR-00001 **Overdue** "6 days late"                                                                                                                       | -                                               |
| 3   | **OK**              | Badge `E-1000` shown to the camera: **Borrower: Alice Johansen** with **Change**, **Due date** today + 7, **Tomorrow**, **In a week**, **Pool default**, "2. Scan the devices"                                                                                                                                                         | The vibration; a printed badge                  |
| 4   | **OK** (text fixed) | QR, barcode, QR: "CHR-00007 lent to Alice Johansen, due 10 Dec 2026.", "CHR-00008 lent …", then "CHR-00009: Alice Johansen already holds the most devices this pool allows." (the demo pool lends 2 per borrower; the checklist expected three lent). Web: both asset pages show Alice Johansen, the third does not                    | The vibrations                                  |
| 5   | **OK**              | "MON00034 is not in this loaner pool. Add it to the pool first." and "CHR-00006 is In repair and cannot be lent. Choose another device."; neither was checked out                                                                                                                                                                      | -                                               |
| 6   | **OK**              | **Bulk check-in**, two scans: "CHR-00007 returned.", "CHR-00008 returned."; both without a holder, at the pool's home location                                                                                                                                                                                                         | -                                               |
| 7   | **Not OK**          | **Check in** on CHR-00001: "CHR-00001 returned, 6 days late."; the loan leaves **Out now**, the server's overdue count goes from 2 to 1, but the desk's badge still reads **Overdue 2** (bug 1, fixed in `c94fa41`)                                                                                                                                        | -                                               |
| 8   | **OK** (text fixed) | Proxy `down`, CHR-00009's QR: "No connection. Saved, will send: Lend e2fe71d5…aada to Alice Johansen. Nothing is applied twice." (the label code, not AT-…: bug 2, fixed in `c94fa41`) and "1 action waiting to send"; proxy back, **Retry now**: sent. API and web History: exactly one loan of CHR-00009                                                 | Real airplane mode; Wi-Fi coming back by itself |
| 9   | **OK**              | A new in-stock asset scanned on the Scan tab, its card, **Log a repair**: "Log repair MON00036", **Date** today, **Today** / **Yesterday**, **What happened**, **Quoted cost (optional)** "In USD.", **In repair** selected, **Take photo** / **Choose from gallery**                                                                  | -                                               |
| 10  | **OK**              | "Cracked screen", 64.50, a photo from the gallery (uploaded, **Ready** after the virus check), **Save**: **Repair logged**; **Done**: the card **In repair**, the repair **Open** "Reported 3 Dec 2026 · USD 64.50" with **Close repair**. API: 6450 USD cents, one photo on the repair; web: the repair drawer lists the photo, Ready | Taking the photo with the camera                |
| 11  | **OK**              | **Close repair**: "New screen fitted", 80, **Ready to deploy**: **Repair closed**; the card **Ready to deploy**, the repair **Done**. Web Repairs tab "1 repair, $80.00 in total", Done; drawer Resolution "New screen fitted", Cost $80.00                                                                                            | -                                               |
| 12  | **OK**              | Signed out, `admin@acme.example`, a new tag `AT-9…` shown to the camera: "No asset with that label" and **Create asset** (the technician had none, step 15)                                                                                                                                                                            | -                                               |
| 13  | **OK**              | **Asset tag** selected; category, model, location picked by search, a photo, **Create**: **Asset created** with the tag, "Uploading the photo …", "The photo is being checked for viruses…", then the card opens by itself with the photo. API and web: the tag, Monitors, LG 27UP850, the location, the photo                         | Taking the photo with the camera                |
| 14  | **OK**              | A serial-like code, **Create asset**: **Serial number** selected; an Asset Tracker QR of no asset: "This label cannot start a new asset…", no **Create asset**. Back on the scanner after steps 13 and 14 the old answer stays until **Try again** (bug 3, fixed in `7bbd66a`)                                                                             | -                                               |
| 15  | **OK**              | Technician and viewer: an unknown code reads "No asset with that label" without **Create asset**; the viewer's Home has no **Loaner pool** and no **Repairs**; a card "No actions you can take on this asset now", no **Log a repair**                                                                                                 | -                                               |
| 16  | **OK**              | A technician limited to a new site (invited by the owner): **Loaner pool** lists only the site's pool, not Chromebook cart; CHR-00006 'No device matches "CHR-00006".'; a device of the site is lent                                                                                                                                   | -                                               |
| 17  | **OK**              | A check-out with a photo from the card: **Custody photos** "Last check-out, 3 Dec 2026 to Alice Johansen" with the photo                                                                                                                                                                                                               | -                                               |
| 18  | **Needs the phone** | -                                                                                                                                                                                                                                                                                                                                      | Dark mode                                       |
| 19  | **Needs the phone** | -                                                                                                                                                                                                                                                                                                                                      | Larger text                                     |
| 20  | **Needs the phone** | Only the words: the pool is read "Chromebook cart: 4 available, 5 on loan, 2 overdue"; the result lines are a polite live region                                                                                                                                                                                                       | TalkBack / VoiceOver                            |

### 0.3.5: stocktake

| #   | Result              | How it was checked                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Still needs the phone                         |
| --- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 1   | **OK** (text fixed) | Home's **Stocktake** tile, read "Stocktake, Audit a room by scanning", enabled; **Stocktakes** with **In progress** and **+ New** (**Completed** appears only once there is one)                                                                                                                                                                                                                                                                                                                                                                                                                                                              | -                                             |
| 2   | **OK**              | **A place** selected, the room by search, **Include them** selected, no name, **Start**: "Chk5 Room … 2026-12-03", 0%, "0 of 12 found", **Expected 12**, **Found 0**, **Missing 0**, **Unexp. 0**, the camera strip, **Finish…**, **Expected, not yet scanned**                                                                                                                                                                                                                                                                                                                                                                               | -                                             |
| 3   | **OK**              | Eight QR labels one after another without waiting: 66%, "8 of 12 found" (read "66 percent. 8 of 12 found."), **Last: … Found**, four rows left in the list; one of them again: **Already counted**, counts unchanged                                                                                                                                                                                                                                                                                                                                                                                                                          | Vibrations; label after label with the camera |
| 4   | **OK** (text fixed) | The other room's asset: **Last: … Unexpected**; the sheet **Unexpected** "MON… is registered in Chk5 Other room …." with **Move to Chk5 Room …**, **Ignore**, **Flag for review**, **Open the asset**, **Decide later**; **Move** chosen                                                                                                                                                                                                                                                                                                                                                                                                      | The warning vibration                         |
| 4a  | **OK**              | The asset checked out to a person: "Last: MON…: checked out to Chk5 Holder …, found here" **Unexpected**; sheet **Checked out** "… is checked out to Chk5 Holder …, but it was found here.", "Due 2026-12-17", **Check in here**, **Ignore**, **Flag for review**, **Open the asset**, **Decide later**, no Move. **Flag for review**: flagged on the server, the web row **Flagged** with the person. Opened again from **Unexp.** ("Chosen: Flagged"), **Check in here**: the flag cleared on the server, the row "To check in". After Submit: checked in at the room, no holder, one "Checked in" in its History with the stocktake's name | The vibration                                 |
| 5   | **OK**              | `NOPE-123`: **Last: NOPE-123 Unknown**, **Unexp. 3**, under **Unexp.** "No asset you can see has this code"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | The error vibration                           |
| 6   | **OK**              | The ninth: **Found**; **Missing** on one never scanned: **Missing 1**; under **Missing** it has **Found** and **Not counted**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | -                                             |
| 7   | **OK** (text fixed) | Web (opened within 1.1 s): "Expected 12 · Found 9 · Missing 1 · Unexpected 2", tabs **Not counted 2**, **Checked out, found here 1**, **Unknown 1**, **Misplaced 0**, **Flagged 1**, **Needs attention 6**; the checked-out row "Checked out to Chk5 Holder …, due Dec 17, 2026", **Flagged**; its choices "Default (Ignore)", **Check in here**, **Ignore**, no **Move here**. The checklist said Not counted 1 and Unexpected 1                                                                                                                                                                                                             | -                                             |
| 8   | **OK**              | Second phone (admin, the app's code, another device): the stocktake listed in progress; the tenth **Found**, an already counted one **Already counted**. First phone, pull: "10 of 12 found"; the server has 10 found items for 10 different assets                                                                                                                                                                                                                                                                                                                                                                                           | Two real phones                               |
| 9   | **OK** (text fixed) | Proxy `down`, the tenth again: **Last: 33733ff5…6b97 Saved** (the label code: bug 2, fixed in `c94fa41`), "1 scan saved on this phone: counted when back online"; **Retry now**: the line goes, **Already counted**, still 10 of 12 (the checklist said the count goes up); one found item for that asset                                                                                                                                                                                                                                                                                                                                                         | Real airplane mode                            |
| 10  | **OK**              | The app unmounted and started from `/` with the same secure store and queue: the counting screen opens by itself, "10 of 12 found", the other room's asset still "To move", the checked-out one "To check in"                                                                                                                                                                                                                                                                                                                                                                                                                                 | A real swipe-away of Expo Go                  |
| 11  | **OK** (text fixed) | **Before you submit**: Found 10, Missing 1, Not counted yet 1, Unexpected 2, Checked out, found here 1, Unknown codes 1, "1 to move here, 1 to check in here"; **Mark the 2 missing as lost**, a note, **Submit**: **Submitted** "Stocktake completed: 4 changes applied, 1 left as it was." Web: under **Completed**, "Resolutions: 2 marked lost, 1 moved, 1 checked in, 1 ignored, 0 failed."; the two **Lost or stolen** with "Marked lost", the other room's asset "Moved from … to Chk5 Room …", the checked-out one "Checked in", each History with the stocktake's name                                                               | -                                             |
| 12  | **OK**              | Viewer: no **Stocktake** on Home; web sidebar Dashboard, Assets, Locations, People, Stock, Loaners, Repairs (no **Stocktakes**; the asset manager has it). Limited technician: **A saved filter** asks for "Place (your role is limited to some locations)"; a demo room outside the site is not offered; the site's room starts; a demo asset scanned reads **Unknown**                                                                                                                                                                                                                                                                      | -                                             |
| 13  | **OK**              | Web: **Export variance (CSV)**, "5 rows exported", the file opened: each row with `result`, `registered_location`, `counted_location`, `resolution` and `resolution_status` (the two missing `mark_lost,applied`, the other room's `move,applied`, the checked-out `check_in,applied`, `NOPE-123` `unknown`, `ignore`)                                                                                                                                                                                                                                                                                                                        | -                                             |
| 14  | **Needs the phone** | -                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Dark mode                                     |
| 15  | **Needs the phone** | -                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Larger text, scrolling a long list            |
| 16  | **Needs the phone** | Only the words: the progress "66 percent. 8 of 12 found.", each counter "Found 8", the **Last:** line with its answer in a polite live region                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | TalkBack / VoiceOver                          |

## What only a real phone can show

- The camera reading badges, labels and serial stickers one after another (the walks "show" each code to the
  `expo-camera` stand-in), the torch, the vibrations of each answer.
- Airplane mode itself (here the chaos proxy refused every request) and Wi-Fi coming back by itself.
- Photos taken with the phone's camera (here "Choose from gallery" with a real JPEG), their real upload.
- Two real phones on one stocktake (here the second is the app's code), a real swipe-away of Expo Go.
- Dark mode, larger text, TalkBack / VoiceOver (0.3.4 steps 18-20, 0.3.5 steps 14-16: OK by the founder on the phone,
  2026-12-03), the 0.3.6 look.

## Wrap-up

**0.3.4** (20 steps): **16 OK**, **1 Not OK** (step 7, bug 1), **3 Need the phone** (18-20): **OK by the founder on the phone** (2026-12-03).

- [ ] Steps 1-20 done on an iPhone: not yet.
- [ ] Steps 1-20 done on an Android phone: 1-6 and 8-17 by this run (the camera, the vibrations, real airplane mode and
      the phone's camera for the photos still to be seen on the phone); 7 Not OK; 18-20 need the phone.
- [x] Step 8: exactly one loan in the web after airplane mode: CHR-00009 (Node fetch) and CHR-00008 (Expo-like fetch),
      one new assignment each.
- [x] Anything Not OK is written down: bugs 1-3 above (reported, not fixed by this run; all three fixed since, B.51).

**0.3.5** (16 steps and 4a): **14 OK**, **0 Not OK**, **3 Need the phone** (14-16): **OK by the founder on the phone** (2026-12-03).

- [ ] Steps 1-16 done on an iPhone: not yet.
- [ ] Steps 1-16 done on an Android phone: 1-13 and 4a by this run (two real phones, real airplane mode, a real
      restart of Expo Go, the camera and the vibrations still to be seen on the phone); 14-16 need the phone.
- [x] Step 8: no asset counted twice with two phones: 10 found items for 10 assets on both phones' counts.
- [x] Step 9: the scan made offline counted exactly once (the tenth label, one found item).
- [x] Step 11: the assets marked lost and moved show it in their History, with the stocktake's name.
- [x] Step 4a: the checked-out asset said who holds it, offered no Move, and was checked in once (one "Checked in").
- [x] Anything Not OK is written down: bug 2 (the label code offline) concerns step 9's words only; checklist text
      corrected.

**Notes**

- The walks need a fresh demo seed for 0.3.4 (each variant returns one of the two overdue loans of **Chromebook cart**
  and lends two of its devices); the stack was reset (`down -v`, `up`) before each run.
- Screenshots of the web steps and the variance CSV were kept in the run's scratch folder, not in the repository.
