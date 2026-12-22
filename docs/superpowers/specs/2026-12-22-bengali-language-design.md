# Bengali as the seventh language - design

Status: draft for the founder's approval (2026-12-22). Decisions by the founder: Bengali **everywhere** the other five
languages are (choice "a", 2026-12-22); **Latin digits** in Bengali dates and numbers (choice "a", 2026-12-22). The
website's and the docs site's Bengali pages **go live with the deploy**, with the beta note, as the other languages did,
while the app's Bengali waits for the operator switch (founder, 2026-12-22; the founder ticks **Offered** on the day of
the deploy, so a visitor who signs up from a Bengali page finds Bengali in the app).

## Intent

The founder wants customers to be able to use the product in Bengali (বাংলা, code `bn`), the same way they can use it in
Hindi, Spanish, French, German and Arabic today: the operator switches it on in the operator console's **Languages**
page (it then shows there as a seventh row), customers pick it as their organisation's or their own language, and
every text they meet is Bengali, with a missing text falling back to English. The first customers are in India
(Kolkata is a Bengali-speaking market), so a Bengali customer should not meet an English website, English mails or an
English invoice after choosing Bengali.

## Goals

- `bn` in the product's language list (`packages/schemas/src/languages.ts`, `LANGUAGES`): name `বাংলা`, English name
  `Bengali`, `ltr`, default regional format `bn-IN`.
- A migration (next free number, **1040**) inserts `('bn', false, true)` into `identity.platform_language`: off and
  beta, as the others started. The operator console's Languages page shows it from there; nothing to build there.
- Machine-drafted Bengali catalogues for every place the other languages have one (docs/engineering/translations.md,
  "Where the texts are"):
  - web app `apps/web/src/i18n/locales/bn.json` (~7,700 lines);
  - e-mails `apps/api/src/mail/locales/bn.json`, notifications `apps/api/src/notifications/locales/bn.json`, invoice
    and credit note texts `apps/api/src/billing/locales/bn.json`, each registered in its `CATALOGUES` /
    `INVOICE_CATALOGUES` map;
  - phone app `apps/mobile/src/i18n/messages/bn.ts` registered in `apps/mobile/src/i18n/languages.ts`, plus the iOS
    permission texts `apps/mobile/locales/bn.json` (and its entry in the `locales` block of `apps/mobile/app.json`).
    The `bn` entry in `languages.ts` has `available: true` like the other five (`locale.ts` resolves the server's
    language through `availableLanguage()`, which skips `false`; the operator switch is the server's). The phone's
    own plural rules (`apps/mobile/src/i18n/plural.ts`, `FALLBACK_RULES`; Hermes has no `Intl.PluralRules`) get
    Bengali's CLDR rule: `one` for 0 and 1, like Hindi;
  - public website `apps/site/src/i18n/locales/bn.json`, `bn` in `SITE_LANGUAGES`, `LANGUAGE_NAMES`, `BETA_LANGUAGES`,
    `NUMBER_LOCALES`, `CATALOGUES` and `OG_LOCALES` (pages under `/bn/`, sitemap, `hreflang`, the beta note), legal drafts translated
    with their "draft for the lawyer" banner;
  - documentation site menus and labels `apps/docs/src/i18n/locales/bn.json`, `bn` in `DOCS_LANGUAGES`, `LANGUAGE_NAMES`
    and `OG_LOCALES` (`languages.ts`) and `CATALOGUES` (`index.ts`); the date locale in `apps/docs/src/i18n/index.ts`
    (today `lang` passed to `Intl` as it is) follows the Latin-digit rule. Guide pages stay English, as for the other
    languages.
- Every place that lists the site's language prefixes gets `bn`: `SITE_PREFIXED` in `apps/api/src/mail/templates.ts`
  and `apps/web/src/lib/legal.ts`. Paddle's checkout (`PADDLE_LOCALES`, `apps/web/src/lib/plan/paddle-checkout.ts`)
  gets `bn` only if Paddle's checkout supports Bengali; otherwise Paddle shows English (builder checks Paddle's docs).
- **Latin digits in Bengali** (founder): every date, time, number, amount and percentage shown or sent for a `bn`
  regional format uses 0-9, never the Bengali digits ০-৯ that `Intl` picks by default for `bn-IN` (`১,২৩৪.৫০`). Same
  grouping and separators as `en-IN` (`1,234.50`, `22/12/2026`), with Bengali month and day names. This covers the web
  app, the phone app, mails, notifications, invoice PDFs, exports in "regional" value format, the website's live
  prices and the docs site. Typed input still accepts Bengali digits (a Bengali keyboard types them): add ০-৯
  (U+09E6-U+09EF) to the native-digit conversion of `apps/web/src/lib/number-input.ts` and `apps/mobile/src/lib/amount.ts`.
