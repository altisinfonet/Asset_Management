# 10. Try the mobile app on your phone (Expo Go)

For: the founder and anybody testing the mobile app before it is in the App Store or Google Play. Version **0.3.2**
(connect to a server, sign in, the home screen since 0.3.1; **scan a label and see the asset** since 0.3.2). You run the
app's code on this PC and open it on your phone with **Expo Go**, Expo's free test app. No developer account, cable or
emulator is needed.

## Before you start

- **A phone** (iPhone with iOS 16.4 or later, or Android 7 or later) and **this PC** (`192.168.1.101`) on the **same
  Wi-Fi network**. A guest network usually keeps devices apart: use the normal one.
- **Expo Go for SDK 58** on the phone: install or update **Expo Go** from the App Store (iPhone) or Google Play (Android).
  Expo Go always runs the newest Expo SDK only; this app is built on SDK 58, so an older Expo Go says the project is
  incompatible (see "If something goes wrong"). Open Expo Go once and allow what it asks (local network on iPhone).
- **The server with 0.3.2 running** on this PC (docker compose, as for the web app), so the API answers at
  `http://192.168.1.101:3000`. After pulling a new version, rebuild it once: `docker compose up -d --build` (in the
  repository folder; 0.3.2 has no new migration, the rebuild only updates the version the server reports). Check it
  from the phone's browser: `http://192.168.1.101:3000/v1/capabilities` shows a short text starting with
  `{"product":"assettracker"`.
- **Pictures on the asset card** (optional): give an asset a photo in the web app: open the asset, **Edit**, under
  **Photo** click **Add photo** and pick a picture (JPEG, PNG, WebP or GIF), wait until it says **Ready** (the file is
  checked for viruses), then **Save**; the asset page shows the photo at the top. The phone loads it straight from the
  file storage (MinIO), not through the API, so `.env` needs `S3_PUBLIC_ENDPOINT=http://<PC LAN IP>:9000` (here
  `http://192.168.1.101:9000`) and port 9000 allowed in the Windows firewall for the private network (as for the web
  from another device, see [getting started](../getting-started.md)); without it the card shows "No photo" for assets
  that have one. Restart the stack after changing `.env` (`docker compose up -d`).
- **The repository** on this PC with its dependencies installed (`pnpm install` in the repository folder).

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

