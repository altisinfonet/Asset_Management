'use client';

import { ImagePlus, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { FileDropzone, ScanBadge, UploadList } from '@/components/files/file-parts';
import { Button } from '@/components/ui/button';
import { OptionalMark } from '@/components/ui/field';
import { useI18n } from '@/i18n';
import { megabytes } from '@/lib/files/messages';
import type { UnsavedPictures } from '@/lib/files/unsaved-pictures';
import { useUploadLimit } from '@/lib/files/use-upload-limit';
import { useUploads } from '@/lib/files/use-uploads';
import type { PhotoChoice } from '@/lib/registry/asset-form';
import { usePicture } from './asset-photo';

export type { PhotoChoice };

/** The picture types the API accepts as an image (`files/content.ts`). */
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ACCEPT = PICTURE_TYPES.join(',');

export interface PhotoFieldProps {
  /** The asset being edited: a picked file is uploaded against it at once. Absent for a new asset. */
  assetId?: string;
  /** The saved photo (`image_attachment_id`), if any. */
  currentId: string | null;
  /** The asset's tag and name, for the alternative texts. */
  assetName: string;
  value: PhotoChoice;
  onChange: (value: PhotoChoice) => void;
  /** True while a file is uploading or being scanned: the form waits before it saves. */
  onBusyChange?: (busy: boolean) => void;
  /** The API's refusal of `/image_attachment_id`. */
  error?: string;
  /** The form's record of this session's uploads that are not saved (ED-48): picks it drops are deleted. */
  unsaved: UnsavedPictures;
  disabled?: boolean;
}

/**
 * The Photo field of the asset form (ED-46). Editing, a picked picture goes through the same
 * upload pipeline as the attachments (stored, virus-scanned, "Ready") against the asset and is set
 * as its photo when the form saves. For a new asset the file waits in the browser and is uploaded
 * right after the asset is created. Replace and Remove act on save; a replaced SAVED photo stays under
 * Attachments. A pick that is never saved does not (ED-48): it is uploaded as a pending picture
 * (`purpose: picture`), deleted at once when another pick or Remove replaces it, and deleted by the
 * form ({@link UnsavedPictures}) when the form is left without saving.
 */
export function PhotoField({
  assetId,
  currentId,
  assetName,
  value,
  onChange,
  onBusyChange,
  error,
  disabled,
  unsaved,
}: PhotoFieldProps) {
  const { t, locale } = useI18n();
  const hintId = useId();
  const errorId = useId();
  const replaceInput = useRef<HTMLInputElement>(null);
  const [pickProblem, setPickProblem] = useState<string | null>(null);
  const limit = useUploadLimit();
  const current = usePicture(value.kind === 'keep' || value.kind === 'remove' ? currentId : null);

  /** The file being uploaded against the asset (edit), for its preview once it is ready. */
  const picked = useRef<File | null>(null);
  const uploads = useUploads({
    entityType: 'asset',
    entityId: assetId ?? '',
    kind: 'photo',
    purpose: 'picture',
    maxBytes: limit,
    onCreated: (attachment) => unsaved.track(attachment.id),
    onReady: (attachment) => {
      if (picked.current) onChange({ kind: 'uploaded', attachment, file: picked.current });
    },
  });
  const pending = uploads.items.filter((item) => item.status !== 'ready');
  const busy = pending.some((item) =>
    ['queued', 'uploading', 'finishing', 'scanning'].includes(item.status),
  );
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const chosenFile = value.kind === 'file' || value.kind === 'uploaded' ? value.file : null;
  // The local preview of a picked file; made and revoked by the same effect (safe under Strict Mode).
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!chosenFile || typeof URL.createObjectURL !== 'function') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the picked file
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(chosenFile);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [chosenFile]);

  /**
   * Drops every picked upload so a new pick (or Remove) replaces it. None of them is the saved photo,
   * so every upload of this session is deleted, also one still in flight or whose row was created
   * after its item was dropped (ED-48).
   */
  const clearPicked = () => {
    for (const item of uploads.items) uploads.remove(item.key);
    unsaved.discardAll();
  };
  /** One upload cancelled or dismissed in the list: its file goes too. */
  const dropUpload = (key: string) => {
    const item = uploads.items.find((candidate) => candidate.key === key);
    uploads.remove(key);
    if (item?.attachment) unsaved.discard(item.attachment.id);
  };

  const pick = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setPickProblem(null);
    if (!PICTURE_TYPES.includes(file.type.toLowerCase())) {
      setPickProblem(t('assetPhoto.notImage'));
      return;
    }
    if (file.size === 0) {
      setPickProblem(t('files.errors.empty'));
      return;
    }
    if (limit !== undefined && file.size > limit) {
      setPickProblem(t('files.errors.tooLarge', { limit: megabytes(limit, locale) }));
      return;
    }
    if (assetId) {
      clearPicked();
      onChange({ kind: 'keep' });
      picked.current = file;
      uploads.add([file]);
    } else {
      onChange({ kind: 'file', file });
    }
  };

  const remove = () => {
    setPickProblem(null);
    clearPicked();
    onChange(currentId ? { kind: 'remove' } : { kind: 'keep' });
  };

  const currentUrl =
    value.kind === 'keep' && currentId
      ? (current.data?.thumbnail_url ?? current.data?.download_url ?? null)
      : null;
  const shown = preview ?? currentUrl;
  const hasPicture =
    value.kind === 'file' || value.kind === 'uploaded' || (value.kind === 'keep' && !!currentId);
  const message = pickProblem ?? error ?? null;
  const hint = limit
    ? t('assetPhoto.hintWithSize', { limit: megabytes(limit, locale) })
    : t('assetPhoto.hint');

  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={message ? `${hintId} ${errorId}` : hintId}
      data-testid="photo-field"
    >
      <legend className="mb-1 text-base font-medium">
        {t('assetPhoto.legend')}
        <OptionalMark />
      </legend>
      {hasPicture ? (
        <div className="flex flex-wrap items-start gap-4">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local preview or a signed storage URL
            <img
              src={shown}
              alt={
                chosenFile
                  ? t('assetPhoto.preview', { name: chosenFile.name })
                  : t('assetPhoto.alt', { name: assetName })
              }
              className="size-24 shrink-0 rounded-lg border border-border bg-sunken object-cover"
            />
          ) : (
            <span className="size-24 shrink-0 rounded-lg border border-border bg-sunken" />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <p className="text-sm text-muted">
              {chosenFile ? (
                <>
                  <span className="font-medium text-text">{t('assetPhoto.chosen')}</span>{' '}
                  <span className="break-all">{chosenFile.name}</span>
                </>
              ) : (
                <span className="font-medium text-text">{t('assetPhoto.current')}</span>
              )}
            </p>
            {value.kind === 'uploaded' ? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <ScanBadge status="clean" />
                <span>{t('assetPhoto.readyNote')}</span>
              </p>
            ) : value.kind === 'file' ? (
              <p className="text-sm text-muted">{t('assetPhoto.uploadOnSave')}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={disabled || busy}
                onClick={() => replaceInput.current?.click()}
              >
                <ImagePlus aria-hidden className="size-4" />
                {t('assetPhoto.replace')}
              </Button>
              <Button size="sm" disabled={disabled || busy} onClick={remove}>
                <Trash2 aria-hidden className="size-4" />
                {t('assetPhoto.remove')}
              </Button>
            </div>
          </div>
          <input
            ref={replaceInput}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            accept={ACCEPT}
            onChange={(event) => {
              pick(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
        </div>
      ) : value.kind === 'remove' ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <p className="flex-1 text-sm text-muted">{t('assetPhoto.removedNote')}</p>
          <Button size="sm" disabled={disabled} onClick={() => onChange({ kind: 'keep' })}>
            <Undo2 aria-hidden className="size-4" />
            {t('assetPhoto.keep')}
          </Button>
        </div>
      ) : pending.length === 0 ? (
        <FileDropzone
          compact
          accept={ACCEPT}
          multiple={false}
          disabled={disabled}
          onFiles={pick}
          buttonLabel={t('assetPhoto.add')}
          dropLabel={t('assetPhoto.drop')}
          hint={<span id={hintId}>{hint}</span>}
        />
      ) : null}
      {hasPicture || value.kind === 'remove' || pending.length > 0 ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <UploadList
        label={t('files.uploads')}
        limit={limit}
        items={pending}
        onCancel={dropUpload}
        onRetry={uploads.retry}
      />
      {message ? (
        <p id={errorId} role="alert" className="text-sm text-danger-text">
          {message}
        </p>
      ) : null}
    </fieldset>
  );
}
