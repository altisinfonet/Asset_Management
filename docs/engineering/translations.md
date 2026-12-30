# Translations: how texts are organised and how a language is added

_ED-87 (0.8.0, plan decision 37). For translators, reviewers and developers._

Axemtra is written in English. Every other language is a **translation file** next to the English source, and a
language is offered to customers only after the operator **switches it on** in the operator console. Adding a language
therefore needs no code change: add the files, let CI check them, deploy, switch it on.

The seven languages of the product: `en` English (the source), `hi` Hindi, `es` Spanish, `fr` French, `de` German,
`ar` Arabic (right to left; the layouts mirror for it since 0.8.2, see "Right to left" below) and `bn` Bengali (0.8.12,
ED-106; always written with Latin digits, see "Latin digits in Bengali" below). The list is
`packages/schemas/src/languages.ts` (`LANGUAGES`); an eighth language is one more entry there, then files as below.

The phone shows the language the server chose (`Me.effective_language` is always a language the operator switched
on), else English; the phone's own language never picks the texts (signed out: English), only the regional format.

## Where the texts are

| Texts | English source | Translations | Loaded |
| --- | --- | --- | --- |
| Web app | `apps/web/src/i18n/messages/en.ts` (and the files it imports) | `apps/web/src/i18n/locales/<code>.json` | on demand, when a person's language needs it |
| E-mails (sign-in, invitations, billing, sign-up) | `apps/api/src/mail/i18n.ts` (`en`) | `apps/api/src/mail/locales/<code>.json` | registered in `CATALOGUES` of that file |
| Notifications (bell and e-mail) | `apps/api/src/notifications/templates.ts` (`en`) | `apps/api/src/notifications/locales/<code>.json` | registered in `CATALOGUES` of that file |
| Invoice and credit note PDF | `apps/api/src/billing/invoice-texts.ts` (`en`) | `apps/api/src/billing/locales/<code>.json` | registered in `INVOICE_CATALOGUES` |
| Phone app | its own message files (step 1 of the plan, see its README) | | |
| Public website (`apps/site`) | `apps/site/src/i18n/messages/en.ts` | `apps/site/src/i18n/locales/<code>.json` | imported by `apps/site/src/i18n/index.ts` (`CATALOGUES`) and `languages.ts` (`SITE_LANGUAGES`) |

The web's translation file has the same nesting as the English catalogue (`{"nav": {"assets": "..."}}`); the API's
catalogues are flat (`{"auth.invitation.subject": "..."}`). A key missing from a translation is always shown in
English, never as a key or an empty text.

**API error messages stay in English** with a stable `code` (`docs/developers/errors.md`); the apps show their own
words for each code, which are part of the apps' catalogues.

## Placeholders

