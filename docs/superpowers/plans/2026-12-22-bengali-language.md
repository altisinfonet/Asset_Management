# Bengali as the seventh language Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bengali (`bn`) everywhere the other five languages are, machine-drafted, beta, off until the operator
switches it on, with Latin digits in every formatted date and number.

**Architecture:** Task 1 lands the shared pieces on `main` first (the language list, two helpers for the digit rule,
the migration, the API contract, the glossary). Tasks 2 to 6 then run in parallel worktrees, each owning distinct
files: the web code, the web catalogue in four parts, the API, the phone, the website and docs site. Task 7 (lead)
merges, joins the web catalogue parts, writes the docs and runs every check.

**Tech Stack:** TypeScript, NestJS, Next.js, Expo/Hermes, pdfkit + fontkit, Postgres migrations, vitest/jest,
Playwright, `scripts/ci/i18n-check.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-22-bengali-language-design.md`

## Global Constraints

- Code `bn`, name `বাংলা`, English name `Bengali`, `dir: 'ltr'`, `default_locale: 'bn-IN'`; regional formats `bn-IN`, `bn-BD`.
- **Latin digits** (0-9) in every formatted output for a `bn` language or regional format; never ০-৯. Other languages unchanged.
- Typed input accepts Bengali digits ০-৯ (U+09E6-U+09EF) and reads them as 0-9.
- Migration **1040**, expand-only: `insert into identity.platform_language (code, available, beta) values ('bn', false, true)`.
- Never translate: the product name / `{product}`, plan names (Free, Starter, Pro, Enterprise), codes, URLs, any `{placeholder}`.
  Keep keys and plural forms (`_one` / `_other`). Follow `docs/translations/glossary-bn.md` (Task 1).
- Fonts: Noto Sans Bengali Regular + Bold, a release at least two weeks old, SIL OFL licence file beside it.
- No new npm package. No secrets. Git identity `user4 <milan@altisinfonet.in>`; **no Co-Authored-By or any
  Claude/Anthropic line** in commits. Never touch the founder's Docker stack (project `assettracker`, ports 3000/3001/
  5433/6432/1025/8025/9000/9001/3005/3006/8081); e2e on your own compose `-p`, own ports outside 58440-58639 and
  50050-50249, `down -v` at the end.
- Docs "unreleased, in 0.8.12"; numbering: ED-106, AUDIT B.149, LEARN lesson 25.

## Review Focus

1. A Bengali page showing ০-৯ anywhere: dates in tables, relative times ("৩ days ago"), byte sizes, percentages,
   currency amounts, chart axes. Pinned by the `intlLocale` tests in Task 1 and the per-app digit tests in Tasks 2, 4, 5, 6.
2. The phone on Hermes ignoring `-u-nu-latn` and printing Bengali digits: pinned by the `toLatinDigits` fallback test in Task 5.
3. A Bengali invoice with `?` or broken conjuncts (ক্ষ, ি before its consonant, ো split around it): Task 4 PDF test.
4. "0 assets" in the wrong plural form on the phone (Bengali `one` covers 0 and 1): Task 5 plural test.
5. A typed amount `১২৩৪.৫০` rejected or read wrong in the web or phone form: Tasks 2 and 5 input tests.

---

### Task 1: Shared foundation (lead's first agent; merged to `main` before Tasks 2-6 start)

**Files:**
- Modify: `packages/schemas/src/languages.ts` (`LANGUAGES`, `REGIONAL_FORMATS`, two new helpers), `packages/schemas/src/languages.test.ts`
- Create: `apps/api/migrations/1040_bengali_language.sql`; modify `apps/api/src/db/migrations.test.ts` if it pins the rows
- Modify: `docs/engineering/openapi.yaml` (every language enum gains `bn`), then regenerate `packages/api-client` and `docs/API.md`
- Modify the tests that pin six languages: `apps/mobile/src/i18n/locale.test.ts`, `apps/mobile/src/i18n/translator.test.ts`,
  `apps/mobile/src/lib/config.test.ts`, `apps/api/src/push/push.test.ts`, `apps/web/e2e/languages-es.spec.ts`
- Create: `docs/translations/glossary-bn.md` (same structure as `glossary-hi.md`, every term of glossary-hi in Bengali)

**Interfaces — Produces:**
- `LanguageCode` includes `'bn'`; `LANGUAGES[6]` is the Bengali entry.
- `export const LATIN_DIGIT_LANGUAGES: readonly LanguageCode[] = ['bn']`
- `export function intlLocale(tag: string | null | undefined): string` — returns a BCP 47 tag for `Intl`: unchanged for
  every language not in `LATIN_DIGIT_LANGUAGES`; for those, the tag with `-u-nu-latn` (replacing an existing `-u-nu-*`).
  `null`/empty -> `DEFAULT_LOCALE`.
