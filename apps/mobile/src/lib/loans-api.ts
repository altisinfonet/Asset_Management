import type { TypedClient } from '@axemtra/api-client';
import { t } from '@/i18n';
import type { BulkItem } from './actions';
import { isLabelCode, knownTag, scannedLabel } from './label-names';
import type { DraftAction } from './outbox';
import { type Loan, type LoanerPool, type Person, pickBorrower } from './loans';

/**
 * The loaner calls of the phone (M3-FLOW-04; ED-49), over the existing endpoints only: the pools with
 * their live counts (`GET /v1/loaner-pools`), the open loans of a pool (`GET /v1/loans`), a borrower by
 * a scanned badge or typed text (`GET /v1/people?q=`, as the desk), and the drafts the retry queue sends
 * (`quick-checkout` with one code, `checkout` of the next available device, `loans/return` with one
 * code). Every call carries the phone's bearer token: `loaner:read` / `loaner:checkout`, the location
 * scope and RLS apply as on the web.
 */

/** The active pools this user can see, by name, with their counts (the first 200: the API's page size). */
export async function listPools(api: TypedClient): Promise<LoanerPool[]> {
  const { data } = await api.GET('/v1/loaner-pools', {
    params: { query: { limit: 200, sort: ['name'], is_active: true } as never },
  });
  return data?.data ?? [];
}

export async function getPool(api: TypedClient, id: string): Promise<LoanerPool | null> {
  try {
    const { data } = await api.GET('/v1/loaner-pools/{id}', { params: { path: { id } } });
    return data ?? null;
  } catch {
    return null;
  }
}

/** The pool's devices that are out, the latest due first in line: overdue, due today, on loan. */
export async function listOpenLoans(api: TypedClient, poolId: string): Promise<Loan[]> {
  const { data } = await api.GET('/v1/loans', {
    params: {
      query: {
        loaner_pool_id: poolId,
        state: ['overdue', 'due_today', 'on_loan'],
        sort: ['expected_return'],
        limit: 100,
      } as never,
    },
  });
  return data?.data ?? [];
}

/**
 * The borrower a scanned badge or typed text means (the desk's lookup): active people matching it
 * (name, email, badge number); one match, or the one exact match, is chosen; otherwise the candidates.
 */
export async function findBorrower(
  api: TypedClient,
  text: string,
): Promise<{ person: Person | null; candidates: Person[] }> {
  const { data } = await api.GET('/v1/people', {
    params: { query: { q: text.trim(), limit: 6, status: ['active'] } as never },
  });
  const candidates = data?.data ?? [];
  return { person: pickBorrower(candidates, text), candidates };
}

// ---- the queue's drafts -------------------------------------------------------------------------------

export interface DeviceRef {
  /** The asset id when the scan was looked up, else null (sent by the code; queued offline). */
  id: string | null;
  /** The asset tag; empty for a label code whose tag the phone does not know yet. */
  tag: string;
  labelCode: string | null;
}

/**
 * A device scanned without an answer (offline): a typed tag or a barcode stays as is; a label code
 * becomes its tag when an earlier answer told it, otherwise no tag (B.51).
 */
export function scannedDevice(code: string): DeviceRef {
  if (!isLabelCode(code)) return { id: null, tag: code, labelCode: null };
  return { id: null, tag: knownTag(code) ?? '', labelCode: code };
}

/** The device in a sentence: its tag, or "the scanned label" while the tag is not known. */
export function deviceName(device: DeviceRef): string {
  return device.tag || scannedLabel();
}

/** The device as the object of a queued action: "AT-00311", or "the device of the scanned label". */
function deviceObject(device: DeviceRef): string {
  return device.tag || t('loans.summary.deviceOfLabel', { label: scannedLabel() });
}

/** One scanned device lent to the borrower (`quick-checkout`, one code, the key made at the scan). */
export function loanDraft(args: {
  poolId: string;
  personId: string;
  personName: string;
  code: string;
  device: DeviceRef;
  due: string;
  key: string;
}): DraftAction {
  return {
    kind: 'loan',
    ref: args.poolId,
    assetId: args.device.id ?? `code:${args.code}`,
    assetTag: args.device.tag,
    labelCode: args.device.labelCode,
    summary: t('loans.summary.lend', { device: deviceObject(args.device), name: args.personName }),
    body: {
      person_id: args.personId,
      codes: [args.code],
      expected_return: args.due,
      // ED-109: the server asks as the organisation's setting says for the device's category
      acceptance_from_setting: true,
    },
    key: args.key,
    ifMatch: null,
    photos: [],
  };
}

/** The next available device of the pool lent to the borrower (`checkout` without `asset_id`). */
export function nextDraft(args: {
  poolId: string;
  poolName: string;
  personId: string;
  personName: string;
  due: string;
  key: string;
}): DraftAction {
  return {
    kind: 'loan-next',
    ref: args.poolId,
    assetId: `pool:${args.poolId}`,
    assetTag: args.poolName,
    labelCode: null,
    summary: t('loans.summary.lendNext', { pool: args.poolName, name: args.personName }),
    body: {
      person_id: args.personId,
      expected_return: args.due,
      acceptance_from_setting: true,
    },
    key: args.key,
    ifMatch: null,
    photos: [],
  };
}

/** One scanned device returned (`loans/return`, one code; the pool's home location as on the web). */
export function returnDraft(args: { code: string; device: DeviceRef; key: string }): DraftAction {
  return {
    kind: 'return',
    assetId: args.device.id ?? `code:${args.code}`,
    assetTag: args.device.tag,
    labelCode: args.device.labelCode,
    summary: t('loans.summary.return', { device: deviceObject(args.device) }),
    body: { codes: [args.code] },
    key: args.key,
    ifMatch: null,
    photos: [],
  };
}

/** The device of a successful loan or return answer (the first and only item). */
export function itemOf(data: unknown): BulkItem['data'] | null {
  return (data as { results?: BulkItem[] } | undefined)?.results?.[0]?.data ?? null;
}
