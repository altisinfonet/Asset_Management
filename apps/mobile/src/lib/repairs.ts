import type { components } from '@assettracker/api-client';
import { i18n, t } from '@/i18n';
import { parseAmount } from './amount';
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
 * An amount typed on the phone ("64", "64.5", "1,250.00" in en-IN; "1.250,00" in de-DE) as `Money`, read in
 * the person's regional format (./amount); `null` for an empty field and `'invalid'` for anything that is not a
 * non-negative amount with at most the currency's decimals.
 */
export function parseMoney(
  input: string,
  currency: string,
  locale: string = i18n().locale,
): Money | null | 'invalid' {
  const read = parseAmount(input, minorDigits(currency), locale);
  if (read.kind === 'empty') return null;
  if (read.kind === 'error') return 'invalid';
  return { amount_minor: read.minor, currency };
}

/** An example amount in the person's format ("1,234.50" in en-IN, "1.234,50" in de-DE, "1 234" for JPY in fr). */
export function amountExample(currency: string): string {
  const digits = minorDigits(currency);
  return i18n().formatNumber(digits > 0 ? 1234.5 : 1234, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** The placeholder of an amount field: zero with the currency's decimals in the person's format ("0.00", "0,00"). */
export function amountPlaceholder(currency: string): string {
  const digits = minorDigits(currency);
  return i18n().formatNumber(0, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Why a typed amount is refused, as the sentence under the field; undefined when it is fine (or empty). */
export function amountError(input: string, currency: string): string | undefined {
  const digits = minorDigits(currency);
  const read = parseAmount(input, digits, i18n().locale);
  if (read.kind !== 'error') return undefined;
  const example = amountExample(currency);
  if (read.reason === 'ambiguous') return t('repairs.validation.amountAmbiguous', { example });
  if (read.reason === 'decimals')
    return digits === 0
      ? t('repairs.validation.amountNoDecimals', { currency })
      : t('repairs.validation.amountDecimals', { count: digits, currency });
  return t('repairs.validation.amount', { example });
}

/** The editable text of an amount in the person's format ("64.00" in en-IN, "64,00" in de-DE; no grouping). */
export function moneyInputValue(money: Money | null | undefined): string {
  if (!money) return '';
  const digits = minorDigits(money.currency);
  return i18n().formatNumber(money.amount_minor / 10 ** digits, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  });
}

/**
 * "USD 64.00": the currency code and the amount in the person's digits and decimal mark, with the currency's
 * own decimals and no symbol (the same words on every phone, whatever the currency).
 */
export function formatMoney(money: Money | null | undefined): string {
  if (!money) return '';
  const digits = minorDigits(money.currency);
  return t('repairs.money', {
    currency: money.currency,
    amount: i18n().formatNumber(money.amount_minor / 10 ** digits, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    }),
  });
}

/** A calendar day as the instant the API stores (noon UTC, so it stays that day everywhere). */
export function dayToInstant(day: string): string {
  // ED-84: noon of that day in the organisation's zone (noon UTC before the session loaded it)
  return dayToOrganisationInstant(day);
}

export const isOpen = (r: Pick<Repair, 'status'>): boolean =>
  r.status === 'open' || r.status === 'in_progress';

// getters: read in the language of the moment, never frozen at import (0.8.0)
export const STATUS_LABELS: Record<NonNullable<Repair['status']>, string> = {
  get open() {
    return t('repairs.statusLabel.open');
  },
  get in_progress() {
    return t('repairs.statusLabel.in_progress');
  },
  get completed() {
    return t('repairs.statusLabel.completed');
  },
  get cancelled() {
    return t('repairs.statusLabel.cancelled');
  },
};

export const KIND_LABELS: Record<NonNullable<Repair['kind']>, string> = {
  get repair() {
    return t('repairs.kind.repair');
  },
  get maintenance() {
    return t('repairs.kind.maintenance');
  },
  get inspection() {
    return t('repairs.kind.inspection');
  },
  get upgrade() {
    return t('repairs.kind.upgrade');
  },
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

/** "At most 200 characters." (the number as typed, no thousands separator). */
function atMost(max: number): string {
  return t('repairs.validation.atMost', {
    max: i18n().formatNumber(max, { useGrouping: false }),
  });
}

function checkDay(value: string, errors: FieldErrors, key: string, now: Date, notBefore?: string) {
  if (!value) errors[key] = t('repairs.validation.chooseDate');
  else if (!isValidDay(value)) errors[key] = t('repairs.validation.dateFormat');
  else if (value > today(now)) errors[key] = t('repairs.validation.future');
  else if (notBefore && value < notBefore) errors[key] = t('repairs.validation.beforeReported');
}

export function validateLog(form: LogForm, currency: string, now: Date = new Date()): FieldErrors {
  const errors: FieldErrors = {};
  if (!form.what.trim()) errors.title = t('repairs.validation.describe');
  else if (form.what.trim().length > TITLE_MAX) errors.title = atMost(TITLE_MAX);
  if (form.details.trim().length > DETAILS_MAX) errors.description = atMost(DETAILS_MAX);
  const costError = amountError(form.cost, currency);
  if (costError) errors.cost = costError;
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
    errors.resolution_notes = atMost(RESOLUTION_MAX);
  const costError = amountError(form.cost, currency);
  if (costError) errors.cost = costError;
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
  if (!p) return failure('generic');
  if (p.code === 'idempotency-key-in-flight') return failure('inFlight');
  if (p.code === 'asset-already-checked-out') return { ...failure('checkedOut'), conflict: true };
  switch (p.status) {
    case 412:
      return { ...failure('changed'), conflict: true };
    case 409:
      return {
        title: t('repairs.failure.notPossible.title'),
        body: p.detail ?? t('repairs.failure.notPossible.body'),
        conflict: true,
      };
    case 403:
      return failure('forbidden');
    case 404:
      return failure('notFound');
    case 422:
      return {
        title: t('repairs.failure.invalid.title'),
        body: p.detail ?? t('repairs.failure.invalid.body'),
      };
    case 401:
      return failure('signedOut');
    default:
      return {
        title: t('repairs.failure.server.title'),
        body: t('repairs.failure.server.body', { status: p.status }),
      };
  }
}

/** The title and body of one refusal (keys written out in full so the check can see them). */
function failure(
  kind: 'generic' | 'inFlight' | 'checkedOut' | 'changed' | 'forbidden' | 'notFound' | 'signedOut',
): { title: string; body: string } {
  switch (kind) {
    case 'generic':
      return { title: t('repairs.failure.generic.title'), body: t('repairs.failure.generic.body') };
    case 'inFlight':
      return {
        title: t('repairs.failure.inFlight.title'),
        body: t('repairs.failure.inFlight.body'),
      };
    case 'checkedOut':
      return {
        title: t('repairs.failure.checkedOut.title'),
        body: t('repairs.failure.checkedOut.body'),
      };
    case 'changed':
      return { title: t('repairs.failure.changed.title'), body: t('repairs.failure.changed.body') };
    case 'forbidden':
      return {
        title: t('repairs.failure.forbidden.title'),
        body: t('repairs.failure.forbidden.body'),
      };
    case 'notFound':
      return {
        title: t('repairs.failure.notFound.title'),
        body: t('repairs.failure.notFound.body'),
      };
    case 'signedOut':
      return {
        title: t('repairs.failure.signedOut.title'),
        body: t('repairs.failure.signedOut.body'),
      };
  }
}

/** `errors[].pointer` of a `422` by member name (`/title` -> `title`). */
export function repairFieldErrors(err: unknown): FieldErrors {
  const out: FieldErrors = {};
  for (const e of problemOf(err)?.errors ?? []) {
    if (e.pointer)
      out[e.pointer.replace(/^\//, '').split('/')[0]!] = e.message ?? t('repairs.validation.field');
  }
  return out;
}
