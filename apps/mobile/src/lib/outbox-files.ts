import { Directory, File, Paths } from 'expo-file-system';
import { t } from '@/i18n';
import { NetworkError } from './auth-client';
import type { FileUploader } from './custody-api';
import type { OutboxStorage } from './outbox';

/**
 * Where the retry queue and its photos live on the phone (ED-47): plain files in the app's document
 * directory (`outbox/queue.json`, `outbox/photos/*.jpg`) through expo-file-system, which Expo Go
 * bundles. Not expo-secure-store: its values are limited to about 2 KB and are meant for secrets; the
 * queue holds no token or secret (ids, dates, the note, photo paths) and is deleted with the tokens at
 * sign-out. The app's document directory is private to the app and is not removed by the system when
 * storage runs low (the cache directory would be).
 */
const ROOT = 'outbox';

function root(): Directory {
  const dir = new Directory(Paths.document, ROOT);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

export function photosDir(): Directory {
  const dir = new Directory(root(), 'photos');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/**
 * A JSON file of the queue's folder. A write goes to `<name>.new` first and then replaces `<name>`, so
 * an app killed in the middle of a write leaves the previous file or the new one, never half of one.
 */
export function jsonFileStorage(name: string): OutboxStorage {
  return {
    async read() {
      const main = new File(root(), name);
      const next = new File(root(), `${name}.new`);
      if (main.exists) return main.text();
      if (next.exists) return next.text();
      return null;
    },
    async write(text) {
      const next = new File(root(), `${name}.new`);
      if (next.exists) next.delete();
      next.create();
      await next.write(text);
      await next.move(new File(root(), name), { overwrite: true });
    },
    async clear() {
      for (const file of [name, `${name}.new`]) {
        const f = new File(root(), file);
        if (f.exists) f.delete();
      }
    },
  };
}

/** The queue file (`outbox/queue.json`). */
export const fileOutboxStorage: OutboxStorage = jsonFileStorage('queue.json');

/**
 * The stocktake on this phone (`outbox/stocktake.json`, 0.3.5): the open session to reopen and the
 * choices made for its unexpected items. Next to the queue and wiped with it.
 */
export const fileStocktakeStorage: OutboxStorage = jsonFileStorage('stocktake.json');

export async function removeFile(uri: string): Promise<void> {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

export async function removeAllPhotoFiles(): Promise<void> {
  try {
    const dir = new Directory(Paths.document, ROOT, 'photos');
    if (dir.exists) dir.delete();
  } catch {
    // nothing to delete
  }
}

/** The size in bytes of a local file (0 when it cannot be read). */
export function fileSize(uri: string): number {
  try {
    return new File(uri).size ?? 0;
  } catch {
    return 0;
  }
}

/** Moves a just-made picture (in the cache) into the queue's photo folder, where it survives a restart. */
export function keepPhoto(uri: string, name: string): string {
  const target = new File(photosDir(), name);
  const source = new File(uri);
  source.moveSync(target, { overwrite: true });
  return target.uri;
}

/**
 * The presigned PUT on the phone: expo-file-system's native upload streams the file as the request
 * body (`BINARY_CONTENT`) with exactly the headers the API listed (`content-type`; the size is the
 * file's, matching the signed `content-length`). React Native's `fetch` cannot send a local file as a
 * raw body, which is why the native upload is used. On iOS the transfer runs in a background URL
 * session, so it continues while the app is in the background; if the app is killed the transfer is
 * lost and the queue sends the photo again on the next start. A transport failure is a
 * {@link NetworkError} (the queue keeps the action).
 */
export const nativeUploader: FileUploader = async (request, onProgress) => {
  const file = new File(request.fileUri);
  if (!file.exists) return { status: 410 };
  try {
    const result = await file.upload(request.url, {
      httpMethod: request.method,
      headers: request.headers,
      onProgress: ({ bytesSent, totalBytes }) => {
        if (totalBytes > 0) onProgress?.(Math.min(1, bytesSent / totalBytes));
      },
    });
    if (result.status >= 200 && result.status < 300) onProgress?.(1);
    return { status: result.status };
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : t('photos.error.uploadFailed'));
  }
};
