'use client';

import { ExternalLink } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useT } from '@/i18n';

/**
 * A photo at full size in a dialog (ED-46), with a link to the original in a new tab. Used by the
 * asset's main photo and by the photos of a check-out, check-in or transfer. The URLs are the signed,
 * short-lived ones of the attachments API; `full` falls back to the thumbnail.
 */
export function PhotoDialog({
  open,
  onOpenChange,
  title,
  alt,
  full,
  small,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What the photo shows, for the alternative text (also the dialog's description). */
  alt: string;
  full: string | null;
  small: string | null;
}) {
  const t = useT();
  const src = full ?? small;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-w-[min(960px,calc(100%-2rem))]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{alt}</DialogDescription>
        </DialogHeader>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an optimisable asset
          <img
            src={src}
            alt={alt}
            className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-md object-contain"
          />
        ) : (
          <p className="text-base text-muted">{t('assetPhoto.unavailable')}</p>
        )}
        {full ? (
          <a
            href={full}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 self-start rounded-sm text-base text-primary-text underline underline-offset-2"
          >
            <ExternalLink aria-hidden className="size-4" />
            {t('assetPhoto.openOriginal')}
          </a>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
