# Store readiness (M3-QA-02)

What the App Store and Google Play require of this app, where the app stands today, and who does what before the
store submission (M6-MOBL-02). Written 2026-12-03 for 0.3.6, while the app still runs only in Expo Go on the founder's
phones (no store build yet: M3-MOB-02 waits for F-06 / F-07 / F-08).

Status legend: **OK** (meets the rule today), **Fixed** (fixed in the app in 0.3.6 by this assessment), **Founder**
(needs a founder account, legal text, an asset or a decision; the F-task is named), **M6** (built at the store
submission, M6-MOBL-01 / 02 / 04).

Guidelines checked on **2026-12-03** (sources at the end). Guideline numbers change; check them again at submission.

## 1. What the app is, for the reviewers' questions

- A business tool for an organisation's IT or facilities staff: scan asset labels, check assets out and in, transfer,
  loans, repairs, stocktakes, photos. Sign-in is required; there is no content without an account.
- Accounts are created by the organisation's administrator in the web app (invitation by email). **The app cannot
  create an account**; it only signs in (email and password, optional TOTP; ED-44). No third-party or social login.
- No ads, no tracking, no analytics or crash-reporting SDK, no in-app purchase, no payments. HTTPS only in release
  builds (plain `http://` is accepted only in development, `apps/mobile/src/lib/config.ts` `ALLOW_HTTP`).

## 2. Checklist

