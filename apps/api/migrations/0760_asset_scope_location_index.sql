-- migrate:no-transaction
-- 0760_asset_scope_location_index [M5-RPT-01; ED-72, ED-26; AUDIT B.92]: the assets of a location scope, archived ones
-- included, by (tenant, place), with the id for an index-only read. The scoped Reports overview counts check-outs,
-- returns, repairs and licence seats of the assets inside the scope through one semi-join per statement
-- (`assetIdInScopeSql`); without this index each statement read every asset of the organisation (the partial
-- asset_location_idx leaves out archived assets, which the history still counts). Expand-only, built CONCURRENTLY in
-- its own file (outside a transaction): writes to app.asset never wait for it.
create index concurrently if not exists asset_scope_location_idx
  on app.asset (tenant_id, location_id) include (id);
