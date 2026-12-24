# Set up your organisation

When we create your organisation on the Axemtra Cloud beta, you (the first owner) get an email invitation. The
first time you sign in, the app opens a short **set-up guide**: five steps that take your organisation from empty to
ready, in about fifteen minutes. Every step can be skipped, and the guide stays in **Settings** for later. The example
is Riverside School, whose owner signs in for the first time.

**Who can do this:** Administrators of the whole organisation (the first owner is one). Other roles, and an
Administrator limited to one site, do not see the guide.
**How long it takes:** five minutes for the first three steps; the import and the labels as long as your data and
printer need.

This guide describes version **0.4.0**. It has no screenshots yet; the words in **bold** are the labels on the screen.

## Before you start

- **The invitation mail.** It comes from Axemtra and says "You have been invited to Riverside School". The
  link works for 7 days and only once. If it expired, ask us to send a new one.
- **Your equipment list**, if you keep one (a spreadsheet, or an export from Google Admin). You can also add assets one
  by one later.
- **A printer and label sheets** for step 5, if you want to print labels today (guide [3](03-print-and-apply-labels.md)
  lists the sheets).

## Steps

### 1. Accept the invitation

Open the link in the mail. On **Accept your invitation** check your name, choose a password (at least 12 characters),
tick **I agree to the Terms of Service and the Privacy policy** (required since 0.8.6; both names are links to the texts
on our website, which the invitation email links too) and choose **Create account**. You are signed in, and the app opens **Settings**, **Set-up guide**, with
"0 of 5 steps finished".

The guide opens by itself this one time. Afterwards the dashboard shows a card **Finish setting up ...** with
**Continue set-up** until you finish or hide the guide.

### 2. Organisation details

Check the **Organisation name**: it appears in the app, in the emails your team receives and on printed labels. Change
it if needed. Check the **Organisation time zone** too (group **Region and time**): type a city or an offset and pick
it from the list, for example
"(UTC+05:30) Asia/Kolkata". A new organisation starts on the time zone of the browser it was created in. Choose
**Save and continue**. The new name shows at once in the sidebar.

The time zone decides the organisation's day: what is "today", when a loan becomes **Overdue** or **Due today**, when
a licence or warranty counts as ended, and which day an event falls on in reports. Reminder emails (overdue and due
soon loans, ending licences and warranties, the daily summary) arrive at about **08:00** in this time zone. Dates
without a time, such as a due date, never move. Everybody can also show times in their own time zone (guide
[7](07-people-and-logins.md), "Your own time zone"); the organisation's day stays the same for everybody.

**Country, first day of the week and financial year** (since 0.8.0). Check the **Country**: a new organisation starts
in the country of the browser it was created in (India when the browser says nothing). Choosing another country sets
**First day of the week** and **Financial year starts in** to that country's usual values at once (a blue note says so,
for example "Monday" and "January to December" for Germany, "Sunday" and "April to March" for India) and proposes
its currency for the next step. Change any of them if yours differ; nothing is saved until **Save and continue**. The
week is used by the weekly reports, the financial year by "Depreciated this financial year" and the financial-year
periods of **Reports**. Guide [27](27-country-week-and-financial-year.md) explains all three.
Below it, in the group **Defaults for people** (since 0.8.0), choose the **Default language** and the **Default date
and number format**, for
example **English (India)** (15/12/2026, 1,234.50) or **German (Germany)** (15.12.2026, 1.234,50). A new organisation
starts on those of the browser it was created in. They are the defaults for everybody; each person can choose their
own, and imports and list exports start from the format. See guide [28](28-language-and-regional-format.md). Choosing a
new **Country** also suggests its usual date and number format (a blue note with a **Use** button; nothing changes until
you press it).

The time zone, the language and the format are also in each person's **Preferences**. The organisation's decide the
day for everybody and are the defaults; a person's own change only what they see. Guide
[28](28-language-and-regional-format.md), "Organisation settings or your own preferences?", has a table of what each
one decides and who sees it.

### 3. Currency

Choose the **Currency of costs**, the currency you buy things in, for example **INR - Indian Rupee**, and choose **Save and continue**. If you
chose a country in the first step, its usual currency is already chosen here (EUR for Germany). New costs
and imports use it unless you say otherwise. Amounts you already entered keep their own currency; nothing is
converted.

### 4. Invite your team