| # | Requirement (store, rule) | Status | Evidence (file) | Who / next step |
|---|---|---|---|---|
| 1 | Demo account for review (Apple 2.1(a); Play "App access" sign-in details) | **Fixed** (0.8.5, M6-MOBL-01, ED-95) / **Founder** (create it on Cloud, enter the notes) | `cli demo:review-tenant` creates the App Review demo organisation (fake data, Pro) and its reviewer login (never expires, no two-step verification, limited as in section 6); `--sheet` prints the label QR sheet (the server address is built into the app since 0.6.1: no setup QR or address to enter); a nightly reset. The notes to paste are in section 6 | Founder: run it on Cloud, paste the notes and the printed password into App Store Connect and Play Console (F-24) |
| 2 | Account deletion in the app (Apple 5.1.1(v); Play account-deletion policy, in-app path **and** a web link) | **Fixed** (0.6.5, ED-80) / **Founder** (text, URL) | **In the app:** Me > **Delete my account** starts and completes the deletion inside the app (password, plus the authenticator code when enrolled; `src/screens/DeleteAccountSheet.tsx`); Apple asks that deletion is not only a deactivation: the account is switched off at once and its personal data erased 7 days later by the server (ED-62's erasure; the person can cancel from the email meanwhile, which Apple allows for a short grace). **On the web:** Account > Security > Delete my account... **Public web link** (Play): `/delete-account` of the web app, no sign-in, says how to delete (app, web, email), what is deleted and kept, and the timing; Me > About > **Deleting your account** opens it (`expo.extra.links.deleteAccount`, else `<server>/delete-account`). The only Administrator of an organisation is refused with the way out | Founder: the lawyer's text (F-11, F-31), the final page on the marketing site (`axemtra.com/delete-account`, F-03) and the support mailbox (F-27); then set `expo.extra.links.deleteAccount`, the Play Console's "Delete account URL" and the Data safety answer "users can request that data is deleted" with that URL. Review notes: "Me > Delete my account" |
| 3 | Privacy policy URL in the store listing **and** inside the app (Apple 5.1.1(i); Play privacy policy: public, no login, not a PDF) | **Fixed** (in-app link) / **Founder** (text) | Me > About > Privacy policy opens `https://axemtra.com/privacy/` (`expo.extra.links.privacy` in `apps/mobile/app.json`, set in AUDIT B.164; `src/screens/MeScreen.tsx`) | Founder: the same URL in the App Store Connect and Play Console listings |
| 4 | Support URL / contact (Apple 1.5; Play contact details) | **Fixed** (in-app link) / **Founder** (page) | Me > About > Help and support opens `expo.extra.links.support`; until set it says "Ask your organisation's administrator" | Founder: support@ mailbox and a support page (F-27), then one line in `app.json` |
| 5 | Apple App Privacy details ("nutrition label") | **Founder** (form) | Draft answers in section 3 below, derived from what the app sends | Founder fills App Store Connect (F-24); Claude re-checks the draft against the build at M6 |
| 6 | Google Play Data safety form | **Founder** (form) | Draft answers in section 3 below | Founder fills Play Console (F-24) |
| 7 | Permission purpose strings (Apple 5.1.1(ii)/(iii); Play permissions policy) | **Fixed** | `app.json` plugin options: camera ("scan asset labels and to take photos of assets that you attach to a check-out, check-in, repair or new asset"), photo library ("choose photos ... Only the photos you choose are uploaded"); microphone off | Done. The strings now name every place a photo is attached (repairs and new assets were missing); the setup QR left the camera string in 0.6.1 |
| 8 | Play photo and video permissions (only the system photo picker unless core use) | **Fixed** | The app picks photos with `ImagePicker.launchImageLibraryAsync` (the system picker; `src/lib/photos.ts`) and takes photos in-app with the camera; `android.blockedPermissions` now removes `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` and `RECORD_AUDIO` from the store build | Done (takes effect in EAS builds; Expo Go has its own manifest). Verify the merged manifest of the first build (M3-MOB-02) |
| 9 | Over-the-air updates only for fixes (Apple 2.5.2: no downloaded code that adds or changes features) | **OK** (policy) / **Founder** (plan) | No EAS Update is configured yet. Policy: an OTA update carries bug fixes and wording only; anything a reviewer would call a feature goes through a store build and review. The minimum-version check (ED-56) is server code and makes a forced store update possible without OTA | Founder decision at M6 on signed updates (F-08: free/Starter unsigned, Production $199/month signed, own server, or none); Claude writes the release checklist line at M6-MOBL-04 |
| 10 | Minimum app version ("please update") | **Fixed** | ED-56: `X-App-Version` on every request, `426 app-update-required`, the Update required screen, the "newer version" banner | Done in 0.3.6 |
| 11 | Encryption export compliance (`ITSAppUsesNonExemptEncryption`) | **Fixed** | `ios.config.usesNonExemptEncryption: false` in `app.json`. The app uses only the operating system's TLS (HTTPS), the Keychain / Keystore (expo-secure-store) and hashing / random numbers for PKCE (expo-crypto); no own or bundled encryption library | Done. Founder confirms the answer in App Store Connect at the first upload (it is the developer's legal declaration); re-check if a crypto library is ever added |
| 12 | Sign in with Apple (Apple 4.8) | **OK** (not required) | The phone signs in only with the organisation's own accounts (email and password, TOTP); 4.8 applies to apps that offer a third-party or social login, and business apps that need an existing enterprise account are exempt | Re-assess when SSO (OIDC / SAML, M6) reaches the phone: an organisation's own identity provider falls under the enterprise exemption; a consumer login (Google, Microsoft personal) would not. Record in the M6 ADR |
| 13 | Age rating (Apple questionnaire, ratings 4+ / 9+ / 13+ / 16+ / 18+; Play IARC questionnaire) | **Founder** (form) | No objectionable content, no user-to-user chat, no web browsing in the app; expected 4+ and "Everyone" | Founder answers both questionnaires (F-24) |
| 14 | Play target API level (new apps and updates: Android 16 / API 36 since 2026-08-31) | **OK** | Expo SDK 58 targets API 36 (compile 37) | None; re-check at each SDK upgrade |
| 15 | Minimum OS versions | **OK** (recorded) | Expo SDK 58: iOS 16.4 or newer, Android 7 (API 24) or newer; build with Xcode 26.4+ (Apple requires Xcode 26 / iOS 26 SDK for uploads since 2026-04-28) | State "iOS 16.4 or later, Android 7 or later" in the listing and the guides; F-02 test phones must be within this |
| 16 | App icon and splash | **Founder** (assets) | Since 2026-12-03 **placeholder** art is wired in: `app.json` `icon` (`assets/icon.png`, 1024 x 1024, no transparency), `android.adaptiveIcon` (foreground `assets/adaptive-icon.png`, background `#1F2440`) and the `expo-splash-screen` plugin (`assets/splash-icon.png` on `#F4F5FB` light and `#1F2440` dark), rendered from `apps/mobile/assets/brand/mark.svg` by `apps/mobile/scripts/generate-brand-assets.mjs`; to be replaced by F-15 | Founder: brand assets (F-15): a 1024 x 1024 PNG without transparency (iOS), an adaptive-icon foreground and background (Android), a 512 x 512 Play icon, a 1024 x 500 Play feature graphic, a splash image. Claude wires them into `app.json` (one change) |
| 17 | Screenshots per device size | **Founder** (assets) | Apple: iPhone 6.9" (1320 x 2868, 1290 x 2796 or 1260 x 2736 portrait) and, because `ios.supportsTablet` is `true`, iPad 13" (2064 x 2752 or 2048 x 2732); 1 to 10 each. Play: 2 to 8 phone screenshots (each side 320 to 3840 px), tablets 4 or more only if tablets are targeted | Founder decides whether the iPad is supported (keeping `supportsTablet: true` means iPad screenshots and an iPad layout review; `false` runs the app in iPhone mode on iPads); screenshots from the founder's phones or the demo tenant (F-24, F-15). Suggested set: Home, Scan with a card, Check out sheet, Loan desk, Stocktake counting, Queue |
| 18 | App name, subtitle, keywords, description | **Founder** | Name **Axemtra** (`app.json` `name`, decided 2026-12-18, ED-100; domain axemtra.com, the app talks to `https://app.axemtra.com`), bundle id and Android package **`com.axemtra.app`** (founder 2026-12-18; was `app.assettracker.mobile`, never in a store): **permanent after the first store upload**; a phone with an old development build sees the new build as a different app (reinstall; Expo Go unaffected) | Founder: store name "Axemtra" (30 characters; a web search on 2026-12-18 found no other product named Axemtra, the trademark search is the lawyer's), colour (F-30), then listing texts (F-24): name (30 characters), subtitle (30), keywords (100, Apple), short description (80, Play), full description |
| 19 | Minimum functionality (Apple 4.2) | **OK** | Native camera scanning, a retry queue that keeps work without a connection, custody, loans, repairs, stocktakes, photos | None |
| 20 | Apple privacy manifest (`PrivacyInfo.xcprivacy`, required-reason APIs) | **M6** (check) | Expo SDK packages ship their own manifests; the app adds no tracking and no own required-reason API use | Claude checks the generated manifest of the first EAS build (M3-MOB-02) and adds `ios.privacyManifests` entries only if App Store Connect asks |
| 21 | Distribution: public or unlisted, not Apple Custom Apps | **Founder** (decision) | One store app serves every organisation and the self-hosted edition (decision 28) | Founder decides public or unlisted at M6-MOBL-02 |
| 22 | Play closed testing for new developer accounts (12 testers for 14 days, personal accounts created after 2023-11-13) | **Founder** (check) | The plan uses an organisation account (F-07); the policy page does not say that organisation accounts are exempt (not confirmed) | Founder checks in Play Console when the account exists (F-07) and plans 14 days if it applies |
| 23 | Release builds refuse plain HTTP | **OK** | `ALLOW_HTTP` is `__DEV__` only (`src/lib/config.ts`) | None |
| 24 | Accessibility of the new Update required screen | **Fixed** | `src/screens/UpdateRequiredScreen.tsx`: a heading, plain sentences, labelled buttons of 48 dp or more, `accessibilityViewIsModal`, the screens underneath hidden from screen readers (`src/ui/UpdateGate.tsx`) | Done (unit tests in `update-screens.test.tsx`) |

**Summary.** OK 6 (rows 9 for the policy, 12, 14, 15, 19, 23), fixed now 7 (rows 3 and 4 in-app links, 7, 8, 10, 11,
24), founder tasks 12 (rows 2, 3 text, 4 page, 5, 6, 9 plan, 13, 16, 17, 18, 21, 22), at M6 2 (rows 1, 20). Nothing blocks the M3 TestFlight / Play internal-testing builds except the founder's accounts (F-06, F-07, F-08)
and the name (F-30); the store **submission** (M6) needs rows 1 to 6, 13 and 16 to 18. **Update 2026-12-10 (0.6.5,
ED-80):** row 2 is built (Delete my account in the app and on the web, the public page); what remains of it is the
founder's (the lawyer's text, the final URL, the support mailbox).

