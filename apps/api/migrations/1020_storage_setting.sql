-- 1020_storage_setting [0.8.9, AUDIT B.140, ED-102]: the operator console's Settings, step 2: Storage. The files'
-- account (Cloudflare R2 or Amazon S3) as a fourth row of `identity.service_setting`, with a draft that is tested before
-- it is switched on, like the mail account of step 1 (1000).
--
--   draft_test_steps   the last test of the storage draft, step by step: the server, the browser, and whether the files
--                      are there. Results, counts and the id of our own test file: never a key, a signed link or the
--                      name of a customer's file.
--
-- No new table and no new grant: `app_operator` reads and updates the table already, `app_user` sees only WHICH tabs are
-- switched on (section, active, version), and the new column is not granted to it (the role audit checks both).
--
-- Expand-only (ED-64): two checks become wider, one nullable column, one row. Migration range 1020-1039 belongs to this
-- change.

-- compatible: both checks accept every row the previous release writes (it never sets draft_test_steps, and knows no section "storage")
alter table identity.service_setting
  add column draft_test_steps jsonb
    check (draft_test_steps is null or jsonb_typeof(draft_test_steps) = 'object'),
  drop constraint service_setting_section_check,
  add constraint service_setting_section_check
    check (section in ('general','branding','email','storage')),
  drop constraint service_setting_check,
  add constraint service_setting_check
    check (section in ('email','storage')
           or (draft_settings is null and draft_secret_ciphertext is null and draft_tested_at is null
               and draft_test_steps is null));

comment on column identity.service_setting.draft_test_steps is
  'The last test of the storage draft, step by step (results, counts and the id of our own test file; never a key or the name of a customer''s file); null: not tested since it was saved (0.8.9, ED-102).';

insert into identity.service_setting (section) values ('storage');
