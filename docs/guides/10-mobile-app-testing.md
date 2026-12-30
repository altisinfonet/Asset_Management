# 10. Try the mobile app on your phone (Expo Go)

For: the founder and anybody testing the mobile app before it is in the App Store or Google Play. Version **0.3.6**
(sign in and the home screen since 0.3.1, **the app opens straight on Sign in with the server address built in**
since 0.6.1; **scan a label and see the asset** since 0.3.2; **check out,
check in and transfer with photos**, and actions kept and sent later when there is no connection, since 0.3.3; **loans and
returns by scanning, the repair log and creating an asset from an unknown label** since 0.3.4; stocktake since 0.3.5;
**the new look, five tabs with an Assets list, Home counts, and Light / Dark / System with an accent colour** since
0.3.6). You run the
app's code on this PC and open it on your phone with **Expo Go**, Expo's free test app. No developer account, cable or
emulator is needed.

## Before you start

- **A phone** (iPhone with iOS 16.4 or later, or Android 7 or later) and **this PC** (`192.168.1.101`) on the **same
  Wi-Fi network**. A guest network usually keeps devices apart: use the normal one.
- **Expo Go for SDK 58** on the phone: install or update **Expo Go** from the App Store (iPhone) or Google Play (Android).
  Expo Go always runs the newest Expo SDK only; this app is built on SDK 58, so an older Expo Go says the project is
  incompatible (see "If something goes wrong"). Open Expo Go once and allow what it asks (local network on iPhone).
- **The server with 0.3.4 running** on this PC (docker compose, as for the web app), so the API answers at
  `http://192.168.1.101:3000`. After pulling a new version, rebuild it once: `docker compose up -d --build` (in the
  repository folder; 0.3.4 has no new migration, the rebuild only updates the version the server reports). Check it
  from the phone's browser: `http://192.168.1.101:3000/v1/capabilities` shows a short text starting with
  `{"product":"assettracker"`.
- **Pictures on the asset card** (optional): give an asset a photo in the web app: open the asset, **Edit**, under
  **Photo** click **Add photo** and pick a picture (JPEG, PNG, WebP or GIF), wait until it says **Ready** (the file is
  checked for viruses), then **Save**; the asset page shows the photo at the top. The phone loads it straight from the
  file storage (MinIO), not through the API, so `.env` needs `S3_PUBLIC_ENDPOINT=http://<PC LAN IP>:9000` (here
  `http://192.168.1.101:9000`) and port 9000 allowed in the Windows firewall for the private network (as for the web
  from another device, see [getting started](../getting-started.md)); without it the card shows "No photo" for assets
  that have one. Restart the stack after changing `.env` (`docker compose up -d`). **The same setting is needed for
  photos taken on the phone (0.3.3)**: the phone uploads them straight to MinIO.
- **The repository** on this PC with its dependencies installed (`pnpm install` in the repository folder).
- **Tell the app where your server is** (once; since 0.6.1). The app has no "which server" screen any more: every Cloud
  customer uses the same address, built into the app (`CLOUD_API_URL` in `apps/mobile/src/lib/config.ts`). For Expo Go
  on this PC, copy `apps/mobile/.env.example` to `apps/mobile/.env` (never committed) and keep the line
  `EXPO_PUBLIC_API_URL=http://192.168.1.101:3001` (the web app with its `/v1` proxy; `http://192.168.1.101:3000`, the
  API itself, works too). Metro reads `.env` when it starts: after changing it, stop Metro and start it again with
  `pnpm --filter mobile start --clear`. Without `.env` the app talks to the Cloud address.

## Steps

1. **Start the app's development server** in a terminal in the repository folder:

   ```
   pnpm --filter "@assettracker/mobile^..." run build
   pnpm --filter mobile start
   ```

   The first line builds the shared packages the app uses (needed once after each update). The second starts Metro in
   LAN mode on port 8081 and prints a **QR code** and an address like `exp://192.168.1.101:8081`. Leave it running.

2. **Open the app on the phone.**
   - **iPhone**: open the **Camera** app, point it at the QR code in the terminal and tap the **Expo Go** banner.
   - **Android**: open **Expo Go**, tap **Scan QR code** and scan the QR code in the terminal.

   The first load builds the app's code and takes up to a minute (a progress bar shows "Bundling"). Later opens are fast.
   If the QR code does not work, type the `exp://192.168.1.101:8081` address in Expo Go (**Enter URL manually**).