- **Regional formats** `bn-IN` and `bn-BD` added to `REGIONAL_FORMATS` (sorted), shown with Latin digits in the sample.
- **Invoice PDFs** embed **Noto Sans Bengali** Regular and Bold (`apps/api/assets/fonts`, SIL OFL with its licence file,
  README updated, shipped like the other fonts). `pdf-fonts.ts` gets a Bengali script run (U+0980-U+09FF) and the
  document-language rule for text without letters (`bn` -> Bengali font); the `Script` type, the font-file map and
  the registered faces grow from six to eight. Bengali shaping (conjuncts such as ক্ষ, ত্র,
  জ্ঞ, the pre-base vowel signs ি, ে, ৈ and the split vowels ো, ৌ, reph র্) checked against Chrome with the same font,
  as Hindi was (AUDIT B.102); the copied-text limit is recorded if it applies.
- A glossary `docs/translations/glossary-bn.md` like `glossary-hi.md` (the product's terms in Bengali, what stays
  English: the product name, plan names, codes).
- Tests: the i18n check (`scripts/ci/i18n-check.mjs`, every set) green with `bn`; unit tests for the Latin-digit rule
  (web, mobile, API mail/notification/invoice formatters), for the native-digit input, for the Bengali PDF run and
  font; the migration test; the site's language tests (Bengali pages in Bengali script, product name untouched);
  the docs site's link and page tests; a web e2e that switches an organisation to Bengali (like
  `languages-es.spec.ts`); the tests that pin the six languages updated (schemas `languages.test.ts`, mobile
  `locale.test.ts`, `translator.test.ts`, `config.test.ts`, API `push.test.ts`, web e2e `languages-es.spec.ts`).
- **The API contract changes (additive):** the language enums (`language`, `effective_language`, the `code` of the
  language endpoints) gain `bn` in `docs/engineering/openapi.yaml`; regenerate the client and API.md, developer
  changelog entry (adding an enum value is additive under `docs/developers/deprecation-policy.md`).
- Docs on merge: translations.md (the language list, status table, fonts), FEATURES, STATUS, VERSION (unreleased),
  AUDIT (next B number), decisions.md (ED-106: Bengali, Latin digits), guides that list the languages, the customer
  changelog, the developer changelog only if the contract changed, FOUNDER-TODO (switch Bengali on, find a native
  reviewer), LEARN (lesson 25: numbering systems, Unicode digit blocks, `-u-nu-latn`).

## Non-goals

- No human translation and no review in this work; Bengali ships as a machine draft, beta, off until the founder
  switches it on.
- The help guides themselves stay English (as for every other language).
- No Bangladesh-specific product: no BDT prices, tax or payment provider. `bn-BD` is only a regional format.
- No change to how the other five languages show digits (Arabic keeps what it does today).

## Anti-goals

- Bengali digits appearing anywhere in output (a page mixing ১২ and 12 is the failure the founder ruled out).
- A Bengali invoice with `?` boxes or broken conjuncts.
- A key, an empty text or a placeholder shown instead of English when a Bengali text is missing.
- Translating the product name, plan names, codes, placeholders (`{product}`, `{email}`, ...) or URLs.

## Constraints

- The project's rules: packages at least two weeks old (fonts are files, not packages; take the Noto release that is at
  least two weeks old), no secrets, migrations expand-only, FORCE RLS untouched (`identity.platform_language` is
  non-tenant; the role audit in `src/db/maintenance.ts` must still pass).
- The phone's Bengali texts reach phones only with a new app build; the web, API, site and docs with a deploy.
- English stays the source; every Bengali file keeps keys, placeholders and plural forms (`_one` / `_other`; Bengali
  uses `one` / `other` in `Intl.PluralRules`).

## Approaches

1. **Follow the existing "Adding a language" recipe, machine draft by parallel agents** (chosen). Each area's
   catalogue is drafted from the English source by its own agent, with the glossary first so terms agree; the font,
   digit rule and registrations are code changes reviewed by the lead. Fast, consistent with how Hindi and Arabic
   arrived, and the beta switch protects customers until a native speaker reviews.
2. **A human translator first.** Better wording from the start, but it waits on a person and money the founder has not
   arranged; the review step after the machine draft gets the same result later.
3. **Bengali only inside the product.** Less work, but the founder chose everywhere (a Bengali customer would meet an
   English website).

For the digits: **Latin digits everywhere** (chosen) over native Bengali digits in displayed dates and numbers, so
amounts, dates, tags and serial numbers read the same in every language, can be compared and copied, and invoices stay
readable for an accountant who does not read Bengali.

## Left to the builder

- How to force Latin digits: one helper per app that turns a regional format into the `Intl` tag (adding `-u-nu-latn`
  or `numberingSystem: 'latn'` for `bn`) and every formatter going through it; find the formatters that do not yet.
- Wording, within the glossary; the order of the work; how many agents.
- Whether the phone's Hermes engine honours `-u-nu-latn` / `numberingSystem: 'latn'`: if not, convert the digits after
  formatting (a unit test with Bengali digits in, Latin out; a device check is the founder's).
