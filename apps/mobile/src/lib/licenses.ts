import { ApiError, type components, type TypedClient } from '@assettracker/api-client';
import { t } from '@/i18n';
import { NetworkError } from './auth-client';
import { explainFailure } from './custody';
import { withTimeout, REQUEST_TIMEOUT_MS } from './custody-api';
import type { DraftAction } from './outbox';
import { OFFLINE_TEXT } from './problem';
import { organisationToday } from './time-zone';

/**
 * Software licences on the phone (0.5.1, founder decision 2026-12-07; M5-LIC on the web, ED-66): the
 * seats an asset or a person holds (product, publisher, Expired / Expiring soon, "since"), and giving
 * or freeing a seat, over existing endpoints only: `GET /v1/assets/{id}/license-seats`,
 * `GET /v1/people/{id}/license-seats`, `GET /v1/licenses` and `/{id}`, `GET /v1/manufacturers/{id}` (the
 * publisher), `POST /v1/licenses/{id}/seats` and `.../seats/{seat_id}/unassign`. Reads need
 * `license:read`, writes `license:manage`; the server decides (permissions, scope, RLS). The writes go
 * through the retry queue like every other write (ED-47, ED-49): one `Idempotency-Key` per action.
 * The licence key is never read here: it is not in any of these answers (M5-LIC-06 keeps "Show key" off
 * the phone for now).
 */

export type License = components['schemas']['License'];
export type LicenseSeat = components['schemas']['LicenseSeat'];

/** Who holds (or gets) a seat: an asset (by its id and tag) or a person. */
export interface Holder {
  type: 'asset' | 'person';
  id: string;
  /** The tag of an asset, the name of a person (the queue's line, the sentences). */
  label: string;
  /** The asset's label code ("Open the asset" from the queue); null for a person. */
  labelCode?: string | null;
}

/** One seat held, with what the phone shows of its licence (null when the licence could not be read). */
export interface HeldLicence {
  seat: LicenseSeat;
  license: License | null;
  publisher: string | null;
}

/** A licence this close to its expiry (days) is "Expiring soon": the web's rule (`EXPIRING_SOON_DAYS`). */
export const EXPIRING_SOON_DAYS = 30;

const DAY = 86_400_000;

/** The organisation's today (`YYYY-MM-DD`), the API's day for expiry (ED-84; UTC before the session loaded it). */
export const todayUtc = (now: Date = new Date()): string => organisationToday(now, 'utc');

export type ExpiryState = 'none' | 'ok' | 'soon' | 'expired';

