# Translations: the phone app

_Since 0.8.0 (step 1 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md), plan decision 37). The web's side, the language
settings and the shared translator guide are in `translations.md` (same folder, written with the web part of step 1)._

Every text the Expo app (`apps/mobile`) shows lives in a message file, the same system as the web: dotted keys,
`{name}` placeholders, plural forms by `count`, `Intl` formatting in the person's locale and time zone. English is the
only language in 0.8.0; adding one is adding its translation and flipping a switch, with no screen changes.

## 1. Files

| Path (under `apps/mobile`)        | What                                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/i18n/messages/en.ts`         | The English catalogue: imports the area files and spreads them; the key types (`TranslationKey`, `Catalogue`)          |
| `src/i18n/messages/<area>.ts`     | One area each, under its own top-level key: `common`, `app`, `auth`, `me` (account.ts), `home`, `help`, `queue`, `problems`, `ui`, `scan`, `assets`, `repairs`, `custody`, `photos`, `stocktakes`, `loans`, `licences` |
| `src/i18n/translator.ts`          | `createTranslator`: lookup, English fallback, placeholders, plurals, number/money/date formatting                      |
| `src/i18n/plural.ts`              | Plural categories; the phone's own CLDR rules for the six planned languages (Hermes has no `Intl.PluralRules`)         |
| `src/i18n/languages.ts`           | The languages, their direction and the `available` switch                                                              |
| `src/i18n/locale.ts`              | Which language and locale: the server's choice (`Me`), else the phone's, else English; the `Me` adapter               |
| `src/i18n/index.ts`               | `useI18n()`, `t()`, `i18n()`, `applyMe()` (called by the session)                                                     |
| `scripts/check-i18n.mjs`          | The check in `pnpm --filter @assettracker/mobile lint` (section 4)                                                    |
| `scripts/i18n-allowlist.json`     | Literals the check accepts (empty in 0.8.0)                                                                            |

The translator core is a copy of the web's (`apps/web/src/i18n/translator.ts`), not a shared package: the web's
module carries its own catalogue type, Hermes needs the plural fallback, and the web's i18n changed in the same
release. Both cores are small; moving them onto one `packages/i18n` later must keep the tests of both.

## 2. Using texts in code

```tsx
// a component (`t` is usually the theme there, hence `i18n.t`)
const i18n = useI18n();
<Button label={i18n.t('common.done')} />
<Text>{i18n.t('queue.waiting', { count: 3 })}</Text>   // "3 actions waiting to send"

