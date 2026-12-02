import { getApi, type UiError } from '@/lib/api';
import type { Attachment, AttachmentEntity, AttachmentKind } from '@/lib/registry/types';
import { attachmentsApi, putToStorage, sha256Hex, UploadError } from './api';

/** Why {@link uploadOne} gave up; `ui` is the API's problem, `attachment` the rejected file. */
export class UploadOneError extends Error {
  constructor(
    readonly reason: 'refused' | 'storage' | 'rejected' | 'timeout',
    readonly ui?: UiError,
    readonly attachment?: Attachment,
  ) {
    super(reason);
    this.name = 'UploadOneError';
  }
}

export interface UploadOneOptions {
  entityType: AttachmentEntity;
  entityId: string;
  kind?: AttachmentKind;
  /** ED-48: `picture` when the file is to become the record's picture (a pending picture until set). */
  purpose?: 'picture';
  /** Called as soon as the API created the attachment row, before the bytes are sent. */
  onCreated?: (attachment: Attachment) => void;
  onProgress?: (fraction: number) => void;
  /** Called once the bytes are stored and the scan has started. */
  onScanning?: () => void;
  signal?: AbortSignal;
  pollMs?: number;
  pollTries?: number;
}

/**
 * One file through the attachment pipeline, start to finish: create -> PUT to storage -> complete
 * -> poll until the virus scan answers. Resolves with the CLEAN attachment; throws
 * {@link UploadOneError} otherwise. The same steps as `useUploads`, for a caller that has no list
 * to show (the new-asset form uploads its photo once the asset exists).
 */
export async function uploadOne(file: File, options: UploadOneOptions): Promise<Attachment> {
  const { entityType, entityId, kind = 'photo', purpose, signal } = options;
  const pollMs = options.pollMs ?? 1500;
  const pollTries = options.pollTries ?? 60;
  let created;
  try {
    const sha256 = await sha256Hex(file);
    created = await attachmentsApi.create({
      entity_type: entityType,
      entity_id: entityId,
      kind,
      filename: file.name,
      content_type: file.type || 'application/octet-stream',
      size_bytes: file.size,
      ...(sha256 ? { sha256 } : {}),
      ...(purpose ? { purpose } : {}),
    });
  } catch (err) {
    throw new UploadOneError('refused', getApi().toUiError(err));
  }
  options.onCreated?.(created.attachment);
  try {
    await putToStorage(created.upload, file, { signal, onProgress: options.onProgress });
  } catch (err) {
    if (err instanceof UploadError) throw new UploadOneError('storage');
    throw err;
  }
  let latest: Attachment;
  try {
    latest = await attachmentsApi.complete(created.attachment.id);
  } catch (err) {
    throw new UploadOneError('refused', getApi().toUiError(err));
  }
  options.onScanning?.();
  for (let attempt = 0; latest.scan_status === 'pending' && attempt < pollTries; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError');
    latest = await attachmentsApi.get(latest.id);
  }
  if (latest.scan_status === 'clean') return latest;
  if (latest.scan_status === 'pending') throw new UploadOneError('timeout', undefined, latest);
  throw new UploadOneError('rejected', undefined, latest);
}