**Update 2026-12-30: the Expo project.** The organisation `altisinfonets-team` owns the EAS project **Axemtra**
(slug `axemtra`, id `48f650be-dcb5-4bb8-835d-e4e0d8afbcb5`); `app.json` has `owner`, the slug and
`extra.eas.projectId`. `apps/mobile/eas.json`: `preview` (internal distribution, an Android `.apk` to install
directly) and `production` (store builds, the build number counted by Expo: `appVersionSource: remote`,
`autoIncrement`); both use pnpm 12.21.0, because Expo's build images ship pnpm 11. The app's own packages (`schemas`, `ui-tokens`,
`api-client`) are built on Expo's server by the `eas-build-post-install` script of `apps/mobile/package.json`: their
`dist` folders are git-ignored, so the first build (2026-12-30) failed at bundling without it. `babel-preset-expo` (named by `babel.config.js`) is a
declared dev dependency of the app: the second build failed with "Cannot find module 'babel-preset-expo'", which only
pnpm's hidden hoisting had found on a PC (reproduced with `pnpm install --config.hoist=false`, then
`npx expo export --platform android`; that pair is the local check of a clean build). Run `eas` from `apps/mobile`
(Expo's monorepo rule). The link scheme stays `assettracker` (the phone's Google and Microsoft sign-in return to
it). No over-the-air updates yet (`expo-updates` is not installed; ED-107 adds it with the first store build).