Choose **Invite a teammate**, enter the person's name and email, pick their role (guide [7](07-people-and-logins.md)
explains the roles) and choose **Send invitation**. Each person gets their own invitation mail. The step is marked
**Done** after the first invitation; invite more people at any time from **Settings**, **Users and roles** (**Open
Users and roles**).

### 5. Import your spreadsheet

Choose **Start an import**: the import wizard opens, and its first screen offers a template (CSV or Excel) to fill in.
The import shows a preview and changes nothing until you confirm (guides [1](01-import-your-spreadsheet.md) and
[2](02-import-from-google-admin.md)). Back in the guide choose **Mark as done**, or **Skip this step** if you will add
assets by hand.

### 6. Print your first labels

Choose **Choose assets to label**: the **Assets** page opens. Tick the assets, choose **Print labels** and follow guide
[3](03-print-and-apply-labels.md). Back in the guide the step says "Your first labels were printed on ..."; choose
**Mark as done**.

When every step is done or skipped the guide says **Your organisation is set up**, and the dashboard card goes away.

### Your main site (head office), optional (0.8.6)

If most new assets arrive at one place, such as the head office or the main school building, make it the **main site**:
open **Locations**, select the place, choose **Edit**, tick **Main site (head office): new assets start here** and
**Save**. The place gets a **Main site** badge in the tree and in its details.

- **New asset** on the web and **Create asset** in the phone app then start with the main site as the **Location**. It
  is only a starting value: change it, or clear it, before you save. Imports are not changed: a row without a location
  still gets none.
- An organisation has **one** main site. Ticking it on another place moves it there; clearing the tick leaves the
  organisation without one. Archiving the main site clears it too.
- Only Administrators of the whole organisation (and other roles that edit locations without a site limit) can choose
  it. A user limited to some sites does not see the setting, and does not get the main site as a starting value if it
  is outside their sites.

## Skip, hide and come back

- **Skip this step** marks a step **Skipped**; it counts as finished. **Put back on the list** (open the step by
  clicking its title) makes it a step to do again.
- **Hide the guide** (or **Hide** on the dashboard card) takes the card off the dashboard. Nothing is lost.
- **Settings**, **Set-up guide** opens the guide at any time. When it is hidden, **Show it on the dashboard again**
  brings the card back.
- The name, the currency, the time zone, the country, the first day of the week and the financial year can also be
  changed later in **Settings**, **Organisation** (Administrators). Since 0.8.2 the page groups them: **About** (name,
  country), **Region and time** (organisation time zone, first day of the week, financial year), **Defaults for
  people** (default language, default date and number format) and **Money** (currency of costs). The **i** button next
  to a group's heading explains it.
  Organisations created before version 0.6.9 start on **Asia/Kolkata**: change it there if you are elsewhere.
- **Settings**, **Organisation** also has **Check-out defaults** (not part of the set-up guide). There you can switch on
  **Ask the receiver to confirm** (since 0.8.13): **Off**, **For these categories** or **Always**, then **Save
  defaults**. Guide [31](31-receivers-confirmation.md) explains what the receiver sees.
- The guide is shared by all Administrators of the organisation: a step one of them finishes is finished for everybody.

## What we see

To learn how the beta is going, we record when your organisation reached a few milestones: the first asset, 100
assets, the first label sheet, and when the set-up guide was started, finished or hidden. We see only these dates and
the counts of assets and users, never your assets, people, files or history.

## If something goes wrong

| What you see                                                 | What to do                                                                                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| "This invitation has expired" or "is not valid"             | The link is older than 7 days or was already used. Ask us for a new invitation.                                                    |
| "Someone else changed the organisation meanwhile"           | Another Administrator saved the name or currency at the same time. The form now shows their version: check it and save again.      |
| No **Set-up guide** in Settings                              | Your role is not an organisation-wide Administrator. Ask the owner.                                                                |
| The dashboard does not show the card                         | The guide was hidden or is finished. Open **Settings**, **Set-up guide**.                                                          |
| "We could not save that. Try again."                         | The connection dropped. Try again; nothing was changed.                                                                            |

## Related guides

[1 Import your spreadsheet](01-import-your-spreadsheet.md) · [3 Print and apply labels](03-print-and-apply-labels.md) ·
[7 People and logins](07-people-and-logins.md) · [10 Try the mobile app](10-mobile-app-testing.md) ·
[31 The receiver's confirmation](31-receivers-confirmation.md)
