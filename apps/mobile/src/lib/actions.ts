import { ApiError, type TypedClient } from '@assettracker/api-client';
import type { CustodyBody, CustodyKind } from './custody';
import { explainFailure } from './custody';
import { type CustodyDone, REQUEST_TIMEOUT_MS, sendCustody, withTimeout } from './custody-api';
import { explainLoanFailure } from './loans';
import { explainRepairFailure } from './repairs';
import { explainLicenseFailure } from './licenses';
import { explainCreateFailure } from './quick-create';
import { explainStocktakeFailure } from './stocktake';

/**
 * Every write the phone makes goes through the one retry queue (`outbox.ts`, ED-47; 0.3.4 ED-49): the
 * custody actions of 0.3.3 and, since 0.3.4, a loan (`quick-checkout` of one scanned device), a loan of
 * the next available device, a return by scan, a repair logged or closed, and a quick-created asset.
 * Since 0.3.5 the stocktake's writes too: start, each scan, a Found / Missing mark, a Flag for review
 * (and its clearing, ED-54), complete and cancel (M3-STK-02). Since 0.5.1 a licence seat given to an
 * asset or a person, or freed (`license-assign`, `license-free`). Each one is a single request with its own `Idempotency-Key` (made when the action was
 * taken, reused by every retry), so the server applies it exactly once. This file turns a queued entry
 * into its request.
 */

export type ActionKind =
  | CustodyKind
  /** `POST /v1/loaner-pools/{ref}/quick-checkout` with one scanned code. */
  | 'loan'
  /** `POST /v1/loaner-pools/{ref}/checkout` without a device: the pool picks the next available one. */
  | 'loan-next'
  /** `POST /v1/loans/return` with one scanned code. */
  | 'return'
  /** `POST /v1/repairs`. */
  | 'repair'
  /** `POST /v1/repairs/{ref}/complete` with `If-Match`. */
  | 'repair-close'
  /** `POST /v1/assets`. */
  | 'create'
  /** `POST /v1/stocktakes`. */
  | 'stocktake-start'
  /** `POST /v1/stocktakes/{ref}/scans` (the key is required). */
  | 'stocktake-scan'
  /** `POST /v1/stocktakes/{ref}/items/{ref2}/mark`. */
  | 'stocktake-mark'
  /** `POST /v1/stocktakes/{ref}/items/{ref2}/flag` (Flag for review, or its clearing; ED-54). */
  | 'stocktake-flag'
  /** `POST /v1/stocktakes/{ref}/complete` (the key is required). */
  | 'stocktake-complete'
  /** `POST /v1/stocktakes/{ref}/cancel`. */
  | 'stocktake-cancel'
  /** `POST /v1/licenses/{ref}/seats`: a seat for an asset or a person (0.5.1). */
  | 'license-assign'
  /** `POST /v1/licenses/{ref}/seats/{ref2}/unassign`: Free seat (0.5.1). */
  | 'license-free';

/** The JSON body of a queued request (custody bodies, loan, repair and asset bodies alike). */
export type ActionBody = Record<string, unknown>;

/** What a non-custody action answered: the parsed body, the ETag, whether it was a replay. */
export interface OtherDone {
  other: true;
  data: unknown;
  etag: string | undefined;
  replayed: boolean;
}

export type ActionDone = CustodyDone | OtherDone;

export function isCustodyKind(kind: ActionKind): kind is CustodyKind {
  return kind === 'checkout' || kind === 'checkin' || kind === 'transfer';
}

export function isOtherDone(done: ActionDone): done is OtherDone {
  return (done as OtherDone).other === true;
}

/** What the queue needs of an entry to send it. */
export interface Sendable {
  kind: ActionKind;
  assetId: string;
  ref?: string | null;
  /** The second id of the path (the stocktake item of a mark). */
  ref2?: string | null;
  body: ActionBody;
  key: string;
  ifMatch: string | null;
}

type LoosePoster = (
  path: string,
  init: {
    params: { path?: Record<string, string>; header: Record<string, string> };
    body: unknown;
    signal?: AbortSignal;
  },
) => Promise<{ data?: unknown; response: Response }>;