// outside React (src/lib: error mappings, notices, option labels)
import { t } from '@/i18n';
return t('custody.failure.notFound');
```

- **Keys** are typed: a missing key is a TypeScript error and a check error. A key built at run time (an API problem
  code) uses `i18n().maybe(\`area.problems.${code}\`)`, which returns `undefined` when there is no such text.
- **Never freeze a text at import.** A table of texts in `src/lib` is a function, a table of keys, or getters
  (`get title() { return t('...'); }`, see `OFFLINE_TEXT` in `src/lib/problem.ts`, `TITLES` in `src/lib/custody.ts`).
- **Whole sentences** with placeholders, never pieces glued together; plurals with `_one` / `_other` (and `_zero`,
  `_two`, `_few`, `_many` where a language needs them) and `{count}`.
- **Dates, times and numbers** go through the locale: `dayText`, `formatDateTime` and `instantTime` of
  `src/lib/time-zone.ts` (the organisation's and the person's zones of ED-84), `i18n().formatNumber`,
  `formatCurrency`, `formatDate`. No hard-coded `'en-US'`, no month names in code. Times stay on the 24-hour clock.
- **API errors** stay English on the server with a stable `code`; the phone shows its own text for each code.
- **What the server wrote** (a problem's `detail`, names, notes people typed) is shown as it came.
- Texts written into the retry queue (an entry's title and body) keep the language they were saved in.

## 3. Which language

1. `effective_language` / `effective_locale` of `GET /v1/auth/me`, when the server sends them (the person's own
   setting, else the organisation's default). `readMeLocale(me)` in `src/i18n/locale.ts` is the adapter: it
   **feature-detects** the fields and takes `unknown`, so it works with a contract that has them or not. The session
   calls `applyMe(me, effectiveZone())` together with the time zones whenever `Me` changes.
2. Else English texts in the phone's region (the engine's default locale; no extra package). Since step 2 (0.8.1) the
   phone's own language never picks the texts: only the server knows which languages the operator switched on, and
   `Me` sends only such a language. Signed out, the app is in English.

A language the phone has no texts for yet shows English. The regional format still follows the person's `effective_locale`;
from the device it is used whole only when its language is the one shown (a German phone gets English texts with
`en-DE` formats, not German month names in English sentences). `useI18n().dir` says `ltr` or `rtl`; mirroring the
layout for Arabic (`I18nManager`) is section 7 (step 3 of the plan, 0.8.2).

The jest setup pins the device to `en-IN` (`jest.setup.js`), so tests read `18 Dec 2026` on any machine.

## 4. The check (CI)

`pnpm --filter @assettracker/mobile lint` runs ESLint and `node scripts/check-i18n.mjs`. It fails when:

- a `t('key')` / `i18n.t('key')` names a key the English catalogue lacks, or a run-time key
  (`` t(`problems.${code}`) ``) has a prefix no key starts with;
- words are written in JSX (`<Text>Done</Text>`, `{'Done'}`, `{late ? 'Overdue' : ...}`);
- words are written in a visible prop or object property: `label`, `title`, `subtitle`, `placeholder`, `hint`,
  `message`, `body`, `text`, `caption`, `description`, `accessibilityLabel`, `accessibilityHint`, and any name ending
  in `Label`, `Title`, `Text`, `Hint`, `Message`, `Body`, `Caption`, `Heading`, `Detail`, `Notice`;
- words are passed to `Alert.alert`.

It skips tests, `src/test`, `src/integration` and the catalogue. A literal that is not for people goes into
`scripts/i18n-allowlist.json`, or gets `// i18n-ignore: <reason>` on its line or the line above. Run it on some files
with `node scripts/check-i18n.mjs src/screens/Foo.tsx`. Its own test (`src/i18n/check-i18n.test.ts`) runs it on the
failing fixture `scripts/fixtures/i18n/Bad.tsx`.

Not covered by the check (review instead): a plain `return 'Some sentence'` in `src/lib`, and `Error` messages, which
are shown to people only where a screen displays them.

## 5. Adding a language

1. Create `src/i18n/messages/<code>.ts` exporting a `Catalogue` (the English shape, every text optional; a missing
   text shows in English). It may be split per area like English. Keep every `{placeholder}`; give the plural forms
   the language has (Hindi and French: `_one` for 0 and 1; Arabic: `_zero`, `_one`, `_two`, `_few`, `_many`,
   `_other`).
2. In `src/i18n/languages.ts` set `catalogue` to it. That is enough for the phone to show the language after
   sign-in when the server chose it (`Me.effective_language`, always a language the operator switched on). Leave
   `available` false: `available: true` also shows the language from the phone's own language before sign-in, when
   the phone cannot know whether the operator offers it (since 0.8.1; German is `catalogue: de`, `available: false`).
   For Arabic (`rtl`) the mirrored layout exists since 0.8.2 (section 7): try it on a real Android and iPhone first.
3. Add a test that the catalogue has no key English lacks and the same placeholders as English.
4. The native permission texts (section 6) for the stores.
5. A first draft by machine translation, reviewed by a native speaker before it is switched on (plan 2.1).

Hindi, Spanish, French and German (0.8.1) are the first, Arabic (0.8.2, right to left, six plural forms) the fifth and Bengali (0.8.12, ED-106) the sixth (`messages/bn.ts`; plural rule `one` for 0 and 1 in `plural.ts`; Hermes has no `Intl.PluralRules`; every formatted date and number goes through `latinDigitsFor` of `translator.ts`, because Hermes may ignore `-u-nu-latn`, see [translations.md](translations.md), "Latin digits in Bengali"):
`messages/<code>.ts`, their tests, `available: true` in `languages.ts` and `locales/<code>.json` (section 6). A language shows only when the server's `Me` names it, so it is
offered exactly when the operator switched it on; signed out, the phone is in English.

## 6. Native permission texts

Since 0.8.1 each translated language has `apps/mobile/locales/<code>.json`, listed in `expo.locales` of `app.json`
(Expo's own localisation of the native project, no package needed; `ios.infoPlist.CFBundleAllowMixedLocalizations`
is on). The file holds `{ "ios": { "NSCameraUsageDescription": "...", "NSPhotoLibraryUsageDescription": "..." } }`;
the camera text is the one of the `expo-camera` plugin (scanning and photos). Android's permission dialogs are the
system's own texts, and the app's name stays "Axemtra" in every language (ED-100; "Asset Tracker" until 0.8.6). The English texts:

The texts iOS and Android show in their own permission dialogs are not in the app's JavaScript; they are written in
`apps/mobile/app.json` at build time (English) and in the language files above:

| Where in `app.json`                          | Text                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------- |
| `expo-camera` plugin, `cameraPermission`     | "Axemtra uses the camera to scan asset labels and to take photos ..." |
| `expo-image-picker` plugin, `photosPermission` | "Axemtra lets you choose photos from your library ..."            |
| `expo-image-picker` plugin, `cameraPermission` | "Axemtra uses the camera to take photos of assets ..."            |
| `expo.name` (the name under the icon)        | "Axemtra"                                                           |

Step 2 of the plan translates them per language with the store configuration of `expo-localization`
(`expo.locales` in `app.json` pointing at one JSON file per language, for example `locales/de.json` with
`{ "ios": { "NSCameraUsageDescription": "..." }, "android": { ... } }`, and `CFBundleAllowMixedLocalizations`),
which also tells iOS the app's languages so the per-app language setting appears. Hindi, Spanish, French and German are the first (0.8.1):
`expo.locales.<code>` points at `locales/<code>.json` (camera and photo library texts, the name kept "Axemtra") and
`ios.infoPlist.CFBundleAllowMixedLocalizations` is true; the core `locales` field needs no extra package. Android
shows its own system texts for permissions; only `app_name` is in the file. `expo-localization` is not a
dependency in 0.8.0; it is added then. The in-app texts around the permissions (the "Allow camera" screens and their
"Open settings" buttons) are already in the catalogue.

## 7. Right to left (step 3, 0.8.2)

- **Direction and reload.** `src/i18n/direction.ts` makes the native layout follow the language's direction. When a
  `Me` arrives (from `applyMe`), or the phone is really signed out (English, left to right), and the direction
  differs from `I18nManager.isRTL`, it calls `I18nManager.allowRTL(rtl)` and `forceRTL(rtl)` and restarts the app once
  with `reloadAppAsync` from `expo` (already a dependency; it works in Expo Go, development and store builds, unlike
  `DevSettings.reload()`; `expo-updates` is not installed). React Native applies the native direction only after a
  reload. `allowRTL(rtl)` rather than `allowRTL(true)`: an English reader on a phone set to Arabic stays left to right.
  It never runs while loading or switching organisation, so an Arabic reader is not reloaded twice on every start.
- **Loop guard.** Before reloading it saves `{dir, at}` in the secure store (`KEYS.directionReload`); if the direction
  still does not match after that reload it gives up for 10 minutes, so a phone that ignores the setting stays usable.
  The note is cleared once the direction matches; a flag stops two reloads at once. `app.json` is unchanged
  (`expo-localization`'s `supportsRTL` would need the package and would follow the phone's language, not the server's).
- **Styles use logical sides only:** `marginStart`/`End`, `paddingStart`/`End`, `start`/`end`, `borderStart*`/`End*`,
  `borderTopStartRadius`..., and `textAlign: 'start'`/`'end'` (React Native swaps `'left'`/`'right'` under RTL too,
  but the intent must be clear). `flexDirection: 'row'` mirrors by itself. `node scripts/check-rtl.mjs`, part of
  `lint`, refuses physical keys (`left:`/`right:` only inside a style object); a deliberate one gets
  `// rtl-ignore: <reason>` (the scan frame over the camera, which never mirrors). Its test runs it on
  `scripts/fixtures/rtl/Bad.tsx`. 0.8.2 converted 46 keys.
- **Icons.** `Icon` (`src/ui/kit.tsx`) mirrors the Feather icons that point along the reading direction
  (`DIRECTIONAL_ICONS`: chevrons, arrows, corner arrows, sign in and out, send, external link) with `scaleX: -1` in
  RTL. Checks, crosses, clocks, circular arrows (refresh, undo), media controls, the camera, search and the scan and
  QR shapes never mirror; nor do the decorative gradients.
- **Tab bar.** It is a row of three groups, so under RTL it mirrors by itself: Home and Assets on the right, Me on
  the left, Scan in the middle. The test ids `tabbar-left` / `tabbar-right` mean first and last group in reading order.
- **Values in sentences.** In an `rtl` language the translator wraps each text value of a sentence in FIRST STRONG
  ISOLATE ... POP DIRECTIONAL ISOLATE (numbers are left as they are), as the web does. Left-to-right content shown on
  its own (e-mails, phone numbers, the server address) uses `ltrIsolate()`.
- **Not yet proven on a device.** Arabic has its catalogue since 0.8.2 (`messages/ar.ts`, `ar.test.ts`,
  `available: true`, `locales/ar.json`), so the phone mirrors as soon as the server names Arabic; jest covers the
  direction sync (with a fake `I18nManager`), the icon list and the check. Test the reload and the mirrored screens
  on a real Android and iPhone before the operator switches Arabic on (docs/FOUNDER-TODO.md).
