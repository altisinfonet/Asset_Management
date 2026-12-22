# Language and regional format

Axemtra keeps two separate settings for how it speaks to you. The **language** is the language of the texts: the
buttons, the pages, the emails and the invoices. The **regional format** is how dates and numbers are written: 15/12/2026
or 12/15/2026, 1,234.50 or 1.234,50. The organisation has a default for both, and everybody can choose their own. This
guide explains both, with examples.

- Written for **version 0.8.0** (ED-87, plan decision 37).
- **For now everything is in English.** Hindi, Spanish, French, German, Arabic and Bengali follow; each one appears in the
  language lists as soon as it is ready, without an app update. Until then the regional format is what you can change.
- The organisation's settings are changed by an Administrator; everybody can choose their own.
- The labels of **Settings**, **Organisation** below are those of version 0.8.2.

## Organisation settings or your own preferences?

The time zone, the language and the date and number format appear twice: in **Settings**, **Organisation** (the
organisation's, set by an Administrator) and in **Preferences** (your own). They do different things:

| Setting | In **Settings**, **Organisation**: for everybody | In **Preferences**: for you only |
| --- | --- | --- |
| Time zone | **Organisation time zone**: the organisation's day. It decides what is due today or overdue, which days a report covers and when the daily reminder emails arrive (at about 08:00 there). | **Time zone**: only how times are shown to you and in the emails sent to you. What is due or overdue does not change. |
| Language | **Default language**: the language of the app, the emails and the invoices for everybody who has not chosen their own. | **Language**: the language of the app and of the emails sent to you. |
| Date and number format | **Default date and number format**: how dates and numbers are written for everybody who has not chosen their own, and the starting point of imports and exports. | **Date and number format**: how dates and numbers are written for you. |
| Country, first day of the week, financial year, currency of costs | The organisation's, for everybody (guides [27](27-country-week-and-financial-year.md) and [12](12-set-up-your-organisation.md)). | Not personal settings. |

**Who sees what.** Everybody sees the app in their own preferences. The first choice of each preference (**Same as the
organisation**) follows the organisation's setting, so a person who never opens **Preferences** gets the organisation's
language, format and time zone. Only Administrators change the organisation's settings; everybody changes their own
preferences. Nothing stored changes either way.

**On the screen** (since 0.8.2). **Settings**, **Organisation** shows its fields in groups: **About** (the name and the
country), **Region and time** ("applies to everyone in the organisation": the organisation time zone, the first day of
the week, the financial year), **Defaults for people** ("each person can change these for themselves in Account >
Preferences") and **Money** (the currency of costs). Each field has a one-line hint; the **i** button next to a group's
heading explains more and links to the guide. **Preferences** says at the top that its settings apply only to you, and
gives Administrators a link to the organisation's settings.

## The organisation's language and regional format

Open **Settings**, **Organisation**: the group **Defaults for people** has the **Default language** and the **Default
date and number format**. The set-up guide asks for them too (guide [12](12-set-up-your-organisation.md)). Every change
is in the audit log (guide [17](17-audit-log.md)).

- **Default language**: the language of the app, the emails and the invoices for everybody who has not chosen their
  own.
- **Default date and number format**: a regional format such as **English (India)**, **English (United Kingdom)**, **English
  (United States)** or **German (Germany)**. Each one in the list shows how it writes a day and a number, for example
  "15/12/2026 · 1,234.50". Type a country or a language to find one.

A new organisation starts on the language and the regional format of the browser it was created in (when that language
is available; else English). Organisations that existed before 0.8.0 start on **English** and **English (India)**.
When you choose another **Country** in the same form (guide [27](27-country-week-and-financial-year.md)), a blue note
suggests that country's usual format, for example **German (Germany)** for Germany, with a **Use** button; nothing
changes until you press it and save.

| Regional format | 15 December 2026 | One thousand two hundred and thirty-four and a half |
| --- | --- | --- |
| English (India) | 15/12/2026 | 1,234.50 (and 1,23,456.50 for a lakh) |
| English (United Kingdom) | 15/12/2026 | 1,234.50 |
| English (United States) | 12/15/2026 | 1,234.50 |
| German (Germany) | 15.12.2026 | 1.234,50 |
| French (France) | 15/12/2026 | 1 234,50 |
| Chinese (China) | 2026/12/15 | 1,234.50 |
| Bengali (India) | 15/12/2026 | 1,234.50 |

## Your own language and regional format

On the web open the user menu (your name, top right), **Preferences**, **Language and regional format** (until 0.8.0
this was under **Account**, **Security**); on the phone, the **Me** tab. The first choice of each follows the
organisation and is the default: **Same as the organisation** for the language, **Organisation:** and the
organisation's format (such as "Organisation: English (US)") for the date and number format (guide
[7](07-people-and-logins.md), "Your own settings").

Your choice changes, for you only:

- the texts of the app (once more languages are available);
- how dates and numbers are shown in the app: lists, details, reports, the dashboard;
- the emails sent to you: their language, and how their dates and times are written.

**Example.** Your organisation is on English (India). A colleague in Germany chooses German (Germany) as their format.
A purchase date entered as 15 December 2026 is shown as 15-Dec-2026 to you and as 15.12.2026 to your colleague; a price
of 1234.5 as 1,234.50 to you and 1.234,50 to them. It is the same date and the same price.

## Before you sign in

The sign-in and sign-up pages show a **Language** list next to the light and dark switch. It starts on your browser's
language (when it is available) and remembers your choice in this browser. After you sign in, your own language or the
organisation's applies.

## Imports and exports

- **Importing a spreadsheet** (guide [1](01-import-your-spreadsheet.md)): the import asks how the file writes dates
  (day first like 15.12.2026 or 15/12/2026, month first like 12/15/2026, or year first like 2026-12-15) and numbers
  (decimal point or decimal comma). Both start from the organisation's regional format, and a preview shows how the
  first values are read, with the month written out ("03/04/2026 is read as 3 April 2026"). A date that can be read two
  ways is never guessed.
- **Exporting a list as CSV** (assets, people, locations, a stocktake, a report, the audit log): choose **Your format**
  (the organisation's regional format: 15.12.2026, 1234,50, with `;` between the columns where the decimal sign is a
  comma, which is what spreadsheets in those regions expect) or **Machine format (ISO)** (2026-12-15, 1234.50), best for
  other software. Excel files have real dates and numbers and look right in any spreadsheet.
- **The full data export** (guide [13](13-export-all-your-data.md)) is always in the machine format (ISO dates, UTC
  times), so it can be read back anywhere.

## What never changes

- **Nothing stored changes.** A language or a format only changes how things are shown, never a date, a price or a
  name in the data. You can change either setting at any time.
- **Dates without a time** (a due date, a purchase date) stay the same calendar day in every format.
- **Codes stay as written**: asset tags, serial numbers and order numbers are text and are never reformatted, even when
  they look like numbers.
- **Bengali always uses the digits 0-9.** In Bengali (and in the Bengali date and number formats, Bengali (India) and
  Bengali (Bangladesh)) dates, times, amounts and numbers are written with 0 to 9, never ০ to ৯, so amounts and dates
  read the same as in every other language. If you type Bengali digits into an amount, the app reads them as 0-9.
- **Prices in Indian rupees** keep the Indian digit grouping (1,09,990) whatever the format, as on the plan page.
- **API error messages** stay in English with a stable code; the apps show their own words for each code.

## Questions

**I chose German but the app is still in English.** Only English is available for now; your choice is kept, and the
app switches when German is ready. Your regional format already applies.

**Why does an export open with all values in one column?** The file was made in your format with `;` between the
columns. Open it from the spreadsheet's **Import** (choose `;`), or export again in the machine format.

**The import read 03/04 as the wrong month.** Change **Dates in the file are written** to the other order and check the
preview before the dry run. With **Work it out**, a date like 03/04 is reported as ambiguous instead of guessed.

**Which values does the API use?** `GET /v1/auth/me` returns the organisation's (`tenant.language`, `tenant.locale`) and
yours (`effective_language`, `effective_locale`); `GET /v1/languages` lists the languages and which are available. See
guide [20](20-use-the-api.md) and [API.md](../API.md).