/** Where a licence stands with its expiry: perpetual, expired, expiring soon, or fine (as the web). */
export function expiryState(
  license: Pick<License, 'expiration_date' | 'expired'>,
  today: string = todayUtc(),
): ExpiryState {
  if (!license.expiration_date) return 'none';
  const days = Math.round(
    (Date.parse(`${license.expiration_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY,
  );
  if (license.expired || days < 0) return 'expired';
  return days <= EXPIRING_SOON_DAYS ? 'soon' : 'ok';
}

/** The badge of an expiry state (words and colour; never colour alone), or none. */
export function expiryBadge(
  state: ExpiryState,
): { label: string; tone: 'danger' | 'warning' } | null {
  if (state === 'expired') return { label: t('licences.expiry.expired'), tone: 'danger' };
  if (state === 'soon') return { label: t('licences.expiry.soon'), tone: 'warning' };
  return null;
}

/** "40 of 60 seats used" ("1 of 1 seat used"). */
export function seatsText(license: Pick<License, 'seats' | 'seats_used'>): string {
  return t('licences.seatsUsed', { used: license.seats_used, count: license.seats });
}

/**
 * Can a seat of this licence be given now? A full or over-assigned licence cannot (the server would
 * answer `409 no-free-seat`), nor one the holder already has a seat of (`409 conflict`), nor an archived
 * one. The reason is shown on the disabled row.
 */
export function pickable(
  license: License,
  heldIds: ReadonlySet<string> = new Set(),
): { ok: true } | { ok: false; reason: string } {
  if (heldIds.has(license.id)) return { ok: false, reason: t('licences.pickable.alreadyHolds') };
  if (license.archived_at) return { ok: false, reason: t('licences.pickable.archived') };
  if (license.over_assigned) return { ok: false, reason: t('licences.pickable.overAssigned') };
  if (license.seats_available <= 0) return { ok: false, reason: t('licences.pickable.full') };
  return { ok: true };
}

// ------------------------------------------------------------------------------------- reads

/** The seats an asset or a person holds now, newest first (404 outside the caller's scope: throws). */
export async function listHolderSeats(
  api: TypedClient,
  holder: Pick<Holder, 'type' | 'id'>,
): Promise<LicenseSeat[]> {
  const query = { limit: 100 } as const;
  const { data } =
    holder.type === 'asset'
      ? await api.GET('/v1/assets/{id}/license-seats', {
          params: { path: { id: holder.id }, query },
        })
      : await api.GET('/v1/people/{id}/license-seats', {
          params: { path: { id: holder.id }, query },
        });
  return (data?.data ?? []).filter((s) => s.active !== false);
}

/**
 * The seats with their licence (expiry, seat counts) and its publisher. A licence or publisher that
 * cannot be read only leaves its part out. Throws when the seats themselves cannot be read.
 */
export async function heldLicences(
  api: TypedClient,
  holder: Pick<Holder, 'type' | 'id'>,
): Promise<HeldLicence[]> {
  const seats = await listHolderSeats(api, holder);
  const ids = [...new Set(seats.map((s) => s.license_id))];
  const licenses = new Map<string, License | null>(
    await Promise.all(ids.map(async (id) => [id, await getLicense(api, id)] as const)),
  );
  const publisherIds = [
    ...new Set(
      [...licenses.values()].map((l) => l?.manufacturer_id).filter((v): v is string => !!v),
    ),
  ];
  const publishers = new Map<string, string | null>(
    await Promise.all(publisherIds.map(async (id) => [id, await publisherName(api, id)] as const)),
  );
  return seats.map((seat) => {
    const license = licenses.get(seat.license_id) ?? null;
    return {
      seat,
      license,
      publisher: license?.manufacturer_id
        ? (publishers.get(license.manufacturer_id) ?? null)
        : null,
    };
  });
}

async function getLicense(api: TypedClient, id: string): Promise<License | null> {
  try {
    return (await api.GET('/v1/licenses/{id}', { params: { path: { id } } })).data ?? null;
  } catch {
    return null;
  }
}

async function publisherName(api: TypedClient, id: string): Promise<string | null> {
  try {
    return (
      (await api.GET('/v1/manufacturers/{id}', { params: { path: { id } } })).data?.name ?? null
    );
  } catch {
    return null;
  }
}

/** Licences matching `q` (product, order number, "licensed to"), by name; the server's seat counts. */
export async function searchLicenses(api: TypedClient, q: string): Promise<License[]> {
  const { data } = await api.GET('/v1/licenses', {
    params: {
      query: {
        limit: 25,
        sort: ['name'],
        ...(q.trim() ? { q: q.trim() } : {}),
      },
    },
  });
  return data?.data ?? [];
}

// ------------------------------------------------------------------------------------ writes

/** The queued action giving `holder` a seat of `license` (key made now, reused by every retry). */
export function assignDraft(
  license: Pick<License, 'id' | 'name'>,
  holder: Holder,
  key: string,
): DraftAction {
  return {
    kind: 'license-assign',
    assetId: queueId(holder),
    assetTag: holder.label,
    labelCode: holder.labelCode ?? null,
    ref: license.id,
    summary: t('licences.summary.assign', { licence: license.name, holder: holder.label }),
    body: holder.type === 'asset' ? { asset_id: holder.id } : { person_id: holder.id },
    key,
    ifMatch: null,
    photos: [],
  };
}

/** The queued action freeing a seat that `holder` holds. */
export function freeDraft(seat: LicenseSeat, holder: Holder, key: string): DraftAction {
  return {
    kind: 'license-free',
    assetId: queueId(holder),
    assetTag: holder.label,
    labelCode: holder.labelCode ?? null,
    ref: seat.license_id,
    ref2: seat.id,
    summary: t('licences.summary.free', { licence: seat.license_name, holder: holder.label }),
    body: {},
    key,
    ifMatch: null,
    photos: [],
  };
}

/**
 * The queue's "asset" of a licence action: the asset's own id (so it waits behind the asset's earlier
 * actions and shows on its card), `person:<id>` for a person.
 */
export function queueId(holder: Pick<Holder, 'type' | 'id'>): string {
  return holder.type === 'asset' ? holder.id : `person:${holder.id}`;
}

/**
 * Undo of a seat just given or freed (within 10 seconds, like the custody actions' Undo, ED-23): free
 * the new seat, or give the licence back to the holder. Sent at once with its own key, never queued
 * (as the custody Undo). Throws `ApiError` or `NetworkError`.
 */
export async function undoSeat(
  api: TypedClient,
  what: { kind: 'license-assign'; seat: LicenseSeat } | { kind: 'license-free'; seat: LicenseSeat },
  key: string,
): Promise<void> {
  type Poster = (
    path: string,
    init: {
      params: { path: Record<string, string>; header: Record<string, string> };
      body: unknown;
      signal?: AbortSignal;
    },
  ) => Promise<{ data?: unknown; response: Response }>;
  const post = api.POST as unknown as Poster;
  const header = { 'Idempotency-Key': key };
  await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    what.kind === 'license-assign'
      ? post('/v1/licenses/{id}/seats/{seat_id}/unassign', {
          params: { path: { id: what.seat.license_id, seat_id: what.seat.id }, header },
          // The note is written into the licence's history for everyone, so it stays in English.
          body: { note: 'Undone on the phone' }, // i18n-ignore: stored in the server's history, not shown on the phone
          signal,
        })
      : post('/v1/licenses/{id}/seats', {
          params: { path: { id: what.seat.license_id }, header },
          body: what.seat.asset_id
            ? { asset_id: what.seat.asset_id }
            : { person_id: what.seat.person_id },
          signal,
        }),
  );
}

// ---------------------------------------------------------------------------------- refusals

function detailOf(err: ApiError): string | undefined {
  const detail = (err.body as { detail?: unknown } | undefined)?.detail;
  return typeof detail === 'string' && detail ? detail : undefined;
}

/**
 * What the sheet, the card and the queue say about a seat that could not be given or freed. A seat
 * refused for want of a free one shows the API's own `detail` as it is.
 */
export function explainLicenseFailure(err: unknown): {
  title: string;
  body: string;
  conflict?: boolean;
} {
  if (err instanceof NetworkError) return { ...OFFLINE_TEXT };
  if (!(err instanceof ApiError)) {
    return { title: t('licences.failure.generic.title'), body: t('licences.failure.generic.body') };
  }
  if (err.code === 'no-free-seat') {
    return {
      title: t('licences.failure.noFreeSeat.title'),
      body: detailOf(err) ?? t('licences.failure.noFreeSeat.body'),
      conflict: true,
    };
  }
  if (err.status === 409 && err.code === 'conflict') {
    return {
      title: t('licences.failure.conflict.title'),
      body: detailOf(err) ?? t('licences.failure.conflict.body'),
      conflict: true,
    };
  }
  switch (err.status) {
    case 403:
      return {
        title: t('licences.failure.forbidden.title'),
        body: t('licences.failure.forbidden.body'),
      };
    case 404:
      return {
        title: t('licences.failure.notFound.title'),
        body: t('licences.failure.notFound.body'),
      };
    case 412:
      return {
        title: t('licences.failure.changed.title'),
        body: t('licences.failure.changed.body'),
        conflict: true,
      };
    case 422:
      return {
        title: t('licences.failure.unprocessable.title'),
        body: detailOf(err) ?? t('licences.failure.unprocessable.body'),
      };
    default: {
      const plain = explainFailure(err);
      return { title: plain.title, body: plain.body, conflict: plain.conflict };
    }
  }
}

/** Why an Undo of a seat did not work. */
export function undoSeatFailureText(err: unknown): string {
  if (err instanceof NetworkError) return t('licences.undo.offline');
  if (err instanceof ApiError) {
    const detail = detailOf(err);
    if (err.code === 'no-free-seat')
      return t('licences.undo.failedWith', {
        detail: detail ?? t('licences.undo.noFreeSeat'),
      });
    if (detail) return t('licences.undo.failedWith', { detail });
  }
  return t('licences.undo.failed');
}
