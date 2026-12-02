# M3 phone checklist: 0.3.1, 0.3.2, 0.3.3 and 0.3.4

The first mobile release (stories M3-MOB-01, M3-MOB-03, M3-MOB-04, M3-MOB-05, M3-AUTH-01). You run it on your own
phone(s) through **Expo Go**, following [guide 10](../guides/10-mobile-app-testing.md), and mark every step **OK** or
**Not OK** with a note. About 30 minutes; do it on an iPhone and on an Android phone if you have both.

Automated run without a phone, with what is left for the phone per step: [m3-checklist-run-2026-12-01.md](m3-checklist-run-2026-12-01.md).

**0.3.2** (scan a label, see the asset) adds [its own checklist](#032-checklist-scan-a-label), and **0.3.3** (check out,
check in, transfer, photos, the retry queue) [another](#033-checklist-check-out-check-in-transfer), and **0.3.4** (loans,
returns, repairs, quick-create) [a third](#034-checklist-loans-repairs-quick-create), at the end of this page.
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
| 6   | On the phone tap **Scan setup QR**, allow the camera, point it at the code                                                                                         | The app connects by itself and shows **Sign in**                                                                                                       |                   |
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
  three Chromebooks that are **in** (Available) and of one other asset that is **not** in a pool; set one Chromebook's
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
| 4   | Scan the three Chromebook labels one after another (QR or barcode)                                                                                        | After each scan a vibration and a line under **This session**: "AT-… lent to <name>, due …" (three lines). In the web the three are on loan to that person                                                                                                         |                   |
| 5   | Scan the label of the asset that is **not in a pool**, then the **In repair** Chromebook                                                                  | "AT-… is not in this loaner pool. Add it to the pool first." and "AT-… is In repair and cannot be lent. Choose another device."; nothing is lent                                                                                                                  |                   |
| 6   | Tap **Bulk check-in** (the choice at the top); scan two of the three lent Chromebooks                                                                     | "AT-… returned." for each (they go back to the pool's home); in the web they are available again                                                                                                                                                                  |                   |
| 7   | Under **Out now**, tap **Check in** on an **Overdue** loan                                                                                                | "AT-… returned, N days late."; the overdue count goes down                                                                                                                                                                                                       |                   |
| 8   | **Airplane mode** on; **Quick check-out**, the same borrower, scan the third returned-or-free Chromebook                                                   | "No connection. Saved, will send: Lend AT-… to <name>." and the banner "1 action waiting to send"; airplane mode off (or **Retry now**): the banner goes; **in the web exactly one loan** of that Chromebook                                                       |                   |
| 9   | Open an in-stock asset's card (scan it) and tap **Log a repair**                                                                                          | **Log repair AT-…**: **Date** (today), **Today** / **Yesterday**, **What happened**, details, **Quoted cost (optional)** "In <your currency>.", **Asset status while it is being repaired** with **In repair** selected, **Photos**                                   |                   |
| 10  | Type "Cracked screen", cost `64.50`, take a photo, **Save**                                                                                               | **Repair logged**; **Done**: the card shows status In repair and under **Repairs** "Cracked screen" **Open** "Reported … · <currency> 64.50" with **Close repair**. In the web the repair with its cost and the photo under the repair                              |                   |
| 11  | Tap **Close repair**: "New screen fitted", final cost `80`, **Asset status when done**: Ready to deploy, **Close repair**                                  | **Repair closed**; the card shows Ready to deploy and the repair **Done**. In the web the repair is completed with the final cost                                                                                                                                  |                   |
| 12  | Sign out; sign in as `admin@acme.example` (Asset manager). Scan the new Code128 tag (`AT-09950`)                                                          | "No asset with that label" and a button **Create asset**                                                                                                                                                                                                          |                   |
| 13  | **Create asset**: **Asset tag** is selected; choose a **Category**, a **Model**, a **Location**, take a photo, **Create**                                   | **Asset created** with the tag; the photo is uploaded and checked ("…being checked for viruses…"), then the new asset's card opens **with the photo**. In the web the asset with that tag, category, model, location and photo                                    |                   |
| 14  | Scan a laptop's **serial number** barcode (or type a serial in **Enter tag manually**) and tap **Create asset**                                           | **Serial number** is selected (the tag is then made automatically); scanning an **Asset Tracker QR label** that matches nothing shows "This label cannot start a new asset…" and no **Create asset**                                                               |                   |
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
