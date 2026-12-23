# The detail pages look like the asset page: round 1 (person, licence, stock item)

Founder 2026-12-23: "I think we should update the other pages the same way", then "okay start" to doing it in two
rounds. Round 1: the person page, the licence page and the stock item page. Round 2 (later, its own note): loaner
pool, model, webhook. Builds on [2026-12-23-asset-page-layout-design.md](2026-12-23-asset-page-layout-design.md),
merged the same day. A look-and-layout change: no new data, no API change, no migration.

## Shared parts first

Lift what the asset page built into shared components, and move the asset page onto them with no visible change:

- **`DetailCard`**: the card (border, surface, rounded, padding, an `h2` heading with an optional icon), as the asset
  page's cards and the Book value and Licences cards are today.
- **`DetailList`**: label and value rows that **leave out a row without a value**, and show one muted line when every
  row is empty (the text and an optional link passed in, like "No purchase details yet. Add them").
- **`MoreMenu`**: the header's **More** button and menu: items with an icon, a separator, and a danger style for
  destructive items at the end. Not shown with no items. With exactly **one** item, that item is a normal button
  instead (a menu holding one item is a needless click).
- **`DetailColumns`**: the two-column overview (3fr and 2fr from `lg`; one column below, side column first when the
  page says so, `max-w-3xl` below `lg`).

## The rules for every detail page

1. Header: the page's everyday actions visible (at most three, the first primary), the rest in More, destructive ones
   last and in red. Permission rules unchanged.
2. The overview in cards, in two columns on a wide screen, one on a phone.
3. No rows of "-": an empty value is not listed; an empty section says so in one line.
4. Nothing twice: what the header shows (status, the identifying code) is not repeated in a card.
5. Logical properties only (Arabic mirrors), texts in all seven languages, Latin digits in Bengali.

## Per page

- **Person** (`people/view/person-view.tsx`). Visible: **Edit**. More: Archive, Erase (both red, Erase last). The
  holdings (assets, accessories, licence seats the person holds) stay where they are on the page, as cards in the main
  column; the person's facts (email, department, location, kind, employee ref, login) in a card in the side column.
- **Licence** (`licenses/view/license-view.tsx`). Visible: **Assign a seat** (primary), **Edit**. Archive stays a
  button by the one-item rule. The seats list stays the main card; the licence's facts (product, key, expiry, cost,
  supplier, seats used) in a side card, the key's show and copy behaviour unchanged.
- **Stock item** (`stock/view/stock-view.tsx`, accessories and consumables). Visible: the kind's everyday action
  (**Check out** for an accessory; **Receive** and **Use** for a consumable), **Edit**. More: Adjust count, Archive
  (red). The movements and holders stay the main card; counts and facts in the side column.

The builder checks each page's tabs and sections first and may place a section differently when the sketch above does
not fit what is there; every such choice is listed in the report.

## Done when

Each page at 1440 px and 375 px (no sideways scrolling) and in Arabic at 1440 px looks like the asset page; the More
menu works by keyboard; unit, browser and accessibility tests pass, with tests that clicked a moved button now opening
More first; new tests for the shared parts (an empty row left out, the empty line, More hidden with no items and a
plain button with one).
