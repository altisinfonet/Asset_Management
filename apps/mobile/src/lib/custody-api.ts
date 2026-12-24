import { ApiError, type components, type TypedClient } from '@axemtra/api-client';
import { t } from '@/i18n';
import { NetworkError } from './auth-client';
import type { CustodyBody, CustodyKind } from './custody';

/**
 * The custody and attachment calls of the phone (M3-FLOW-01, M3-FLOW-02), over existing endpoints
 * only (ED-47): `POST /v1/assets/{id}/checkout|checkin|transfer` with the `Idempotency-Key` the action
 * got when its sheet opened and `If-Match` with the asset's ETag; `POST /v1/assets/{id}/undo-custody`;
 * the attachment pipeline (create, presigned PUT, complete, scan); the people, location, asset and
 * status lists for the pickers. Every call carries the phone's bearer token, so the permissions, the
 * location scope and RLS apply exactly as on the web.
 */

export type Asset = components['schemas']['Asset'];
export type Assignment = components['schemas']['Assignment'];
export type Attachment = components['schemas']['Attachment'];
export type StatusLabel = components['schemas']['StatusLabel'];

/** A request that got no answer in this long counts as a network failure (and may be queued). */
export const REQUEST_TIMEOUT_MS = 20_000;

export interface CustodyDone {
  asset: Asset;
  assignment: Assignment;
  /** The asset's ETag after the action (what Undo needs). */
  etag: string | undefined;
  /** The server answered from its idempotency record: the action had already been applied. */
  replayed: boolean;
}

const PATHS = {
  checkout: '/v1/assets/{id}/checkout',
  checkin: '/v1/assets/{id}/checkin',
  transfer: '/v1/assets/{id}/transfer',
} as const;

/**
 * Runs `call` with an abort signal that fires after `ms`: a timed-out request rejects with
 * {@link NetworkError} (the authorized fetch turns any transport failure into one; this covers a
 * plain fetch too).
 */
export function withTimeout<T>(ms: number, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    // Rejected at the deadline even if the platform's fetch ignores the abort signal; a late answer
    // is dropped (a retry with the same key replays it).
    const timer = setTimeout(() => {
      controller.abort();
      reject(new NetworkError(t('custody.timeout')));
    }, ms);
    call(controller.signal).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(
          controller.signal.aborted && !(err instanceof ApiError)
            ? new NetworkError(t('custody.timeout'))
            : err,
        );
      },
    );
  });
}

type Poster = (
  path: string,
  init: {
    params: { path: { id: string }; header: Record<string, string> };
    body: unknown;
    signal?: AbortSignal;
  },
) => Promise<{ data?: unknown; response: Response }>;

/** One custody action. Throws `ApiError` for a refusal and `NetworkError` when nothing came back. */
export async function sendCustody(
  api: TypedClient,
  kind: CustodyKind,
  assetId: string,
  body: CustodyBody,
  options: { key: string; ifMatch?: string; timeoutMs?: number },
): Promise<CustodyDone> {
  const header: Record<string, string> = { 'Idempotency-Key': options.key };
  if (options.ifMatch) header['If-Match'] = options.ifMatch;
  const post = api.POST as unknown as Poster;
  const { data, response } = await withTimeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS, (signal) =>
    post(PATHS[kind], { params: { path: { id: assetId }, header }, body, signal }),
  );
  const result = data as { asset: Asset; assignment: Assignment };
  return {
    asset: result.asset,
    assignment: result.assignment,
    etag: response.headers.get('etag') ?? undefined,
    replayed: response.headers.get('idempotent-replayed') === 'true',
  };
}

/** Undo of the action just done (ED-23): the assignment it answered with and the ETag after it. */
export async function undoCustody(
  api: TypedClient,
  assetId: string,
  assignmentId: string,
  etag: string,
  key: string,
): Promise<Asset> {
  const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.POST('/v1/assets/{id}/undo-custody', {
      params: { path: { id: assetId }, header: { 'Idempotency-Key': key, 'If-Match': etag } },
      body: { assignment_id: assignmentId },
      signal,
    }),
  );
  return (data as { asset: Asset }).asset;
}

