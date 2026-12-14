import { ApiError, type components } from '@assettracker/api-client';
import { NetworkError, TENANT_INACTIVE } from './auth-client';
import { organisationToday } from './time-zone';

/**
 * Check-out, check-in and transfer on the phone (M3-FLOW-01, wireframes MOB-04 / MOB-05; ED-47): the
 * rules of the web's custody dialog (`apps/web/src/components/custody/custody-dialog.tsx`) as plain
 * TypeScript. The same fields, defaults, validation and wording; the server stays the authority (it
 * answers `409`, `412`, `403`, `404` and `422` and the app explains them).
 */

export type CustodyKind = 'checkout' | 'checkin' | 'transfer';
export type TargetType = 'person' | 'location' | 'asset';

export type CheckoutRequest = components['schemas']['CheckoutRequest'];
export type CheckinRequest = components['schemas']['CheckinRequest'];
export type TransferRequest = components['schemas']['TransferRequest'];
export type CustodyBody = CheckoutRequest | CheckinRequest | TransferRequest;

/** The condition choices of a check-in: `CheckinRequest.condition` of the contract. */
export const CONDITIONS = [
  'good',
  'fair',
  'poor',
  'damaged',
] as const satisfies readonly NonNullable<CheckinRequest['condition']>[];
export type Condition = (typeof CONDITIONS)[number];

export const CONDITION_LABELS: Record<Condition, string> = {
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
  damaged: 'Damaged',
};

/** A poor or damaged return may need a repair: the phone logs repairs from 0.3.4 (M3-FLOW-05). */
export function mayNeedRepair(condition: Condition | ''): boolean {
  return condition === 'poor' || condition === 'damaged';
}

export const TITLES: Record<CustodyKind, string> = {
  checkout: 'Check out',
  checkin: 'Check in',
  transfer: 'Transfer',
};

/** How long the done screen offers Undo: the web's toast window (ED-23, `UNDO_SECONDS`). */
export const UNDO_SECONDS = 10;

/** The longest note and reason the contract accepts. */
export const NOTE_MAX = 2000;
export const REASON_MAX = 500;
/** At most this many photos per action (the contract allows 10; three keep a slow upload short). */
export const PHOTO_MAX = 3;

// ------------------------------------------------------------------------------------- dates

/** Local calendar date as `YYYY-MM-DD` (what the API uses). */
export function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The organisation's today (ED-84: its time zone; the device's day before the session loaded it). */
export function today(now: Date = new Date()): string {
  return organisationToday(now, 'device');
}

/** The date `days` after the organisation's today, or `months` calendar months after it. */
export function dateAfter(
  offset: { days?: number; months?: number },
  now: Date = new Date(),
): string {
  const [y, m, d] = today(now).split('-').map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  if (offset.months) date.setMonth(date.getMonth() + offset.months);
  if (offset.days) date.setDate(date.getDate() + offset.days);
  return isoDate(date);
}

/** A real calendar date in `YYYY-MM-DD` form. */
export function isValidDay(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

/**
 * The expected return a new check-out or transfer starts with: today + the organisation's
 * `default_expected_return_days` (Settings > Organisation, `GET /v1/settings/custody`), else none.
 * Only a pre-fill: the API never applies it, and the person can change or clear it.
 */
export function defaultReturn(days: number | null | undefined, now: Date = new Date()): string {
  return days && days > 0 ? dateAfter({ days }, now) : '';
}

/** The quick chips under the return date (the web's presets). */
export function returnPresets(now: Date = new Date()): Array<{ label: string; value: string }> {
  return [
    { label: 'Tomorrow', value: dateAfter({ days: 1 }, now) },
    { label: 'In a week', value: dateAfter({ days: 7 }, now) },
    { label: 'In a month', value: dateAfter({ months: 1 }, now) },
    { label: 'No date', value: '' },
  ];
}

// ------------------------------------------------------------------------------------- forms

export interface Target {
  type: TargetType;
  id: string;
  /** What the person picked, as shown ("A. Chen", "Room 204", "AT-00123"). */
  label: string;
}

export interface CheckoutForm {
  target: Target | null;
  expectedReturn: string;
  /** A `deployed` status other than the default; '' = the default. */
  statusId: string;
  note: string;
}

export interface CheckinForm {
  condition: Condition | '';
  /** '' = the default ready status. */
  statusId: string;
  /** '' = keep where it is. */
  locationId: string;
  note: string;
}

export interface TransferForm {
  target: Target | null;
  toLocationId: string;
  expectedReturn: string;
  reason: string;
  note: string;
}

export type FieldErrors = Record<string, string>;

function checkDate(value: string, errors: FieldErrors, now: Date) {
  if (!value) return;
  if (!isValidDay(value))
    errors.expected_return = 'Enter the date as YYYY-MM-DD, for example 2026-12-18.';
  else if (value < today(now)) errors.expected_return = 'The date cannot be in the past.';
}

function checkNote(value: string, errors: FieldErrors) {
  if (value.trim().length > NOTE_MAX) errors.note = `At most ${NOTE_MAX} characters.`;
}

export function validateCheckout(form: CheckoutForm, now: Date = new Date()): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.target) errors.target = 'Choose who or where it goes.';
  checkDate(form.expectedReturn, errors, now);
  checkNote(form.note, errors);
  return errors;
}

