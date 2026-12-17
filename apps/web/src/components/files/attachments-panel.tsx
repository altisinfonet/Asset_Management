'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Paperclip, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/registry/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Banner } from '@/components/ui/banner';
import { IconButton } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { attachmentsApi, isImage } from '@/lib/files/api';
import { megabytes, scanProblemText } from '@/lib/files/messages';
import { useUploadLimit } from '@/lib/files/use-upload-limit';
import { useUploads } from '@/lib/files/use-uploads';
import type { Attachment, AttachmentEntity, AttachmentKind } from '@/lib/registry/types';
import { FileDropzone, FileTypeIcon, formatBytes, ScanBadge, UploadList } from './file-parts';

export interface AttachmentsPanelProps {
  entityType: AttachmentEntity;
  entityId: string;
  /** Whether the user may add files (`attachment:write`); also removes them unless `canDelete` says otherwise. */
  canWrite: boolean;
  /** Whether the user may remove files (defaults to `canWrite`; `false` on a closed repair, ED-67 amendment). */
  canDelete?: boolean;
  /** A one-line note under the drop zone (only shown with it), e.g. that new files are kept for good. */
  dropNote?: string;
  /** What new files are filed as (`document` by default; `photo` for pictures). */
  kind?: AttachmentKind;
  /** The record's main photo (`image_attachment_id`): marked in the list; it cannot be deleted while it is the photo. */
  pictureId?: string | null;
}

const listKey = (type: AttachmentEntity, id: string) => ['attachments', type, id] as const;
const POLL_MS = 2500;

/**
 * Attachments of one record (M2-FILE-04): drop zone, upload progress, the files with their virus
 * scan state (scanning / ready / rejected), thumbnails for clean images, download and delete with a
 * confirmation. A clean file is the only one that can be downloaded; the list refreshes itself while
 * a scan is pending. A refused upload shows the server's message.
 */