3. **The app opens on Sign in** (since 0.6.1; there is no server screen and no setup QR). Under **Sign in** a
   development run shows the address it talks to, for example **to http://192.168.1.101:3001**: if it is not your PC's
   address, fix `apps/mobile/.env` (see "Before you start") and restart Metro with `--clear`. Plain `http://` works
   here because Expo Go runs the app in development mode; the store app uses the Cloud address over `https://`. The
   organisation is chosen at sign-in (an email in several organisations is asked which one) and changed later with
   **Me**, **Organisation**, **Switch**.

4. **Sign in as the technician**: `technician@acme.example`, password `Demo-Passw0rd-2026`, **Sign in**. The home screen
   says **Hello, …**, **Acme … · Technician**, shows **Assets in your scope** on a coloured card with a line of the last
   12 weeks, the **Available**, **On loan**, **Overdue** and **In repair** counts under it (0.3.6; each is the same number
   as the web's asset list with that filter), **What you can do** as tiles (Scan a label, Check out, Check in,
   Transfer, …) and **Recently changed** assets. The cloud button at the top right opens the actions waiting to send.

5. **Look around.** The tabs at the bottom are **Home**, **Assets** (search and filter the assets you may see; tap one
   to open its card), the raised **Scan** button in the middle (the label scanner, below), **Loaners** (the loaner pools;
   only for roles that lend) and **Me** (who you are, the organisation, **Server (development)** in Expo Go only,
   **Scan timings**, **Appearance**, **Sign out**). Under **Appearance**, **Theme** is **System** (follows the phone), **Light**
   or **Dark**, and **Accent colour** is **Violet-pink**, **Teal**, **Blue**, **Orange** or **Green**: the app changes at
   once and remembers it on this phone; status colours (Ready, Checked out, On loan, In repair, Overdue) stay the same.

6. **Get a few labels to scan** (0.3.2). In the web app on the PC, signed in as `owner@acme.example` (or
   `admin@acme.example`): open **Assets**, tick three or four assets, press **Print labels (n)**, choose any sheet
   template, tick **QR code** and **Code 128 barcode**, press **Generate PDF**, then **Open PDF**
   ([guide 3](03-print-and-apply-labels.md) has the details). Print the PDF on **plain paper** at 100 % (no label stock
   needed), or simply leave the PDF open on the PC screen, zoomed so one label is about 3 to 5 cm wide: the phone reads
   it from the screen. For "another organisation's label", do the same signed in as `admin@globex.example` (the Globex
   demo organisation).

7. **Scan a label.** Tap **Scan a label** on Home (or the **Scan** tab). The first time the phone asks for the camera:
   allow it. Hold the phone 10 to 20 cm from a label so the **QR code** is inside the white frame: the phone vibrates
   and the **asset card** opens: the tag, name, status, who has it and until when, **Location**, **Model**,
   **Category**, **Serial**, and **Actions** (what your role may do with this asset now; step 8). Pull down to refresh; **‹ Scan** or **Scan next** goes back to the camera.
   Then cover the QR code with a finger and scan the **barcode** (Code 128) of the same label: the same asset opens.
   - **Light** (top right) turns the torch on for a dark corner.
   - **Enter tag manually** looks up a tag you type (the text under the barcode, for example `AT-00124`).
   - **Continuous scan** keeps the camera open: each label you scan appears in the **Last:** line; tap that line to
     open the card.
   - A Globex label, a made-up code or an asset outside your locations all say **No asset with that label**.
   - **Me**, **Scan timings** shows how long each scan took from the camera reading the label to the card on screen.
   - The label of an asset with a photo (see "Before you start") shows that photo at the top of the card.

8. **Check out, check in and transfer** (0.3.3). On an asset's card the actions are buttons now (only the ones your
   role may do with this asset at this moment).
   - **Check out**: pick **Person** (type two letters of a name, then tap the person; people you checked something out
     to before are under **Recent**), **Location** or **Asset**. **Expected return** is filled in with the
     organisation's default (Settings > Organisation in the web app); the chips **Tomorrow**, **In a week**, **In a
     month**, **No date** change it. Add **Notes** and, if you like, a photo: **Take photo** (the camera) or **Choose
     from gallery**. The photo uploads at once and shows its progress, then "being checked for viruses". Tap **Check
     out**: the done screen shows the result, **Undo** for 10 seconds, **Scan next** and **Done**.
   - **Check in**: choose the **Condition** (for **Poor** or **Damaged** a box says **Needs a repair?**; since 0.3.4 the
     done screen then offers **Log a repair**, step 9), the **Status after check-in**, where it is now (**Location now**, **Change** to pick another
     place), a note and photos, then **Check in**.
   - **Transfer**: hand a checked-out asset straight to someone else in one step.
   - Home's **Check out**, **Check in** and **Transfer** open the scanner: the next label you scan opens that sheet.
   - If someone changed the asset in the meantime (for example checked it out on the web), the sheet says so, names the
     current holder and offers **Back to the card**.
   - **No connection?** Try it: turn on airplane mode and check an asset out. After a few seconds the sheet says "Could
     not reach the server. Saved, will retry"; Home and the card show "1 action waiting to send" with **Retry now** and
     **View**. Turn airplane mode off: the action is sent by itself (or tap **Retry now**), once, even if the first try
     had reached the server. **View** lists what waits; **Discard** removes an action you no longer want.

