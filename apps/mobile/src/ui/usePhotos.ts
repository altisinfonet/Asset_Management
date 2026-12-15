import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { t } from '@/i18n';
import {
  type FileUploader,
  PhotoError,
  type PhotoUpload,
  scanStatus,
  uploadPhoto,
} from '@/lib/custody-api';
import { removeFile } from '@/lib/outbox-files';
import { type Picture, preparePhoto } from '@/lib/photos';
import type { SheetPhoto } from './PhotoField';

type Row = SheetPhoto & { upload: PhotoUpload | null };

/**
 * The photos of a sheet (the custody sheets' rules of 0.3.3, ED-47, for the repair sheets of 0.3.4):
 * each picture is downscaled on the phone and, when `assetId` is given, uploaded at once against the
 * asset (create, PUT, complete), then its virus scan is followed; without a connection it waits for the
 * action ("sent with the action when the connection is back"). With `assetId` null the pictures are
 * only prepared and kept (quick-create: the asset does not exist yet, ED-46). Files no queued action
 * holds are deleted with the sheet.
 */
export function usePhotos({
  api,
  uploader,
  assetId,
  ownsFile,
  prepare = preparePhoto,
}: {
  api: TypedClient | null;
  uploader: FileUploader;
  assetId: string | null;
  ownsFile: (uri: string) => boolean;
  prepare?: typeof preparePhoto;
}) {
  const [photos, setPhotos] = useState<SheetPhoto[]>([]);
  const rows = useRef<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const owns = useRef(ownsFile);
  owns.current = ownsFile;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      for (const timer of timers.current) clearTimeout(timer);
      for (const p of rows.current) {
        if (p.upload && !owns.current(p.upload.uri)) void removeFile(p.upload.uri);
      }
    };
  }, []);

  const publish = () => {
    if (live.current) setPhotos(rows.current.map(({ upload: _u, ...p }) => p));
  };

  const update = (id: string, patch: Partial<SheetPhoto>) => {
    rows.current = rows.current.map((p) => (p.id === id ? { ...p, ...patch } : p));
    publish();
  };

  const startUpload = async (id: string) => {
    const row = rows.current.find((p) => p.id === id);
    if (!row?.upload || !api || !assetId) return;
    update(id, { status: 'uploading', progress: 0 });
    try {
      const attachment = await uploadPhoto(api, uploader, assetId, row.upload, (f) =>
        update(id, { progress: f }),
      );
      update(id, { status: 'scanning', attachmentId: attachment.id });
      for (let i = 0; i < 40 && live.current; i++) {
        await new Promise<void>((r) => {
          const timer = setTimeout(() => {
            timers.current.delete(timer);
            r();
          }, 1500);
          timers.current.add(timer);
        });
        if (!live.current) return;
        const status = await scanStatus(api, attachment.id);
        if (status === 'clean') return update(id, { status: 'ready' });
        if (status === 'infected' || status === 'error') return update(id, { status: 'rejected' });
      }
    } catch (err) {
      if (err instanceof PhotoError && err.reason === 'network') update(id, { status: 'later' });
      else if (err instanceof PhotoError && err.reason === 'rejected')
        update(id, { status: 'rejected' });
      else update(id, { status: 'failed', error: err instanceof Error ? err.message : undefined });
    }
  };

  const add = async (picture: Picture | null) => {
    if (!picture) return;
    const id = Crypto.randomUUID();
    rows.current = [
      ...rows.current,
      { id, uri: picture.uri, status: 'preparing', progress: 0, attachmentId: null, upload: null },
    ];
    publish();
    setBusy(true);
    try {
      const prepared = await prepare(picture);
      rows.current = rows.current.map((p) =>
        p.id === id ? { ...p, uri: prepared.uri, upload: prepared } : p,
      );
      if (assetId) {
        update(id, { uri: prepared.uri });
        void startUpload(id);
      } else {
        // Kept until the asset exists (quick-create uploads it after the create).
        update(id, { uri: prepared.uri, status: 'kept' });
      }
    } catch {
      update(id, { status: 'failed', error: t('photos.error.unreadable') });
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const remove = (id: string) => {
    const row = rows.current.find((p) => p.id === id);
    rows.current = rows.current.filter((p) => p.id !== id);
    publish();
    if (row?.upload && !owns.current(row.upload.uri)) void removeFile(row.upload.uri);
  };

  /** What the action sends: the prepared files (with their attachment when already uploaded). */
  const sendable = (): Array<PhotoUpload & { attachmentId: string | null }> =>
    rows.current
      .filter((p) => p.upload && p.status !== 'failed' && p.status !== 'rejected')
      .map((p) => ({ ...p.upload!, attachmentId: p.attachmentId }));

  const uploading = photos.some((p) => p.status === 'preparing' || p.status === 'uploading');

  return {
    photos,
    add,
    remove,
    retry: (id: string) => void startUpload(id),
    sendable,
    uploading,
    busy,
  };
}
