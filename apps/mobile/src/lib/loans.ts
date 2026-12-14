import type { components } from '@assettracker/api-client';
import { NetworkError } from './auth-client';
import { dateAfter, isValidDay, today } from './custody';
import { SCANNED_LABEL, sentenceStart } from './label-names';
import { OFFLINE_TEXT, problemOf, type Problem } from './problem';
import { organisationToday } from './time-zone';

/**
 * Loaner quick flows on the phone (M3-FLOW-04, wireframe MOB-07; ED-49): the rules and the words of the
 * web's loaner desk (`apps/web/src/app/(app)/loaners/desk/desk-screen.tsx`, `lib/loaners/helpers.ts`,
 * the `loanerDesk` messages) as plain TypeScript. The server stays the authority: it checks the pool,
 * the borrower (active, eligible kind, within their scope), the per-person limit, the due date (ED-24)
 * and each device (a member of the pool, free, of a lendable status); the phone explains its answers.
 */

export type LoanerPool = components['schemas']['LoanerPool'];
export type Loan = components['schemas']['Loan'];
export type Person = components['schemas']['Person'];

/** Used until the pool has loaded (the contract's default of `default_loan_days`). */
export const FALLBACK_LOAN_DAYS = 7;

type PoolDays = Pick<
  LoanerPool,
  'effective_default_loan_days' | 'default_loan_days' | 'max_loan_days'
>;

/** The loan length the pool gives (ED-24): its effective default, cut to its longest loan. */
export function effectiveLoanDays(pool: PoolDays | null | undefined): number {
  const days = pool?.effective_default_loan_days ?? pool?.default_loan_days ?? FALLBACK_LOAN_DAYS;
  const max = pool?.max_loan_days ?? null;
  return max ? Math.min(days, max) : days;
}

/** The due date the quick check-out offers: today + the pool's loan length. */
export function defaultDueDate(pool: PoolDays | null | undefined, now: Date = new Date()): string {
  return dateAfter({ days: effectiveLoanDays(pool) }, now);
}

/** The latest due date the pool allows for a loan made now, or null without a limit. */
export function latestDueDate(
  pool: Pick<LoanerPool, 'max_loan_days'> | null | undefined,
  now: Date = new Date(),
): string | null {
  const max = pool?.max_loan_days ?? null;
  return max ? dateAfter({ days: max }, now) : null;
}

/** The chips under the due date (the desk's presets). */
export function duePresets(
  pool: PoolDays | null | undefined,
  now: Date = new Date(),
): Array<{ label: string; value: string }> {
  const latest = latestDueDate(pool, now);
  const chips = [
    { label: 'Tomorrow', value: dateAfter({ days: 1 }, now) },
    { label: 'In a week', value: dateAfter({ days: 7 }, now) },
    { label: 'Pool default', value: defaultDueDate(pool, now) },
  ];
  return chips.filter((c) => !latest || c.value <= latest);
}

/** The desk's checks of a due date ('' when it is fine). */
export function dueDateProblem(
  value: string,
  pool: Pick<LoanerPool, 'max_loan_days'> | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return 'Choose a due date.';
  if (!isValidDay(value)) return 'Enter the date as YYYY-MM-DD, for example 2026-12-18.';
  if (value < today(now)) return 'The due date cannot be in the past.';
  const latest = latestDueDate(pool, now);
  if (latest && value > latest) return `The pool allows loans until ${latest} at most.`;
  return '';
}

/**
 * The organisation's today: the day the server compares due dates with (ED-84: its time zone; UTC before the session
 * loaded it, as before 0.6.9).
 */
export function todayUtc(now: Date = new Date()): string {
  return organisationToday(now, 'utc');
}

/** Whole days from `from` to `to` (both `YYYY-MM-DD`), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** How many days late a device came back (0 when on time or without a date). */
export function lateDays(
  expectedReturn: string | null | undefined,
  now: Date = new Date(),
): number {
  return expectedReturn ? Math.max(0, daysBetween(expectedReturn, todayUtc(now))) : 0;
}

