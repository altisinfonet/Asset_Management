import type { TypedClient } from '@axemtra/api-client';
import { t } from '@/i18n';
import { type Asset, type ScanResolveResult } from './scan';
import { dayText } from './time-zone';

/**
 * The asset card (M3-SCAN-02, wireframe MOB-03): what the phone shows of a scanned asset, built from
 * existing endpoints only (ED-45). `scan/resolve` gives the asset and the actions allowed now; the
 * card is shown from that at once and then filled in from `GET /v1/assets/{id}?expand=` (model,
 * category, location), the location's ancestors (`GET /v1/locations/{id}`, for the path), the model's
 * manufacturer and the picture's signed thumbnail URL (`GET /v1/attachments/{id}`). Every one of those
 * runs under the caller's bearer token, location scope and RLS; one that fails (offline, outside the
 * scope) only leaves its line out.
 */

export type StateType =
  | 'deployable'
  | 'deployed'
  | 'pending'
  | 'undeployable'
  | 'archived'
  | 'lost'
  | 'overdue'
  | 'loaned';

export interface AssetCard {
  id: string;
  tag: string;
  labelCode: string | null;
  /** The name, else the model, else the tag (as the web's asset page). */
  title: string;
  name: string | null;
  serial: string | null;
  status: { name: string; stateType: string } | null;
  holder: { type: 'person' | 'location' | 'asset'; id: string; name: string } | null;
  /** ED-109: the open hand-over, when the receiver was asked to confirm it. */
  handOver?: { assignmentId: string; state: 'pending' | 'declined' | 'accepted' } | null;
  /** The asset's location id (the check-in's "Location now" default). */
  locationId: string | null;
  /** `YYYY-MM-DD` of the expected return, when checked out with one. */
  due: string | null;
  overdue: boolean;
  archived: boolean;
  /** The server's actions for this asset now and for this user (`allowed_actions`). */
  allowed: string[];
  /** `undefined` while still loading, `null` when there is none (or it could not be read). */
  model?: string | null;
  category?: string | null;
  location?: string | null;
  photoUrl?: string | null;
  /** The asset's ETag from `GET /v1/assets/{id}` (the custody actions' `If-Match`). */
  etag?: string | null;
}

/** The card as far as `scan/resolve` tells it: shown at once, the rest follows. */
export function cardFromResolve(result: ScanResolveResult): AssetCard {
  return { ...basics(result.asset), allowed: [...result.allowed_actions] };
}

function basics(asset: Asset): Omit<AssetCard, 'allowed'> {
  const holder = asset.current_assignment ?? null;
  return {
    id: asset.id,
    tag: asset.asset_tag,
    labelCode: asset.label_code ?? null,
    title: asset.name ?? asset.asset_tag,
    name: asset.name ?? null,
    serial: asset.serial ?? null,
    status: asset.status ? { name: asset.status.name, stateType: asset.status.state_type } : null,
    holder: holder
      ? {
          type: holder.target_type,
          id: holder.target_id,
          name: holder.target_name ?? t('assets.card.holderHidden'),
        }
      : null,
    handOver:
      holder?.acceptance_state === 'pending' ||
      holder?.acceptance_state === 'declined' ||
      holder?.acceptance_state === 'accepted'
        ? { assignmentId: holder.assignment_id, state: holder.acceptance_state }
        : null,
    locationId: asset.location_id ?? null,
    due: holder?.expected_return ?? null,
    overdue: holder?.overdue === true,
    archived: !!asset.archived_at,
  };
}

interface Named {
  id: string;
  name: string;
}

/** The rest of the card: model, category, location path, picture. Never throws. */
export async function enrichCard(api: TypedClient, card: AssetCard): Promise<AssetCard> {
  let asset: Asset | null = null;
  let etag: string | null = null;
  try {
    const { data, response } = await api.GET('/v1/assets/{id}', {
      params: { path: { id: card.id }, query: { expand: ['model', 'category', 'location'] } },
    });
    asset = data ?? null;
    etag = (response as Response | undefined)?.headers?.get('etag') ?? null;
  } catch {
    asset = null;
  }
  if (!asset) {
    return { ...card, model: card.model ?? null, category: null, location: null, photoUrl: null };
  }
  const expanded = (asset.expanded ?? {}) as {
    model?: (Named & { manufacturer_id?: string | null }) | null;
    category?: Named | null;
    location?: (Named & { ancestor_ids?: string[] }) | null;
  };
  const model = expanded.model ?? null;
  const location = expanded.location ?? null;
  const ancestors = (location?.ancestor_ids ?? []).filter((id) => id !== location?.id);

  const [manufacturer, ancestorNames, photoUrl] = await Promise.all([
    model?.manufacturer_id ? manufacturerName(api, model.manufacturer_id) : null,
    Promise.all(ancestors.map((id) => locationName(api, id))),
    asset.image_attachment_id ? pictureUrl(api, asset.image_attachment_id) : null,
  ]);

  const path = location
    ? [...ancestorNames.filter((n): n is string => !!n), location.name].join(' / ')
    : null;
  const modelText = model ? (manufacturer ? `${manufacturer} ${model.name}` : model.name) : null;
  return {
    ...basics(asset),
    allowed: card.allowed,
    title: asset.name ?? model?.name ?? asset.asset_tag,
    model: modelText,
    category: expanded.category?.name ?? null,
    location: path,
    photoUrl,
    etag,
  };
}

async function locationName(api: TypedClient, id: string): Promise<string | null> {
  try {
    return (await api.GET('/v1/locations/{id}', { params: { path: { id } } })).data?.name ?? null;
  } catch {
    // above the user's scope (404) or offline: the path starts lower
    return null;
  }
}