## 3. Draft privacy answers (from what the app actually sends)

What leaves the phone, and why. The app has no analytics, advertising or crash-reporting SDK.

| Data | Where it goes | Kept | Linked to the person | Purpose |
|---|---|---|---|---|
| Email address, password (sign-in) | The organisation's server | Email as the account (created by the administrator); the password is checked, never stored by the app | Yes | Sign-in |
| Name, email, role (from the server) | Shown in the app, kept in memory | Memory only on the phone | Yes | App functionality |
| Access and refresh tokens | Phone's secure store (Keychain / Keystore) | Until sign-out | Yes | Sign-in |
| A random device id the app makes, the phone's name and platform | The server (the phone in the Security page's session list) | While signed in | Yes | Security (sign-in list, revoke) |
| Photos the person takes or chooses | The server's file storage, attached to an asset or an action | As the organisation keeps its records | Yes (who uploaded) | App functionality |
| Asset actions, notes, scans, stocktake counts | The server, with the audit log (who, when, IP address, user agent) | As the organisation keeps its records | Yes | App functionality, security |
| App version (`X-App-Version`) | The server, in its logs | Log retention | With the request | Compatibility (ED-56) |
| Scan-to-result timings | **Memory only on the phone**, never sent; wiped at sign-out | No | No | Not collected |
| Theme, accent, dismissed update banner | Phone only | Until changed | No | Not collected |
| Expo push token (only when the person turns Me > Notifications on this phone on; 0.8.5, ED-95) | The server (encrypted), and with each notification to Expo's push service, then Apple or Google | Until the setting is off, the sign-in ends or the app is uninstalled | Yes (the login's phone) | App functionality (notifications) |

**Apple App Privacy (draft).** Data used to track you: none. Data linked to you: Contact Info (Name, Email Address),
Identifiers (User ID, Device ID; the Expo push token counts as a device identifier when notifications are on), User Content (Photos or Videos, Other User Content), all for **App Functionality**.
Diagnostics: not collected (no crash or performance SDK; server logs are the organisation's operational records; check
with the lawyer whether IP address in the audit log needs a line).

**Google Play Data safety (draft).** Collected, not shared, encrypted in transit (HTTPS: yes): Personal info (Name,
Email address, User IDs), Photos and videos (Photos), Device or other IDs (including the push token when notifications are on), App activity (Other user-generated content). The notification texts sent through Expo, Apple and Google carry no personal data (generic text and ids); the lawyer to confirm whether that is "shared".
Purposes: App functionality, Account management, Security. Optional or required: required for sign-in; photos
optional. Deletion: "users can request that data is deleted" with the URL of row 2.

These drafts are not legal advice; the lawyer (F-11, F-31) confirms them with the privacy policy.

## 4. What the founder must provide (in plain words)

1. **Colour** (F-30; the name Axemtra, the domain axemtra.com and the store id `com.axemtra.app` are decided,
   ED-100): before the first TestFlight / Play build.
2. **Store accounts** (F-06 Apple, F-07 Google, F-08 Expo free account): before the first build.
3. **Privacy policy** (F-11 with F-31): the text, published at a public HTTPS page on your domain; send Claude the URL.
4. **Support page and mailbox** (F-27): a public page and the mailbox `support@axemtra.com` (the apps already show it);
   send Claude the URL.
