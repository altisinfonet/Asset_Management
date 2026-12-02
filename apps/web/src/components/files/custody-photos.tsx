'use client';

import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query';
import { ApiError } from '@assettracker/api-client';
import { Hourglass, ImageOff, ShieldAlert, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n, type Translator } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { attachmentsApi, isImage } from '@/lib/files/api';
import { assetsApi } from '@/lib/registry/api';
import type { Attachment, AttachmentEntity, HistoryEvent } from '@/lib/registry/types';
import { FileTypeIcon } from './file-parts';
import { PhotoDialog } from './photo-dialog';

/*
 * The photos of a check-out, check-in or transfer (B.45). They are uploaded against the asset and the
 * custody action re-links them to the assignment (`entity_type=assignment`), so the asset's own file
 * list never shows them. They are read back per OWNER with the list the Attachments tab already uses
 * (`GET /v1/attachments?entity_type=assignment&entity_id=...`, both signed URLs included): one request
 * per assignment, shared through the query cache by the check-out and the check-in of the same
 * period and by the Attachments tab, never one per photo.
 */

const POLL_MS = 2500;
/** The signed URLs live two minutes by default: older answers are read again before the photo opens. */
const URL_FRESH_MS = 60_000;

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The ids in the event's `payload.attachment_ids` (empty when it has none). */
export function eventPhotoIds(event: Pick<HistoryEvent, 'payload'>): string[] {
  const ids = event.payload?.attachment_ids;
  return Array.isArray(ids) ? ids.filter(isText) : [];
}

/**
 * The record the event's photos were linked to: the assignment of a check-out or check-in, the new
 * assignment of a transfer, the repair of a repair event. `null` when the event does not say.
 */
export function photoOwnerOf(
  event: Pick<HistoryEvent, 'event_type' | 'payload' | 'assignment_id'>,
): { type: AttachmentEntity; id: string } | null {
  const p = event.payload ?? {};
  switch (event.event_type) {
    case 'checked_out':
    case 'checked_in': {
      const id = isText(p.assignment_id) ? p.assignment_id : event.assignment_id;
      return id ? { type: 'assignment', id } : null;
    }
    case 'transferred': {
      const id = isText(p.to_assignment_id) ? p.to_assignment_id : event.assignment_id;
      return id ? { type: 'assignment', id } : null;
    }
    case 'repair_opened':
    case 'repair_completed':
      return isText(p.repair_id) ? { type: 'maintenance_record', id: p.repair_id } : null;
    default:
      return null;
  }
}

/** The same key and request as the Attachments panel's list, so both read one cache entry. */
export const ownerFilesKey = (type: AttachmentEntity, id: string) =>
  ['attachments', type, id] as const;

/** A photo of an event as the screen knows it: the attachment, removed (`null`) or still loading. */
type Known = Attachment | null | undefined;

/**
 * The attachments behind `ids`, by id. With an owner: one list read of that owner (polled while a
 * photo is still being scanned). Without one (an event that does not name it): a read per id.
 */
function useEventFiles(
  ids: readonly string[],
  owner: { type: AttachmentEntity; id: string } | null,
) {
  const { can } = useAuth();
  const allowed = can('attachment:read') && ids.length > 0;
  const list = useQuery({
    queryKey: owner ? ownerFilesKey(owner.type, owner.id) : ['attachments', 'none'],
    queryFn: () => attachmentsApi.list(owner!.type, owner!.id, { limit: 100 }),
    enabled: allowed && !!owner,
    refetchInterval: (query) =>
      query.state.data?.data.some((a) => ids.includes(a.id) && a.scan_status === 'pending')
        ? POLL_MS
        : false,
  });
  const singles = useQueries({
    queries: owner
      ? []
      : ids.map((id) => ({
          queryKey: ['attachment', id],
          queryFn: () => attachmentsApi.get(id),
          enabled: allowed,
          retry: false,
        })),
  });
  const byId = new Map<string, Known>();
  ids.forEach((id, index) => {
    if (owner) {
      byId.set(id, list.data ? (list.data.data.find((a) => a.id === id) ?? null) : undefined);
    } else {
      const single = singles[index];
      const gone = single?.error instanceof ApiError && single.error.status === 404;
      byId.set(id, single?.data ?? (gone ? null : undefined));
    }
  });
  const failed = owner ? !!list.error && !list.data : singles.some((s) => s.error && !s.data);
  const refresh = async () => {
    if (owner) {
      if (Date.now() - list.dataUpdatedAt > URL_FRESH_MS) await list.refetch();
    } else {
      await Promise.all(
        singles.filter((s) => Date.now() - s.dataUpdatedAt > URL_FRESH_MS).map((s) => s.refetch()),
      );
    }
  };
  return { allowed, byId, failed, refresh };
}