- `export function toLatinDigits(text: string): string` — maps U+09E6-U+09EF (Bengali) and U+0966-U+096F (Devanagari)
  and U+0660-U+0669 / U+06F0-U+06F9 (Arabic-Indic, Persian) to 0-9; everything else unchanged.

- [ ] **Step 1: Write failing tests** in `languages.test.ts`:
  `intlLocale('bn-IN') === 'bn-IN-u-nu-latn'`; `intlLocale('bn-BD-u-nu-beng') === 'bn-BD-u-nu-latn'`; `intlLocale('bn') === 'bn-u-nu-latn'`;
  `intlLocale('hi-IN') === 'hi-IN'`; `intlLocale('ar-EG') === 'ar-EG'`; `intlLocale(null) === 'en-IN'`;
  `new Intl.NumberFormat(intlLocale('bn-IN')).format(1234.5) === '1,234.5'`;
  `new Intl.DateTimeFormat(intlLocale('bn-IN'), {year:'numeric',month:'2-digit',day:'2-digit', timeZone:'UTC'}).format(Date.UTC(2026,11,22))` contains no char in `[০-৯]`;
  `toLatinDigits('১,২৩৪.৫০') === '1,234.50'`; `toLatinDigits('abc ১') === 'abc 1'`;
  the language list test expects seven codes ending in `'bn'`; `REGIONAL_FORMATS` contains `'bn-IN'` and `'bn-BD'` and stays sorted.
- [ ] **Step 2:** `pnpm --filter @axemtra/schemas test` → FAIL (helpers missing).
- [ ] **Step 3:** Implement the entry, the two formats, `LATIN_DIGIT_LANGUAGES`, `intlLocale`, `toLatinDigits`; export them from the package index.
- [ ] **Step 4:** Migration 1040 with the header comment style of `1020_storage_setting.sql`; the API's migration
  and role-audit tests green (`pnpm --filter @assettracker/api test -- migrations maintenance`).
- [ ] **Step 5:** OpenAPI enums, then `node docs/engineering/tools/gen-api-md.mjs` and the client's `generate`; the
  `--check` of both and `node scripts/ci/ui-api-parity.mjs` pass.
- [ ] **Step 6:** The pinned-language tests updated; `pnpm turbo run typecheck test --filter=@axemtra/schemas --filter=@assettracker/mobile --filter=@assettracker/api` green.
- [ ] **Step 7:** Glossary written. Commit: `feat(i18n): Bengali in the language list, Latin digits helper, migration 1040, contract (ED-106)`.

### Task 2: Web app code (parallel)

**Files:** `apps/web/src/i18n/translator.ts`, `apps/web/src/lib/{bytes,country,error-text,money,number-input}.ts`,
`apps/web/src/lib/plan/cashfree-checkout.ts`, `apps/web/src/lib/languages.ts`, `apps/web/src/lib/legal.ts`
(`SITE_PREFIXED` + `bn`), `apps/web/src/lib/plan/paddle-checkout.ts` (`PADDLE_LOCALES` + `bn` only if Paddle's checkout
documents Bengali; else unchanged with a comment), any other `Intl` / `toLocale*String` call in `apps/web/src` outside mocks; the web's catalogue registration
(the place that loads `locales/<code>.json`, so `bn.json` loads on demand). Tests beside each file; a new
`apps/web/e2e/languages-bn.spec.ts`.

**Interfaces — Consumes:** `intlLocale`, `toLatinDigits` (Task 1). **Produces:** nothing for others.

- [ ] **Step 1: Failing tests:** translator formats a date, a relative time ("3 days ago" form), a number, a percentage
  and a currency amount for `bn-IN` with no `[০-৯]`; `bytes` for `bn-IN` gives Latin digits;
  `number-input` reads `'১২৩৪.৫০'` with `bn-IN` as 1234.5 and money `minor('১,২৩৪.৫০','bn-IN','INR') === 123450`.
- [ ] **Step 2:** Run `pnpm --filter @assettracker/web test -- translator bytes number-input money` → FAIL.
- [ ] **Step 3:** Route every web `Intl` constructor's locale through `intlLocale`; add the Bengali block to the native-digit
  map of `number-input.ts` (or call `toLatinDigits`).
- [ ] **Step 4:** Tests pass; `pnpm --filter @assettracker/web typecheck lint` green.
- [ ] **Step 5:** `languages-bn.spec.ts` (mock API, like `languages-es.spec.ts`): an organisation switched to Bengali shows
  `<html lang="bn">`, a Bengali heading, and an asset list date with Latin digits. It needs `bn.json`: use a two-key stub
  in the test fixture until Task 7 joins the real file, or run after Task 7 (lead decides at merge).
