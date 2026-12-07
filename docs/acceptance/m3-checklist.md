# M3 phone checklist: 0.3.1, 0.3.2, 0.3.3, 0.3.4 and 0.3.5

The first mobile release (stories M3-MOB-01, M3-MOB-03, M3-MOB-04, M3-MOB-05, M3-AUTH-01). You run it on your own
phone(s) through **Expo Go**, following [guide 10](../guides/10-mobile-app-testing.md), and mark every step **OK** or
**Not OK** with a note. About 30 minutes; do it on an iPhone and on an Android phone if you have both.

Automated runs without a phone, with what is left for the phone per step: [m3-checklist-run-2026-12-01.md](m3-checklist-run-2026-12-01.md)
(0.3.1) and [m3-checklist-run-2026-12-03.md](m3-checklist-run-2026-12-03.md) (0.3.4 and 0.3.5).

**0.3.2** (scan a label, see the asset) adds [its own checklist](#032-checklist-scan-a-label), and **0.3.3** (check out,
check in, transfer, photos, the retry queue) [another](#033-checklist-check-out-check-in-transfer), and **0.3.4** (loans,
returns, repairs, quick-create) [a third](#034-checklist-loans-repairs-quick-create), and **0.3.5** (stocktake on the
phone and the web) [a fourth](#035-checklist-stocktake), at the end of this page.
With 0.3.2 installed, step 10 below shows the camera on the **Scan** tab instead of "Coming in 0.3.2".

- Written for **version 0.3.1**. Every step was run before release against the app's code and a fresh stack (AUDIT B.41):
  the sign-in, the TOTP step, the refresh, the replay protection and sign-out by the app's own JavaScript against the
  API; the screens by unit tests; Metro started in LAN mode and served the app. **Not yet run on a real phone**: that is
  this checklist.
- Words in **bold** are labels on the screen, exactly as written there.
- Demo users: password `Demo-Passw0rd-2026`; `owner@acme.example` needs the 6-digit code (setup key
  `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`); `technician@acme.example` and `viewer@acme.example` have no second step.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

## Steps

| #   | Do                                                                                                                                                                 | You should see                                                                                                                                         | OK / Not OK, note |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| 1   | Start Metro (`pnpm --filter mobile start`), scan its QR code (iPhone: Camera app; Android: Expo Go, **Scan QR code**)                                              | Expo Go loads the app ("Bundling", then **Asset Tracker**, **Connect to your organisation's server**). No "incompatible SDK" message                    |                   |
| 2   | Type `192.168.1.101` (no `http://`) and tap **Continue**                                                                                                          | An error that says what is wrong (the app tried `https://` and could not reach it), not a crash                                                         |                   |
| 3   | Type `http://192.168.1.101:3000`, **Continue**                                                                                                                     | **Sign in** "to http://192.168.1.101:3000"                                                                                                             |                   |
| 4   | Close Expo Go completely and open the app again                                                                                                                   | It opens on **Sign in** (the server is remembered)                                                                                                     |                   |
| 5   | Tap **Change server**; in the web app (owner) open **Settings**, **Organisation**: find **Connect the mobile app**, set the address to `http://192.168.1.101:3000` | A QR code, the setup link `assettracker://setup?server=…&tenant=acme`, a yellow note that plain http:// works only with Expo Go                         |                   |
| 6   | On the phone tap **Scan setup QR**, allow the camera, point it at the code                                                                                         | The address is filled in with a warning to check it; **Continue** connects and shows **Sign in** (0.4.0: never by itself, SR-10) |                   |
| 7   | Scan an asset label (or any other QR) on the **Scan setup QR** screen instead                                                                                      | "That is not a setup code…", the camera keeps scanning; **Cancel** goes back                                                                           |                   |
| 8   | Sign in as `technician@acme.example` with a wrong password                                                                                                         | "The email or password is incorrect."                                                                                                                  |                   |
| 9   | Sign in as `technician@acme.example` with the right password                                                                                                       | Home: **Hello, …**, "Acme … · Technician", **What you can do** (Scan a label, Check out, Check in, …), **Recently changed** with up to 5 assets         |                   |
| 10  | Tap **Scan a label**, then the **Scan** and **Me** tabs                                                                                                            | Scan: "Coming in 0.3.2". Me: name, email, organisation, server with its version, two-step sign-in off                                                  |                   |
| 11  | Switch the phone to dark mode (and back)                                                                                                                           | The app follows: dark backgrounds, readable text, the same teal as the web                                                                             |                   |
| 12  | Make the phone's text size larger (Settings, Display / Accessibility) and look at the screens                                                                     | Text grows, nothing is cut off or overlaps; buttons stay easy to tap                                                                                   |                   |
| 13  | With VoiceOver / TalkBack on, move through the sign-in screen                                                                                                      | Each field and button is read with its label (**Email**, **Password**, **Sign in**)                                                                    |                   |
| 14  | In the web app sign in as the technician, open **Security**                                                                                                        | **Signed-in devices** lists the phone as "<name> · Mobile app (iPhone or iPad)" / "(Android)"                                                          |                   |
| 15  | Tap **Sign out** next to the phone there; on the phone switch tabs or reopen the app                                                                               | The phone is back on **Sign in** with "You were signed out on this phone …"                                                                            |                   |
| 16  | Sign in as `owner@acme.example`; type the current 6-digit code                                                                                                     | The code is sent by itself after the sixth digit (no **Verify** tap needed); Home says "Administrator" and shows every action                           |                   |
| 17  | Sign out (**Me**, **Sign out**), sign in as the owner again, tap **Use a recovery code** and type a wrong one                                                      | "That code is not right, or it was already used." (do not use a real recovery code unless you have spare ones)                                          |                   |
| 18  | Sign in as `viewer@acme.example`                                                                                                                                   | Home shows only **Scan a label** under **What you can do**                                                                                             |                   |
| 19  | Leave the app signed in for 20 minutes (longer than the 15-minute access token), then open it and switch tabs                                                      | Still signed in, no error (the app refreshed its token by itself)                                                                                      |                   |
| 20  | **Me**, **Use another server**                                                                                                                                     | Back on **Connect to your organisation's server**; the web Security page no longer lists the phone                                                     |                   |

## Wrap-up

- [ ] Steps 1-20 done on an iPhone
- [ ] Steps 1-20 done on an Android phone
- [ ] The look and feel is acceptable for a first release (M3-MOB-05; final acceptance is M3-QA-04)
- [ ] Anything Not OK is written down for Claude

---

## 0.3.2 checklist: scan a label

Stories M3-SCAN-01 and M3-SCAN-02 (ED-45). About 20 minutes per phone, after the 0.3.1 steps (or after signing in as
the technician). Follow [guide 10](../guides/10-mobile-app-testing.md), steps 6 and 7.

- Written for **version 0.3.2**. Before release (AUDIT B.43) the scan logic ran against a fresh stack with both label
  forms, an unknown code, a Globex label, a location-scoped technician and a viewer, and the real app was walked
  through a scan with a stand-in camera; **the camera itself, the vibration, the torch, the settings screen, and how
  it looks and sounds** need the phone: that is this checklist.
- **Labels**: in the web app tick three or four Acme assets on **Assets**, **Print labels**, tick **QR code** and
  **Code 128 barcode**, **Generate PDF**, **Open PDF**; print it on plain paper at 100 %, or leave it open on the PC
  screen (zoom so a label is 3 to 5 cm wide). Make one Globex label the same way as `admin@globex.example`. Write down
  the tag of one Acme asset (for typing it by hand).
- **A photo** (step 17): in the web app open one of the printed Acme assets, **Edit**, under **Photo** click **Add
  photo**, pick a picture (JPEG, PNG, WebP or GIF), wait for **Ready** (the virus check), **Save**: the asset page
  shows the photo at the top. For the phone to load it, `.env` needs `S3_PUBLIC_ENDPOINT=http://<PC LAN IP>:9000`
  (for example `http://192.168.1.101:9000`), port 9000 allowed in the firewall, and the stack restarted
  ([guide 10](../guides/10-mobile-app-testing.md), "Before you start").
- **A user limited to a location** (step 9): invite one in **Settings**, **Users** with **Access: Limited to a
  location** ([guide 6](../guides/06-limit-a-user-to-a-site.md)), or use one from the M2 walk-through. Note one of the printed
  assets that is **outside** that location.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                                        | You should see                                                                                                                                                                                                                         | OK / Not OK, note |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | As `technician@acme.example`, tap **Scan a label** on Home (first time: the camera question)                                              | The phone asks for the camera with the app's reason; after **Allow**, the camera fills the screen with a white frame, **Light**, **Continuous scan**, **Enter tag manually** and "Point at a QR code or barcode"                        |                   |
| 2   | Point the camera at the **QR code** of an Acme label                                                                                      | A short vibration, then the **asset card**: tag, name, a coloured status, the holder and due date if it is checked out (**Overdue** in red if late), **Location** as a path, **Model**, **Category**, **Serial**, the picture if it has one |                   |
| 3   | Look at **Actions** on the card; pull the card down; tap **‹ Scan**                                                                       | Actions such as **Check out** "Coming in 0.3.3" (nothing happens when tapped); the pull shows a spinner and the card again; back on the camera                                                                                           |                   |
| 4   | Scan the **Code 128 barcode** of the same label (cover the QR code with a finger)                                                         | The same asset's card                                                                                                                                                                                                                  |                   |
| 5   | Back on the camera, keep the same label in view for 5 seconds, then show another label                                                    | The label just scanned does not open its card again by itself; the other label opens its own card at once                                                                                                                              |                   |
| 6   | Scan the **Globex** label                                                                                                                 | **No asset with that label**, a different vibration, **Try again** and **Enter manually**; nothing about the Globex asset                                                                                                               |                   |
| 7   | **Enter manually**: type a made-up tag (`NOPE-123`), **Look up**; then the Acme tag you wrote down                                        | First **No asset with that label**; then that asset's card                                                                                                                                                                             |                   |
| 8   | In a dim corner tap **Light**; turn it off again                                                                                          | The phone's torch goes on and off; the button says **Light on** while it is on                                                                                                                                                         |                   |
| 9   | Sign in as the **location-limited** user; scan a label of an asset inside the location, then one **outside** it                          | Inside: the card. Outside: **No asset with that label** (the same as for a Globex label)                                                                                                                                              |                   |
| 10  | Sign in as `viewer@acme.example`; scan an Acme label                                                                                      | The card with "No actions you can take on this asset now"                                                                                                                                                                              |                   |
| 11  | As the technician turn on **Continuous scan**; scan three labels one after the other; tap the **Last:** line                              | The camera stays open; **Last:** shows each tag and name in turn; tapping it opens that card                                                                                                                                           |                   |
| 12  | **Me** tab                                                                                                                                | **Scan timings**: "Last 5: … ms · median of …" (write the median down: it is for the beta comparison)                                                                                                                                  |                   |
| 13  | In the phone's settings turn **Camera** off for Expo Go; back in the app, open **Scan**                                                    | "Camera access is turned off for this app…", **Open settings** opens the phone's settings, **Enter tag manually** works; after turning the camera back on and returning, the camera shows                                               |                   |
| 14  | Dark mode on; open the card of a scanned asset (and the Scan tab)                                                                         | The card follows the dark theme and is readable; the camera screen stays dark with white text                                                                                                                                          |                   |
| 15  | Larger text (Settings, Display / Accessibility); look at the scanner and the card                                                         | Text grows; nothing is cut off or overlapping; the buttons stay easy to tap                                                                                                                                                             |                   |
| 16  | VoiceOver / TalkBack on: move through the scanner and the card                                                                            | **Torch** is read as a switch with its state, **Continuous scan**, **Enter tag manually**, the **Last:** line; on the card **Back to the scanner**, the tag, each line (for example "Location, Room 204") and each action with "Coming in …" |                   |
| 17  | Scan the label of the asset you gave a photo (see "A photo" above)                                                                        | The card shows that photo at the top. "No photo" instead: `S3_PUBLIC_ENDPOINT` is not the PC's LAN address with port 9000, port 9000 is blocked by the firewall, or the stack was not restarted                                           |                   |

### Wrap-up 0.3.2

- [ ] Steps 1-17 done on an iPhone
- [ ] Steps 1-17 done on an Android phone
- [ ] The scanner reads the printed (or on-screen) labels without fuss; the median scan time is written down
- [ ] Anything Not OK is written down for Claude

---

## 0.3.3 checklist: check out, check in, transfer

Stories M3-FLOW-01, M3-FLOW-02 and M3-FLOW-03 (ED-47). About 30 minutes per phone, after signing in as the technician.
Follow [guide 10](../guides/10-mobile-app-testing.md), step 8.

- Written for **version 0.3.3**. Before release (AUDIT B.44) the app's own custody, photo and queue code ran against a
  fresh stack with both fetch variants: check-out, transfer, check-in and Undo; a viewer and a location-limited user
  refused; 409 and 412; **the connection killed after the server applied a check-out, then the replay: exactly one
  check-out**; the app "killed" during the replay and started again from its saved queue: still exactly one; a photo
  taken offline uploaded to MinIO, scanned clean and linked to the check-in. The real app was walked through Home >
  Check out > scan > sheet > Undo. **The phone's camera and gallery, airplane mode, the real upload from the phone, and
  how it looks** need the phone: that is this checklist.
- **Before you start**: photos from the phone need `S3_PUBLIC_ENDPOINT=http://<PC LAN IP>:9000` in `.env`, port 9000
  open in the firewall and the stack restarted (as for step 17 of 0.3.2). Have two or three Acme labels from 0.3.2, one
  of an asset that is **in stock** (status Ready to deploy) and one of an asset that is **checked out**. Keep the web
  app open on the PC as `admin@acme.example` (an asset's **History** tab shows what the phone did).
- Words in **bold** are labels on the screen, exactly as written there.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                                                                                      | You should see                                                                                                                                                                                                                                                       | OK / Not OK, note |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | As `technician@acme.example` on Home, look at **What you can do**; tap **Check out**                                                                                                     | **Check out**, **Check in** and **Transfer** say **Open** (no "coming in"); the scanner opens with "Scan the asset to check out"                                                                                                                                    |                   |
| 2   | Scan the label of the asset **in stock**                                                                                                                                                | The card, then at once the sheet **Check out AT-…**: **Person** selected, a search field, **Expected return** already filled in (today + the organisation's default, if Settings > Organisation has one), the chips **Tomorrow**, **In a week**, **In a month**, **No date** |                   |
| 3   | Tap **Check out** without choosing anyone                                                                                                                                               | "Choose who or where it goes." under the field; nothing is sent                                                                                                                                                                                                      |                   |
| 4   | Type two letters of a person's name, pick the person; tap **In a week**; type a note; **Take photo**, allow the camera, take a picture of the asset                                     | The person is shown with **Change**; the date and "Due …" change; the photo row shows **Uploading …%**, then **Uploaded, being checked for viruses** (then **Ready**)                                                                                                    |                   |
| 5   | Tap **Check out**                                                                                                                                                                      | A check mark, **Checked out**, "AT-… → <the person>", "Due …", **Undo (10s)** counting down, **Scan next**, **Done**. In the web: the asset is checked out to that person and the History shows the check-out with the photo                                            |                   |
| 6   | Tap **Done**                                                                                                                                                                            | Back on the card, read again: the person as holder, the due date; the actions now **Check in** and **Transfer**                                                                                                                                                      |                   |
| 7   | Check out another in-stock asset to a person, then tap **Undo** within 10 seconds                                                                                                       | "Undone", "AT-… is back as it was."; in the web the asset is in stock again and the History shows the check-out and "Custody undone"                                                                                                                                 |                   |
| 8   | Open the checked-out asset's card (scan its label), tap **Check in**; choose **Damaged**                                                                                               | "From <holder>"; under **Condition** the choice is marked; a box **Needs a repair?** says repairs from the phone arrive in 0.3.4 and how to log one in the web app                                                                                                     |                   |
| 9   | Choose a **Status after check-in** (for example In repair, if it exists), keep **Location now**, add a note and a photo (**Choose from gallery** this time), tap **Check in**           | **Checked in**; in the web the asset's status, the condition "Damaged" and the photo on the check-in in the History                                                                                                                                                   |                   |
| 10  | Check out an asset to a person (any way), then on its card tap **Transfer**, pick another person, type a reason, **Transfer**                                                           | **Transferred**, "AT-… → <the new person>"; in the web one transfer in the History, the new holder                                                                                                                                                                    |                   |
| 11  | **Conflict**: open an in-stock asset's card on the phone and leave it. In the web check that asset out to someone. On the phone tap **Check out**, pick a person, **Check out**          | A banner **Already checked out** (or **This asset was changed**) naming the person it is now with; the sheet offers **Back to the card**; nothing is saved for later                                                                                                  |                   |
| 12  | **Airplane mode** (or Wi-Fi off): open an in-stock asset's card before turning it on (or open it from **Recently changed** with Wi-Fi on, then turn on airplane mode), **Check out** to a person, **Check out** | After a few seconds "Could not reach the server", "Saved, will retry: Check out AT-… to …"; **Done**: the card and Home show the banner "No connection" "1 action waiting to send" with **Retry now** and **View**                                     |                   |
| 13  | Turn airplane mode off (Wi-Fi back) and wait, or tap **Retry now**                                                                                                                      | "Sending 1 action…", then the banner goes ("All sent." on Home). **In the web exactly one check-out** of that asset in its History (not two)                                                                                                                         |                   |
| 14  | **Discard**: airplane mode on, check out another asset, then on Home **View**, **Discard**, **Discard** again; airplane mode off                                                         | The queue list shows the action with "Waiting to send"; after the second **Discard** it is gone and the list says **Nothing waiting**; in the web that asset was never checked out                                                                                     |                   |
| 15  | Sign out, sign in as `viewer@acme.example`, scan an Acme label                                                                                                                         | The card with "No actions you can take on this asset now"; Home shows no **Check out** / **Check in** / **Transfer**                                                                                                                                                  |                   |
| 16  | Sign in as the **location-limited** user (0.3.2 step 9); check out an asset **inside** the location to a person of that location                                                        | It works. An asset outside the location is "No asset with that label" when scanned (nothing to check out)                                                                                                                                                             |                   |
| 17  | Dark mode on; open a check-out sheet and a check-in sheet, and the done screen                                                                                                          | Everything follows the dark theme and is readable; the selected choices are marked with ✓ and a border, not by colour alone                                                                                                                                           |                   |
| 18  | Larger text; open the check-out sheet                                                                                                                                                  | Text grows; nothing is cut off; the chips and buttons stay easy to tap                                                                                                                                                                                               |                   |
| 19  | TalkBack / VoiceOver on: move through the check-out sheet                                                                                                                              | **Cancel**, the title, **Check out to** with **Person**, **Location**, **Asset** read as choices with "selected" / "checked", the search field, **Expected return**, the chips, **Notes**, **Take photo**, **Choose from gallery**, **Check out**                       |                   |

### Wrap-up 0.3.3

- [ ] Steps 1-19 done on an iPhone
- [ ] Steps 1-19 done on an Android phone
- [ ] Step 13: exactly one check-out in the web after airplane mode (write down the asset tag)
- [ ] Anything Not OK is written down for Claude

## 0.3.4 checklist: loans, repairs, quick-create

Stories M3-FLOW-04, M3-FLOW-05 and M3-FLOW-06 (ED-49, ED-50). About 40 minutes per phone. Follow
[guide 10](../guides/10-mobile-app-testing.md), step 9.

- Written for **version 0.3.4**. Before release (AUDIT B.46) the app's own loan, return, repair and create code ran against
  a fresh stack with both fetch variants: three devices lent to a person found by badge (by label code, tag and QR URL),
  In repair / not in the pool / the borrower's limit / unknown refused with the desk's words, bulk return to the pool's
  home, an overdue loan, lend next available, **a loan whose answer the connection lost sent again: exactly one loan**,
  a viewer and a technician (no create) refused, a site-limited technician, a repair logged with a photo and a cost and
  closed with its ETag, a checked-out asset refused for a repair, an unknown Code128 tag created with its photo set, a
  taken tag, the card's check-out photo. The real app was walked through Home > Loaner pool > a pool > a borrower > a
  scanned device lent > Bulk check-in > returned > Home > Repairs > scan > Log a repair. **The phone's camera reading
  badges and labels one after another, airplane mode, the photos from the phone, and how it looks** need the phone: that
  is this checklist.
- **Before you start**: as for 0.3.3 (`S3_PUBLIC_ENDPOINT` for photos). In the web app as `admin@acme.example`: the demo
  pool **Chromebook cart** (Loaners > Pools) has ten Chromebooks, five of them out and **two overdue**; print the labels of
  three Chromebooks that are **in** (Available; the demo pool lends at most **2** devices to one borrower, so the third
  is refused in step 4 and lent in step 8) and of one other asset that is **not** in a pool; set one Chromebook's
  status to **In repair** (Edit, Status) or note one that is. Pick a person and note their **Employee ref** (People,
  the person) as the "badge" (type it, or print it as a Code128 barcode from any online barcode maker). For step 12,
  print a Code128 barcode with a tag nobody has yet, for example `AT-09950` (or use a device's serial number sticker).
- Words in **bold** are labels on the screen, exactly as written there.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                                                         | You should see                                                                                                                                                                                                                                                     | OK / Not OK, note |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| 1   | As `technician@acme.example` on Home tap **Loaner pool**                                                                                                   | **Loaner pools** with **Chromebook cart**: **Available**, **On loan**, **Overdue 2** (or more), "Lends for 7 days, 21 at most"; a button **Bulk check-in: scan returns**                                                                                          |                   |
| 2   | Tap **Chromebook cart**                                                                                                                                    | The pool's counts, **Quick check-out** selected, **1. The borrower** with a camera window, a **Badge number or email** field and **Or search people**; below, **Out now** lists the loans, the overdue ones first with **Overdue** and "6 days late" (or more)         |                   |
| 3   | Scan (or type) the person's badge                                                                                                                          | **Borrower: <name>** with **Change**; **Due date** filled in (today + 7) with **Tomorrow**, **In a week**, **Pool default**; **2. Scan the devices**                                                                                                               |                   |
| 4   | Scan the three Chromebook labels one after another (QR or barcode)                                                                                        | After each scan a vibration and a line under **This session**: "AT-… lent to <name>, due …" for the first two; the third "AT-…: <name> already holds the most devices this pool allows." (the demo pool's limit of 2 per borrower; nothing lent). In the web the two are on loan to that person |                   |
| 5   | Scan the label of the asset that is **not in a pool**, then the **In repair** Chromebook                                                                  | "AT-… is not in this loaner pool. Add it to the pool first." and "AT-… is In repair and cannot be lent. Choose another device."; nothing is lent                                                                                                                  |                   |
| 6   | Tap **Bulk check-in** (the choice at the top); scan two of the three lent Chromebooks                                                                     | "AT-… returned." for each (they go back to the pool's home); in the web they are available again                                                                                                                                                                  |                   |
| 7   | Under **Out now**, tap **Check in** on an **Overdue** loan                                                                                                | "AT-… returned, N days late."; the loan leaves **Out now** and the pool's overdue count goes down, both in the badges at the top of the open pool (**Overdue**, **On loan** and **Available** change after every loan and return) and on **Loaners** |                   |
| 8   | **Airplane mode** on; **Quick check-out**, the same borrower, scan the third Chromebook (the one refused in step 4)                                         | "No connection. Saved, will send: Lend AT-… to <name>." (the tag the phone learned when it read that label in step 4; a QR label it has never read online says "Lend the device of the scanned label to <name>", never the label's long code) and the banner "1 action waiting to send"; airplane mode off (or **Retry now**): the banner goes, the line becomes "AT-… lent to <name>, due …" and **On loan** at the top goes up by one; **in the web exactly one loan** of that Chromebook                                                       |                   |
| 9   | Open an in-stock asset's card (scan it) and tap **Log a repair**                                                                                          | **Log repair AT-…**: **Date** (today), **Today** / **Yesterday**, **What happened**, details, **Quoted cost (optional)** "In <your currency>.", **Asset status while it is being repaired** with **In repair** selected, **Photos**                                   |                   |
| 10  | Type "Cracked screen", cost `64.50`, take a photo, **Save**                                                                                               | **Repair logged**; **Done**: the card shows status In repair and under **Repairs** "Cracked screen" **Open** "Reported … · <currency> 64.50" with **Close repair**. In the web the repair with its cost and the photo under the repair                              |                   |
| 11  | Tap **Close repair**: "New screen fitted", final cost `80`, **Asset status when done**: Ready to deploy, **Close repair**                                  | **Repair closed**; the card shows Ready to deploy and the repair **Done**. In the web the repair is completed with the final cost                                                                                                                                  |                   |
| 12  | Sign out; sign in as `admin@acme.example` (Asset manager). Scan the new Code128 tag (`AT-09950`)                                                          | "No asset with that label" and a button **Create asset**                                                                                                                                                                                                          |                   |
| 13  | **Create asset**: **Asset tag** is selected; choose a **Category**, a **Model**, a **Location**, take a photo, **Create**                                   | **Asset created** with the tag; the photo is uploaded and checked ("…being checked for viruses…"), then the new asset's card opens **with the photo**; **Back** returns to the camera (not to "No asset with that label"). In the web the asset with that tag, category, model, location and photo                                    |                   |
| 14  | Scan a laptop's **serial number** barcode (or type a serial in **Enter tag manually**) and tap **Create asset**                                           | **Serial number** is selected (the tag is then made automatically); **Cancel** returns to the camera, ready to scan; scanning an **Asset Tracker QR label** that matches nothing shows "This label cannot start a new asset…" and no **Create asset**                                                               |                   |
| 15  | Sign in as `technician@acme.example` and as `viewer@acme.example`; scan the unknown barcode of step 12 (or another unknown code)                          | Both: "No asset with that label" **without** **Create asset**. The viewer has no **Loaner pool** and no **Repairs** on Home and no **Log a repair** on a card                                                                                                       |                   |
| 16  | Sign in as the **location-limited** user (0.3.2 step 9); **Loaner pool**                                                                                  | Only pools inside the location (or none: "There is no active loaner pool you can lend from"); a device outside the location is "No device matches" when scanned; inside it is lent                                                                                  |                   |
| 17  | On the card of the asset checked out in 0.3.3 step 5 (with a photo)                                                                                      | **Custody photos**: "Last check-out, <date> to <person>" with the photo (and "Last check-in" when it has one)                                                                                                                                                      |                   |
| 18  | Dark mode on: the pools, the quick check-out with results, the repair sheet, the create sheet                                                             | Everything follows the dark theme and is readable; the result lines' colours are not the only signal (the words say lent, refused, saved)                                                                                                                         |                   |
| 19  | Larger text: the quick check-out and the repair sheet                                                                                                    | Text grows; nothing is cut off; the chips and buttons stay easy to tap                                                                                                                                                                                            |                   |
| 20  | TalkBack / VoiceOver on: the pools list and the quick check-out                                                                                           | Each pool is read with its counts ("Chromebook cart: 4 available, 5 on loan, 2 overdue"); **Badge number or email**, **Add**, **Light**, the due date chips, the result lines read as they appear                                                                    |                   |

### Wrap-up 0.3.4

- [ ] Steps 1-20 done on an iPhone
- [ ] Steps 1-20 done on an Android phone
- [ ] Step 8: exactly one loan in the web after airplane mode (write down the asset tag)
- [ ] Anything Not OK is written down for Claude

## 0.3.5 checklist: stocktake

Stories M3-STK-01, M3-STK-02 and M3-STK-03 (ED-51, ED-52, ED-53; checked-out assets found during a count, ED-54). About 45 minutes per phone, plus 10 minutes on the
web. Follow [guide 11](../guides/11-stocktake.md) for what each screen does.

- Written for **version 0.3.5**. Before release (AUDIT B.48) the API's stocktake was tested end to end (the snapshot
  rules, scans found / unexpected / unknown, a resent key, **two auditors scanning one stocktake at once**, marks,
  misplaced, completion with history and audit, a resolution that fails, the roles, cancel, a saved filter and a
  category, a site-limited technician, another organisation, the CSV), with a performance budget (200 scans p95 27 ms).
  The app's own stocktake code ran against a fresh stack with both fetch variants: a room started, scans found, again,
  unexpected and unknown, marks, completion with mark lost and move, **a scan whose answer the connection lost, resent:
  counted once**, two phones on one stocktake, an Auditor refused mark lost and move, a Viewer refused, a site-limited
  technician. The real app was walked through Home > Stocktake > New > a room > Start > a scan > the app killed and
  opened again > Finish > Submit. The web was tested against the mock API (with axe in light and dark at three widths)
  and on the real stack. **The camera reading label after label, the vibrations, airplane mode, two real phones, a real
  restart of Expo Go, and how it looks and reads** need the phone: that is this checklist.
- **Before you start**: as for 0.3.4. In the web app as `admin@acme.example`, choose a **room** that holds about 10 to
  20 assets (Assets, filter **Location**), for example one of the demo rooms; print the labels of **ten** of its assets
  and of **one asset registered in another room** (step 4). Note two assets of the room whose labels you will **not**
  scan (steps 6 and 7). **Check out one more asset of the room to a person** (asset page, **Check out**, a person,
  any due date; print its label too) for step 4a: it stays registered in the room. Have a made-up barcode or a label of no asset (any product barcode, or type `NOPE-123`) for step 5.
  A second phone (or a second person with a phone) for step 8. The location-limited user of 0.3.2 step 9 for step 12.
- Words in **bold** are labels on the screen, exactly as written there.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                                                              | You should see                                                                                                                                                                                                                                                             | OK / Not OK, note |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | As `technician@acme.example` on Home look at **What you can do**; tap **Stocktake**                                                                             | **Stocktake** "Audit a room by scanning" is active (no "coming in"); **Stocktakes** with **In progress** (and **Completed** once one is completed) and **+ New**                                                                                                          |                   |
| 2   | **+ New**: **What to count**: **A place**; search and choose your room; **Rooms and shelves below it**: **Include them**; leave the name empty; **Start**         | The counting screen: the name "<room> <today's date>", 0%, "0 of N found" (N = the assets of the room), the counters **Expected N**, **Found 0**, **Missing 0**, **Unexp. 0**, the camera strip, **Finish…**, and the list **Expected, not yet scanned**                    |                   |
| 3   | Scan eight of the ten labels of the room one after another, without stopping                                                                                    | After each, a short vibration and **Last: AT-… Found**; "8 of N found", the percentage goes up; each asset leaves **Expected, not yet scanned**. Scan one of them again: **Already counted**, a different vibration, the counts do not change                              |                   |
| 4   | Scan the label of the asset from **another room**                                                                                                               | **Last: AT-… Unexpected** with a warning vibration, a sheet **Unexpected** "AT-… is registered in <other room>." with **Move to <room>**, **Ignore**, **Flag for review**, **Open the asset**, **Decide later**. Tap **Move to <room>**              |                   |
| 4a  | Scan the label of the asset you **checked out to a person** (it is registered in this room)                                                                     | **Last: AT-…: checked out to <person>, found here** with a warning vibration; a sheet **Checked out** "AT-… is checked out to <person>, but it was found here." with the due date (or **Overdue**) and **Check in here**, **Ignore**, **Flag for review**, **Open the asset**, **Decide later**, and **no Move**. Tap **Flag for review**: in the web (step 7) the row shows **Flagged** and the person; then on the phone open it again from **Unexp.** and tap **Check in here** (the flag goes) |                   |
| 5   | Scan the made-up barcode (or **Enter tag manually**: `NOPE-123`)                                                                                                | **Last: NOPE-123 Unknown** with an error vibration; **Unexp.** counts it; under **Unexp.** it reads "No asset you can see has this code"                                                                                                                                 |                   |
| 6   | Scan the ninth label; on one of the two assets you do **not** scan, tap **Missing** in **Expected, not yet scanned**                                            | The ninth is **Found**; the other moves to **Missing** (counter **Missing 1**); under **Missing** it has **Found** and **Not counted** to take the mark back                                                                                                               |                   |
| 7   | Leave the second unscanned asset alone. In the web as `admin@acme.example`: **Stocktakes**, **In progress**, open the stocktake                                 | The same counts as the phone (within 5 seconds): Found 9, Missing 1, Unexpected 2 (the assets of steps 4 and 4a), Checked out, found here 1, Unknown 1, **Not counted** 2 (the tenth label, scanned in step 8, and the asset you leave alone; plus any other assets of the room you did not print); the tabs **Misplaced** and **Needs attention**; the tab **Checked out, found here** lists the asset of step 4a with "Checked out to <person>" and offers **Check in here** and **Ignore**, never **Move here** |                   |
| 8   | Second phone (signed in as `admin@acme.example`): **Stocktake**, open the same stocktake under **In progress**; scan the tenth label on that phone, then an asset the first phone already counted | Second phone: the tenth is **Found**; the one already counted is **Already counted** (nothing changes). First phone (pull or wait): the tenth is found there too; **no asset is counted twice**                                                     |                   |
| 9   | First phone: **Airplane mode** on; scan one label not yet counted (or scan the tenth again on this phone if all are counted)                                     | **Last: the scanned label Saved** (or **Last: AT-… Saved** for a label this phone has already counted online; never the label's long code) and "1 scan saved on this phone: counted when back online"; airplane mode off (or **Retry now**): the line goes and **Last:** names the tag, a label not yet counted goes up by one, the tenth again reads **Already counted** (no change); **in the web the asset is counted once** |                   |
| 10  | Close Expo Go completely (swipe it away) and open it again; sign in if asked                                                                                    | The app opens the stocktake you were counting by itself (or Home shows **Stocktake in progress** with **Continue the stocktake**); the counts are the same as before, the **Move** choice of step 4 is still there                                                       |                   |
| 11  | **Finish…**: read the summary; under **The 2 missing assets** choose **Mark the 2 missing as lost** (the marked one and the one never scanned; more if the room had other unprinted assets); type a note; **Submit** | **Before you submit**: **Found**, **Missing 1**, **Not counted yet 1**, **Unknown codes 1**, **Checked out, found here 1**, **Unexpected assets** "1 to move here, 1 to check in here"; then **Submitted** with what was applied. In the web: the stocktake under **Completed**; the two missing assets **Lost**, the unexpected asset now in your room, the asset of step 4a **checked in** in your room (no holder any more; **History**: "Checked in" with the stocktake's name), each with the stocktake's name in its **History** |                   |
| 12  | Sign in as `viewer@acme.example`; look at Home. Then sign in as the **location-limited** user; **Stocktake**, **+ New**                                         | Viewer: no **Stocktake** on Home; in the web no **Stocktakes** in the sidebar. Limited user: **Place** must be chosen (a saved filter alone is refused); only places inside their location can be counted; scanning an asset **outside** the location reads **Unknown**, like a made-up code   |                   |
| 13  | In the web as `admin@acme.example`: open the completed stocktake; **Export variance (CSV)**; open the file                                                      | Each item with its result, where it is registered and where it was counted, and what was done (**Mark lost**, **Move here**, **Ignore**) with **done** or **failed**; the CSV lists the same rows                                                                        |                   |
| 14  | Dark mode on: the stocktakes list, the counting screen with the camera, the unexpected sheet, **Finish…**                                                       | Everything follows the dark theme and is readable; the counters and the **Last:** word are not told apart by colour only (the words say Found, Already counted, Unexpected, Unknown, Saved)                                                                                 |                   |
| 15  | Larger text: the counting screen and **Finish…**; scroll a long **Expected, not yet scanned** list                                                              | Text grows; nothing is cut off; **Found** and **Missing** on each row stay easy to tap; scrolling stays smooth                                                                                                                                                              |                   |
| 16  | TalkBack / VoiceOver on: the counting screen, a scan, the unexpected sheet                                                                                      | The progress is read ("… percent. 8 of N found."), each counter with its number, the **Last:** line with its answer when a scan arrives; the sheet's buttons are reachable over the camera and read by name                                                               |                   |

### Wrap-up 0.3.5

- [ ] Steps 1-16 done on an iPhone
- [ ] Steps 1-16 done on an Android phone
- [ ] Step 8: no asset counted twice with two phones (write down the counts on both)
- [ ] Step 9: the scan made in airplane mode counted exactly once in the web (write down the asset tag)
- [ ] Step 11: the assets marked lost and moved show it in their History
- [ ] Step 4a: the checked-out asset said who holds it, offered no Move, and was checked in once (its History has one "Checked in")
- [ ] Anything Not OK is written down for Claude

## 0.3.6 checklist: the app redesigned

The redesign of [docs/design/mobile-dark-redesign](../design/mobile-dark-redesign/README.md) (ED-55): every screen in
the new look, **Appearance** on Me (Theme and Accent colour), five tabs with **Assets**, Home counts and trend. About 40
minutes per phone, plus 5 minutes on the web. [Guide 10](../guides/10-mobile-app-testing.md) step 5 describes the tabs
and Appearance.

- Written for **version 0.3.6**. Before release (AUDIT B.49) the new `GET /v1/assets/summary` was tested end to end
  (each count equal to the web list's total with the same filter, another organisation never counted, a site-limited
  user, the roles, the 12-week trend with backdated and archived assets), directly and through PgBouncer, with a
  performance check. The app's unit tests cover every screen in light and dark, the theme and accent choices and their
  memory, the tab rules, the Assets list and Home's counts with their offline states; the real app was walked against a
  fresh stack with both fetch variants (Home's counts, the Assets tab, the Loaners tab). Every colour pair was checked
  for WCAG AA in both schemes and every accent. **How it looks and feels on a real screen, the fonts, the icons, the
  status bar, switching the phone's own dark mode, the tab bar over the home indicator, and scrolling** need the
  phone: that is this checklist.
- **Before you start**: as for 0.3.5 (Expo Go connected to your server). Know how to switch the phone's own dark mode.
  In the web app as `technician@acme.example`, note the asset totals of `/assets` (no filter), `/assets?state_type=deployable`, `/assets?assigned=yes`, `/assets?overdue=1` and `/assets?state_type=undeployable` (the dashboard's tiles open the same lists) for step 3.
- Words in **bold** are labels on the screen, exactly as written there.

| Phone (model, iOS / Android version) | Expo Go version | Date | Tester |
| ------------------------------------ | --------------- | ---- | ------ |
|                                      |                 |      |        |

| #   | Do                                                                                                                       | You should see                                                                                                                                                                                                                     | OK / Not OK, note |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1   | Phone in **light** mode. Open the app: **Connect** (use another server if needed), **Sign in** with the two-step code    | Light screens in the new look: the gradient **Continue** and **Sign in** buttons, **‹ Change server** at the top, the code field; Inter text (not the phone's own font) after a moment                                            |                   |
| 2   | Sign in as `technician@acme.example`; look at **Home**                                                                   | **Hello, …**, the coloured card **Assets in your scope** with a number and a line, four tiles **Available**, **On loan**, **Overdue**, **Not deployable** (named **In repair** before 0.5.1), **What you can do** as tiles, **Recently changed** with status pills         |                   |
| 3   | Compare Home's numbers with the web totals noted before you started                                                      | Total = no filter; **Available** = `state_type=deployable`; **On loan** = `assigned=yes`; **Overdue** = `overdue=1`; **Not deployable** = `state_type=undeployable`. Check an asset out in the web, pull Home down: **On loan** goes up by one                            |                   |
| 4   | The tab bar: tap **Home**, **Assets**, the raised **Scan** button, **Loaners**, **Me**                                   | Five tabs with icons; the current one is coloured; the Scan button sits raised in the middle; the bar is above the phone's home indicator or buttons and covers no content (scroll each tab to its end)                            |                   |
| 5   | **Assets**: type part of a name or a tag; tap the chips **Available**, **On loan**, **Overdue**, **Not deployable**, **All**; scroll to the end; pull down; tap an asset | The list narrows as you type; each chip shows only those assets (their pills agree); more assets load as you scroll; pull down refreshes; a tap opens the asset card, **Back** returns to the list                       |                   |
| 6   | **Me** > **Appearance** > **Theme**: **Dark**, then **Light**, then **System**                                           | The whole app changes at once, the status bar too (light icons on dark, dark icons on light); with **System** it follows the phone                                                                                                 |                   |
| 7   | With **System** chosen, switch the phone's own dark mode on and off (app open, then app in the background)               | The app follows the phone each time, without a restart                                                                                                                                                                             |                   |
| 8   | **Me** > **Appearance** > **Accent colour**: try **Teal**, **Blue**, **Orange**, **Green**, then **Violet-pink**, in light and in dark | Buttons, the Scan button, the current tab, Home's card and links take the colour at once; white text on buttons stays easy to read; **status pills keep their colours** (Ready, Checked out, On loan, In repair, Overdue) |                   |
| 9   | Close Expo Go completely and open the app again                                                                          | The theme and accent you chose last are still set                                                                                                                                                                                  |                   |
| 10  | Walk the screens in **dark**: Scan (camera), an asset's card, **Check out** sheet, the done screen with **Undo**, **Check in** with a condition, **Log a repair** | Each in the new look as in the design; tags in a monospaced font; wording and buttons as before 0.3.6; the camera view stays black with white text                                                                       |                   |
| 11  | Same in **light**: **Loaners** tab, a pool's quick check-out, **Bulk check-in**, the retry queue (airplane mode, check something in, open **Waiting to send**) | Readable in light; the pool gauges show Available, On loan, Overdue; the queue's cards and banners have icons; airplane mode off sends the action as before                                                                 |                   |
| 12  | **Stocktake** (Home), **+ New**, start one, scan, **Finish…**; then a scan of an unknown code (Quick create as `admin@acme.example`) | The screens without a design use the same look (cards, pills, the progress bar, the sheet); behaviour as in 0.3.5                                                                                                     |                   |
| 13  | Airplane mode on, open **Home** and pull down; sign out and in again with airplane mode still on                         | First: the last counts with **Last known counts: the server cannot be reached.**; after signing in again offline: dashes and **Counts not available**; no crash                                                                    |                   |
| 14  | Sign in as `viewer@acme.example`                                                                                         | No **Loaners** tab; **Assets** is there; the raised **Scan** button is still exactly in the middle of the bar (Home, Assets on its left, Me alone centred on its right); Home has the counts but no Stocktake or custody tiles                                                                                                                                     |                   |
| 15  | Larger text (phone setting) on Home, Assets and Me                                                                       | Text and icons grow; nothing is cut off; the four count tiles and the action tiles stay readable                                                                                                                                   |                   |
| 16  | TalkBack / VoiceOver on: the tab bar, Home's counts, **Appearance**                                                      | Tabs read by name and whether selected (the middle one is **Scan**); the counts read as "Available: 842"; Theme and Accent colour options read as radio buttons with their state                                                   |                   |
| 17  | In the web app: open the dashboard and the asset list                                                                    | The web looks exactly as before (0.3.6 changes only the phone)                                                                                                                                                                      |                   |

**Update required and Me > About** (ED-56, M3-QA-02 / M3-QA-03; added 2026-12-03, AUDIT B.52). Tested before release
with API unit and e2e tests (direct and through PgBouncer), the app's unit tests and the live tests with an app older
than the server's minimum (both fetch variants). On the phone: about 15 minutes. Your app is version **0.3.5** until
the 0.3.6 release bumps it (Me > **App version** shows which). To make the server need a newer app, add a line to the
`.env` next to `docker-compose.yml` on the PC and restart only the API: `MOBILE_MIN_APP_VERSION=9.0.0`, then
`docker compose up -d api` (undo: delete the line, run `docker compose up -d api` again). For the banner:
`MOBILE_LATEST_APP_VERSION=9.0.0` (without the minimum line).

| #   | Do | You should see | OK / Not OK, note |
| --- | -- | -------------- | ----------------- |
| 18  | **Me**: scroll to the card under the scan timings | **App version** with the number, **Privacy policy** "Not published yet", **Help and support** "Ask your organisation's administrator" (both become links once the pages are published) |  |
| 19  | On the PC add `MOBILE_LATEST_APP_VERSION=9.0.0`, `docker compose up -d api`; on the phone switch tabs, then open **Home** | **A newer version is available**: "Version 9.0.0 is out; this phone has 0.3.x. Load the newer version of the project in Expo Go." with **Not now**; Me > **App version** shows **9.0.0 available**. Tap **Not now**: the banner goes, and stays away after closing and reopening the app |  |
| 20  | Replace that line with `MOBILE_MIN_APP_VERSION=9.0.0`, `docker compose up -d api`. On the phone: airplane mode on, check an asset in (it waits in the queue), airplane mode off, switch tabs | The whole screen is **Update required**: "This phone has version 0.3.x. The server needs version 9.0.0 or newer.", **Nothing is lost**: "1 action is kept on this phone and will be sent after you update.", the Expo Go instructions and **Check again**. The web app works as before |  |
| 21  | Delete the line on the PC, `docker compose up -d api`; on the phone tap **Check again** | The app is back where it was, still signed in; the waiting check-in is sent (the queue is empty; on the web the asset is checked in exactly once) |  |

**Eight accent colours and the splash screen** (founder's change request 2026-12-03; ED-55 note, AUDIT B.49). Tested
before release with the contrast test (every preset in both schemes) and the app's unit tests (the grid, the stored
choice, the launch screen with and without Reduce motion); the art is a **placeholder** until the brand (F-15). On the
phone: about 10 minutes. Reload the project in Expo Go first (shake, **Reload**) so the new code is loaded.

| #   | Do | You should see | OK / Not OK, note |
| --- | -- | -------------- | ----------------- |
| 22  | **Me** > **Appearance** > **Accent colour**, in dark and in light | Eight colours in **two full rows of four** equal tiles: Violet-pink, Teal, Blue, Orange / Green, **Rose**, **Purple**, **Graphite**; no tile alone on a row. Try each new one: buttons, the Scan button, the current tab and Home's card take it, white text stays easy to read, status pills keep their colours. The colour you had chosen before this update is still selected. With the largest text size (or on a small phone) the grid becomes four rows of two, still equal |  |
| 23  | Close Expo Go completely and open the project again, once with the phone in dark mode and once in light (Theme **System**); then set Theme **Dark** with the phone in light mode and open it again | After Expo Go's own loading screen: the tag mark and **Asset Tracker** with a small spinner on the app's background (dark navy or light grey), then a short fade into the first screen; no white flash between them. With Theme **Dark** the launch screen is dark even though the phone is light |  |
| 24  | Turn on **Reduce motion** (iPhone: Accessibility > Motion) or **Remove animations** (Android: Accessibility); with TalkBack / VoiceOver on, open the app again | The launch screen goes without a fade; the screen reader says "Asset Tracker, loading" once and then reads the first screen; focus never stays stuck on the launch screen |  |

### Wrap-up 0.3.6

- [ ] Steps 1-24 done on an iPhone
- [ ] Steps 1-24 done on an Android phone
- [ ] Steps 19-21: the `.env` lines removed again afterwards
- [ ] Step 3: Home's numbers equal the web's (write both down)
- [ ] Step 8: every accent readable in light and dark (note any that is hard to read)
- [ ] Anything that differs from the design you want changed is written down for Claude

## 0.3.7 checklist: web camera scanning

Story M3-WEB-01 (ED-57): **Scan with camera** in the web app, beside the field of the **Scan assets** panel, in
stocktake counting and at the loan desk. About 25 minutes on the PC with its webcam, plus 5 minutes with a phone.
Guides [3](../guides/03-print-and-apply-labels.md) (step 6), [4](../guides/04-run-a-loaner-day.md) and
[11](../guides/11-stocktake.md) describe the button.

- Written for **version 0.3.7**. Before release (AUDIT B.53) the camera window was tested with unit tests (the choice
  between the browser's detector and the ZXing fallback, every problem message, the camera stopped on Close, Escape,
  a page change and after a single read, a label held in view counted once) and in Chrome against the mock API with a
  painted picture as the camera: the real ZXing decoder read a QR from it in stocktake counting, the browser-detector
  path opened an asset from the panel, and a blocked camera was explained. **A real webcam, a printed label, real
  lighting, Firefox, and a phone browser** are not covered: that is this checklist.
- **Before you start**: the stack and the web app running as usual, the web app open at **`http://localhost:3001`** on
  the PC (the camera works only on `localhost` or `https://`; see step 11). A webcam (built in or USB). Print the labels
  (QR) of **four** assets: two of them **checked out** to someone (steps 5), two **ready** and in one room (step 7),
  plus the label of one loaner-pool device that is **available** (step 8). A product barcode (any packaging) for step 7.
  Chrome or Edge; Firefox too if you have it (step 10).
- Hold a label about 15 to 25 cm from a laptop webcam, flat and well lit; fixed-focus webcams blur closer than that.
- Words in **bold** are labels on the screen, exactly as written there.

| PC (model, Windows / macOS version) | Webcam | Browser and version | Date | Tester |
| ----------------------------------- | ------ | ------------------- | ---- | ------ |
|                                     |        |                     |      |        |

| #   | Do | You should see | OK / Not OK, note |
| --- | -- | -------------- | ----------------- |
| 1   | Sign in as `admin@acme.example`; press the scan button in the top bar (**Scan assets**) | The panel **Scan assets** with the field and, beside it, **Scan with camera** |  |
| 2   | **Scan with camera**; when the browser asks for the camera, choose **Block** (or **Don't allow**) | The window **Scan with camera** says **Camera access is blocked** with what to do and **Try again**; nothing else breaks (close it: the panel's field still takes typed tags) |  |
| 3   | Allow the camera for the site (the camera icon in the address bar, **Allow**), then **Try again** | The live picture, **Point the camera at the label**, and under it **Looking for a code**; the webcam light is on |  |
| 4   | Panel mode **Open each asset**. Hold one printed label in front of the webcam | Within a second or two the window closes, the asset's page opens (as when the tag is typed) and the **webcam light goes off** |  |
| 5   | Open the panel again, mode **Check in**; **Scan with camera**; hold one checked-out asset's label for about 5 seconds, then the other | The window stays open; the first label shows "AT-… checked in." **once** although it stayed in view; the second at once. **Close**: the light goes off and the panel's **Scanned** list has both |  |
| 6   | In the camera window open **Scan timings** | "Last 3: … ms", "Median of 3: … ms", and "Decoding a frame: median … ms with" **ZXing (WebAssembly)** (Chrome / Edge on Windows, Firefox) or **the browser's own detector** (Chrome on a Mac); the note says it is kept on this device only and never sent. Write down the median for the native-vs-web comparison |  |
| 7   | **Stocktakes** > **New stocktake** of the room of the two ready assets; **Scan with camera**; hold one label 5 seconds, then the other, then the product barcode | Each label once: "Found AT-…" in the camera window and the counts go up (Found 2, not 3); the product barcode: "Unknown code: …". **Close**: the page's result line shows the last answer and the counts match |  |
| 8   | **Loaners** > **Loaner desk** (Lend): **Scan with camera**, hold the pool device's label; **Close**. Then **Return**: **Scan with camera** on the same label after lending it | Lend: the device is in **Devices to lend** (lend it to someone as usual). Return: "… returned." in the camera window and in the desk's log |  |
| 9   | Keyboard only: Tab to **Scan with camera**, Enter; Tab through the window; Escape | Every control is reached and named (**Close**, and **Scan timings**); Escape closes the window, the webcam light goes off, focus is back on **Scan with camera** |  |
| 10  | (If installed) **Firefox** at `http://localhost:3001`: repeat step 4 | Firefox asks for the camera once; the label opens the asset (Firefox has no built-in detector: the ZXing decoder is downloaded the first time, about 1 MB) |  |
| 11  | On a phone on the same Wi-Fi, open the web app at the PC's address (`http://192.168.x.x:3001`, see getting-started section 4), sign in, tap the top bar's scan button, **Scan with camera** | **The camera needs a secure address**: browsers only offer the camera on `https://` or `http://localhost`; it names the address and says to use the Asset Tracker app (or https). The phone is **not** asked for the camera. This is expected until the web app is served over https (M4 Cloud beta) |  |
| 12  | Dark mode (the theme button in the top bar): open the camera window again | Readable in dark; the coloured answers (found, warning, unknown) still say in words what happened |  |

### Wrap-up 0.3.7

- [ ] Steps 1-12 done in Chrome or Edge (and step 10 in Firefox if you have it)
- [ ] Step 5 and step 7: a label held in view counted once (write down the counts)
- [ ] Step 6: the scan timings' median written down (for M3-QA-04, the comparison with the phone's Me > **Scan timings**)
- [ ] Step 11: the phone browser on the LAN address explained the secure-address rule instead of failing silently
- [ ] Not covered yet, when an https address exists (Cloud beta): an **iPhone in Safari** and an **Android phone in Chrome** (with **Turn the light on**) reading labels
- [ ] Anything Not OK is written down for Claude