3. **Connect to the server.** The app opens on **Connect to your organisation's server**.
   - Either type `http://192.168.1.101:3000` in **Server address** and tap **Continue**,
   - or, in the web app on the PC, sign in as `owner@acme.example`, open **Settings**, **Organisation**, find **Connect the
     mobile app**, change **Server address the phones use** to `http://192.168.1.101:3000` (the page starts with its own
     address, the web app's `:3001`; on this PC the API is `:3000`), and on the phone tap **Scan setup QR** and point the camera at that code. The
     app connects by itself and remembers the organisation (Acme).

   Plain `http://` works here because Expo Go runs the app in development mode; the store app will need `https://`.

4. **Sign in as the technician**: `technician@acme.example`, password `Demo-Passw0rd-2026`, **Sign in**. The home screen
   says **Hello, …**, **Acme … · Technician**, lists **What you can do** (Scan a label, Check out, Check in, …; only Scan
   opens something, the others say when they arrive) and **Recently changed** assets.

5. **Look around.** The tabs at the bottom are **Home**, **Scan** (the label scanner, below) and **Me** (who you are,
   the organisation, the server, **Scan timings**, **Sign out**, **Use another server**).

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
   **Category**, **Serial**, and **Actions** (what your role may do with this asset; these arrive in 0.3.3 and 0.3.4,
   so they are listed but do nothing yet). Pull down to refresh; **‹ Scan** or **Scan next** goes back to the camera.
   Then cover the QR code with a finger and scan the **barcode** (Code 128) of the same label: the same asset opens.
   - **Light** (top right) turns the torch on for a dark corner.
   - **Enter tag manually** looks up a tag you type (the text under the barcode, for example `AT-00124`).
   - **Continuous scan** keeps the camera open: each label you scan appears in the **Last:** line; tap that line to
     open the card.
   - A Globex label, a made-up code or an asset outside your locations all say **No asset with that label**.
   - **Me**, **Scan timings** shows how long each scan took from the camera reading the label to the card on screen.
   - The label of an asset with a photo (see "Before you start") shows that photo at the top of the card.

8. **See the phone in the web app.** On the PC, sign in to the web app as `technician@acme.example` and open your
   account's **Security** page: **Signed-in devices** lists the phone as "<phone name> · Mobile app (iPhone or iPad)" or
   "(Android)". Tap **Sign out** next to it. On the phone, pull the app back to the front and change tab: the next request
   signs the phone out and the sign-in screen says why.

9. **Sign in as the owner (two-step).** `owner@acme.example`, same password. The app asks for the **6-digit code**:
   enter the current code from your authenticator app (setup key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, as in the web
   walk-through). The code is sent by itself after the sixth digit. **Use a recovery code** is there too.

10. **Sign out** on the **Me** tab. The app goes back to **Sign in**; the web app's Security page no longer lists the phone.

11. When you are done, stop Metro with **Ctrl+C** in the terminal.

Tick the steps in [the phone checklist](../acceptance/m3-checklist.md): the 0.3.1 steps and the
[0.3.2 checklist](../acceptance/m3-checklist.md#032-checklist-scan-a-label).

## If something goes wrong

- **"Project is incompatible with this version of Expo Go"** or "SDK 58 is not supported": update Expo Go from the store.
  Expo Go supports only the newest SDK; if the store's Expo Go is already newer than SDK 58, tell Claude: the app is moved
  to the new SDK.
- **The QR code opens nothing, or Expo Go spins and says it could not connect**:
  - the phone and the PC must be on the same Wi-Fi (not a guest network, not mobile data);
  - **Windows firewall**: allow Node.js on private networks when Windows asks the first time; or open the ports once in an
    administrator PowerShell:
    `New-NetFirewallRule -DisplayName "Expo Metro 8081" -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow -Profile Private`
    and the same for port `3000` (the API). The Wi-Fi network must be set to **Private** in Windows settings;
  - last resort, a tunnel through the internet: `pnpm --filter mobile start:tunnel` (slower; the first run installs a
    helper).
- **"Could not reach the server"** on the connect screen: open `http://192.168.1.101:3000/v1/health` in the phone's
  browser. If that fails too, the API is not running or port 3000 is blocked (firewall, above). If it works, check the
  address you typed (`http://`, the `:3000`).
- **"This address answers, but it is not an Asset Tracker server"**: you typed the address of something else (for
  example a router page or the web app on `:3001`). On this PC the server address is `http://192.168.1.101:3000`.
- **"This server needs a newer version of the app"**: the server is newer than the app's code: pull the latest code and
  restart Metro.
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

## Good to know

- Nothing secret is kept outside the phone's secure storage (iOS Keychain, Android Keystore). Signing out, or being
  signed out from the web, deletes the sign-in from the phone.
- A phone stays signed in while it is used at least once a month (90 days at most), and it can always be signed out from
  the web app's **Security** page (or by an administrator, under **Users**, **Sessions**).
- The scan timings stay on the phone (until sign-out) and contain no codes or asset names.
- Not in 0.3.2: check-out, check-in and transfer from the card (0.3.3), photos and repairs (0.3.4), stocktake (0.3.5),
  loaners (later 0.3.x), a beep on a scan (the phone vibrates instead), unlocking with Face ID or a fingerprint (later,
  optional), store builds and MDM pre-set server addresses (with the first store build).

Related: [the phone checklist](../acceptance/m3-checklist.md) · [Print and apply labels](03-print-and-apply-labels.md) · [Getting started](../getting-started.md)