const OTHER_PATHS: Record<Exclude<ActionKind, CustodyKind>, string> = {
  loan: '/v1/loaner-pools/{id}/quick-checkout',
  'loan-next': '/v1/loaner-pools/{id}/checkout',
  return: '/v1/loans/return',
  repair: '/v1/repairs',
  'repair-close': '/v1/repairs/{id}/complete',
  create: '/v1/assets',
  'stocktake-start': '/v1/stocktakes',
  'stocktake-scan': '/v1/stocktakes/{id}/scans',
  'stocktake-mark': '/v1/stocktakes/{id}/items/{item_id}/mark',
  'stocktake-flag': '/v1/stocktakes/{id}/items/{item_id}/flag',
  'stocktake-complete': '/v1/stocktakes/{id}/complete',
  'stocktake-cancel': '/v1/stocktakes/{id}/cancel',
  'license-assign': '/v1/licenses/{id}/seats',
  'license-free': '/v1/licenses/{id}/seats/{seat_id}/unassign',
};

/** The name of the path's second id (`ref2`): the stocktake item, or the licence seat. */
const SECOND_ID: Partial<Record<ActionKind, string>> = { 'license-free': 'seat_id' };

/** One item of a bulk answer (`quick-checkout`, `loans/return`). */
export interface BulkItem {
  index: number;
  status: number;
  code?: string;
  data?: { asset: CustodyDone['asset']; assignment: CustodyDone['assignment'] };
  error?: { code?: string; detail?: string; errors?: Array<{ pointer?: string; code?: string }> };
}

/**
 * The device's own refusal inside a bulk answer, as the refusal of the whole action: the phone sends one
 * code per request, so "this device could not be lent" IS the answer. Thrown as an `ApiError` with the
 * item's status and problem body, so the queue treats it like any other refusal (never retried).
 */
export function itemRefusal(item: BulkItem | undefined): ApiError | null {
  if (!item) return new ApiError('The server sent no result for the device.', 500, {});
  if (item.status >= 200 && item.status < 300) return null;
  return new ApiError(item.error?.detail ?? 'Refused.', item.status, item.error ?? {});
}

/**
 * Sends one queued action. Throws `ApiError` for a refusal (including a refused device of a bulk
 * answer) and `NetworkError` when nothing came back (no connection, a dropped connection, a timeout).
 */
export async function sendAction(
  api: TypedClient,
  entry: Sendable,
  options: { timeoutMs?: number } = {},
): Promise<ActionDone> {
  if (isCustodyKind(entry.kind)) {
    return sendCustody(api, entry.kind, entry.assetId, entry.body as CustodyBody, {
      key: entry.key,
      ...(entry.ifMatch ? { ifMatch: entry.ifMatch } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    });
  }
  const header: Record<string, string> = { 'Idempotency-Key': entry.key };
  if (entry.ifMatch) header['If-Match'] = entry.ifMatch;
  const post = api.POST as unknown as LoosePoster;
  const path = OTHER_PATHS[entry.kind];
  const { data, response } = await withTimeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS, (signal) =>
    post(path, {
      params: {
        ...(entry.ref
          ? {
              path: {
                id: entry.ref,
                ...(entry.ref2 ? { [SECOND_ID[entry.kind] ?? 'item_id']: entry.ref2 } : {}),
              },
            }
          : {}),
        header,
      },
      body: entry.body,
      signal,
    }),
  );
  if (entry.kind === 'loan' || entry.kind === 'return') {
    const refusal = itemRefusal((data as { results?: BulkItem[] } | undefined)?.results?.[0]);
    if (refusal) throw refusal;
  }
  return {
    other: true,
    data,
    etag: response.headers.get('etag') ?? undefined,
    replayed: response.headers.get('idempotent-replayed') === 'true',
  };
}

/** The words of the queue (and the screens) for a failed action, by what the action was. */
export function explainAction(
  kind: ActionKind,
  err: unknown,
): { title: string; body: string; conflict?: boolean } {
  switch (kind) {
    case 'loan':
    case 'loan-next':
    case 'return':
      return explainLoanFailure(kind, err);
    case 'repair':
    case 'repair-close':
      return explainRepairFailure(err);
    case 'create':
      return explainCreateFailure(err);
    case 'stocktake-start':
    case 'stocktake-scan':
    case 'stocktake-mark':
    case 'stocktake-flag':
    case 'stocktake-complete':
    case 'stocktake-cancel':
      return explainStocktakeFailure(err);
    case 'license-assign':
    case 'license-free':
      return explainLicenseFailure(err);
    default:
      return explainFailure(err);
  }
}