A text may contain placeholders in braces: `Hello {name}`. A translation keeps **every** placeholder of the English
text, spelled exactly the same, and adds none; it may move them anywhere in the sentence. Values come already
formatted (a date in the reader's regional format, an amount with its currency), so a translation never formats them.

## Whole sentences

A text is a whole sentence: never glue a translated piece, a label and a colon, or a value and a unit together in
code, because word order, punctuation and agreement differ per language. Found by the translators in 0.8.1 (fixed in
0.8.2):

| Not this | But this |
| --- | --- |
| `` `${t('loan')}: ${holder}` `` | `dashboard.overduePanel.loanHolder`: "Loan: {name}" |
| `{count}` + `t('left')` | `lowLeft_one` / `_other`: "Low stock: {count} left, minimum {min}" |
| "{tag} marked {result}." with a translated `{result}` | one sentence per result |
| "Create one ... or under" + a separate link | "Create one with New category, or under {link}." (the link's words are another key) |
| "... (in 10 days)" built in English by the API | `notification.when.in_days_one` / `_other`, written per recipient |
| "payments above ₹15,000", "18 % GST", "3 months" | `{limit}`, `{rate}`, `{count}` filled from the real values, formatted by `Intl` |

Typed numbers follow the person's regional format too: `apps/web/src/lib/number-input.ts` (and the phone's
`src/lib/amount.ts`) read the locale's decimal separator and grouping and refuse input that could be read two ways;
an example in a text is a placeholder (`{example}`), never a fixed "1250.00". Digits of another script are read as
0-9 whatever the language: a Bengali keyboard types ০-৯ and the field reads them (`toLatinDigits` of
`packages/schemas`, ED-106).

## Plurals

A text that depends on a number has one key per plural form: `selected_one` ("1 row selected") and `selected_other`
("{count} rows selected"). A translation has exactly the forms its language uses, as defined by the Unicode CLDR
plural rules (`Intl.PluralRules`):

| Language | Forms |
| --- | --- |
| English, German, Hindi, Bengali | `_one`, `_other` |
| Spanish, French | `_one`, `_many` (large round numbers: "1 million"), `_other` |
| Arabic | `_zero`, `_one`, `_two`, `_few`, `_many`, `_other` |

`{count}` may be left out of a form where the number is implied ("one row", "two rows" in Arabic); every other
placeholder stays. **ICU message syntax** (`{count, plural, one {...} other {...}}`) is not used and is refused.

## The CI check

`node scripts/ci/i18n-check.mjs` (CI step "Translation catalogues are complete", and part of the web's `lint`) compares
every translation file with its English source and fails when one

- misses a key of the English text, or leaves one empty;
- has a key English does not have (removed or renamed in English: remove or rename it too);
- loses a placeholder or invents one;
- writes Bengali digits (০-৯) in a Bengali text (see "Latin digits in Bengali");
- has a plural form its language does not use, misses one it uses, or uses ICU syntax.

It passes when only English exists. Run it locally after editing a file; `--set web` checks the web only, and
`--source <file> --export en --dir <dir>` checks any pair (the phone app can use it too). When the English text of a key
changes meaning, change the key (or delete the translations of it) so the check asks for a new translation.

## Adding a language

1. **Draft**: machine-translate the English sources into the new files (`<code>.json` in each folder above), keeping
   the keys, the placeholders and the plural forms. Run the check until it is green.
2. **Register the API catalogues**: in `mail/i18n.ts`, `notifications/templates.ts` and `billing/invoice-texts.ts`,
   import the JSON file and add it to the map (one line each). The invoice PDF has fonts for Latin, Greek, Cyrillic,
   Devanagari, Arabic and Bengali (see "Fonts in the PDFs" below); another script needs its font first.
3. **Deploy** (the web, the API and a phone release with its files). Nothing is visible yet: the language is off.
4. **Switch it on as beta**: operator console, **Languages**, **Offer** (and **Beta** stays ticked). Customers see it in
   the language lists as "Deutsch (beta)"; nothing needs a release.
5. **Review**: a native speaker reviews the texts in the app; corrections are edits of the files and a deploy.
6. **Untick Beta** once reviewed.

Switching a language off hides it at once; people who chose it read their organisation's language (else English) and
keep their choice for when it comes back.

## Status of the languages

| Language | Web | E-mails, notifications, invoices | Phone | Phone permission texts | Glossary | Native review |
| --- | --- | --- | --- | --- | --- | --- |
| `en` English | source | source | source | source | | |
| `hi` Hindi | draft (0.8.1) | draft (0.8.1); the PDF embeds Noto Sans Devanagari | draft (0.8.1) | iOS (`apps/mobile/locales/hi.json`) | [glossary-hi.md](../translations/glossary-hi.md) | waiting for a native speaker: offer as beta only |
| `es` Spanish | draft (0.8.1) | draft (0.8.1) | draft (0.8.1) | iOS (`apps/mobile/locales/es.json`) | [glossary-es.md](../translations/glossary-es.md) | waiting for a native speaker (beta) |
| `fr` French | draft (0.8.1) | draft (0.8.1) | draft (0.8.1) | iOS, `apps/mobile/locales/fr.json` | [glossary-fr.md](../translations/glossary-fr.md) | not yet: beta |
| `de` German | draft (0.8.1) | draft (0.8.1) | draft (0.8.1) | iOS (`apps/mobile/locales/de.json`) | [glossary-de.md](../translations/glossary-de.md) | waiting for a native speaker: offer as beta only |
| `ar` Arabic | draft (0.8.2), layout mirrors | draft (0.8.2); the PDF embeds Noto Sans Arabic, laid out right to left | draft (0.8.2), layout mirrors after one reload | iOS (`apps/mobile/locales/ar.json`) | [glossary-ar.md](../translations/glossary-ar.md) | waiting for a native speaker: offer as beta only, after the phone is tried on a device |
| `bn` Bengali | draft (0.8.12), Latin digits | draft (0.8.12); the PDF embeds Noto Sans Bengali | draft (0.8.12), Latin digits (converted again after `Intl`, because Hermes may ignore `-u-nu-latn`) | iOS (`apps/mobile/locales/bn.json`) | [glossary-bn.md](../translations/glossary-bn.md) | waiting for a native speaker: offer as beta only; the machine draft's open choices are listed in FOUNDER-TODO |

### The website

| Area | Hindi | Spanish | French | German | Arabic | Bengali |
| --- | --- | --- | --- | --- | --- | --- |
| Public website | machine draft (0.8.1), beta note | machine draft (0.8.1), beta note | machine draft (0.8.1), beta note | machine draft (0.8.1), beta note | machine draft (0.8.2), beta note, `/ar/` right to left | machine draft (0.8.12), beta note, `/bn/`, Latin digits; live with the deploy |

## The public website

The website (`apps/site`) has the same pages in every language of `SITE_LANGUAGES` (`apps/site/src/i18n/languages.ts`):
English at `/`, the others under their code (`/hi/pricing/`). Its catalogue follows the web's conventions (nested
keys, `{placeholder}`, `_one` / `_other`); a list (the points of a feature, the sections of a legal draft) is an
object whose keys keep their order (`p1`, `p2`, ... or `i1`, `i2`, ...), because a catalogue holds only texts. Texts
may use `{product}` (the product name, never translated nor written out), `{email}`, `{company}`, `{address}`,
`{region}` (the hosting country, named by the browser's `Intl` in each language), `{cin}` (the company's CIN) and
`{siteUrl}`. `{contactLink}` and
`{appHelpLink}` are replaced by a link whose words are another key: put them where the sentence needs them.

- **Check:** `node scripts/ci/i18n-check.mjs --set site` (also `pnpm --filter @assettracker/site lint`).
- **A new language on the site:** its file in `locales/`, its code in `SITE_LANGUAGES` and `LANGUAGE_NAMES`
  (`languages.ts`) and in `CATALOGUES` (`index.ts`); the build then makes its pages, sitemap entries and `hreflang`
  links. The site has no operator switch: a language is live with the deploy, so it stays in `BETA_LANGUAGES`
  (a note on each page, with a link to the English page) until its review is done.
- **Not translated:** the help guides (`docs/guides`, English until the app's translations are reviewed; the guide
  list says so), the plan names (Free, Starter, Pro, Enterprise), the product name.
- **Prices are not fixed texts** (0.8.1): the pricing page and the home page's plans show the app's prices, read by
  the visitor's browser from the API's public price list (`GET /v1/public/prices`) and shown in the visitor's currency
  (`src/lib/live-prices.ts`, `src/components/live-prices.tsx`), formatted by `Intl` in the page language
  (`NUMBER_LOCALES` of `languages.ts`: `₹3,499` in English, `39 €` in German, `₹3,499` with Latin digits in Bengali:
its entry is `bn-IN-u-nu-latn`, which a test pins to `intlLocale('bn-IN')`). The words around them are texts:
  `pricing.table.perMonth` / `perYear` ("a month"), `prices.plusGst` ("+ GST", only after an INR price), the notes
  `pricing.gstNote` / `pricing.taxNoteLocal` and `prices.noteGst` / `prices.noteLocal` (GST for INR, the local tax for
  any other currency), `prices.currency` (the switcher's label) and `prices.notAvailable`. Never write an amount or a
  currency into a text. The build-time rupee prices (`PRICES_INR`) are only the fallback.
- **Legal pages** (privacy, terms, delete account; published 2026-12-29): the English text is binding; the
  translations (drafts like the rest of the site) show `legal.bindingNote` under the date. The Privacy policy shows
  `legal.privacyUpdatedDate`, the Terms `legal.updatedDate`: change the one whose text changed. A change of the English
  text is translated again in the same commit.

## Fonts in the PDFs

The invoice and credit note PDFs (`apps/api/src/billing`) embed **Noto Sans** (Latin, Greek, Cyrillic) and **Noto
Sans Devanagari** (`apps/api/assets/fonts`, SIL Open Font License; shipped in the image through `files` of the API's
`package.json`). `pdf-fonts.ts` cuts every text into runs by script (spaces, digits and punctuation stay in the run
around them) and writes each run in its font on the same baseline; the document's language only decides the font of
a text without letters. A character neither font has prints as `?`.

Devanagari shaping: pdfkit lays text out with fontkit, whose Indic shaper reorders the short i (ि), places the reph
(र्) and forms the conjuncts (क्ष, त्र, ज्ञ, श्र, द्ध, स्त्र...). Checked against Chrome (HarfBuzz) with the same font:
the glyphs match (AUDIT B.102). One limit: the PDF's text layer is in glyph order, so text **copied** out of a Hindi
PDF has the ि and र् in the wrong place; the printed and displayed page is right.

**Arabic (step 3, 0.8.2):** the PDFs also embed **Noto Sans Arabic** 2.013 (Regular and Bold, `OFL-NotoSansArabic.txt`)
with a run class `arab` (Arabic, Arabic Supplement, Arabic Extended-A, Presentation Forms A and B). Noto Sans Arabic
has no `₹`, brackets, `%`, `/`, `;` or quotes: those stay in Noto Sans runs between Arabic words. A text with Arabic
letters, and every text of a right-to-left document (`languageDirection(language) === 'rtl'`), takes a separate path
in `pdf-fonts.ts`: `bidi-js` (1.1.0) computes the Unicode bidi levels with the document's direction as the paragraph
direction, the text is wrapped at spaces in typed order, each line is cut where the level or the script changes, and
the pieces are put in visual order (rule L2) and placed one by one on the same baseline. fontkit reverses and joins
an Arabic run itself, so Arabic runs go to pdfkit in typed order and only the other right-to-left pieces are reversed
(and their brackets mirrored) by us; `features: []` makes pdfkit shape a run as one string (without it, pdfkit
shapes word by word and glues the words left to right). A right-to-left document mirrors its page: text right-aligned,
the title and signature on the left, descriptions in the right column and amounts in the left. A left-to-right
document without Arabic takes the old path unchanged (36 en/hi/de/fr/es invoices and credit notes were byte-for-byte
identical before and after). Checked against Chrome with the same font (AUDIT B.106): the same order, joining and
lam-alef ligatures. Limits: text copied out of the PDF is in glyph order (as for Hindi); a single word wider than its
column overflows; `CGST بنسبة 9%` shows `%9` exactly as Chrome does, so the Arabic translation writes `٪` (0.8.2).
Since the Arabic translation (0.8.2, AUDIT B.108), a line without Arabic letters in a right-to-left document (an
English address, "1 Park Street, Kolkata 700016") keeps a left-to-right paragraph, still aligned right
(`paragraphDirection` of `pdf-fonts.ts`); before, its house number moved to the end.

**Bengali (0.8.12, ED-106):** the PDFs also embed **Noto Sans Bengali** 3.011 (Regular and Bold,
`OFL-NotoSansBengali.txt`; release `NotoSansBengali-v3.011` of github.com/notofonts/bengali, published 2026-01-09; the
SHA-256 of each file is in `apps/api/assets/fonts/README.md`) with a run class `beng` (U+0980-U+09FF; a danda after
Bengali stays in the Bengali run). Noto Sans Bengali has no Latin digits, comma, colon, dash, slash, `%` or brackets:
inside a text they stay in Noto Sans runs next to the Bengali (like Arabic's `LIMITED_NEUTRALS`), and a text without
letters (an amount, a date, a code) in a Bengali document goes to Noto Sans unless the Bengali font has every character
of it. fontkit shapes the conjuncts (ক্ষ, জ্ঞ, ত্র), the pre-base signs (ি, ে, ৈ), the split vowels (ো, ৌ) and the reph
like Chrome: the six sample words give the same glyph sequences in both weights, and every word of the invoice texts
looks the same as Chrome's (AUDIT B.149). Limits: (1) in a **typed** name (a customer, a supplier), ra-phala after a
conjunct (ট্রাস্ট, সুরেন্দ্রনাথ) and u-kar under a stacked conjunct (স্কুল) can be placed slightly wrong, because fontkit's
Indic shaper does not choose HarfBuzz's contextual glyph; fixing it would need HarfBuzz (a new package) or a fontkit
patch; (2) the PDF's text layer is in glyph order, so copied text moves ি, ে and ো (as for Hindi). One fontkit
quirk is worked around in `fontkitText()` of `pdf-fonts.ts`: once a font object has shaped য়, ড় or ঢ় typed as **one**
character (U+09DF, U+09DC, U+09DD), it prints a dotted circle after the **two**-character form (য + ়) that our own
texts use ("হয়েছে"); `fontkitText()` hands fontkit only the single-character forms. The digits are Latin in the PDFs
as everywhere (next section).

## Right to left (step 3)

Arabic is written right to left. The web app, the website, the phone app and the invoice PDFs mirror for it; the
English texts stay as they are. Rules for developers:

**Web app and website (`apps/web`, `apps/site`).**

- `<html dir>` follows the language (`DocumentLanguage` in `apps/web/src/i18n/index.tsx`; `languageDirection()` of
  `apps/site/src/i18n/languages.ts`, whose `RTL_LANGUAGES` already lists `ar` so an Arabic site is only its file and
  its code in `SITE_LANGUAGES`). Radix (menus, selects, tabs, tooltips, focus keys) gets the direction from
  `DirectionProvider` in `SessionI18n` (`components/providers.tsx`); below it read it with `useDirection()` from
  `@radix-ui/react-direction`, above it (the toasts) with `useDocumentDirection()` of `@/i18n`.
- **Logical directions only.** Tailwind: `ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`/`text-end`,
  `border-s`/`border-e`, `rounded-s`/`rounded-e`/`rounded-ss`/`rounded-se`/`rounded-es`/`rounded-ee`,
  `scroll-ms`..., `float-start`. CSS: `margin-inline-start`, `padding-inline-end`, `inset-inline-start`,
  `border-inline-start`, `text-align: start`. Style objects: `paddingInlineStart`. `flex`, `grid`, `gap`,
  `space-x-*` and `justify-start` follow the direction by themselves. `node scripts/ci/rtl-check.mjs` (CI step "Layouts
  use logical directions", and the `lint` of both apps) fails on a physical one (`ml-2`, `pr-4`, `left-0`,
  `text-right`, `border-l`, `rounded-tr`, `marginLeft`, `padding-left:`...) and names its twin; `--fix` rewrites the
  class names. A deliberate physical one gets `rtl-ignore: <reason>` in a comment on its line or the line above.
  Utilities without a twin (`translate-x-*`, `space-x-reverse`, `bg-linear-to-r`, `origin-left`) are reported too: use
  an `rtl:` variant (`rtl:-rotate-90`) or `rtl-ignore`.
- A component's own sides are logical: `DrawerContent side="end"` (the detail drawer) or `"start"` (the phone
  navigation); the slide-in keyframes are `at-slide-in-end` / `at-slide-in-start`, signed by `--at-inline-sign`.
- **Icons:** icons that point along the reading direction mirror, by their Lucide class, in one CSS rule at the end of
  `apps/web/src/app/globals.css`: chevrons left/right, arrows left/right/up-right/down-left, corner arrows, sign in and
  sign out, send, undo/redo, the sidebar's panel icons, list indent. A new directional icon goes into that list.
  A chevron that rotates when a section opens also needs `rtl:-rotate-90` next to `rotate-90`.
- **What does not mirror:** numbers (Arabic keeps digits left to right), asset tags and other codes (`.font-tag`,
  `.font-mono`, `code`, `kbd` are bidi-isolated), e-mail addresses, phone numbers and web addresses (`mailto:`/`tel:`
  links and `email`/`tel`/`url`/`number`/numeric inputs are typed left to right, aligned to the start side), checks,
  clocks, the camera, search, the scan and QR shapes, media icons, the circular dashboard gauges, the product logo, and
  **charts' time axis**: the activity charts run left to right (oldest on the left) in every language, the SVG pinned
  with `direction="ltr"` so its labels stay anchored. Why: numbers and dates are written left to right in Arabic too,
  a chart reads the same in an exported report, a screenshot or a printed page whatever the reader's language, and
  many Arabic business tools keep the time axis left to right; the readout and the data table under each chart are
  mirrored with the page. Centred overlays (`left-1/2 -translate-x-1/2` of dialogs and the command palette) are the
  same both ways and carry `rtl-ignore`.
- **Texts with values:** in a right-to-left language the web's and the phone's translators wrap every text value of a
  sentence (`{tag}`, `{name}`, `{email}`) in FIRST STRONG ISOLATE ... POP DIRECTIONAL ISOLATE (U+2068 ... U+2069), so a
  tag keeps its order inside Arabic and an Arabic name inside a Latin text; numbers (`{count}`) are left as they are.
  Tests that match such a text by its exact name allow the marks.
- **Tables:** the first (sticky) column is at the right, the pinned row actions at the left; a table that is too wide
  scrolls from its right edge.
- **Cut-off values** (`truncate`): on a right-to-left page each one takes its own direction (`unicode-bidi:
  plaintext`, aligned to the right), so an English name in an Arabic row loses its end, not its beginning (one rule in
  `globals.css`, 0.8.2).
- **Amounts:** `Intl` writes Arabic amounts as `289.00 US$`; inside right-to-left text the bidi algorithm would show
  `$US`, so a currency symbol with letters is isolated left to right (`formatCurrencyText` of `packages/schemas`, used
  by the translator's `formatCurrency` and `formatPrice`; `currencyText` on the website). Format amounts through them.
- **A label before a number:** a text that starts with a Latin word and a colon followed by a number ("API: 600
  requests") makes one left-to-right run of "API: 600" inside the Arabic; the Arabic draft puts an Arabic word first
  ("طلبات API في الدقيقة: 600").
- **Testing:** `apps/web/e2e/rtl.spec.ts` offers `ar` in the mock API and signs the owner in with it, in the real Arabic
  catalogue (0.8.2; the English stand-in of B.106 is gone). It checks the sidebar on the right, the first column on the
  right, the dialog's close button on the left, and axe on the dashboard, the assets list, an asset page, the
  check-out dialog, Settings, Account > Preferences, Plan and billing, the sign-in page and the operator console; with
  `PW_SHOTS_DIR` it saves each at 1280 and 375 wide.

**Phone app:** [translations-mobile.md](translations-mobile.md), section 7. **Invoice PDFs:** "Fonts in the PDFs" above.


## Latin digits in Bengali

Founder decision of 2026-12-22 (ED-106): in Bengali, every date, time, number, amount and percentage is written with
**Latin digits (0-9)**, never with the Bengali digits ০-৯ that `Intl` picks by default for `bn-IN` (`১,২৩৪.৫০`). The
grouping and separators are the ones of `en-IN` (`1,234.50`, `22/12/2026`); the month and day names are Bengali. So
amounts, dates, tags and serial numbers read the same in every language, can be compared and copied, and an invoice
stays readable for an accountant who does not read Bengali. Rules for developers:

- **One list, one helper.** `LATIN_DIGIT_LANGUAGES` (`['bn']`) and **`intlLocale(tag)`** in
  `packages/schemas/src/languages.ts`: the tag to hand to `Intl` is `bn-IN-u-nu-latn` for `bn-IN` and unchanged for
  every other language (an existing `-u-nu-*` is replaced, other Unicode keywords are kept). **Every `Intl` call that
  shows a value to a person goes through `intlLocale`** (web, phone, mails, notifications, invoices, exports in the
  regional value format, the website's live prices, the documentation site). Arabic keeps what it does today.
- **Typed digits are read.** `toLatinDigits(text)` turns Bengali (U+09E6-U+09EF), Devanagari, Arabic-Indic and Persian
  digits into 0-9: the web's `number-input.ts` and the phone's `amount.ts` read what a Bengali keyboard types.
- **The phone converts the output again.** Hermes (the phone's JavaScript engine) may ignore `-u-nu-latn`, so the phone's
  translator passes every formatted text through `latinDigitsFor(locale, text)` after `Intl` (a no-op for other
  languages). Whether a real phone prints Latin digits is the founder's check (FOUNDER-TODO).
- **The API** pins it in `mail/time.ts` (`formatTag`, and `numberingSystem: 'latn'` for money, which kept Latin digits
  for every locale), `notifications/templates.ts` (`intlTag()`) and the exports' `formatDayForFile` /
  `formatNumberForFile`. Before the change `formatDay` and `formatInstantUtc` printed ২২ ডিসেঃ, ২০২৬ for `bn-IN` in
  Node.
- **Regional formats** `bn-IN` (the default of the language) and `bn-BD` are in `REGIONAL_FORMATS`; their sample shows
  Latin digits. **English (India) stays the default** for India: `suggestedLocale` suggests a Bengali format only for a
  person whose language is Bengali, or for a country with no other format (Bangladesh).
- **Paddle's checkout has no Bengali** (checked 2026-12-22, `PADDLE_LOCALES` stays at six): Paddle shows English.
- **Phone plural rule.** Bengali's `one` covers 0 and 1, like Hindi (`FALLBACK_RULES` of `apps/mobile/src/i18n/plural.ts`;
  Hermes has no `Intl.PluralRules`). For a fraction below 1, the fallback now follows CLDR for Hindi **and** Bengali: `one`
  (before, Hindi gave `other` for 0.5).

## Regional formats are not languages

How dates and numbers are written follows the **regional format** (a BCP 47 tag such as `en-IN`, `de-DE`; the list is
`REGIONAL_FORMATS` in `packages/schemas/src/languages.ts`), chosen separately from the language and applied with
`Intl.DateTimeFormat` and `Intl.NumberFormat` (through `intlLocale`, see "Latin digits in Bengali"). Translations never
contain formatted dates or numbers. A new regional format is one more tag in that list (it must be one `Intl` knows).
