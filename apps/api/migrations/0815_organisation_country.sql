-- 0815_organisation_country [0.8.0, ED-86, plan decision 37]: the organisation's country and the settings that follow
-- from it, and billing details for any country.
--
-- Asset Tracker is sold worldwide. Two separate sets of details (docs/INTERNATIONAL-PLAN.md 2.6):
--   HOW THE ORGANISATION WORKS (app.tenant, Settings > Organisation, the set-up guide's first step):
--   - `country`: ISO 3166-1 alpha-2, the starting point of the defaults; shown to the operator. Organisations from
--     before 0.8.0 take the country of their billing details when they entered some, else IN (the first customers are
--     in India; the same choice as the default time zone, ED-84). A new organisation takes the creating browser's.
--   - `first_day_of_week`: ISO 8601 day number (1 Monday ... 7 Sunday): the weeks of the Reports overview. Existing
--     organisations keep Monday (what the weekly buckets always used); a new one takes its country's (CLDR).
--   - `financial_year_start_month` (1-12): the year of the depreciation report's "Depreciated this financial year" and
--     the Reports overview's financial-year periods. Existing organisations take their country's usual month (India:
--     April); nothing used a financial year before, so nothing they see moves.
--   WHO PAYS (identity.billing_profile, Settings > Plan and billing > Billing details):
--   - `region`: the state, province or region outside India (an ISO 3166-2 code where the country's list is known,
--     else free text); India keeps `state_code` (the GST state, ED-85).
--   - `tax_id_type`, `tax_id`: a tax ID with its kind (EU VAT, UK VAT, ABN, ...). India's GSTIN stays in `gstin`
--     (checked against `state_code` as before) and is never written here.
--   - The operator console reads `country` (the paying country) of every organisation: a column grant to app_operator.
--   identity.tenant_overview (the operator's snapshot) gains the organisation's `country`, copied at each count.
--
-- Functions for the financial year: `app.tenant_financial_year_start()` (the first day of the organisation's current
-- financial year, in its time zone) and `app.straight_line_value()` (an asset's straight-line book value on a day:
-- the formula of app.v_asset_depreciation, which is unchanged).
--
-- Expand-only (ED-64): columns with constant defaults (no table rewrite), nullable columns, new functions, a grant;
-- two UPDATEs fill the new columns of existing organisations (never a value they had). The previous release never
-- reads the new columns. Migration range 0815-0819 belongs to this change.

alter table app.tenant
  add column country text not null default 'IN' check (country ~ '^[A-Z]{2}$'),
  add column first_day_of_week smallint not null default 1 check (first_day_of_week between 1 and 7),
  add column financial_year_start_month smallint not null default 4
    check (financial_year_start_month between 1 and 12);

comment on column app.tenant.country is
  'ED-86: ISO 3166-1 alpha-2 country of the organisation (the defaults of the settings below; shown to the operator).';
comment on column app.tenant.first_day_of_week is
  'ED-86: ISO day number (1 Monday ... 7 Sunday) the organisation''s weeks start on (weekly report buckets).';
comment on column app.tenant.financial_year_start_month is
  'ED-86: month (1-12) the organisation''s financial year starts in (depreciation this year, financial-year periods).';

-- Existing organisations: the country of their billing details (entered by their administrator), else IN (the
-- default above), and the usual financial year of that country (the default above is India's: April; the CASE is the
-- table of @assettracker/schemas FINANCIAL_YEAR_START_MONTH, a unit test checks it against it). The first day of the
-- week stays Monday (the default above). Only organisations whose billing country is not India change: one pass
-- each under its own RLS context (app.tenant is FORCE RLS).
-- compatible: fills the NEW columns of the organisations whose billing details name another country than India; no value the previous release reads changes
do $$
declare
  r record;
begin
  for r in select b.tenant_id, b.country from identity.billing_profile b where b.country <> 'IN' loop
    perform set_config('app.tenant_id', r.tenant_id::text, true);
    update app.tenant
       set country = r.country,
           financial_year_start_month = case r.country
             when 'IN' then 4 when 'GB' then 4 when 'JP' then 4 when 'NZ' then 4 when 'HK' then 4 when 'LK' then 4
             when 'ZA' then 3
             when 'AU' then 7 when 'PK' then 7 when 'BD' then 7
             else 1 end
     where id = r.tenant_id;
  end loop;
  perform set_config('app.tenant_id', '', true);
end
$$;

alter table identity.tenant_overview
  add column country text check (country is null or country ~ '^[A-Z]{2}$');

alter table identity.billing_profile
  add column region text check (region is null or length(region) between 1 and 100),
  add column tax_id_type text check (tax_id_type is null or tax_id_type in
    ('eu_vat', 'gb_vat', 'au_abn', 'ca_gst_hst', 'ch_vat', 'no_vat', 'sg_gst', 'ae_trn', 'sa_vat', 'us_ein', 'other')),
  add column tax_id text check (tax_id is null or length(tax_id) between 1 and 50),
  add constraint billing_profile_tax_id_pair check ((tax_id_type is null) = (tax_id is null)),
  add constraint billing_profile_tax_id_or_gstin check (tax_id is null or gstin is null);

comment on column identity.billing_profile.region is
  'ED-86: state, province or region outside India (ISO 3166-2 code where the country has a list, else free text).';
comment on column identity.billing_profile.tax_id is
  'ED-86: the customer''s tax ID of kind tax_id_type (outside India; India''s GSTIN stays in gstin).';

-- The operator console: each organisation's paying country (and only that column).
grant select (tenant_id, country) on identity.billing_profile to app_operator;

create function app.tenant_financial_year_start() returns date
  language sql stable parallel safe
  set search_path = pg_catalog, pg_temp
as $$
  select make_date(extract(year from d.today)::integer
                     - case when extract(month from d.today) < t.financial_year_start_month then 1 else 0 end,
                   t.financial_year_start_month, 1)
    from app.tenant t
   cross join lateral (select (now() at time zone t.time_zone)::date as today) d
   where t.id = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

comment on function app.tenant_financial_year_start() is
  'ED-86: the first day of the current financial year of the organisation of the transaction (null without one).';

-- The straight-line value on a day, as app.v_asset_depreciation computes it for today (0740): whole months elapsed
-- since the purchase (a month counts once its day is reached), the residual value once the months are over.
create function app.straight_line_value(cost bigint, residual bigint, months integer, purchased date, on_day date)
  returns bigint
  language sql immutable parallel safe
  set search_path = pg_catalog, pg_temp
as $$
  select case when months is null or cost is null or purchased is null then null
              when e.elapsed >= months then residual
              else cost - round((cost - residual)::numeric * e.elapsed / months)::bigint end
    from (select greatest(0, ((date_part('year', on_day) - date_part('year', purchased)) * 12
                              + date_part('month', on_day) - date_part('month', purchased)
                              - case when date_part('day', on_day) < date_part('day', purchased) then 1 else 0 end
                             )::integer) as elapsed) e
$$;

grant execute on function app.tenant_financial_year_start() to app_user;
grant execute on function app.straight_line_value(bigint, bigint, integer, date, date) to app_user;
