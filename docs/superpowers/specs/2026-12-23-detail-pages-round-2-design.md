# Detail pages, round 2: loaner pool, asset model, webhook (approved 2026-12-23)

Follows [2026-12-23-detail-pages-layout-design.md](2026-12-23-detail-pages-layout-design.md) (round 1) and its rules: at
most 3 visible header actions, the rest in **More** (`MoreMenu`), destructive last and red, no "-" rows, nothing
repeated from the header, the shared parts in `apps/web/src/components/detail/`. No new data, no API change. Seven
languages for any new text.

## Loaner pool (`apps/web/src/app/(app)/loaners/pool/pool-view.tsx`)

- Header: **Lend here** (primary), **Add device**, **Edit**, **Archive**. Archive is the only other action, so it stays
  a plain button (the one-item rule), but now styled destructive (red).
- Body stays full width (the page is one wide table): the four count tiles, the filters, the devices table. No
  `DetailColumns`.
- The borrower and due-date cells print nothing instead of "-" when empty.
- Not doing: a "Loan rules" card (would display settings the page does not show today; a later idea).

## Asset model (`apps/web/src/app/(app)/stock/model/model-view.tsx`)

- Header unchanged: name, Low stock and Archived badges, **Receive units** (primary). No More menu.
- `DetailColumns`: left = **Units** card (the six counts by state, each a link as today) with the low-stock warning;
  right = **Minimum in stock** card (the value with **Edit** for `catalog:manage`, the hint; empty: "No minimum set" with
  a **Set one** button for managers) then **Details** (`DetailList`: model number, end of life, notes; empty: "No
  details yet", no link). Category and manufacturer are not repeated (they are in the header line).
- `DetailList`'s empty link takes an href; a dialog opener needs a small button next to the empty line instead.

## Webhook (`apps/web/src/app/(app)/settings/webhooks/view/webhook-view.tsx`)

- Header: **Send test** (primary), **Pause** / **Resume**, **Edit**, then **More**: Rotate secret, a separator,
  **Delete** (red, last).
- Body: the paused banner; **Health** and **Events** cards side by side (two columns from `lg`, a plain grid; the
  settings shell has its own side nav); the **Delivery log** full width below. Health values are already words
  ("healthy", "never"), so no empty state. The log's empty texts stay.
- The HTTP code cell prints nothing instead of "-" when absent.

## Tests

Unit tests and mock e2e specs that click a moved button open **More** first; the real-stack specs
(`apps/web/e2e-real`) too. Axe checks stay green in light, dark and Arabic. Docs: VERSION and the customer changelog
(unreleased, in 0.8.13), and any guide sentence that names a moved button (guides 13/14 loaners, webhooks guide 18).
