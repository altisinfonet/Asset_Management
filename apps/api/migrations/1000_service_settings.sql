-- 1000_service_settings [0.8.8, AUDIT B.137, ED-101]: the operator console's Settings, step 1 (Email, Branding,
-- General). What the operator sets there takes the place of values the server otherwise reads from its environment.
--
-- Control plane (schema identity, no RLS, each table classified "non-tenant" with its reason): the settings belong to
-- the installation, not to an organisation.
--
--   identity.service_setting   one row per tab (general, branding, email), made here, never inserted or deleted later:
--                              `active` (false: the server's environment applies), the settings in force, their
--                              secrets as EnvelopeSecretBox ciphertext bound to the tab (with the last 4 characters of
--                              each), and for email the draft being tested with the result of its last test
--   identity.service_image     the logos and favicons ever used, by the SHA-256 of their bytes: append-only, because a
--                              sent email, an issued invoice and a cached page keep pointing at the image they had.
--                              In the database and not in the file storage: storage keys belong to organisations, and
--                              the storage itself becomes a setting later.
--   identity.billing_invoice   gains the logo the document was issued with (a snapshot, like the company details)
--
-- Who touches them (ED-61; the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_operator` (the console, and the settings reader of the api, worker and scheduler): SELECT and UPDATE on the
--     settings, SELECT and INSERT on the images;
--   - `app_user` (every tenant query): only WHICH tabs are switched on (section, active, version), so that a process
--     without the operator role's connection notices that it cannot read them and says so, instead of sending mail with
--     the wrong account. Never a setting, never a ciphertext;
--   - `app_identity`, `app_retention`: nothing.
--
-- Expand-only (ED-64): new tables, a new nullable column, grants. Migration range 1000-1019 belongs to this change.

create table identity.service_image (
  id            text primary key check (id ~ '^[0-9a-f]{64}$'),
  kind          text not null check (kind in ('logo','favicon')),
  content_type  text not null check (content_type = 'image/png'),
  width         integer not null check (width between 1 and 1024),
  height        integer not null check (height between 1 and 1024),
  bytes         bytea not null check (octet_length(bytes) between 1 and 1048576),
  created_at    timestamptz not null default now(),
  created_by    text not null check (length(created_by) <= 320)
);
comment on table identity.service_image is
  'non-tenant: the product''s logos and favicons as uploaded by the operator and re-encoded by the server; public images, append-only (ED-101)';

create table identity.service_setting (
  section                  text primary key check (section in ('general','branding','email')),
  active                   boolean not null default false,
  settings                 jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  secret_ciphertext        bytea,
  secret_hints             jsonb not null default '{}'::jsonb check (jsonb_typeof(secret_hints) = 'object'),
  draft_settings           jsonb check (draft_settings is null or jsonb_typeof(draft_settings) = 'object'),
  draft_secret_ciphertext  bytea,
  draft_secret_hints       jsonb not null default '{}'::jsonb check (jsonb_typeof(draft_secret_hints) = 'object'),
  draft_tested_at          timestamptz,
  draft_test_ok            boolean,
  draft_test_error         text check (draft_test_error is null or length(draft_test_error) <= 300),
  version                  integer not null default 1 check (version >= 1),
  updated_at               timestamptz not null default now(),
  updated_by               text check (updated_by is null or length(updated_by) <= 320),
  check (section = 'email' or (draft_settings is null and draft_secret_ciphertext is null and draft_tested_at is null))
);
comment on table identity.service_setting is
  'non-tenant: settings of the installation the operator changes in the console (secrets as EnvelopeSecretBox ciphertext, shown only by their last 4 characters); a tab that is not active leaves the server''s environment in force (ED-101)';

insert into identity.service_setting (section) values ('general'), ('branding'), ('email');

alter table identity.billing_invoice
  add column logo_image_id text references identity.service_image (id);
comment on column identity.billing_invoice.logo_image_id is
  'The logo the document was issued with (null: none); a later change of the logo never changes an issued document (0.8.8, ED-101).';

-- Grants: explicit, per table.
grant select, update            on identity.service_setting to app_operator;
grant select, insert            on identity.service_image to app_operator;
grant select (section, active, version) on identity.service_setting to app_user;
