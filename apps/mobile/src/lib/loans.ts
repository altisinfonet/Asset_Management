import type { components } from '@assettracker/api-client';
import { t } from '@/i18n';
import { NetworkError } from './auth-client';
import { dateAfter, isValidDay, today } from './custody';
import { isScannedLabel, scannedLabel, sentenceStart } from './label-names';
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

/** The chips under the due date, each with a stable `id` for test ids (the label is translated). */
export function duePresetChips(
  pool: PoolDays | null | undefined,
  now: Date = new Date(),
): Array<{ id: string; label: string; value: string }> {
  const latest = latestDueDate(pool, now);
  const chips = [
    { id: 'tomorrow', label: t('loans.due.tomorrow'), value: dateAfter({ days: 1 }, now) },
    { id: 'in-a-week', label: t('loans.due.inAWeek'), value: dateAfter({ days: 7 }, now) },
    { id: 'pool-default', label: t('loans.due.poolDefault'), value: defaultDueDate(pool, now) },
  ];
  return chips.filter((c) => !latest || c.value <= latest);
}

/** The chips under the due date (the desk's presets): label and date. */
export function duePresets(
  pool: PoolDays | null | undefined,
  now: Date = new Date(),
): Array<{ label: string; value: string }> {
  return duePresetChips(pool, now).map(({ label, value }) => ({ label, value }));
}

/** The desk's checks of a due date ('' when it is fine). */
export function dueDateProblem(
  value: string,
  pool: Pick<LoanerPool, 'max_loan_days'> | null | undefined,
  now: Date = new Date(),
): string {
  if (!value) return t('loans.due.problem.choose');
  if (!isValidDay(value)) return t('loans.due.problem.format');
  if (value < today(now)) return t('loans.due.problem.past');
  const latest = latestDueDate(pool, now);
  if (latest && value > latest) return t('loans.due.problem.tooLate', { date: latest });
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
  return t(word === 'late' ? 'loans.days.late' : 'loans.days.left', { count });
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
    return {
      label: t('loans.badge.overdue'),
      tone: 'danger',
      line: daysText(loan.days_overdue, 'late'),
    };
  }
  if (loan.state === 'due_today') {
    return { label: t('loans.badge.dueToday'), tone: 'warning', line: t('loans.badge.dueToday') };
  }
  const left = daysBetween(todayUtc(now), loan.expected_return);
  return {
    label: t('loans.badge.onLoan'),
    tone: 'primary',
    line: left > 0 ? t('loans.badge.dueIn', { count: left }) : t('loans.badge.onLoan'),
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
  name = t('loans.theBorrower'),
  statusName?: string | null,
): string {
  if (err instanceof NetworkError) return OFFLINE_TEXT.body;
  const p = problemOf(err);
  if (!p) return t('loans.refusal.failed', { code });
  if (p.status === 403) return t('loans.refusal.forbidden');
  if (p.status === 429 && p.code !== 'loan-limit-reached') return t('loans.refusal.tooManyLookups');
  // The whole request (the pool, the borrower, the date) first: those are not about the device.
  switch (requestFailure(p)) {
    case 'pool_inactive':
      return t('loans.refusal.poolInactive');
    case 'not_eligible':
      return t('loans.refusal.notEligible', { name });
    case 'borrower_inactive':
      return t('loans.refusal.borrowerInactive', { name });
    case 'borrower_not_found':
      return t('loans.refusal.borrowerNotFound');
    case 'no_device':
      return t('loans.refusal.noDevice');
    case 'past':
      return t('loans.refusal.past');
    case 'too_late': {
      const message = p.errors.find((e) => e.pointer === '/expected_return')?.message;
      return message ? t('loans.refusal.tooLateWith', { message }) : t('loans.refusal.tooLate');
    }
    case 'limit':
      return kind === 'loan-next'
        ? t('loans.refusal.limitNext', { name })
        : t('loans.refusal.limit', { code, name });
    default:
      break;
  }
  switch (itemFailure(p)) {
    case 'not_found':
      return t('loans.refusal.noMatch', { code: quoted(code) });
    case 'ambiguous':
      return t('loans.refusal.ambiguous', { code: quoted(code) });
    case 'not_in_pool':
      return kind === 'return'
        ? t('loans.refusal.notLoaner', { code })
        : t('loans.refusal.notInPool', { code });
    case 'already_out':
      return t('loans.refusal.alreadyOut', { code });
    case 'not_deployable':
      return statusName
        ? t('loans.refusal.notDeployableStatus', { code, status: statusName })
        : t('loans.refusal.notDeployable', { code });
    case 'not_checked_out':
      return t('loans.refusal.notOnLoan', { code });
    default:
      return p.detail ?? t('loans.refusal.failed', { code });
  }
}

/** A code inside a sentence: quoted as typed, but "the scanned label" (B.51) reads as words. */
function quoted(code: string): string {
  return code === sentenceStart(scannedLabel()) || isScannedLabel(code)
    ? scannedLabel()
    : t('loans.quoted', { code });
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
      title: t('loans.failure.inFlight.title'),
      body: t('loans.failure.inFlight.body'),
    };
  }
  return {
    title: kind === 'return' ? t('loans.failure.notReturned') : t('loans.failure.notLent'),
    body: loanRefusalText(kind, err, t('loans.theDevice')),
  };
}

/** The line of the done list: "AT-00311 lent to A. Chen, due 18 Dec 2026." */
export function lentText(tag: string, name: string, dueText: string): string {
  return t('loans.done.lent', { tag, name, due: dueText });
}

export function returnedText(tag: string, late: number): string {
  return late > 0
    ? t('loans.done.returnedLate', { tag, count: late })
    : t('loans.done.returned', { tag });
}