/** "Check-out to A. Chen" (or the bare kind of event when the payload names no one). */
export function custodyEventLabel(
  event: Pick<HistoryEvent, 'event_type' | 'payload'>,
  t: Translator['t'],
): string {
  const p = event.payload ?? {};
  const type = event.event_type as 'checked_out' | 'checked_in' | 'transferred';
  if (type !== 'checked_out' && type !== 'checked_in' && type !== 'transferred') {
    return t(`assetView.events.${event.event_type}`);
  }
  const name =
    type === 'transferred'
      ? isRecord(p.to) && isText(p.to.name)
        ? p.to.name
        : null
      : isText(p.target_name)
        ? p.target_name
        : null;
  return name
    ? t(`custodyPhotos.events.${type}`, { name })
    : t(`custodyPhotos.eventsUnnamed.${type}`);
}

/** A small square standing in for a photo that cannot be shown: its state in words. */
function StateTile({
  icon: Icon,
  text,
  tone,
}: {
  icon: LucideIcon;
  text: string;
  tone?: 'danger';
}) {
  return (
    <span
      className={`flex size-16 shrink-0 flex-col items-center justify-center gap-1 rounded-md border border-border bg-sunken p-1 text-center text-xs leading-tight ${
        tone === 'danger' ? 'text-danger-text' : 'text-muted'
      }`}
    >
      <Icon aria-hidden className="size-4" />
      {text}
    </span>
  );
}

/**
 * One photo as a 64 px square: the thumbnail of a clean image (opens the full photo), or what stops
 * it being shown (being checked, rejected, removed).
 */
function PhotoTile({
  file,
  eventLabel,
  onOpen,
}: {
  file: Known;
  eventLabel: string;
  onOpen: (file: Attachment) => void;
}) {
  const { t } = useI18n();
  if (file === undefined) {
    return <Skeleton className="size-16 rounded-md" />;
  }
  if (file === null) return <StateTile icon={ImageOff} text={t('custodyPhotos.removed')} />;
  if (file.scan_status === 'pending') {
    return <StateTile icon={Hourglass} text={t('custodyPhotos.scanning')} />;
  }
  if (file.scan_status === 'infected' || file.scan_status === 'error') {
    return (
      <StateTile
        icon={ShieldAlert}
        tone="danger"
        text={
          file.scan_status === 'infected'
            ? t('custodyPhotos.rejected')
            : t('custodyPhotos.notScanned')
        }
      />
    );
  }
  const small = file.thumbnail_url ?? (isImage(file) ? file.download_url : null);
  if (!small) {
    return file.download_url ? (
      <a
        href={file.download_url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('custodyPhotos.open', { name: file.filename })}
        className="rounded-md"
      >
        <FileTypeIcon contentType={file.content_type} />
      </a>
    ) : (
      <StateTile icon={ImageOff} text={t('custodyPhotos.noPreview')} />
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(file)}
      aria-label={t('custodyPhotos.open', { name: file.filename })}
      title={`${file.filename} - ${eventLabel}`}
      className="block size-16 shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border bg-sunken"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an optimisable asset */}
      <img src={small} alt="" loading="lazy" className="size-full object-cover" />
    </button>
  );
}

/** The dialog of the photo that was opened, with URLs taken from the latest read of its list. */
function useViewer(byId: Map<string, Known>, refresh: () => Promise<void>, eventLabel: string) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const current = openId ? byId.get(openId) : null;
  const open = async (file: Attachment) => {
    await refresh().catch(() => undefined);
    setOpenId(file.id);
  };
  const dialog = (
    <PhotoDialog
      open={!!openId}
      onOpenChange={(next) => !next && setOpenId(null)}
      title={current?.filename ?? ''}
      alt={t('custodyPhotos.alt', { name: current?.filename ?? '', event: eventLabel })}
      full={current?.download_url ?? null}
      small={current?.thumbnail_url ?? null}
    />
  );
  return { open, dialog };
}

/**
 * The photos under a History event (check-out, check-in, transfer, repair): a small grid of
 * thumbnails, each opening the photo at full size. Nothing when the event has none or the user cannot
 * read attachments (the "N photos" line of the event still says how many there were).
 */
