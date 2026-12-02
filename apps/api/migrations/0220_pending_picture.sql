-- 0220_pending_picture [ED-48]: a picture picked in a form but never saved does not stay for ever.
--
-- The Photo field of the asset form uploads a picked file at once (ED-46) and sets it as the asset's
-- picture only when the form is saved. A form left without saving (Cancel, another page, the tab
-- closed) or a picture replaced before saving left the upload behind as an ordinary photo attachment
-- of the asset, and its object in the store. The web form now deletes those uploads itself; this column
-- is the server's safety net for what the browser could not do (a crash, a lost network, a closed lid).
--
-- 1. `attachment.pending_picture`: the upload was started as a picture of its asset or model
--    (`POST /v1/attachments` with `purpose: picture`) and has not become that picture yet. Setting it as
--    `image_attachment_id` clears it (registry/picture.ts), in the same transaction; so does linking the
--    file to another record. Only a photo of an asset or a model can carry it (CHECK): files added on
--    the Attachments tab, custody photos and import files never do, so the sweep cannot reach them.
-- 2. `attachment_pending_picture_idx`: the sweep's query (live pending pictures, oldest first). Tiny: a
--    row leaves it when it is saved as the picture or deleted.
--
-- Rows from before this release have `false`: an old leftover is never deleted automatically (it can be
-- deleted from the Attachments tab).

alter table app.attachment
  add column pending_picture boolean not null default false,
  add constraint attachment_pending_picture_owner
    check (not pending_picture or (kind = 'photo' and entity_type in ('asset', 'asset_model')));

create index attachment_pending_picture_idx
  on app.attachment (tenant_id, created_at)
  where pending_picture and archived_at is null;