/** "3 days late", "1 day late". */
export function daysText(count: number, word: 'late' | 'left'): string {
  return `${count} ${count === 1 ? 'day' : 'days'} ${word}`;
}

/** The badge and the line of a loan in the pool's list. */
export function loanBadge(
  loan: Pick<Loan, 'state' | 'days_overdue' | 'expected_return'>,
  now: Date = new Date(),
): {
  label: string;
  tone: 'danger' | 'warning' | 'primary';
  line: string;
} {
  if (loan.state === 'overdue') {
    return { label: 'Overdue', tone: 'danger', line: daysText(loan.days_overdue, 'late') };
  }
  if (loan.state === 'due_today') return { label: 'Due today', tone: 'warning', line: 'Due today' };
  const left = daysBetween(todayUtc(now), loan.expected_return);
  return {
    label: 'On loan',
    tone: 'primary',
    line: left > 0 ? `due in ${left} ${left === 1 ? 'day' : 'days'}` : 'On loan',
  };
}

// ---- a scanned device -------------------------------------------------------------------------------

/**
 * The status that keeps a scanned device from being lent, or null when it can go (the desk's rule):
 * only a `deployable` status can be lent (In repair, Broken, Lost or Retired cannot). A device that is
 * out (`deployed`) is left to the server, which answers "already out".
 */
export function notLendableStatus(asset: {
  status?: { name?: string | null; state_type?: string | null } | null;
}): string | null {
  const status = asset.status;
  if (!status?.state_type || status.state_type === 'deployable' || status.state_type === 'deployed')
    return null;
  return status.name?.trim() || status.state_type;
}

/** A person's search result narrowed to the one a scanned badge or typed text means, if exactly one. */
export function pickBorrower<
  T extends { display_name: string; email?: string | null; employee_ref?: string | null },
>(candidates: readonly T[], code: string): T | null {
  const wanted = code.trim().toLowerCase();
  if (!wanted) return null;
  if (candidates.length === 1) return candidates[0]!;
  const exact = candidates.filter(
    (person) =>
      person.employee_ref?.toLowerCase() === wanted ||
      person.email?.toLowerCase() === wanted ||
      person.display_name.toLowerCase() === wanted,
  );
  return exact.length === 1 ? exact[0]! : null;
}

export type ItemFailure =
  | 'not_found'
  | 'ambiguous'
  | 'not_in_pool'
  | 'already_out'
  | 'not_deployable'
  | 'limit'
  | 'not_checked_out'
  | 'other';

/** Which named failure a device's own refusal is (the desk's `itemFailure`). */
export function itemFailure(p: Pick<Problem, 'status' | 'code' | 'errors'>): ItemFailure {
  if (p.status === 404) return 'not_found';
  if (p.errors.some((e) => e.code === 'not-in-pool')) return 'not_in_pool';
  switch (p.code) {
    case 'asset-already-checked-out':
      return 'already_out';
    case 'asset-not-deployable':
      return 'not_deployable';
    case 'loan-limit-reached':
      return 'limit';
    case 'asset-not-checked-out':
      return 'not_checked_out';
    case 'conflict':
      return 'ambiguous';
    default:
      return 'other';
  }
}

export type RequestFailure =
  | 'pool_inactive'
  | 'not_eligible'
  | 'borrower_not_found'
  | 'borrower_inactive'
  | 'no_device'
  | 'limit'
  | 'past'
  | 'too_late'
  | 'other';

/** Which named failure stopped the whole request (the pool, the borrower, the date). */
export function requestFailure(p: Problem): RequestFailure {
  if (p.code === 'loaner-pool-inactive') return 'pool_inactive';
  if (p.code === 'no-loaner-available') return 'no_device';
  if (p.code === 'loan-limit-reached') return 'limit';
  const field = p.errors.find((f) => f.pointer === '/borrower' || f.pointer === '/person_id');
  if (field?.code === 'not-eligible') return 'not_eligible';
  if (field?.code === 'inactive') return 'borrower_inactive';
  if (field) return 'borrower_not_found';
  const date = p.errors.find((f) => f.pointer === '/expected_return');
  if (date?.code === 'in-the-past') return 'past';
  if (date?.code === 'exceeds-max-loan') return 'too_late';
  return 'other';
}