5. **Account deletion** (row 2, built in 0.6.5, ED-80): have the lawyer finalise the page text (draft at
   `/delete-account` of the web app, `apps/web/src/i18n/messages/account-deletion.ts`), publish it at
   `https://axemtra.com/delete-account`, name the support mailbox, then send Claude the URL for `app.json` and enter it in the
   Play Console.
6. **Brand assets** (F-15): app icon 1024 x 1024 without transparency, Android adaptive icon (foreground and
   background), Play icon 512 x 512, Play feature graphic 1024 x 500, splash image.
7. **iPad or not** (row 17), **public or unlisted** (row 21): two decisions.
8. **Store forms** (F-24): App Privacy, Data safety, age rating questionnaires (drafts in section 3), screenshots,
   listing texts, reviewer notes with the demo account (M6-MOBL-01).
9. **Store page links**: once the app is live in each store, its App Store and Play URLs go into `app.json`
   `expo.extra.links.storeIos` / `storeAndroid`, so Update required opens the right page.

## 5. Sources (checked 2026-12-03)

- App Store Review Guidelines: https://developer.apple.com/app-store/review/guidelines/
- Offering account deletion in your app: https://developer.apple.com/support/offering-account-deletion-in-your-app
- App privacy details: https://developer.apple.com/app-store/app-privacy-details/
- Age ratings values: https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions
- Upcoming requirements (Xcode 26 since 2026-04-28; age-rating questionnaire): https://developer.apple.com/news/upcoming-requirements/
- Screenshot specifications: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications
- Export compliance: https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations
- Google Play target API level: https://support.google.com/googleplay/android-developer/answer/11926878
- Play account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Play privacy policy and app access: https://support.google.com/googleplay/android-developer/answer/9859455
- Play Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Play photo and video permissions: https://support.google.com/googleplay/android-developer/answer/14115180
- Play testing requirements for new personal accounts: https://support.google.com/googleplay/android-developer/answer/14151465
- Play content ratings: https://support.google.com/googleplay/android-developer/answer/9859655
- Play graphic assets: https://support.google.com/googleplay/android-developer/answer/9866151
- Expo SDK 58 platform versions: https://docs.expo.dev/versions/v58.0.0/ and https://expo.dev/changelog/sdk-58
- Expo app config (`ios.config.usesNonExemptEncryption`, `android.blockedPermissions`): https://docs.expo.dev/versions/v58.0.0/config/app/
- Expo and Apple privacy manifests: https://docs.expo.dev/guides/apple-privacy/
- EAS Update code signing (F-08): https://docs.expo.dev/eas-update/code-signing

**Account deletion (2026-12-10, ED-80):** Apple 5.1.1(v) ("apps that support account creation must also offer
account deletion within the app") and Apple's "Offering account deletion in your app" (deletion, not only
deactivation; a short grace period is acceptable when the person is told) are met by Me > Delete my account; Google
Play's account deletion requirement (an in-app path and a web link that works without the app, listed in the Data
safety form) by the same row and the public `/delete-account` page. Re-check both pages at submission.

Not confirmed from an official page on 2026-12-03 (check at submission): whether Apple 5.1.1(v) and Play's deletion
policy apply to accounts an organisation creates; whether Play organisation accounts are exempt from the 12-tester
closed test; the exact required iPhone screenshot set (6.9" vs 6.1"); Apple's icon page (1024 x 1024 without alpha is
the long-standing rule).

## 6. App Review: the demo organisation and the reviewer notes (M6-MOBL-01, ED-95)

Apple (Guideline 2.1, "provide a demo account") and Google Play ("App access": sign-in details for every restricted
part) review the app signed in. They get a permanent organisation of made-up data on the Cloud service, the **App
Review demo organisation**, and one login in it.

### 6.1 Creating it, the password, the sheet and the reset

Run on the Cloud server: Coolify > our resource > Terminal > the **scheduler** container (it alone has
`RETENTION_DATABASE_URL`, next to `DATABASE_URL`, `IDENTITY_DATABASE_URL`, the master key and the storage settings):

```sh
node dist/cli/main.js demo:review-tenant --slug app-review --sheet /tmp/app-review-sheet.pdf
```

