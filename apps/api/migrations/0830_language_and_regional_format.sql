-- 0830_language_and_regional_format [ED-87; plan decision 37 (founder 2026-12-15), INTERNATIONAL-PLAN 2.1 and 2.6]:
-- the organisation's language and regional format, a person's own language, the languages the operator switched on,
-- and the value format of list exports.
--
--   - `app.tenant.language`: the organisation's default language (`en`, `hi`, `es`, `fr`, `de`, `ar`: the list of
--     @assettracker/schemas `LANGUAGES`, the application validates it). Existing organisations start on English.
--   - `app.tenant.locale`: the organisation's regional format, a BCP 47 tag of @assettracker/schemas
--     `REGIONAL_FORMATS` (`en-IN`, `en-GB`, `de-DE`...): how dates and numbers are written. Existing organisations
--     start on `en-IN` (the first customers are in India); a new one takes the creating browser's.
--   - `app.user_account.language`: the person's own language, null = the organisation's. The person's own regional
--     format is the existing `app.user_account.locale` (0003; null = the organisation's).
--   - `identity.platform_language`: the six languages and whether the operator switched each on (`available`) and
--     shows it as `beta` (machine translated, not yet reviewed). Only English is available at first. A language that
--     is not available is never offered and never used (the effective language falls back to the organisation's,
--     then English), so a translation can be shipped first and switched on later without a release.
--   - `app.export_job.value_format`: `iso` (machine format, as before) or `regional` (the organisation's regional
--     format: its day order and decimal separator).
--
-- Who touches `identity.platform_language` (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_user` (the runtime role: `/v1/auth/me`, the settings, the mails of the worker and the scheduler, the
--     public `/v1/languages`): SELECT, like the tenant directory;
--   - `app_operator` (the operator console switches a language on or off): SELECT and UPDATE of the switches.
--
-- Expand-only (ED-64): columns with constant defaults (no table rewrite), a new table with its rows, grants. The
-- previous release never reads them. Migration range 0830-0839 belongs to this change.

alter table app.tenant
  add column language text not null default 'en' check (language ~ '^[a-z]{2,3}$'),
  add column locale   text not null default 'en-IN'
    check (length(locale) between 2 and 35 and locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$');

comment on column app.tenant.language is
  'ED-87: the organisation''s default language (texts of the apps, mails, invoices); each person may choose their own.';
comment on column app.tenant.locale is
  'ED-87: the organisation''s regional format (BCP 47), how dates and numbers are written; each person may override.';

alter table app.user_account
  add column language text check (language is null or language ~ '^[a-z]{2,3}$');

comment on column app.user_account.language is
  'ED-87: the person''s own language; null = the organisation''s. Their own regional format is `locale`.';

alter table app.export_job
  add column value_format text not null default 'iso' check (value_format in ('iso', 'regional'));

create table identity.platform_language (
  code        text primary key check (code ~ '^[a-z]{2,3}$'),
  available   boolean not null default false,
  beta        boolean not null default false,
  updated_at  timestamptz not null default now(),
  updated_by  text check (updated_by is null or length(updated_by) <= 320)
);
comment on table identity.platform_language is
  'non-tenant: the languages of the product and whether the operator switched each on (ED-87); the same for every organisation';

insert into identity.platform_language (code, available, beta) values
  ('en', true, false),
  ('hi', false, true),
  ('es', false, true),
  ('fr', false, true),
  ('de', false, true),
  ('ar', false, true);

grant select on identity.platform_language to app_user;
grant select on identity.platform_language to app_operator;
grant update (available, beta, updated_at, updated_by) on identity.platform_language to app_operator;