9. **Loans, returns, repairs and new assets** (0.3.4). Sign in as `admin@acme.example` (the demo **Asset manager**: it
   may also create assets; `technician@acme.example` can do everything here except create). First, in the web app, make
   sure there is a loaner pool with a few devices (**Loaners > Pools**; the demo data has a Chromebook cart) and that a
   person has a **badge number** (the person's **Employee ref**, for example `E-1001`; print it as a barcode or just
   type it).
   - **Loaner pool** on Home (or the **Loaners** tab) lists the pools with **Available**, **On loan** and **Overdue**. Tap a pool.
   - **Quick check-out**: **1. The borrower**: scan their badge with the camera window (or type the badge number or the
     email under it), or search a name under **Or search people**. **Due date** is filled in with the pool's loan length;
     **Tomorrow**, **In a week** and **Pool default** change it (never later than the pool allows). **2. Scan the
     devices**: each device you scan is lent at once and listed under **This session** ("AT-00311 lent to Ana Silva, due
     5 Dec 2026."). A device that cannot go out is listed with the reason: "AT-00400 is In repair and cannot be lent",
     "is not in this loaner pool", "already holds the most devices this pool allows". **Lend next available device**
     lets the pool pick one (the one idle the longest) and tells you which one to hand over.
   - **Bulk check-in** (in a pool, or **Bulk check-in: scan returns** on the pools screen): scan each device as it comes
     back; each is returned at once ("AT-00311 returned, 3 days late." when it was late). **Out now** under the pool
     lists what is still out, with **Overdue** and how many days late, and a **Check in** button each.
   - **Log a repair**: on an asset's card (or Home's **Repairs**, then scan): **Date**, **What happened**, details,
     **Quoted cost** (in your organisation's currency), the status while it is repaired (**In repair** is preselected),
     a photo, **Save**. The card then lists it under **Repairs** with **Close repair**: the finishing date, what was
     done, the final cost and the status it goes back to. A checked-out asset is checked in first (with **Poor** or
     **Damaged**, the check-in's done screen offers **Log a repair**).
   - **Create an asset from an unknown label** (Asset manager and Administrator only): scan a barcode no asset has (for
     example the serial number sticker of a laptop, or a Code 128 tag you printed with a new number). Under "No asset
     with that label" tap **Create asset**: choose whether the code is the **Asset tag**, the **Serial number** or
     neither, the **Category** (required), a **Model**, a **Location**, a name and a photo, then **Create**. The photo
     is set as the asset's picture once it is checked for viruses, and the new asset's card opens. A QR code of an
     Axemtra label is never used for a new asset (its code belongs to the server): the app says why.
   - The card also shows the photos of the asset's **last check-out** and **last check-in**.
   - **No connection** works as in step 8 for loans, returns, repairs and new assets: each is saved and sent once when
     the connection is back.

10. **See the phone in the web app.** On the PC, sign in to the web app as `technician@acme.example` and open your
   account's **Security** page: **Signed-in devices** lists the phone as "<phone name> · Mobile app (iPhone or iPad)" or
   "(Android)". Tap **Sign out** next to it. On the phone, pull the app back to the front and change tab: the next request
   signs the phone out and the sign-in screen says why.

11. **Sign in as the owner (two-step).** `owner@acme.example`, same password. The app asks for the **6-digit code**:
   enter the current code from your authenticator app (setup key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, as in the web
   walk-through). The code is sent by itself after the sixth digit. **Use a recovery code** is there too.

12. **"Update required"** (0.3.6). The app tells the server its version with every request. When the server needs a
    newer app, the whole screen becomes **Update required** with the version the phone has and the one needed; actions
    waiting to send are kept and go out after the update. In Expo Go there is no store page: the screen explains how to
    load the newer version (close Expo Go and open the project again). To see it, add `MOBILE_MIN_APP_VERSION=9.0.0` to
    the `.env` on the PC and run `docker compose up -d api`; delete the line and run the command again to go back, then
    tap **Check again**. `MOBILE_LATEST_APP_VERSION=9.0.0` instead shows the gentle **A newer version is available** on
    Home (**Not now** hides it for that version). **App version**, **Privacy policy** and **Help and support** are at
    the bottom of **Me** (**Privacy policy** opens the page on the website).
13. **Switch organisation** (0.4.0). When your email has a login in two or more organisations (each organisation
    invited the same address and you accepted each invitation), the **Organisation** row on **Me** says **Switch**. Tap
    it: only your other organisations are listed. Pick one, read what the switch clears, and tap **Switch to ...**. If
    your login there uses two-step verification, enter the code of **that** login (or one of its recovery codes); no
    password is asked. The app shows "Switching organisation" for a moment and opens **Home** of the other
    organisation. The scan timings and the last Home counts are cleared; a stocktake stays on the server. If actions
    are still waiting to be sent, the app says "N actions are waiting to be sent" and offers **Open the queue**: send
    them (or discard what failed) first, so nothing goes to the wrong organisation. How to give one email logins in two
    organisations on the local stack: [the 0.4.0 checklist](../acceptance/m4-checklist.md#040-checklist-switch-organisation).
14. **Sign out** on the **Me** tab. The app goes back to **Sign in**; the web app's Security page no longer lists the phone.
    If actions are still waiting to be sent, the app first says how many and offers **Cancel** or **Sign out anyway**,
    which deletes them from the phone.
    **Sign in with Google / Microsoft** (from 0.8.11, ED-105): the buttons appear under the form only when the server
    has the provider switched on, so on the local stack there are none. Test them on the test server with real accounts:
    the provider sends the phone back to the server's web address, which a laptop on your Wi-Fi does not have. In
    **Expo Go on Android** the window cannot come back to the app (Expo Go does not own the app's `assettracker://`
    address): close it and you are back on the form. On an iPhone, in a development build or in the store app it comes
    back.

15. When you are done, stop Metro with **Ctrl+C** in the terminal.

Tick the steps in [the phone checklist](../acceptance/m3-checklist.md): the 0.3.1 steps and the
[0.3.2 checklist](../acceptance/m3-checklist.md#032-checklist-scan-a-label), the
[0.3.3 checklist](../acceptance/m3-checklist.md#033-checklist-check-out-check-in-transfer) and the
[0.3.4 checklist](../acceptance/m3-checklist.md#034-checklist-loans-repairs-quick-create).

## If something goes wrong

- **"Project is incompatible with this version of Expo Go"** or "SDK 58 is not supported": update Expo Go from the store.
  Expo Go supports only the newest SDK; if the store's Expo Go is already newer than SDK 58, tell Claude: the app is moved
  to the new SDK.
- **The QR code opens nothing, or Expo Go spins and says it could not connect**:
  - the phone and the PC must be on the same Wi-Fi (not a guest network, not mobile data);
  - **Windows firewall**: allow Node.js on private networks when Windows asks the first time; or open the ports once in an
    administrator PowerShell:
    `New-NetFirewallRule -DisplayName "Expo Metro 8081" -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow -Profile Private`
    and the same for ports `3001` (the web app with `/v1`) and `3000` (the API). The Wi-Fi network must be set to **Private** in Windows settings;
  - last resort, a tunnel through the internet: `pnpm --filter mobile start:tunnel` (slower; the first run installs a
    helper).
- **Sign in says it cannot reach the server**, or Sign in names `https://app.axemtra.com` instead of your PC:
  `apps/mobile/.env` is missing or Metro was not restarted after it changed (`pnpm --filter mobile start --clear`).
  Then open the address it names plus `/v1/health` (for example `http://192.168.1.101:3001/v1/health`) in the phone's
  browser. If that fails too, the stack is not running or the port is blocked (firewall, above: open `3001` and `3000`).
- **"Update required"**: the server is newer than the app's code: pull the latest code and restart Metro.
- **"The email or password is incorrect"** for the demo users: the stack was started without the demo data; see
  [getting started](../getting-started.md) (`SEED_DEMO_DATA`).
- **The 6-digit code is refused**: the phone's clock or the PC's clock is off by more than a minute, or the code was
  already used: wait for the next code.
- **A red error screen in Expo Go**: shake the phone (or press `r` in the terminal) to reload. If it stays, copy the
  first lines of the message to Claude.
- **The Scan tab says the camera is turned off**: the camera was refused for Expo Go. Tap **Open settings**, allow
  **Camera** for Expo Go, and come back to the app; or use **Enter tag manually**.
- **The camera does not read a label**: hold it steady 10 to 20 cm away, with the whole code inside the frame; use
  **Light** in a dark place; on a PC screen, zoom in and lower the screen's brightness if it glares. Glossy paper under a
  lamp reflects: tilt it a little. Small Code 128 barcodes are harder than QR codes; the QR code is the label's main
  code.
- **"No asset with that label" for a label you just printed**: you are signed in to another organisation (Acme vs
  Globex) or as a user limited to other locations; or the label belongs to an asset that was deleted. The tag typed by
  hand behaves the same.
- **The card shows "No photo" for an asset that has a picture**: see `S3_PUBLIC_ENDPOINT` under "Before you start":
  it must be the PC's LAN address with port 9000 (not `localhost`), port 9000 must be open in the firewall, and the
  stack restarted after the change. A photo added before the change shows too (the address is chosen when the link is
  made, every time the card opens). Opening `http://192.168.1.101:9000` in the phone's browser must answer (an "Access
  Denied" XML page is fine).

- **A photo stays at "Uploading 0%" or says "Could not upload"**: the phone cannot reach MinIO: the same fix as for
  "No photo" above (`S3_PUBLIC_ENDPOINT` on the PC's LAN address with port 9000, the firewall, a restart). The check-out
  itself still works without the photo.
- **"1 action waiting to send" does not go away** with the connection back: the server is not reachable from the phone
  (check `http://192.168.1.101:3000/v1/health` in the phone's browser); tap **Retry now** after fixing it. An action
  that says **failed** was refused by the server (for example the asset was checked out on the web meanwhile): open the
  asset, then **Discard** it in **View**.
- **"Nobody matches" for a badge** (0.3.4): the badge number is the person's **Employee ref** in the web app (People,
  the person, Edit); the person must be active and inside your locations. Search by name instead.
- **No "Create asset" under "No asset with that label"**: only an Asset manager or Administrator may create assets; a
  scanned Axemtra QR label is never used for a new asset.
- **"Loaner pool" is missing on Home, and there is no Loaners tab**: your role cannot lend (a Viewer or Auditor); sign
  in as the technician or the asset manager.
- **Home shows dashes instead of counts, or "Last known counts"** (0.3.6): the server could not be reached; pull Home
  down to try again. Dashes mean no counts were read since you signed in.
- **The app is dark although the phone is light** (0.3.6): **Me**, **Appearance**, **Theme** is set to **Dark**; choose
  **System** to follow the phone.

## Good to know

- Nothing secret is kept outside the phone's secure storage (iOS Keychain, Android Keystore). Signing out, or being
  signed out from the web, deletes the sign-in from the phone.
- A phone stays signed in while it is used at least once a month (90 days at most), and it can always be signed out from
  the web app's **Security** page (or by an administrator, under **Users**, **Sessions**).
- The scan timings stay on the phone (until sign-out) and contain no codes or asset names.
- Actions waiting to be sent and their photos are kept in the app's own storage on the phone (no password or sign-in
  token in them) and are deleted when you sign out or are signed out. An action is sent again only with the same retry
  key, so the server never applies it twice. The queue is not sent while the app is closed: it goes when you open the
  app again. On an iPhone a photo upload continues for a while in the background; if the app is closed it is sent again
  on the next start.
- Stocktake arrived in 0.3.5: see [guide 11](11-stocktake.md).
- **Notifications on this phone** (Me, 0.8.5) cannot be tried in Expo Go: on Android, Expo Go cannot receive remote
  notifications since Expo SDK 53, and the app needs an EAS project id that only an Expo account gives. In Expo Go the
  setting says so and stays off. It works in a development or store build: see
  [guide 29](29-phone-notifications.md).
- The theme and accent colour are kept on the phone only (not in your account): another phone, or the app after it is
  deleted and installed again, starts with System and Violet-pink.
- Not in 0.3.4: extending a loan (web only), a forced check-in to open a repair (web only too), a beep on a scan (the phone vibrates instead), unlocking with Face ID or a fingerprint (later,
  optional) and store builds. There is no server choice on the phone at all since 0.6.1 (plan decision 32: one Cloud
  address for everyone).

Related: [the phone checklist](../acceptance/m3-checklist.md) · [Print and apply labels](03-print-and-apply-labels.md) · [Getting started](../getting-started.md)