export function AttachmentsPanel({
  entityType,
  entityId,
  canWrite,
  canDelete = canWrite,
  dropNote,
  kind = 'document',
  pictureId,
}: AttachmentsPanelProps) {
  const { t, formatDate, formatDateTime, locale } = useI18n();
  const { toast } = useToast();
  const client = useQueryClient();
  const [removing, setRemoving] = useState<Attachment | null>(null);

  const list = useQuery({
    queryKey: listKey(entityType, entityId),
    queryFn: () => attachmentsApi.list(entityType, entityId, { limit: 100 }),
    refetchInterval: (query) =>
      query.state.data?.data.some((a) => a.scan_status === 'pending') ? POLL_MS : false,
  });
  const files = useMemo(() => list.data?.data ?? [], [list.data]);

  const limit = useUploadLimit();
  const uploads = useUploads({
    entityType,
    entityId,
    kind,
    pollScan: false,
    maxBytes: limit,
    onServerChange: () =>
      void client.invalidateQueries({ queryKey: listKey(entityType, entityId) }),
  });
  // A file that reached the server list is shown there (with its own scan state), not twice.
  const known = useMemo(() => new Set(files.map((file) => file.id)), [files]);
  const inFlight = uploads.items.filter(
    (item) => !(item.attachment && known.has(item.attachment.id) && item.status !== 'failed'),
  );
  // Once the list has it, the upload row is done: dismiss it, or it comes back (still "Scanning",
  // as this panel does not poll per upload) when the file is deleted. Only after the upload was
  // confirmed, so a transfer in progress is never cancelled.
  const { items: uploadItems, remove: dismissUpload } = uploads;
  useEffect(() => {
    for (const item of uploadItems) {
      if (
        item.attachment &&
        known.has(item.attachment.id) &&
        (item.status === 'scanning' || item.status === 'ready' || item.status === 'infected')
      ) {
        dismissUpload(item.key);
      }
    }
  }, [uploadItems, known, dismissUpload]);

  /** The list items carry their own short-lived `download_url` once clean: no request per file. */
  const download = (attachment: Attachment) => {
    if (!attachment.download_url) {
      toast({ variant: 'warning', title: t('files.notReady') });
      return;
    }
    const link = document.createElement('a');
    link.href = attachment.download_url;
    link.download = attachment.filename;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
  };

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {canWrite ? (
        <FileDropzone
          onFiles={uploads.add}
          buttonLabel={t('files.choose')}
          dropLabel={t('files.dropHere')}
          hint={
            limit
              ? t('files.limitsWithSize', { limit: megabytes(limit, locale) })
              : t('files.limits')
          }
        />
      ) : null}
      {canWrite && dropNote ? <p className="text-sm text-muted">{dropNote}</p> : null}

      <UploadList
        label={t('files.uploads')}
        limit={limit}
        items={inFlight}
        onCancel={uploads.remove}
        onRetry={uploads.retry}
      />

      {list.error && !list.data ? (
        <Banner tone="danger">{t('common.loadFailed')}</Banner>
      ) : list.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : files.length === 0 ? (
        <p className="flex items-center gap-2 text-base text-muted">
          <Paperclip aria-hidden className="size-4" />
          {t('files.none')}
        </p>
      ) : (
        <ul
          aria-label={t('files.listLabel')}
          className="flex flex-col divide-y divide-border rounded-lg border border-border"
        >
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center gap-3 p-3">
              <Thumb attachment={file} />
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-base font-medium">{file.filename}</span>
                  {pictureId && file.id === pictureId ? (
                    <Badge tone="info">{t('assetPhoto.badge')}</Badge>
                  ) : null}
                </p>
                <p className="text-sm text-muted">
                  {formatBytes(file.size_bytes, locale)}
                  {' - '}
                  {t(`files.kinds.${file.kind}`)}
                  {' - '}
                  {formatDateTime(file.uploaded_at ?? file.created_at)}
                </p>
                {file.scan_status === 'infected' || file.scan_status === 'error' ? (
                  <p className="break-words text-sm text-danger-text">{scanProblemText(t, file)}</p>
                ) : null}
                {file.removed ? (
                  <p className="break-words text-sm text-muted" data-testid="file-removed">
                    {t('files.removedOverStorage', { date: formatDate(file.removed.at) })}
                  </p>
                ) : null}
              </div>
              <ScanBadge status={file.scan_status} />
              <div className="flex items-center gap-1">
                {file.scan_status === 'clean' && !file.removed ? (
                  <IconButton
                    icon={Download}
                    size="icon-sm"
                    label={t('files.download', { name: file.filename })}
                    onClick={() => download(file)}
                  />
                ) : null}
                {canDelete ? (
                  <IconButton
                    icon={Trash2}
                    size="icon-sm"
                    label={t('files.delete', { name: file.filename })}
                    onClick={() => setRemoving(file)}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t('files.deleteTitle', { name: removing?.filename ?? '' })}
        description={t('files.deleteDescription')}
        confirmLabel={t('common.delete')}
        destructive
        // the 409 of a file that is still the record's photo, in words that say what to do
        errorText={(error) =>
          error.kind === 'conflict' && (error.usage?.assets || error.usage?.models)
            ? t('assetPhoto.isPicture')
            : undefined
        }
        onConfirm={async () => {
          if (!removing) return;
          await attachmentsApi.archive(removing.id);
          await client.invalidateQueries({ queryKey: listKey(entityType, entityId) });
          toast({ variant: 'success', title: t('files.deleted', { name: removing.filename }) });
        }}
      />
    </div>
  );
}

/** Thumbnail of a clean image, from the `thumbnail_url` of the list item (once it exists); an icon otherwise. */
function Thumb({ attachment }: { attachment: Attachment }) {
  const url = attachment.thumbnail_url;
  if (attachment.scan_status === 'clean' && isImage(attachment) && url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an optimisable asset
      <img src={url} alt="" loading="lazy" className="size-12 shrink-0 rounded-md object-cover" />
    );
  }
  return <FileTypeIcon contentType={attachment.content_type} />;
}
