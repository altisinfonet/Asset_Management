# PDF fonts

Embedded in the invoice and credit note PDFs (`src/billing/pdf-fonts.ts`, 0.8.1).

| File                                                            | Font                                  | Covers                                           | Source                         |
| --------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------ | ------------------------------ |
| `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf`                     | Noto Sans 2.015 (unhinted)            | Latin, Greek, Cyrillic, ₹                        | notofonts/latin-greek-cyrillic |
| `NotoSansDevanagari-Regular.ttf`, `NotoSansDevanagari-Bold.ttf` | Noto Sans Devanagari 2.007 (unhinted) | Devanagari (Hindi), digits, punctuation, ₹       | notofonts/devanagari           |
| `NotoSansArabic-Regular.ttf`, `NotoSansArabic-Bold.ttf`         | Noto Sans Arabic 2.013 (unhinted)     | Arabic, digits, some punctuation (no ₹)          | notofonts/arabic               |
| `NotoSansBengali-Regular.ttf`, `NotoSansBengali-Bold.ttf`       | Noto Sans Bengali 3.011 (unhinted)    | Bengali, ₹, danda; no digits, little punctuation | notofonts/bengali              |

All are © The Noto Project Authors under the SIL Open Font License 1.1 (`OFL-NotoSans.txt`,
`OFL-NotoSansDevanagari.txt`, `OFL-NotoSansArabic.txt`, `OFL-NotoSansBengali.txt`): free to embed and redistribute
with the software; not sold on their own.

**Noto Sans Bengali** (ED-106): release `NotoSansBengali-v3.011` of github.com/notofonts/bengali, published
2026-01-09 (`NotoSansBengali-v3.011.zip`, files `NotoSansBengali/unhinted/ttf/NotoSansBengali-{Regular,Bold}.ttf`
and `OFL.txt`). SHA-256:

| File                          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| `NotoSansBengali-Regular.ttf` | `5dceda02816fece18ea6796f474f5d3170f1d862f21b1e809cdc94b1caa4b6ec` |
| `NotoSansBengali-Bold.ttf`    | `2fe8d779e0f19576d1fc11e39f9154b4326a17b693215017dd1f5a8898c3f2c3` |
| `OFL-NotoSansBengali.txt`     | `754f0e221aa7d5a915489f3bf1f20fe53ddc35ab2834a4d91656d78f9622de70` |

It has no Latin digits, comma, colon, dash, slash, % or brackets: those stay in Noto Sans runs next to Bengali words
(`pdf-fonts.ts`).

The folder ships in the API image through `files` of `apps/api/package.json` (`pnpm deploy`). A new script is one more
font here and in `PDF_FONTS`; see docs/engineering/translations.md.