Or from the server's own terminal; the sheet is in the container's temporary folder, so copy it out with `cat`:

```bash
SCHED=$(docker ps --format '{{.Names}}' | grep scheduler)   # on a shared server: add our resource id to the pattern
docker exec "$SCHED" node dist/cli/main.js demo:review-tenant --slug app-review --sheet /tmp/app-review-sheet.pdf
docker exec "$SCHED" cat /tmp/app-review-sheet.pdf > app-review-sheet.pdf
```

- **Creates** (or, when it exists, checks and completes) the organisation `app-review` ("Axemtra Demo", Pro,
  country US, time zone UTC, English) and the login `app-review@app-review.example` (`--email` to choose another
  address; use a mailbox you own if Apple should be able to receive the reset mail, it never needs to).
- **The password** is generated (`Review-` and 20 random characters) and **printed once**; only its hash is stored. It
  is never in this file or the repository. Running the command again keeps it; `--new-password` makes a new one (and
  ends the sign-ins made with the old one), for example after the store notes leaked or a reviewer changed it.
- **The demo data** is the demo seed (fake names only, all email addresses under `.example`): 200 assets with labels
  in the demo sites and rooms, people and departments, custody with loans due and overdue, repairs, accessories and consumables, a
  loaner pool of ten Chromebooks with five loans, 13 software licences with seats, and one **open stocktake** of the
  first site with a third already counted. No webhooks, no API keys, no other logins.
- **`--sheet <file.pdf>`** writes the reviewer sheet (A4): the sign-in steps without the password, a QR of the web
  sign-in page and six asset labels (QR) to scan with the app. Their label codes are derived from the slug, so a sheet
  printed once stays valid after every reset. Attach it to the review notes as a picture or print it for a demo.
- **`--reset`** puts the demo data back: everything the reviewer changed is deleted (as the retention role, in one
  statement, under the organisation's own row-level security) and the demo data written again; the organisation, the
  login, its password and its notification choices stay. A reset is idempotent (two in a row leave the same rows).
- **Nightly reset**: set `APP_REVIEW_NIGHTLY_RESET=true` and `APP_REVIEW_TENANT_SLUG=app-review` on the **scheduler**
  (it also needs `RETENTION_DATABASE_URL`; with `IDENTITY_DATABASE_URL` it also unlocks the login after failed
  attempts). It resets at 03:00 UTC.
- **Safety**: the organisation is marked `settings.app_review = true` and only the command sets it. A slug that belongs
  to any other organisation is refused ("not the App Review demo organisation: nothing was changed"); a typo can never
  wipe a customer.

### 6.2 What the reviewer's account can and cannot do

The login has the built-in **Asset manager** role, organisation-wide, and the organisation's sign-in rules are
relaxed for it:

| Can | Cannot |
| --- | --- |
| Everything of the app: scan, asset cards, check out and in, transfers, loans and the loaner pool, repairs, photos, quick create, stocktakes, licences, the retry queue | See or change anything of another organisation (row-level security, as for every account) |
| The web app's asset, people, locations, stock, reports and labels screens | Invite, change or remove users, roles, API keys, webhooks or integrations (not in the role) |
| Me > Delete my account (Apple tests it): it works as for any account; the next reset (or the command) brings the login back | See or change the plan, billing, payments or invoices; the organisation's settings or data export (not in the role) |
| Change its own password (a reset does not change it back: run the command with `--new-password` and update the notes) | Turn on two-step verification (`403`: the next reviewer could not sign in) |
| | Create or join another organisation (Create an organisation answers `403`) |
| | Be asked for two-step verification: the organisation's MFA policy never applies to it |

The login **never expires** (no password expiry exists; a phone sign-in lasts 90 days and the reviewer simply signs
in again). A locked login (too many wrong passwords) is unlocked by the nightly reset or by running the command.

### 6.3 Notes to paste

**App Store Connect** (App Review Information > Sign-in required: user name and password; Notes):

> Axemtra is a business app for an organisation's IT staff; accounts are created by the organisation's
> administrator, so the app has no sign-up. Please use the demo organisation:
> 1. Open the app and tap Sign in. Email: `app-review@app-review.example`. Password: (the one in the password field).
>    No second step is asked.
> 2. The Home tab shows the organisation's assets, loans and alerts. Tap Scan and point the camera at one of the QR
>    labels in the attached picture to open an asset; from the asset card you can check it out to a person, check it
>    in, log a repair or add a photo.
> 3. Loaners: lend a Chromebook from the pool. Stocktakes: open "Monthly count" and scan labels.
> 4. Me > Delete my account deletes the account (password asked); Me > About links the privacy policy.
> 5. Me > Notifications on this phone turns on notifications (the system prompt is shown only then).
> The data is made up and put back every night.

**Google Play Console** (App content > App access > "All or some functionality is restricted" > Add instructions):
the same email and password, and: "Sign in with these credentials on the first screen. No other steps, no
two-step verification, no location or other requirement. Scan the QR codes in the attached instructions to open
assets."

Attach the reviewer sheet's labels as an image where the form allows it (App Store Connect: an attachment to the notes).

## 7. Google Play Console (2026-12-31)

The founder filled the App content forms with these answers (keep them in step with the app):

| Form | Answer |
| --- | --- |
| Privacy policy | `https://axemtra.com/privacy/` |
| Financial features | None (plans are paid on the website, never in the app) |
| Target audience | 18 and over only; not appealing to children |
| App category, contact | App, Business; `support@axemtra.com`, `https://axemtra.com` |
| Content rating (IARC, "All other app types") | No violence, sexual content, language, drugs or gambling; users interact (notes and photos shared inside the organisation), primary content not user-generated, no public sharing, no block, report or chat moderation, interactions limited to invited people; no location sharing, no digital purchases, no rewards, not a browser, not news or education |
| Trader status | Trader (Altis Infonet Private Limited); Terms `https://axemtra.com/terms/` |
| Data safety | Collected, not shared, encrypted in transit: Name, Email address, User IDs, Photos (optional), Other user-generated content, Device or other IDs; none ephemeral; purposes app functionality, account management, and for User IDs and device IDs also fraud prevention and security. Accounts by username and password and OAuth; deletion link `https://axemtra.com/delete-account/`; no partial data deletion |
| App access (sign-in details) | The App Review demo login (section 6), created on the Cloud server on 2026-12-31 |

**Internal testing:** the first release was published to internal testers on 2026-12-31 (no review for internal
testing). **Still open:** the store listing's pictures (icon 512 x 512, feature graphic 1024 x 500, 2 to 8 phone
screenshots) wait for the logo (F-15); then closed or open testing and production.

