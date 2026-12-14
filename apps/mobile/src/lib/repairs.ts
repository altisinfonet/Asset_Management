import type { components } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import { isValidDay, today } from './custody';
import { OFFLINE_TEXT, problemOf } from './problem';
import { dayToOrganisationInstant } from './time-zone';

/**
 * The repair log on the phone (M3-FLOW-05, wireframe MOB-08; ED-49): the web's **Log a repair** and
 * **Close repair** dialogs (`apps/web/src/components/repairs/repair-dialogs.tsx`, the `repairForm` and
 * `repairClose` messages) as plain TypeScript: the same fields, rules and words. Money is integer minor
 * units in the organisation's currency (`Me.tenant.base_currency`), parsed without floating point.
 */

export type Repair = components['schemas']['Repair'];
export type Money = components['schemas']['Money'];

export const TITLE_MAX = 200;
export const DETAILS_MAX = 10_000;
export const RESOLUTION_MAX = 4000;

/** Decimal places of a currency (2 for USD, EUR and INR; 0 for JPY). */
export function minorDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/**
 * An amount typed on the phone ("64", "64.5", "1,250.00") as `Money`; `null` for an empty field and
 * `'invalid'` for anything that is not a non-negative amount with at most the currency's decimals.
 */
export function parseMoney(input: string, currency: string): Money | null | 'invalid' {
  const text = input.trim().replace(/[\s,]/g, '');
  if (!text) return null;
  const digits = minorDigits(currency);
  const match = /^(\d{1,12})(?:\.(\d*))?$/.exec(text);
  if (!match) return 'invalid';
  const fraction = match[2] ?? '';
  if (fraction.length > digits) return 'invalid';
  const amount = Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  if (!Number.isSafeInteger(amount)) return 'invalid';
  return { amount_minor: amount, currency };
}

/** The editable text of an amount ("64.00"). */
export function moneyInputValue(money: Money | null | undefined): string {
  if (!money) return '';
  const digits = minorDigits(money.currency);
  return (money.amount_minor / 10 ** digits).toFixed(digits);
}

/** "USD 64.00" (no locale-specific symbol: the same text on every phone). */
export function formatMoney(money: Money | null | undefined): string {
  return money ? `${money.currency} ${moneyInputValue(money)}` : '';
}

/** A calendar day as the instant the API stores (noon UTC, so it stays that day everywhere). */
export function dayToInstant(day: string): string {
  // ED-84: noon of that day in the organisation's zone (noon UTC before the session loaded it)
  return dayToOrganisationInstant(day);
}

export const isOpen = (r: Pick<Repair, 'status'>): boolean =>
  r.status === 'open' || r.status === 'in_progress';

export const STATUS_LABELS: Record<NonNullable<Repair['status']>, string> = {
  open: 'Open',
  in_progress: 'In progress',
  completed: 'Done',
  cancelled: 'Cancelled',
};

export const KIND_LABELS: Record<NonNullable<Repair['kind']>, string> = {
  repair: 'Repair',
  maintenance: 'Maintenance',
  inspection: 'Inspection',
  upgrade: 'Upgrade',
};

export type FieldErrors = Record<string, string>;

export interface LogForm {
  /** `YYYY-MM-DD`, today by default, never in the future. */
  date: string;
  /** "What happened": the repair's title (required). */
  what: string;
  details: string;
  cost: string;
  /** The in-repair status the asset takes ('' = keep its status). */
  statusId: string;
}

export interface CloseForm {
  date: string;
  resolution: string;
  cost: string;
  /** The status the asset goes back to ('' = the one it had before). */
  statusId: string;
}

function checkDay(value: string, errors: FieldErrors, key: string, now: Date, notBefore?: string) {
  if (!value) errors[key] = 'Choose a date.';
  else if (!isValidDay(value))
    errors[key] = 'Enter the date as YYYY-MM-DD, for example 2026-12-02.';
  else if (value > today(now)) errors[key] = 'The date cannot be in the future.';
  else if (notBefore && value < notBefore)
    errors[key] = 'The date cannot be before the repair was reported.';
}

