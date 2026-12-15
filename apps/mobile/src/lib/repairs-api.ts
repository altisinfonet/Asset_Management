import type { TypedClient } from '@assettracker/api-client';
import { t } from '@/i18n';
import { REQUEST_TIMEOUT_MS, withTimeout } from './custody-api';
import type { DraftAction } from './outbox';
import type { PhotoUpload } from './custody-api';
import type { Repair } from './repairs';

/**
 * The repair calls of the phone (M3-FLOW-05; ED-49), existing endpoints only: the asset's repairs
 * (`GET /v1/repairs?asset_id=`, `repair:read`), one repair with its ETag (the close's `If-Match`), and
 * the drafts the retry queue sends (`POST /v1/repairs`, `POST /v1/repairs/{id}/complete`, both with an
 * `Idempotency-Key` made when the sheet opened; `repair:manage`).
 */

/** The asset's repairs, newest first (open ones and the latest closed ones). */
export async function listAssetRepairs(api: TypedClient, assetId: string): Promise<Repair[]> {
  const { data } = await api.GET('/v1/repairs', {
    params: { query: { asset_id: assetId, sort: ['-reported_at'], limit: 10 } as never },
  });
  return data?.data ?? [];
}

/**
 * The asset's newest open repair (`open` or `in_progress`), or null (AT-014, ED-67 amendment): the
 * check-out sheet warns with it and never blocks. Null too when the read fails: the check-out is
 * allowed either way (only an In-repair status refuses it, 409).
 */
export async function openRepairOf(api: TypedClient, assetId: string): Promise<Repair | null> {
  try {
    const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
      api.GET('/v1/repairs', {
        params: {
          query: {
            asset_id: assetId,
            status: ['open', 'in_progress'],
            sort: ['-reported_at'],
            limit: 1,
          },
        },
        signal,
      }),
    );
    return data?.data?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function readRepair(
  api: TypedClient,
  id: string,
): Promise<{ repair: Repair; etag: string | null }> {
  const { data, response } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.GET('/v1/repairs/{id}', { params: { path: { id } }, signal }),
  );
  return { repair: data as Repair, etag: response.headers.get('etag') ?? null };
}

export function repairDraft(args: {
  asset: { id: string; tag: string; labelCode: string | null };
  body: Record<string, unknown>;
  key: string;
  photos: Array<PhotoUpload & { attachmentId?: string | null }>;
}): DraftAction {
  return {
    kind: 'repair',
    assetId: args.asset.id,
    assetTag: args.asset.tag,
    labelCode: args.asset.labelCode,
    summary: t('repairs.summaryOpen', {
      tag: args.asset.tag,
      title: String(args.body.title ?? ''),
    }),
    body: args.body,
    key: args.key,
    ifMatch: null,
    photos: args.photos,
  };
}

export function closeDraft(args: {
  asset: { id: string; tag: string; labelCode: string | null };
  repair: { id: string; title: string };
  etag: string | null;
  body: Record<string, unknown>;
  key: string;
  photos: Array<PhotoUpload & { attachmentId?: string | null }>;
}): DraftAction {
  return {
    kind: 'repair-close',
    ref: args.repair.id,
    assetId: args.asset.id,
    assetTag: args.asset.tag,
    labelCode: args.asset.labelCode,
    summary: t('repairs.summaryClose', { tag: args.asset.tag, title: args.repair.title }),
    body: args.body,
    key: args.key,
    ifMatch: args.etag,
    photos: args.photos,
  };
}