/**
 * The sentence for a refused device or request, as the desk words it. `code` is what was scanned (or
 * the device's tag), `name` the borrower.
 */
export function loanRefusalText(
  kind: 'loan' | 'loan-next' | 'return',
  err: unknown,
  code: string,
  name = 'The borrower',
  statusName?: string | null,
): string {
  if (err instanceof NetworkError) return OFFLINE_TEXT.body;
  const p = problemOf(err);
  if (!p) return `${code}: that did not work.`;
  if (p.status === 403)
    return 'Your role does not allow loans. Ask an administrator if you need it.';
  if (p.status === 429 && p.code !== 'loan-limit-reached')
    return 'Too many lookups found nothing. Wait a few minutes, then try again.';
  // The whole request (the pool, the borrower, the date) first: those are not about the device.
  switch (requestFailure(p)) {
    case 'pool_inactive':
      return 'This pool is switched off and lends nothing.';
    case 'not_eligible':
      return `${name} is not one of the people this pool lends to.`;
    case 'borrower_inactive':
      return `${name} is inactive and cannot borrow.`;
    case 'borrower_not_found':
      return 'Nobody matches that borrower (or the person is outside your locations).';
    case 'no_device':
      return 'No device of this pool is free.';
    case 'past':
      return 'The due date cannot be in the past.';
    case 'too_late':
      return p.errors.find((e) => e.pointer === '/expected_return')?.message
        ? `The due date is too late: ${p.errors.find((e) => e.pointer === '/expected_return')!.message}.`
        : 'The due date is later than the pool allows.';
    case 'limit':
      return kind === 'loan-next'
        ? `${name} already holds the most devices this pool allows.`
        : `${code}: ${name} already holds the most devices this pool allows.`;
    default:
      break;
  }
  switch (itemFailure(p)) {
    case 'not_found':
      return `No device matches ${quoted(code)}.`;
    case 'ambiguous':
      return `Several devices share ${quoted(code)}. Scan the label or type the asset tag.`;
    case 'not_in_pool':
      return kind === 'return'
        ? `${code} is not a loaner device.`
        : `${code} is not in this loaner pool. Add it to the pool first.`;
    case 'already_out':
      return `${code} is already out.`;
    case 'not_deployable':
      return statusName
        ? `${code} is ${statusName} and cannot be lent. Choose another device.`
        : `${code} cannot be lent right now.`;
    case 'not_checked_out':
      return `${code} is not on loan.`;
    default:
      return p.detail ?? `${code}: that did not work.`;
  }
}

/** A code inside a sentence: quoted as typed, but "the scanned label" (B.51) reads as words. */
function quoted(code: string): string {
  return code === sentenceStart(SCANNED_LABEL) || code === SCANNED_LABEL
    ? SCANNED_LABEL
    : `"${code}"`;
}

/** The queue's words for a failed loan or return (MOB-10). */
export function explainLoanFailure(
  kind: 'loan' | 'loan-next' | 'return',
  err: unknown,
): { title: string; body: string } {
  if (err instanceof NetworkError) return OFFLINE_TEXT;
  const p = problemOf(err);
  if (p?.code === 'idempotency-key-in-flight') {
    return {
      title: 'Still being processed',
      body: 'The server is still working on this request. It is tried again shortly; nothing is applied twice.',
    };
  }
  return {
    title: kind === 'return' ? 'Not returned' : 'Not lent',
    body: loanRefusalText(kind, err, 'The device'),
  };
}

/** The line of the done list: "AT-00311 lent to A. Chen, due 18 Dec 2026." */
export function lentText(tag: string, name: string, dueText: string): string {
  return `${tag} lent to ${name}, due ${dueText}.`;
}

export function returnedText(tag: string, late: number): string {
  return late > 0
    ? `${tag} returned, ${late} ${late === 1 ? 'day' : 'days'} late.`
    : `${tag} returned.`;
}