export function validateLog(form: LogForm, currency: string, now: Date = new Date()): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.what.trim()) errors.title = 'Describe what needs doing.';
  else if (form.what.trim().length > TITLE_MAX) errors.title = `At most ${TITLE_MAX} characters.`;
  if (form.details.trim().length > DETAILS_MAX)
    errors.description = `At most ${DETAILS_MAX} characters.`;
  if (parseMoney(form.cost, currency) === 'invalid') errors.cost = 'Enter an amount such as 64.00.';
  checkDay(form.date, errors, 'reported_at', now);
  return errors;
}

export function validateClose(
  form: CloseForm,
  currency: string,
  reportedAt: string | null | undefined,
  now: Date = new Date(),
): FieldErrors {
  const errors: FieldErrors = {};
  if (form.resolution.trim().length > RESOLUTION_MAX)
    errors.resolution_notes = `At most ${RESOLUTION_MAX} characters.`;
  if (parseMoney(form.cost, currency) === 'invalid') errors.cost = 'Enter an amount such as 64.00.';
  checkDay(
    form.date,
    errors,
    'completed_at',
    now,
    reportedAt ? reportedAt.slice(0, 10) : undefined,
  );
  return errors;
}

/** `POST /v1/repairs` (the web's body: kind repair, the title, the day, the cost, the in-repair status). */
export function logBody(assetId: string, form: LogForm, currency: string): Record<string, unknown> {
  const money = parseMoney(form.cost, currency);
  return {
    asset_id: assetId,
    kind: 'repair',
    title: form.what.trim(),
    reported_at: dayToInstant(form.date),
    ...(form.details.trim() ? { description: form.details.trim() } : {}),
    ...(money && money !== 'invalid' ? { cost: money } : {}),
    ...(form.statusId ? { set_status_id: form.statusId } : {}),
  };
}

/** `POST /v1/repairs/{id}/complete`. */
export function closeBody(form: CloseForm, currency: string): Record<string, unknown> {
  const money = parseMoney(form.cost, currency);
  return {
    completed_at: dayToInstant(form.date),
    ...(form.resolution.trim() ? { resolution_notes: form.resolution.trim() } : {}),
    ...(money && money !== 'invalid' ? { cost: money } : {}),
    ...(form.statusId ? { restore_status_id: form.statusId } : {}),
  };
}

/** The sheet's and the queue's words for a refused repair. */
export function explainRepairFailure(err: unknown): {
  title: string;
  body: string;
  conflict?: boolean;
} {
  if (err instanceof NetworkError) return OFFLINE_TEXT;
  const p = problemOf(err);
  if (!p) return { title: 'Something went wrong', body: 'Try again.' };
  if (p.code === 'idempotency-key-in-flight')
    return {
      title: 'Still being processed',
      body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
    };
  if (p.code === 'asset-already-checked-out')
    return {
      title: 'Checked out',
      body: 'The asset is checked out. Check it in first; the check-in offers Log a repair.',
      conflict: true,
    };
  switch (p.status) {
    case 412:
      return {
        title: 'This repair was changed',
        body: 'Someone changed the repair after you opened it. It has been reloaded; check and try again.',
        conflict: true,
      };
    case 409:
      return {
        title: 'Not possible now',
        body: p.detail ?? 'The repair or the asset changed.',
        conflict: true,
      };
    case 403:
      return {
        title: 'Not allowed',
        body: 'Your role does not allow repairs. Ask an administrator if you need it.',
      };
    case 404:
      return {
        title: 'Not found',
        body: 'This asset or repair does not exist or is outside your locations.',
      };
    case 422:
      return { title: 'Check the form', body: p.detail ?? 'Some fields need attention.' };
    case 401:
      return { title: 'Signed out', body: 'Your sign-in ended. Sign in again.' };
    default:
      return {
        title: 'The server could not do this',
        body: `It answered ${p.status}. Try again; nothing is applied twice.`,
      };
  }
}

/** `errors[].pointer` of a `422` by member name (`/title` -> `title`). */
export function repairFieldErrors(err: unknown): FieldErrors {
  const out: FieldErrors = {};
  for (const e of problemOf(err)?.errors ?? []) {
    if (e.pointer)
      out[e.pointer.replace(/^\//, '').split('/')[0]!] = e.message ?? 'Check this field.';
  }
  return out;
}