/** The asset as the server has it now, with its ETag (the sheet's `If-Match`). */
export async function readAsset(
  api: TypedClient,
  id: string,
): Promise<{ asset: Asset; etag: string | undefined }> {
  const { data, response } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.GET('/v1/assets/{id}', {
      params: { path: { id }, query: { expand: ['location'] } },
      signal,
    }),
  );
  return { asset: data as Asset, etag: response.headers.get('etag') ?? undefined };
}

// ----------------------------------------------------------------------------- picker lists

export interface Choice {
  id: string;
  label: string;
  detail?: string | null;
}

/** Active people matching `q` (the web's person picker: first 15 by name). */
export async function searchPeople(api: TypedClient, q: string): Promise<Choice[]> {
  const { data } = await api.GET('/v1/people', {
    params: {
      query: {
        limit: 15,
        sort: ['display_name'],
        status: ['active'],
        ...(q.trim() ? { q: q.trim() } : {}),
      } as never,
    },
  });
  return (data?.data ?? []).map((p) => ({
    id: p.id,
    label: p.display_name,
    detail: p.email ?? p.employee_ref ?? null,
  }));
}

/** Locations matching `q` (within the caller's scope: the API lists only those). */
export async function searchLocations(api: TypedClient, q: string): Promise<Choice[]> {
  const { data } = await api.GET('/v1/locations', {
    params: { query: { limit: 20, ...(q.trim() ? { q: q.trim() } : {}) } as never },
  });
  return (data?.data ?? []).map((l) => ({ id: l.id, label: l.name, detail: l.code ?? null }));
}

/**
 * 0.8.6 (B.127): the organisation's main site (head office), where a new asset starts; null when there is none,
 * it is outside the user's locations, or the request fails (the field then simply starts empty).
 */
export async function mainSite(api: TypedClient): Promise<Choice | null> {
  try {
    const { data } = await api.GET('/v1/locations', {
      params: { query: { main_site: true, limit: 1 } as never },
    });
    const l = data?.data?.[0];
    return l ? { id: l.id, label: l.name, detail: l.code ?? null } : null;
  } catch {
    return null;
  }
}

/** Assets matching `q` (tag, name, serial), for a check-out to another asset. */
export async function searchAssets(
  api: TypedClient,
  q: string,
  excludeId?: string,
): Promise<Choice[]> {
  const { data } = await api.GET('/v1/assets', {
    params: { query: { limit: 15, ...(q.trim() ? { q: q.trim() } : {}) } as never },
  });
  return (data?.data ?? [])
    .filter((a) => a.id !== excludeId)
    .map((a) => ({ id: a.id, label: a.asset_tag, detail: a.name ?? null }));
}

/** The live status labels (for "Status after"); empty when the role cannot read them. */
export async function listStatuses(api: TypedClient): Promise<StatusLabel[]> {
  try {
    const { data } = await api.GET('/v1/status-labels', {
      params: { query: { limit: 100 } as never },
    });
    return (data?.data ?? []).filter((s) => !s.archived_at);
  } catch {
    return [];
  }
}

/**
 * Settings > Organisation as the sheet needs them: the check-out default (`default_expected_return_days`)
 * and whom to ask to confirm (ED-109). Both null when unknown (offline, not readable); `read` says
 * whether the server answered.
 */
export async function custodySettings(api: TypedClient): Promise<{
  defaultDays: number | null;
  receiver: components['schemas']['ReceiverConfirmationSetting'] | null;
  read: boolean;
}> {
  try {
    const { data } = await api.GET('/v1/settings/custody');
    return {
      defaultDays: data?.default_expected_return_days ?? null,
      receiver: data?.receiver_confirmation ?? null,
      read: true,
    };
  } catch {
    return { defaultDays: null, receiver: null, read: false };
  }
}

