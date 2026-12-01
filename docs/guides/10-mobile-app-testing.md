# 10. Try the mobile app on your phone (Expo Go)

For: the founder and anybody testing the mobile app before it is in the App Store or Google Play. Version **0.3.1**
(the first M3 release: connect to a server, sign in, the home screen). You run the app's code on this PC and open it on
your phone with **Expo Go**, Expo's free test app. No developer account, cable or emulator is needed.

## Before you start

- **A phone** (iPhone with iOS 16.4 or later, or Android 7 or later) and **this PC** (`192.168.1.101`) on the **same
  Wi-Fi network**. A guest network usually keeps devices apart: use the normal one.
- **Expo Go for SDK 58** on the phone: install or update **Expo Go** from the App Store (iPhone) or Google Play (Android).
  Expo Go always runs the newest Expo SDK only; this app is built on SDK 58, so an older Expo Go says the project is
  incompatible (see "If something goes wrong"). Open Expo Go once and allow what it asks (local network on iPhone).
- **The server with 0.3.1 running** on this PC (docker compose, as for the web app), so the API answers at
  `http://192.168.1.101:3000`. After pulling 0.3.1, rebuild it once so the new migration runs:
  `docker compose up -d --build` (in the repository folder). Check it from the phone's browser:
  `http://192.168.1.101:3000/v1/capabilities` shows a short text starting with `{"product":"assettracker"`.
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
   opens something in 0.3.1, the others say when they arrive) and **Recently changed** assets.

5. **Look around.** The tabs at the bottom are **Home**, **Scan** (a placeholder: label scanning arrives in 0.3.2) and
   **Me** (who you are, the organisation, the server, **Sign out**, **Use another server**).

6. **See the phone in the web app.** On the PC, sign in to the web app as `technician@acme.example` and open your
   account's **Security** page: **Signed-in devices** lists the phone as "<phone name> · Mobile app (iPhone or iPad)" or
   "(Android)". Tap **Sign out** next to it. On the phone, pull the app back to the front and change tab: the next request
   signs the phone out and the sign-in screen says why.

7. **Sign in as the owner (two-step).** `owner@acme.example`, same password. The app asks for the **6-digit code**:
   enter the current code from your authenticator app (setup key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, as in the web
   walk-through). The code is sent by itself after the sixth digit. **Use a recovery code** is there too.

8. **Sign out** on the **Me** tab. The app goes back to **Sign in**; the web app's Security page no longer lists the phone.

9. When you are done, stop Metro with **Ctrl+C** in the terminal.

Tick the steps in [the 0.3.1 phone checklist](../acceptance/m3-checklist.md).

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

## Good to know

- Nothing secret is kept outside the phone's secure storage (iOS Keychain, Android Keystore). Signing out, or being
  signed out from the web, deletes the sign-in from the phone.
- A phone stays signed in while it is used at least once a month (90 days at most), and it can always be signed out from
  the web app's **Security** page (or by an administrator, under **Users**, **Sessions**).
- Not in 0.3.1: label scanning (0.3.2), check-out and check-in (0.3.3), photos, stocktake, loaners and repairs (later
  0.3.x), unlocking with Face ID or a fingerprint (later, optional), store builds and MDM pre-set server addresses (with
  the first store build).

Related: [the 0.3.1 phone checklist](../acceptance/m3-checklist.md) · [Getting started](../getting-started.md)
