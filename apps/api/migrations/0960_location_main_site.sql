-- 0960_location_main_site [0.8.6, AUDIT B.127]: an organisation may mark ONE location as its main site (head office).
-- The web form and the phone app preselect it as the location of a new asset (the API itself never fills a
-- location in: an asset created without one has none, and imports are unchanged).
--
--   app.location.is_main_site   true on at most one location of a tenant (partial unique index, like the default
--                               company's `company_one_default_uq`), never on an archived one (check; archiving the
--                               main site clears the flag in the same statement).
--
-- RLS: a column of app.location, so the table's tenant_isolation policy and grants (apply_tenant_conventions in 0040)
-- cover it; no new grant. Expand-only (ED-64): a new column with a default and a new index. Migration range 0960-0979
-- belongs to this change.

alter table app.location
  add column is_main_site boolean not null default false,
  add constraint location_main_site_live check (not is_main_site or archived_at is null);

-- (tenant_id, is_main_site) rather than (tenant_id) alone: the same rule, but Prisma's introspection would read a unique
-- tenant_id as "one location per tenant" and turn the tenant's and the company's location lists into single relations.
-- compatible: the index covers only rows with is_main_site, a column added just above that the previous release never
-- writes (its rows keep the default false), and app.location has no ON CONFLICT writer; small table (hundreds of rows a tenant)
create unique index location_one_main_site_uq on app.location (tenant_id, is_main_site) where is_main_site;

comment on column app.location.is_main_site is
  'The organisation''s main site (head office): at most one per tenant, never archived; preselected for new assets by the clients (0.8.6, B.127).';