export function EventPhotos({ event }: { event: HistoryEvent }) {
  const { t } = useI18n();
  const ids = eventPhotoIds(event);
  const owner = photoOwnerOf(event);
  const { allowed, byId, failed, refresh } = useEventFiles(ids, owner);
  const label = custodyEventLabel(event, t);
  const viewer = useViewer(byId, refresh, label);
  if (!allowed || failed) return null;
  return (
    <>
      <ul aria-label={t('custodyPhotos.listLabel')} className="mt-1 flex flex-wrap gap-2">
        {ids.map((id) => (
          <li key={id}>
            <PhotoTile file={byId.get(id)} eventLabel={label} onOpen={viewer.open} />
          </li>
        ))}
      </ul>
      {viewer.dialog}
    </>
  );
}

const CUSTODY_EVENTS: HistoryEvent['event_type'][] = ['checked_out', 'checked_in', 'transferred'];

/**
 * "Check-out and check-in photos" on the asset's Attachments tab: every photo of the asset's custody
 * events, newest first, with the event it belongs to, when and by whom. Read-only: the photos belong
 * to the assignment, not to the asset's own files. Built from the custody History of the asset
 * (`event_type=checked_out,checked_in,transferred`, 100 a page) and one file list per assignment.
 */
export function CustodyPhotosSection({ assetId }: { assetId: string }) {
  const { t } = useI18n();
  const events = useInfiniteQuery({
    queryKey: ['asset-history', assetId, 'custody-photos'],
    queryFn: ({ pageParam }) =>
      assetsApi.history(assetId, { cursor: pageParam, limit: 100, event_type: CUSTODY_EVENTS }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined,
  });
  const withPhotos = (events.data?.pages.flatMap((page) => page.data) ?? []).filter(
    (event) => eventPhotoIds(event).length > 0,
  );
  return (
    <section aria-labelledby="custody-photos-title" className="flex max-w-3xl flex-col gap-2">
      <h2 id="custody-photos-title" className="text-lg font-semibold">
        {t('custodyPhotos.title')}
      </h2>
      <p className="text-sm text-muted">{t('custodyPhotos.hint')}</p>
      {events.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : events.error && !events.data ? (
        <Banner
          tone="danger"
          action={<Button onClick={() => void events.refetch()}>{t('common.retry')}</Button>}
        >
          {t('common.loadFailed')}
        </Banner>
      ) : withPhotos.length === 0 ? (
        <p className="text-base text-muted">
          {events.hasNextPage ? t('custodyPhotos.noneYet') : t('custodyPhotos.none')}
        </p>
      ) : (
        <ul
          aria-label={t('custodyPhotos.sectionList')}
          className="flex flex-col divide-y divide-border rounded-lg border border-border"
        >
          {withPhotos.map((event) => (
            <EventPhotoRows key={event.id} event={event} />
          ))}
        </ul>
      )}
      {events.hasNextPage ? (
        <div>
          <Button loading={events.isFetchingNextPage} onClick={() => void events.fetchNextPage()}>
            {t('assetView.loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** The rows of one event's photos: thumbnail, file name, the event, when and by whom. */
function EventPhotoRows({ event }: { event: HistoryEvent }) {
  const { t, formatDateTime } = useI18n();
  const ids = eventPhotoIds(event);
  const { byId, failed, refresh } = useEventFiles(ids, photoOwnerOf(event));
  const label = custodyEventLabel(event, t);
  const viewer = useViewer(byId, refresh, label);
  const actor = event.actor?.display_name ?? null;
  const when = formatDateTime(event.at);
  return (
    <>
      {ids.map((id) => {
        const file = byId.get(id);
        return (
          <li key={`${event.id}:${id}`} className="flex items-center gap-3 p-3">
            {failed ? (
              <StateTile icon={ImageOff} text={t('custodyPhotos.unavailable')} />
            ) : (
              <PhotoTile file={file} eventLabel={label} onOpen={viewer.open} />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-medium">
                {file ? file.filename : file === null ? t('custodyPhotos.removed') : ' '}
              </p>
              <p className="text-sm">{label}</p>
              <p className="text-sm text-muted">
                <time dateTime={event.at}>
                  {actor ? t('custodyPhotos.when', { date: when, name: actor }) : when}
                </time>
              </p>
            </div>
          </li>
        );
      })}
      {viewer.dialog}
    </>
  );
}
