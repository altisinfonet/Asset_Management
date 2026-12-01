# M3 phone checklist: 0.3.1

The first mobile release (stories M3-MOB-01, M3-MOB-03, M3-MOB-04, M3-MOB-05, M3-AUTH-01). You run it on your own
phone(s) through **Expo Go**, following [guide 10](../guides/10-mobile-app-testing.md), and mark every step **OK** or
**Not OK** with a note. About 30 minutes; do it on an iPhone and on an Android phone if you have both.

Automated run without a phone, with what is left for the phone per step: [m3-checklist-run-2026-12-01.md](m3-checklist-run-2026-12-01.md).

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