async function manufacturerName(api: TypedClient, id: string): Promise<string | null> {
  try {
    return (
      (await api.GET('/v1/manufacturers/{id}', { params: { path: { id } } })).data?.name ?? null
    );
  } catch {
    return null;
  }
}

async function pictureUrl(api: TypedClient, id: string): Promise<string | null> {
  try {
    const { data } = await api.GET('/v1/attachments/{id}', { params: { path: { id } } });
    return data?.thumbnail_url ?? data?.download_url ?? null;
  } catch {
    return null;
  }
}

/** The photos taken at the asset's last check-out and last check-in (M3-FLOW-02 on the card, 0.3.4). */
export interface CustodyPhotos {
  checkout: { at: string; who: string | null; urls: string[] } | null;
  checkin: { at: string; urls: string[] } | null;
}

/**
 * Reads the last check-out's photos (`attachment_ids` of the newest custody period that has some) and
 * the last check-in's (`checkin_attachment_ids` of the newest returned period that has some) from
 * `GET /v1/assets/{id}/assignments` (newest first), and each photo's signed thumbnail. Only photos the
 * virus check passed (`clean`) are shown; one that cannot be read is left out. Never throws.
 */
export async function custodyPhotos(api: TypedClient, assetId: string): Promise<CustodyPhotos> {
  let periods: Array<{
    checked_out_at: string;
    checked_in_at?: string | null;
    attachment_ids?: string[];
    checkin_attachment_ids?: string[];
    person_id?: string | null;
    target_name?: string | null;
  }> = [];
  try {
    const { data } = await api.GET('/v1/assets/{id}/assignments', {
      params: { path: { id: assetId }, query: { limit: 10 } },
    });
    periods = (data?.data ?? []) as typeof periods;
  } catch {
    return { checkout: null, checkin: null };
  }
  const out = periods.find((p) => (p.attachment_ids ?? []).length > 0);
  const back = periods.find((p) => p.checked_in_at && (p.checkin_attachment_ids ?? []).length > 0);
  const [outUrls, backUrls, who] = await Promise.all([
    out ? cleanThumbs(api, out.attachment_ids!) : Promise.resolve([]),
    back ? cleanThumbs(api, back.checkin_attachment_ids!) : Promise.resolve([]),
    out?.target_name
      ? Promise.resolve(out.target_name)
      : out?.person_id
        ? personName(api, out.person_id)
        : Promise.resolve(null),
  ]);
  return {
    checkout: out && outUrls.length > 0 ? { at: out.checked_out_at, who, urls: outUrls } : null,
    checkin: back && backUrls.length > 0 ? { at: back.checked_in_at!, urls: backUrls } : null,
  };
}

async function personName(api: TypedClient, id: string): Promise<string | null> {
  try {
    return (
      (await api.GET('/v1/people/{id}', { params: { path: { id } } })).data?.display_name ?? null
    );
  } catch {
    return null;
  }
}

async function cleanThumbs(api: TypedClient, ids: string[]): Promise<string[]> {
  const found = await Promise.all(
    ids.slice(0, 3).map(async (id) => {
      try {
        const { data } = await api.GET('/v1/attachments/{id}', { params: { path: { id } } });
        if (!data || data.scan_status !== 'clean') return null;
        return data.thumbnail_url ?? data.download_url ?? null;
      } catch {
        return null;
      }
    }),
  );
  return found.filter((u): u is string => !!u);
}

/**
 * Hands a scan's result from the scanner to the card screen (by label code) so the card shows without
 * a second lookup, with the moment of the read for the scan-to-result time. Taken once.
 */
export interface Handoff {
  result: ScanResolveResult;
  /** `clock()` at the read (or when the typed tag was sent). */
  startedAt: number;
  source: 'camera' | 'manual';
}

const handoffs = new Map<string, Handoff>();

export function handOff(
  code: string,
  result: ScanResolveResult,
  startedAt: number,
  source: Handoff['source'],
): void {
  handoffs.clear();
  handoffs.set(code, { result, startedAt, source });
}

export function takeHandoff(code: string): Handoff | undefined {
  const value = handoffs.get(code);
  handoffs.delete(code);
  return value;
}

export function clearHandoffs(): void {
  handoffs.clear();
  cards.clear();
}

/**
 * The card as shown when a custody sheet opens from it (by label code): the sheet starts from it at
 * once, and keeps it as the fallback when the phone cannot read the asset again (offline).
 */
const cards = new Map<string, AssetCard>();

export function rememberCard(code: string, card: AssetCard): void {
  cards.clear();
  cards.set(code, card);
}

export function cardFor(code: string): AssetCard | undefined {
  return cards.get(code);
}

/** `2026-12-18` as the phone shows dates ("18 Dec 2026" in English (India)), without time-zone shifts. */
export function formatDay(day: string): string {
  return dayText(day);
}

/**
 * Badge tone for a state type (the redesign's rule, ED-55): deployable mint, deployed violet,
 * pending / loaned sky, undeployable amber, lost / overdue rose, anything else neutral.
 */
export function stateTone(
  stateType: string,
): 'success' | 'violet' | 'info' | 'warning' | 'danger' | 'neutral' {
  switch (stateType) {
    case 'deployable':
      return 'success';
    case 'deployed':
      return 'violet';
    case 'pending':
    case 'loaned':
      return 'info';
    case 'undeployable':
      return 'warning';
    case 'lost':
    case 'overdue':
      return 'danger';
    default:
      return 'neutral';
  }
}