/** One location's name (the check-in's "Location now" default). */
export async function locationName(api: TypedClient, id: string): Promise<string | null> {
  try {
    return (await api.GET('/v1/locations/{id}', { params: { path: { id } } })).data?.name ?? null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------------- photos

/**
 * Sends a local file to a presigned URL. On the phone this is expo-file-system's native upload
 * (`File.upload`, the bytes streamed from the file, progress events); the live tests use Node's fetch
 * with the same method, headers and body bytes. Resolves with the storage's HTTP status; rejects with
 * {@link NetworkError} when the transfer itself failed.
 */
export type FileUploader = (
  request: { url: string; method: 'PUT'; headers: Record<string, string>; fileUri: string },
  onProgress?: (fraction: number) => void,
) => Promise<{ status: number }>;

/** Why a photo could not be attached. `retry`: try again later (network); otherwise give up on it. */
export class PhotoError extends Error {
  constructor(
    readonly reason: 'network' | 'refused' | 'storage' | 'rejected',
    message: string,
  ) {
    super(message);
    this.name = 'PhotoError';
  }
}

export interface PhotoUpload {
  /** The local JPEG (already downscaled). */
  uri: string;
  size: number;
  filename: string;
  contentType: string;
  /** The retry key of the attachment's create: a replay returns the same attachment and upload URL. */
  createKey: string;
}

/**
 * One photo through the attachment pipeline against the asset (`kind=photo`), up to the point where
 * a custody request may reference it: create (`pending`) -> PUT the bytes -> complete (the scan is
 * queued). The check-out and check-in accept a `pending` photo (contract: `pending` or `clean`), so the
 * action never waits for the virus scan; {@link scanStatus} shows its progress afterwards.
 */
export async function uploadPhoto(
  api: TypedClient,
  upload: FileUploader,
  assetId: string,
  photo: PhotoUpload,
  onProgress?: (fraction: number) => void,
): Promise<Attachment> {
  let created: {
    attachment: Attachment;
    upload: { url: string; method: 'PUT'; headers?: Record<string, string> };
  };
  try {
    const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
      api.POST('/v1/attachments', {
        params: { header: { 'Idempotency-Key': photo.createKey } } as never,
        body: {
          entity_type: 'asset',
          entity_id: assetId,
          kind: 'photo',
          filename: photo.filename,
          content_type: photo.contentType,
          size_bytes: photo.size,
        },
        signal,
      }),
    );
    created = data as typeof created;
  } catch (err) {
    throw photoFailure(err, 'refused');
  }
  let status: number;
  try {
    ({ status } = await upload(
      {
        url: created.upload.url,
        method: 'PUT',
        headers: { 'content-type': photo.contentType, ...(created.upload.headers ?? {}) },
        fileUri: photo.uri,
      },
      onProgress,
    ));
  } catch (err) {
    throw photoFailure(err, 'storage');
  }
  // 409: the local storage's "this upload URL was already used" (a replayed create after the bytes
  // were stored): the file is there, so complete it. 412: the same from S3, whose upload URL creates the
  // object once (`If-None-Match: *`, security review 2026-12-16); complete checks size and type again.
  if (status === 409 && created.upload.url.includes('/files/')) status = 200;
  if (status === 412 && created.upload.headers?.['if-none-match'] === '*') status = 200;
  if (status < 200 || status >= 300) {
    throw new PhotoError('storage', t('photos.error.storageAnswered', { status }));
  }
  try {
    const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
      api.POST('/v1/attachments/{id}/complete', {
        params: {
          path: { id: created.attachment.id },
          header: { 'Idempotency-Key': `${photo.createKey}.complete` },
        } as never,
        signal,
      }),
    );
    const done = data as Attachment;
    if (done.scan_status === 'infected' || done.scan_status === 'error') {
      throw new PhotoError('rejected', t('photos.error.rejected'));
    }
    return done;
  } catch (err) {
    if (err instanceof PhotoError) throw err;
    throw photoFailure(err, 'refused');
  }
}

function photoFailure(err: unknown, otherwise: 'refused' | 'storage'): PhotoError {
  if (err instanceof NetworkError) return new PhotoError('network', err.message);
  if (err instanceof ApiError) {
    if (err.status === 409 && err.code === 'idempotency-key-in-flight') {
      return new PhotoError('network', t('photos.error.inFlight'));
    }
    if (err.status >= 500 || err.status === 429) return new PhotoError('network', err.message);
    const detail = (err.body as { detail?: unknown } | undefined)?.detail;
    return new PhotoError(otherwise, typeof detail === 'string' ? detail : err.message);
  }
  return new PhotoError(otherwise, err instanceof Error ? err.message : String(err));
}

/** Where the virus scan of a photo is: `pending`, `clean`, `infected`, `error`; null when unreadable. */
export async function scanStatus(api: TypedClient, attachmentId: string): Promise<string | null> {
  try {
    const { data } = await api.GET('/v1/attachments/{id}', {
      params: { path: { id: attachmentId } },
    });
    return data?.scan_status ?? null;
  } catch {
    return null;
  }
}