export function validateCheckin(form: CheckinForm): FieldErrors {
  const errors: FieldErrors = {};
  checkNote(form.note, errors);
  return errors;
}

export function validateTransfer(
  form: TransferForm,
  currentHolderId: string | null,
  now: Date = new Date(),
): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.target) errors.target = 'Choose who or where it goes.';
  else if (currentHolderId && form.target.id === currentHolderId) {
    errors.target = 'It is already there. Choose someone or somewhere else.';
  }
  checkDate(form.expectedReturn, errors, now);
  if (form.reason.trim().length > REASON_MAX) errors.reason = `At most ${REASON_MAX} characters.`;
  checkNote(form.note, errors);
  return errors;
}

/** Exactly one of `person_id`, `location_id`, `target_asset_id`. */
export function targetBody(
  target: Target,
): { person_id: string } | { location_id: string } | { target_asset_id: string } {
  return target.type === 'person'
    ? { person_id: target.id }
    : target.type === 'location'
      ? { location_id: target.id }
      : { target_asset_id: target.id };
}

export function checkoutBody(form: CheckoutForm): CheckoutRequest {
  return {
    ...targetBody(form.target!),
    ...(form.expectedReturn ? { expected_return: form.expectedReturn } : {}),
    ...(form.statusId ? { status_label_id: form.statusId } : {}),
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
  } as CheckoutRequest;
}

export function checkinBody(form: CheckinForm): CheckinRequest {
  return {
    ...(form.statusId ? { status_id: form.statusId } : {}),
    ...(form.locationId ? { checkin_location_id: form.locationId } : {}),
    ...(form.condition ? { condition: form.condition } : {}),
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
  };
}

export function transferBody(form: TransferForm): TransferRequest {
  return {
    ...targetBody(form.target!),
    ...(form.toLocationId ? { to_location_id: form.toLocationId } : {}),
    ...(form.expectedReturn ? { expected_return: form.expectedReturn } : {}),
    ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
  } as TransferRequest;
}

/** The sentence of the done screen and the queue ("Check out AT-00123 to A. Chen"). */
export function describeAction(kind: CustodyKind, tag: string, target?: string | null): string {
  switch (kind) {
    case 'checkout':
      return target ? `Check out ${tag} to ${target}` : `Check out ${tag}`;
    case 'checkin':
      return `Check in ${tag}`;
    case 'transfer':
      return target ? `Transfer ${tag} to ${target}` : `Transfer ${tag}`;
  }
}

/** The done screen's headline. */
export function doneTitle(kind: CustodyKind): string {
  return kind === 'checkout' ? 'Checked out' : kind === 'checkin' ? 'Checked in' : 'Transferred';
}

// ------------------------------------------------------------------------------------- errors

/** Was there no answer at all (offline, dropped connection, timeout)? Only these are queued. */
export function isNetworkFailure(err: unknown): boolean {
  return err instanceof NetworkError;
}

/**
 * A refusal that will clear by itself: the first request with the same key is still running on the
 * server (`409 idempotency-key-in-flight`), the server is overloaded (`429`, `502`-`504`). The queue
 * keeps such an action and tries again; any other answer is final.
 */
export function isTransientRefusal(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 409 && err.code === 'idempotency-key-in-flight') return true;
  // ED-58: the organisation is suspended; the action stays queued and goes out once it is active again.
  if (err.status === 403 && err.code === TENANT_INACTIVE) return true;
  return err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504;
}

export interface Explained {
  title: string;
  body: string;
  /** A conflict: the asset changed or is not where the form thought; reload it. */
  conflict: boolean;
  /** Field errors of a `422`, by member name (`person_id`, `expected_return`, ...). */
  fields: FieldErrors;
}

