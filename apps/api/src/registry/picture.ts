import type { FieldError } from '../platform/index.js';
import type { Tx } from '../tenancy/index.js';
import { invalidRef } from './registry-base.js';

/**
 * The rule for a primary picture (`image_attachment_id` of an asset or a model; M2-FILE-03, ED-46):
 *
 *  - a live (not deleted) attachment of THIS record (`entity_type` + `entity_id`); in the caller's
 *    tenant transaction, so another organisation's id does not exist (RLS), and the composite foreign
 *    key `(tenant_id, image_attachment_id)` backs it up;
 *  - an image (`content_type` `image/*`; the attachment's `kind` is not checked);
 *  - CLEAN: uploaded and scanned. A file still being scanned can still be rejected, and a rejected
 *    upload is archived and its object purged (ED-43), which would leave the record pointing at a
 *    file that is gone; so only a clean file becomes a picture.
 *
 * The row is read `FOR SHARE`: a concurrent `DELETE /v1/attachments/{id}` locks it `FOR UPDATE`
 * before counting the records that use it, so either the delete waits and then sees this record
 * (409), or this check waits and then sees the attachment deleted (422). Returns the field error,
 * or `null` when the attachment can be the picture.
 */
export async function pictureProblem(
  trx: Tx,
  owner: { type: 'asset' | 'asset_model'; id: string },
  attachmentId: string,
): Promise<FieldError | null> {
  const [att] = await trx.$queryRaw<
    Array<{ entity_type: string; entity_id: string; content_type: string; scan_status: string }>
  >`select entity_type, entity_id, content_type, scan_status
      from app.attachment
     where id = ${attachmentId}::uuid and archived_at is null
       for share`;
  const what = owner.type === 'asset' ? 'asset' : 'model';
  if (!att || att.entity_type !== owner.type || att.entity_id !== owner.id) {
    return invalidRef('/image_attachment_id', `No such image attachment of this ${what}.`);
  }
  if (!att.content_type.startsWith('image/') || ['infected', 'error'].includes(att.scan_status)) {
    return {
      pointer: '/image_attachment_id',
      message: 'The attachment is not a usable image.',
      code: 'invalid',
    };
  }
  if (att.scan_status !== 'clean') {
    return {
      pointer: '/image_attachment_id',
      message:
        'The picture is still being uploaded or checked for viruses; set it once it is ready.',
      code: 'not-ready',
    };
  }
  return null;
}

/**
 * ED-48: the attachment became the record's picture, so it is no longer a "pending picture" (an upload
 * of a Photo field that the form never saved, which the attachment sweep deletes after 24 hours). Runs
 * in the transaction that sets `image_attachment_id`, after {@link pictureProblem} accepted it; if that
 * transaction rolls back, the mark comes back with it.
 */
export async function claimPicture(trx: Tx, attachmentId: string): Promise<void> {
  await trx.$executeRaw`update app.attachment
                           set pending_picture = false, version = version + 1
                         where id = ${attachmentId}::uuid and pending_picture`;
}
