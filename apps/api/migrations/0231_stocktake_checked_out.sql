-- 0231_stocktake_checked_out [M3-STK-01..03; ED-51, ED-54]: an asset checked out to somebody and found
-- during a stocktake, and Flag for review on the server. Source of truth for the shapes:
-- docs/engineering/schema.sql. Migration range 0230-0239 belongs to the stocktake; 0230 has been applied
-- outside the change's own stack, so this is a new migration rather than an edit of 0230.
--
-- 1. `resolution` also accepts `check_in`: completing a stocktake checks in, at the place where it was
--    counted, an asset that is checked out to a person, a place or another asset and was found there.
--    Whether an item is "checked out, found here" is NOT stored: it is read from the asset's open
--    assignment when the item is read, so the items recorded before this migration (plain
--    `unexpected`) show it too, without a backfill.
-- 2. `flagged_at` / `flagged_by`: Flag for review, set and cleared from the phone or the web; a flagged
--    item needs attention until the stocktake is completed.

alter table app.stocktake_item drop constraint stocktake_item_resolution_check;
alter table app.stocktake_item add constraint stocktake_item_resolution_check
  check (resolution in ('mark_lost', 'move', 'check_in', 'ignore'));

alter table app.stocktake_item
  add column flagged_at timestamptz,
  add column flagged_by uuid,
  add foreign key (tenant_id, flagged_by) references app.user_account (tenant_id, id),
  add constraint stocktake_item_flag_check check (flagged_by is null or flagged_at is not null);
