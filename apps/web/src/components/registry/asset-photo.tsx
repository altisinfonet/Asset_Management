'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PhotoDialog } from '@/components/files/photo-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { attachmentsApi } from '@/lib/files/api';

/**
 * The attachment behind an asset's `image_attachment_id`, with its signed thumbnail and download
 * URLs (`GET /v1/attachments/{id}`: one read per page, never per list row). The URLs expire, so the
 * read is refreshed after a minute.
 */
export function usePicture(id: string | null | undefined) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['attachment', id],
    queryFn: () => attachmentsApi.get(id!),
    enabled: !!id && can('attachment:read'),
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * The asset's main photo at the top of its page: a thumbnail that opens the full picture in a
 * dialog. Nothing at all when the asset has no photo (or it cannot be read).
 */
export function AssetPhoto({
  attachmentId,
  name,
  className,
}: {
  attachmentId: string | null | undefined;
  /** What the photo shows (the asset's tag and name), for the alternative text. */
  name: string;
  className?: string;
}) {
  const t = useT();
  const picture = usePicture(attachmentId);
  const [open, setOpen] = useState(false);
  if (!attachmentId) return null;
  if (picture.isLoading) {
    return (
      <div role="status" className={className}>
        <Skeleton className="size-24 rounded-lg" />
        <span className="sr-only">{t('assetPhoto.loading')}</span>
      </div>
    );
  }
  const full = picture.data?.download_url ?? null;
  const small = picture.data?.thumbnail_url ?? full;
  if (!small) return null;
  return (
    <div className={className} data-testid="asset-photo">
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('assetPhoto.open', { name })}
        className="block cursor-zoom-in overflow-hidden rounded-lg border border-border bg-sunken"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an optimisable asset */}
        <img src={small} alt="" className="size-24 object-cover" />
      </button>
      <PhotoDialog
        open={open}
        onOpenChange={setOpen}
        title={t('assetPhoto.dialogTitle', { name })}
        alt={t('assetPhoto.alt', { name })}
        full={full}
        small={small}
      />
    </div>
  );
}