- [ ] **Step 6:** Commit `feat(web): Bengali formats with Latin digits, Bengali digits typed (ED-106)`.

### Task 3 (3a-3d): Web catalogue, four parts (parallel; one agent each)

**Files:** Create `apps/web/src/i18n/locales/bn-parts/part-<a|b|c|d>.json` only. Parts are the top-level keys of the
catalogue, in the order of `apps/web/src/i18n/locales/hi.json`, split by size into quarters: **a** `app` .. `modelView`
(59 keys), **b** `receive` .. `operator` (32), **c** `operatorSupportRequests` .. `audit` (20), **d** `webhooks` ..
`federated` (20), plus any top-level key of the English catalogue (`apps/web/src/i18n/messages/en.ts`) that `hi.json`
lacks. Load the English source with Node 24 type stripping
(`node --experimental-strip-types -e "import('./apps/web/src/i18n/messages/en.ts')..."` or the loader of `i18n-check.mjs`).

- [ ] **Step 1:** Translate the agent's keys into Bengali following the glossary and Global Constraints; same nesting, keys,
  placeholders and plural keys as English; Latin digits inside texts.
- [ ] **Step 2:** Self-check with a small throwaway script (not committed): every English key of the agent's top-level keys
  exists, every `{placeholder}` of the English text appears in the Bengali one, no `[০-৯]`, valid JSON.
- [ ] **Step 3:** Commit `i18n(web): Bengali draft, part <x> (ED-106)`.

### Task 4: API (parallel)

