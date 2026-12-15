# PDF fonts

Embedded in the invoice and credit note PDFs (`src/billing/pdf-fonts.ts`, 0.8.1).

| File                                                            | Font                                  | Covers                                     | Source                         |
| --------------------------------------------------------------- | ------------------------------------- | ------------------------------------------ | ------------------------------ |
| `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf`                     | Noto Sans 2.015 (unhinted)            | Latin, Greek, Cyrillic, ₹                  | notofonts/latin-greek-cyrillic |
| `NotoSansDevanagari-Regular.ttf`, `NotoSansDevanagari-Bold.ttf` | Noto Sans Devanagari 2.007 (unhinted) | Devanagari (Hindi), digits, punctuation, ₹ | notofonts/devanagari           |
| `NotoSansArabic-Regular.ttf`, `NotoSansArabic-Bold.ttf`         | Noto Sans Arabic 2.013 (unhinted)     | Arabic, digits, some punctuation (no ₹)    | notofonts/arabic               |

All are © The Noto Project Authors under the SIL Open Font License 1.1 (`OFL-NotoSans.txt`,
`OFL-NotoSansDevanagari.txt`, `OFL-NotoSansArabic.txt`): free to embed and redistribute with the software; not sold on
their own.

The folder ships in the API image through `files` of `apps/api/package.json` (`pnpm deploy`). A new script is one more
font here and in `PDF_FONTS`; see docs/engineering/translations.md.