/** `errors[].pointer` (`/person_id`) of a `422`, by member name. */
export function fieldErrorsOf(err: unknown): FieldErrors {
  const out: FieldErrors = {};
  if (!(err instanceof ApiError)) return out;
  const list = (err.body as { errors?: Array<{ pointer?: string; message?: string }> })?.errors;
  for (const fe of list ?? []) {
    if (!fe.pointer) continue;
    out[fe.pointer.replace(/^\//, '')] = fe.message ?? 'Check this field.';
  }
  return out;
}

/** The pointers `/attachment_ids/<i>` of a `422`: the photos the server refused, by index. */
export function refusedPhotoIndexes(err: unknown): number[] {
  if (!(err instanceof ApiError) || err.status !== 422) return [];
  const list = (err.body as { errors?: Array<{ pointer?: string }> })?.errors ?? [];
  const out: number[] = [];
  for (const fe of list) {
    const m = /^\/attachment_ids\/(\d+)$/.exec(fe.pointer ?? '');
    if (m) out.push(Number(m[1]));
  }
  return out;
}

/** Only the photos were refused (every field error points at `/attachment_ids/<i>`). */
export function onlyPhotosRefused(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 422) return false;
  const list = (err.body as { errors?: Array<{ pointer?: string }> })?.errors ?? [];
  return list.length > 0 && list.every((fe) => /^\/attachment_ids\/\d+$/.test(fe.pointer ?? ''));
}

/**
 * What the sheet and the queue say about a failed action. `holder` is the name the freshly read asset
 * shows as its holder (after a conflict the sheet reloads the asset first).
 */
export function explainFailure(err: unknown, holder?: string | null): Explained {
  const plain = (title: string, body: string, conflict = false): Explained => ({
    title,
    body,
    conflict,
    fields: fieldErrorsOf(err),
  });
  if (err instanceof NetworkError) {
    return plain(
      'Could not reach the server',
      'Saved on this phone; it is sent when the connection is back. Nothing is applied twice.',
    );
  }
  if (!(err instanceof ApiError)) return plain('Something went wrong', 'Try again.');
  switch (err.code) {
    case 'asset-already-checked-out':
      return plain(
        'Already checked out',
        `This asset is already checked out${holder ? ` to ${holder}` : ''}. The card shows its current state; check it in first.`,
        true,
      );
    case 'asset-not-checked-out':
      return plain(
        'Not checked out',
        'This asset has already been returned. The card shows its current state.',
        true,
      );
    case 'asset-not-deployable':
      return plain(
        'Cannot be checked out',
        'The asset is not in a state that allows check-out (for example in repair, lost or pending). The card shows its current status.',
        true,
      );
    case 'idempotency-key-in-flight':
      return plain(
        'Still being processed',
        'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
      );
    case 'idempotency-key-reuse':
      return plain(
        'Could not send',
        'This request was changed after it was first sent. Start the action again.',
      );
    default:
      break;
  }
  switch (err.status) {
    case 412:
      return plain(
        'This asset was changed',
        `Someone changed this asset after you opened it${holder ? ` (it is now with ${holder})` : ''}. It has been reloaded; check the form and try again.`,
        true,
      );
    case 409:
      return plain(
        'Not possible now',
        detailOf(err) ?? 'The asset is not in a state that allows this.',
        true,
      );
    case 403:
      return plain(
        'Not allowed',
        'Your role does not allow this action. Ask an administrator if you need it.',
      );
    case 404:
      return plain(
        'Not found',
        'This asset (or who or where you chose) does not exist or is outside your locations.',
      );
    case 422:
      return plain('Check the form', detailOf(err) ?? 'Some fields need attention.');
    case 401:
      return plain('Signed out', 'Your sign-in ended. Sign in again.');
    case 429:
      return plain('Too many requests', 'Wait a moment, then try again.');
    default:
      return plain(
        'The server could not do this',
        `It answered ${err.status}. Try again; nothing is applied twice.${requestIdOf(err) ? ` Request ${requestIdOf(err)}.` : ''}`,
      );
  }
}

function detailOf(err: ApiError): string | undefined {
  const detail = (err.body as { detail?: unknown } | undefined)?.detail;
  return typeof detail === 'string' && detail ? detail : undefined;
}

function requestIdOf(err: ApiError): string | undefined {
  const id = (err.body as { request_id?: unknown } | undefined)?.request_id;
  return typeof id === 'string' ? id : undefined;
}

/** Why an Undo did not work (the web's `custodyUndo` sentences). */
export function undoFailureText(err: unknown, tag: string): string {
  if (err instanceof NetworkError)
    return `Could not reach the server, so ${tag} was not undone. Undo it in the web app if needed.`;
  if (err instanceof ApiError) {
    if (err.status === 412 || err.code === 'undo-asset-changed')
      return `${tag} changed in the meantime, so this cannot be undone.`;
    if (err.code === 'undo-expired') return `Too late to undo ${tag}.`;
    const detail = detailOf(err);
    if (detail) return `${tag} could not be undone: ${detail}`;
  }
  return `${tag} could not be undone.`;
}

/** The server's actions this flow handles, in the card's order. */
export function custodyActions(allowed: readonly string[]): CustodyKind[] {
  return (['checkin', 'checkout', 'transfer'] as const).filter((k) => allowed.includes(k));
}