**Files:** Create `apps/api/src/{mail,notifications,billing}/locales/bn.json`; register in `mail/i18n.ts` (`CATALOGUES`),
`notifications/templates.ts` (`CATALOGUES`), `billing/invoice-texts.ts` (`INVOICE_CATALOGUES`); `mail/templates.ts`
(`SITE_PREFIXED` + `bn`); every `Intl`/`toLocale*` call in `apps/api/src` that formats for a person's regional format
(`mail/time.ts`, `notifications/templates.ts`, `billing/gst.ts`, `billing/plan.service.ts`, `exports/csv.ts`,
`exports/export-runner.ts`, `stocktakes/stocktakes.service.ts`; the importer's parsers too if they format) through
`intlLocale`; fonts `apps/api/assets/fonts/NotoSansBengali-{Regular,Bold}.ttf` + `OFL-NotoSansBengali.txt` + README;
`billing/pdf-fonts.ts` (`Script` gains `'beng'`, U+0980-U+09FF runs, `bn` -> `beng` for letterless text, the font
map and registration grow to eight faces).

- [ ] **Step 1: Failing tests:** `i18n-check --set` for the three API sets with `bn`; a mail with `locale 'bn-IN'` renders
  `mailMoney(123450,'INR','bn-IN') === 'INR 1,234.50'`; a notification date for `bn-IN` has no `[০-৯]`; an export
  in regional format for `bn-IN` has Latin digits; `pdf-fonts` cuts `'চালান INV-12 ক্ষ'` into a `beng` run and a `latin` run;
  a Bengali invoice PDF renders (no `?` glyph: every character of the Bengali texts maps to a glyph id ≠ 0 in the font).
- [ ] **Step 2:** Run `pnpm --filter @assettracker/api test -- mail notifications billing exports pdf` → FAIL.
- [ ] **Step 3:** Translate the three catalogues (keys, placeholders as English; glossary), register, route formatters, add fonts and the script.
- [ ] **Step 4:** Shaping check: render the sample words ক্ষ, কি, কো, র্ক, জ্ঞ, ত্র to a PDF and to Chrome (Playwright) with the same font;
  compare glyph sequences as `pdf-fonts.test.ts` does for Devanagari; record the result for AUDIT B.149.
- [ ] **Step 5:** Tests, `typecheck`, `lint` green. Commit `feat(api): Bengali mails, notifications and invoices; Noto Sans Bengali (ED-106)`.

### Task 5: Phone app (parallel)

**Files:** Create `apps/mobile/src/i18n/messages/bn.ts` (from `messages/en.ts`, like `hi.ts`), `apps/mobile/locales/bn.json`
(iOS permission texts, like `hi.json`); modify `apps/mobile/src/i18n/languages.ts` (`{ code: 'bn', name: 'Bengali', dir: 'ltr', available: true, catalogue: bn }`),
`apps/mobile/app.json` (`locales.bn`), `apps/mobile/src/i18n/plural.ts` (`FALLBACK_RULES.bn`), `apps/mobile/src/i18n/{locale,translator}.ts`,
`apps/mobile/src/lib/{amount,repairs,time-zone}.ts`.

**Interfaces — Consumes:** `intlLocale`, `toLatinDigits` (Task 1).

- [ ] **Step 1: Failing tests:** `plural('bn', 0) === 'one'`, `plural('bn', 1) === 'one'`, `plural('bn', 2) === 'other'` with
  `Intl.PluralRules` removed (as the existing Hermes-fallback tests do); translator formats a date and number for `bn-IN`
  with no `[০-৯]` **also when `Intl` ignores `-u-nu-latn`** (mock `Intl.NumberFormat`/`DateTimeFormat` to return
  `'১,২৩৪.৫'`; the output must be `'1,234.5'`: format, then `toLatinDigits` for `LATIN_DIGIT_LANGUAGES`); `amount` parses `'১২৩৪.৫০'` as 1234.5.
- [ ] **Step 2:** `pnpm --filter @assettracker/mobile test -- plural translator amount` → FAIL.
- [ ] **Step 3:** Implement; translate `bn.ts` and `locales/bn.json`.
- [ ] **Step 4:** Tests, `typecheck`, `lint`, the mobile i18n check green. Commit `feat(mobile): Bengali texts, plural rule, Latin digits (ED-106)`.

### Task 6: Public website and documentation site (parallel)

**Files:** Create `apps/site/src/i18n/locales/bn.json`, `apps/docs/src/i18n/locales/bn.json`; modify `apps/site/src/i18n/languages.ts`
(`SITE_LANGUAGES`, `LANGUAGE_NAMES`, `BETA_LANGUAGES`, `NUMBER_LOCALES: bn -> 'bn-IN-u-nu-latn'`), `apps/site/src/i18n/index.ts`
(`CATALOGUES`, `OG_LOCALES.bn = 'bn_IN'`), `apps/site/src/lib/live-prices.ts` (through `intlLocale`),
`apps/docs/src/i18n/languages.ts` (`DOCS_LANGUAGES`, `LANGUAGE_NAMES`, `OG_LOCALES`), `apps/docs/src/i18n/index.ts`
(`CATALOGUES`; line ~52 date locale `bn` -> `intlLocale('bn-IN')`).

- [ ] **Step 1: Failing tests:** in `apps/site/src/i18n/site-languages.test.tsx`, "Bengali pages are in Bengali script and keep
  the product name" (like the Hindi test; script range U+0980-U+09FF); the Bengali pricing fallback price has Latin digits;
  the docs site renders `/bn/` with a Bengali menu and a changelog date without `[০-৯]`.
- [ ] **Step 2:** `pnpm --filter @assettracker/site test` and `--filter @assettracker/docs test` → FAIL.
- [ ] **Step 3:** Translate both catalogues (legal drafts with their banner), register, route formatters.
- [ ] **Step 4:** `node scripts/ci/i18n-check.mjs --set site` and `--set docs`, both apps' `test`, `typecheck`, `lint`, `build` green.
- [ ] **Step 5:** Commit `feat(site,docs): Bengali pages (beta) (ED-106)`.

### Task 7: Join, document, verify (lead)

- [ ] **Step 1:** Merge Tasks 2-6 into one branch `bengali`. Join the four web parts into `apps/web/src/i18n/locales/bn.json`
  in the English key order (throwaway script), delete `bn-parts/`; `node scripts/ci/i18n-check.mjs` (every set) → 0 problems.
- [ ] **Step 2:** Review: no `[০-৯]` in any `bn` file; placeholders intact; product and plan names untouched; spot-read 30 random web texts.
- [ ] **Step 3:** Docs: translations.md (list, status rows, fonts, the Latin-digit rule), ED-106, AUDIT B.149 (with the shaping
  result), FEATURES, STATUS, VERSION "Unreleased (in 0.8.12)", customer changelog, developer changelog (enum `bn`),
  guides that list the languages, FOUNDER-TODO (tick Offered on the deploy day; a native Bengali reviewer; a phone check
  of digits), LEARN lesson 25 (numbering systems, `-u-nu-latn`, Unicode digit blocks).
- [ ] **Step 4:** Full checks: frozen install, `pnpm turbo run lint typecheck test build --concurrency=4`, format, gen checks,
  parity, small-server check, API e2e direct and pooled on an own stack, web mock e2e (with `languages-bn.spec.ts`), site and docs e2e.
- [ ] **Step 5:** Merge to `main` with `merge: Bengali as the seventh language (ED-106, AUDIT B.149; unreleased, in 0.8.12)`; report; ask before pushing.
