import type { components, TypedClient } from '@assettracker/api-client';
import {
  type Choice,
  type FileUploader,
  type PhotoUpload,
  readAsset,
  REQUEST_TIMEOUT_MS,
  scanStatus,
  uploadPhoto,
  withTimeout,
} from './custody-api';
import type { DraftAction } from './outbox';
import type { TagShape } from './quick-create';

/**
 * The calls of quick-create (M3-FLOW-06; ED-50), existing endpoints only: the asset categories and
 * models (`catalog:read`), the tag template (its prefix, for the suggestion), the create
 * (`POST /v1/assets` with an `Idempotency-Key`, `asset:create`, through the retry queue), and the
 * photo afterwards (ED-46: a picture is a CLEAN image attachment of that very asset, so it is uploaded
 * once the asset exists, scanned, then set with `PATCH /v1/assets/{id}` and the asset's ETag).
 */

export type Category = components['schemas']['Category'];
export type AssetModel = components['schemas']['AssetModel'];

/** The asset categories (not accessories, consumables...), by name. */
export async function listAssetCategories(api: TypedClient): Promise<Category[]> {
  const { data } = await api.GET('/v1/categories', {
    params: { query: { kind: 'asset', limit: 200, sort: ['name'] } as never },
  });
  return (data?.data ?? []).filter((c) => !c.archived_at);
}

/** Models matching `q` (of one category when given), as picker choices. */
export async function searchModels(
  api: TypedClient,
  q: string,
  categoryId?: string,
): Promise<Array<Choice & { categoryId: string }>> {
  const { data } = await api.GET('/v1/models', {
    params: {
      query: {
        limit: 20,
        sort: ['name'],
        ...(categoryId ? { category_id: categoryId } : {}),
        ...(q.trim() ? { q: q.trim() } : {}),
      } as never,
    },
  });
  return (data?.data ?? [])
    .filter((m) => !m.archived_at)
    .map((m) => ({
      id: m.id,
      label: m.name,
      detail: m.model_number ?? null,
      categoryId: m.category_id,
    }));
}

/** The prefixes of the organisation's tags (for the tag-or-serial suggestion); {} when unreadable. */
export async function tagShape(api: TypedClient, categories: Category[]): Promise<TagShape> {
  const categoryPrefixes = categories.map((c) => c.tag_prefix ?? '').filter(Boolean);
  try {
    const { data } = await api.GET('/v1/settings/asset-tag-template');
    return { prefix: data?.prefix ?? null, categoryPrefixes };
  } catch {
    return { categoryPrefixes };
  }
}

export function createDraft(args: {
  body: Record<string, unknown>;
  code: string;
  key: string;
}): DraftAction {
  const what = String(args.body.asset_tag ?? args.body.serial ?? args.code);
  return {
    kind: 'create',
    assetId: `new:${args.key}`,
    assetTag: String(args.body.asset_tag ?? 'New asset'),
    labelCode: null,
    summary: `Create an asset (${what})`,
    body: args.body,
    key: args.key,
    ifMatch: null,
    photos: [],
  };
}

export type PhotoStep =
  | { state: 'uploading'; progress: number }
  | { state: 'scanning' }
  | { state: 'set' }
  | { state: 'failed'; reason: string };

/**
 * The new asset's photo (ED-46): upload against the asset, wait for the clean scan (up to `waitMs`),
 * then set it as the picture with the asset's current ETag. Reports each step; never throws.
 */
export async function setNewAssetPhoto(
  api: TypedClient,
  uploader: FileUploader,
  assetId: string,
  photo: PhotoUpload,
  onStep: (step: PhotoStep) => void,
  options: { waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<boolean> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  try {
    onStep({ state: 'uploading', progress: 0 });
    const attachment = await uploadPhoto(api, uploader, assetId, photo, (f) =>
      onStep({ state: 'uploading', progress: f }),
    );
    onStep({ state: 'scanning' });
    let status: string | null = attachment.scan_status ?? null;
    const deadline = options.waitMs ?? 90_000;
    for (let waited = 0; status !== 'clean' && waited < deadline;) {
      if (status === 'infected' || status === 'error') {
        onStep({ state: 'failed', reason: 'The photo was rejected by the file check.' });
        return false;
      }
      const step = options.pollMs ?? 1500;
      await sleep(step);
      waited += step;
      status = await scanStatus(api, attachment.id);
    }
    if (status !== 'clean') {
      onStep({
        state: 'failed',
        reason:
          'The virus check took too long. The photo is under the asset’s files; set it as the photo in the web app.',
      });
      return false;
    }
    const { etag } = await readAsset(api, assetId);
    await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
      api.PATCH('/v1/assets/{id}', {
        params: { path: { id: assetId }, header: { 'If-Match': etag ?? '*' } } as never,
        body: { image_attachment_id: attachment.id } as never,
        signal,
      }),
    );
    onStep({ state: 'set' });
    return true;
  } catch (err) {
    onStep({
      state: 'failed',
      reason: `The photo could not be set${err instanceof Error && err.message ? `: ${err.message}` : ''}. Add it with Edit in the web app.`,
    });
    return false;
  }
}
