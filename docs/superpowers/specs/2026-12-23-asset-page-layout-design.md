# The asset page's layout: fewer buttons, two columns, cards, no rows of dashes

Founder request and approval, 2026-12-23 (screenshot of `/assets/view?id=...`, "is it possible to improve this page look
wise?", then "okay" to the proposal below). A look-and-layout change of one page: no new data, no API change, no
migration.

## Why

The asset page is the most visited page of the web app (a scan, a search result and every list end there). Today:

1. Up to eight buttons of equal weight in the header (Check out, Copy tag, Mark as lost or stolen, Dispose, Print
   labels, Edit, Clone, Archive): the eye has no start, and the rare, destructive ones (Dispose, Archive) sit next to
   the everyday ones.
2. The Overview is one narrow column (`max-w-3xl`); on a wide screen the right half is empty.
3. Empty fields are listed with "-": Assigned to, Due back, Department and four of five purchase fields are often
   empty, so the page is long and looks unfinished.
4. Details and Purchase are plain text on the page background; Book value and Licences are white cards: two styles.
5. The status and the serial appear twice (header and Details).

## The design (approved)

```
Chromebook 10                                   [Check out] [Edit] [Print labels] [More ▾]
CHR-00010 · Serial CB-0010 · ● Ready to deploy
Overview | History 3 | Repairs | Attachments
┌─ Details ─────────────────────────────┐  ┌─ Where and who ────────────────┐
│ Category   Chromebooks                │  │ Location  Bergen campus > ...  │
│ Model      Acer Chromebook Spin 514   │  │ Not checked out                │
│ Notes      Loaner pool device.        │  └────────────────────────────────┘
└───────────────────────────────────────┘  ┌─ Book value ───────────────────┐
┌─ Purchase ────────────────────────────┐  └────────────────────────────────┘
│ Warranty ends  20 Dec 2026            │  ┌─ Licences ─────────────────────┐
│ No purchase details yet. Add them     │  └────────────────────────────────┘
└───────────────────────────────────────┘
┌─ Fields for Chromebooks ──────────────┐
└───────────────────────────────────────┘
```

- **Header buttons.** Visible: the custody actions as today (Check out, or Check in and Transfer; the first is
  primary), **Edit**, **Print labels**, and **Mark as found** while the asset is lost (it leads then, as today). Every
  other action goes into one **More** menu (the existing `dropdown-menu.tsx`), in this order: Copy tag, Clone, a
  separator, Mark as lost or stolen, Dispose, Archive (or Restore when archived). The permission rules of each action
  stay exactly as they are; an action the person may not use is not in the menu, and the menu is not shown when it
  would be empty. Restore of an archived asset stays a visible button (the only useful action then).
- **Overview in two columns** from the `lg` breakpoint: the main column (Details, Purchase, the category's custom
  fields) and a side column (Where and who: location, the holder with due date or "Not checked out"; then Book value,
  then Licences). Below `lg` one column, in that order: Where and who first, then Details, Purchase, fields, Book value,
  Licences. Logical properties only (RTL: the side column is on the left in Arabic by itself).
- **Every section is a card** in the same style as Book value and Licences today (border, surface background,
  rounded, the same padding and heading size).
- **No rows of dashes.** A field without a value is not listed. A section whose fields are all empty shows one muted
  line instead ("No purchase details yet."), with an **Add them** link to the edit page when the person may edit. The
  custom-fields card is left out when the category has no fields. Edit still shows every field.
- **Once only.** The status badge and the serial stay in the header and leave Details. The holder moves from the
  header into Where and who (the header keeps tag, serial, status, archived).

## What stays

Tabs, History, Repairs, Attachments, the photo, the banners (disposed, no repair), the dialogs, every permission
rule, every text that exists (new texts only for the menu label, the Where and who heading, "Not checked out" and the
empty-section lines, in all seven languages), the data loaded.

## Done when

The page looks like the sketch at 1440 px and 1650 px, reads in one column at 375 px without sideways scrolling, and
mirrors in Arabic; keyboard: the More menu opens with Enter and arrow keys; the unit, e2e and accessibility tests
pass, with the tests that clicked a moved button now opening the More menu first.