**Store listing texts** (the founder may still edit them; keep the account sentence):

Short description (70 of 80 characters): Scan, check out and count your organisation's equipment, even offline.

Full description:

> Axemtra is the mobile companion to Axemtra, the asset management service for organisations. It puts your organisation's equipment in your pocket: laptops, tablets, phones, tools, furniture and anything else you track.
>
> Scan and find
> • Scan an asset's QR or barcode label with the camera to open its card at once
> • See where it is, who has it, its status, history and photos
> • Search the asset list when there is no label at hand
>
> Check out, check in and lend
> • Check an asset out to a person or a place, and check it back in
> • Lend devices from a loaner pool with a due date
> • Move assets between sites and rooms
>
> Repairs, photos and more
> • Log a repair and follow it until the asset is back
> • Take or attach photos for a check-out, a check-in, a repair or a new asset
> • Create a new asset in seconds from the phone
> • See software licences and the seats assigned to people
>
> Stocktakes
> • Count a site or a room by scanning labels
> • See what was found, what is missing and what is in the wrong place
>
> Works without a connection
> • No signal in the warehouse? Your actions wait safely on the phone and are sent as soon as you are back online
> • You always see what is still waiting to be sent
>
> Made for teams
> • Sign in with your organisation's account, or with Google or Microsoft if your organisation allows it
> • Notifications about your organisation's assets, such as check-outs and loans that are due, if you turn them on
> • Everything you do is recorded in your organisation's audit log
> • Available in English, Hindi, Bengali, Arabic, German, Spanish and French, with light and dark themes
>
> Your organisation's data stays your organisation's: Axemtra does not show ads and does not sell or share your data. You can delete your account from the app at any time.
>
> You need an Axemtra account to use this app. Accounts are created by your organisation's administrator. To start using Axemtra for your organisation, visit axemtra.com.
>
> Questions? Write to support@axemtra.com.
