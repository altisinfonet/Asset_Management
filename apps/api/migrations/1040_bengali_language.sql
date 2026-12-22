-- 1040_bengali_language [0.8.12, AUDIT B.149, ED-106]: Bengali (`bn`) as the seventh language of the product. One row in
-- `identity.platform_language` (0830): not available (the operator switches it on after the translation is reviewed) and
-- shown as beta (machine translated, not yet reviewed), like the other languages before their release.
--
-- Nothing else changes: `app.tenant.language` and `app.user_account.language` accept any `^[a-z]{2,3}$` code (the
-- application validates it against @assettracker/schemas `LANGUAGES`), and the regional formats `bn-IN` and `bn-BD`
-- are plain BCP 47 tags (`app.tenant.locale`, `app.user_account.locale`). No new table and no new grant: `app_user`
-- reads the list and `app_operator` switches a language on or off, as for the six languages of 0830 (the role audit
-- checks both).
--
-- Expand-only (ED-64): one row. The previous release never reads a language it does not know (a `bn` row is only a
-- code it does not offer, and `available` is false). Migration range 1040-1059 belongs to this change.

-- compatible: a new row in a table the previous release only reads; the row is not available, so nothing offers it
insert into identity.platform_language (code, available, beta) values ('bn', false, true);
