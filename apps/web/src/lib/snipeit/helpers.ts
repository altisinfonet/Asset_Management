import type { Translator } from '@/i18n';
import type {
  SnipeItObject,
  SnipeItObjectCounts,
  SnipeItRun,
  SnipeItRunState,
  SnipeItTestKind,
} from './api';

/**
 * Pure logic of the Snipe-IT import wizard (M5-SNIPE-04, ED-71): the object types in the order the
 * importer reads them, which step a run is on, its progress, the reconciliation report rows, the
 * child imports and the wording of a connection test and a time estimate.
 */

/** What can be chosen, in the order the importer reads and imports them (contract `SNIPE_OBJECTS`). */
export const SNIPE_OBJECTS: readonly SnipeItObject[] = [
  'custom_fields',
  'status_labels',
  'suppliers',
  'companies',
  'categories',
  'manufacturers',
  'models',
  'departments',
  'locations',
  'users',
  'assets',
  'accessories',
  'consumables',
  'licenses',
  'maintenances',
];

/** The rows of the reconciliation report: the objects plus licence seats, files and history. */
export type SnipeReportType = SnipeItObject | 'license_seats' | 'files' | 'history';
export const REPORT_TYPES: readonly SnipeReportType[] = [
  ...SNIPE_OBJECTS.flatMap((type): SnipeReportType[] =>
    type === 'licenses' ? ['licenses', 'license_seats'] : [type],
  ),
  'files',
  'history',
];

export const isReportType = (value: string): value is SnipeReportType =>
  (REPORT_TYPES as readonly string[]).includes(value);

/** The states in which a worker is busy: the run screen polls until the run leaves them. */
export const RUNNING_RUN_STATES: readonly SnipeItRunState[] = [
  'fetching',
  'dry_running',
  'committing',
];
export const FINAL_RUN_STATES: readonly SnipeItRunState[] = ['completed', 'failed', 'cancelled'];

/** How often a running run is polled (the API says `Retry-After: 2`; a second reads better). */
export const RUN_POLL_MS = 1000;

export const isRunRunning = (state: SnipeItRunState): boolean => RUNNING_RUN_STATES.includes(state);

/** The refetch interval of a run query: poll while a worker is busy, else not at all. */
export const pollRun = (state: SnipeItRunState | undefined): number | false =>
  state && isRunRunning(state) ? RUN_POLL_MS : false;

// ---- steps ------------------------------------------------------------------------------------------

export type RunStep = 'connect' | 'choose' | 'fetch' | 'dry_run' | 'import' | 'done';
export const RUN_STEPS: readonly Exclude<RunStep, 'done'>[] = [
  'connect',
  'choose',
  'fetch',
  'dry_run',
  'import',
];

/** Where a run belongs: its state decides, so a reload or a link from the list lands on the right step. */
export function stepForRun(state: SnipeItRunState): RunStep {
  switch (state) {
    case 'fetching':
      return 'fetch';
    case 'fetched':
    case 'dry_running':
    case 'dry_run_done':
      return 'dry_run';
    case 'committing':
      return 'import';
    case 'completed':
    case 'failed':
    case 'cancelled':
      return 'done';
  }
}

/** Position of a step in the stepper (`done` sits on the last one). */
export const runStepIndex = (step: RunStep): number =>
  step === 'done' ? RUN_STEPS.length - 1 : RUN_STEPS.indexOf(step);

/** Cancel is refused only for a run that is over (or already stopping). */
export const canCancelRun = (run: Pick<SnipeItRun, 'state' | 'cancel_requested'>): boolean =>
  !run.cancel_requested && run.state !== 'completed' && run.state !== 'cancelled';

export const canResumeRun = (run: Pick<SnipeItRun, 'state'>): boolean => run.state === 'failed';

/** 0-100 of the running phase, from the server's numbers (never more than 100, never NaN). */
export function runPercent(run: Pick<SnipeItRun, 'progress' | 'state'>): number {
  const { done, total, percent } = run.progress;
  if (Number.isFinite(percent) && percent > 0) return Math.min(100, Math.max(0, percent));
  if (total > 0) return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
  return run.state === 'completed' ? 100 : 0;
}

/**
 * When a waiting run (a `429` from Snipe-IT, or the request budget) goes on, if it is waiting at all:
 * the run is running, it was throttled, and `next_request_at` is in the future.
 */
export function throttledUntil(
  run: Pick<SnipeItRun, 'state' | 'next_request_at' | 'throttled'>,
  now: number = Date.now(),
): Date | null {
  if (!isRunRunning(run.state) || !run.next_request_at) return null;
  const at = new Date(run.next_request_at);
  return Number.isNaN(at.getTime()) || at.getTime() <= now ? null : at;
}

// ---- the report --------------------------------------------------------------------------------------

export interface ReportRow {
  type: SnipeReportType;
  counts: SnipeItObjectCounts;
}

const EMPTY_COUNTS: SnipeItObjectCounts = {
  source: null,
  staged: 0,
  plan: { create: 0, update: 0, skip: 0, error: 0 },
  result: { created: 0, updated: 0, skipped: 0, error: 0 },
  reasons: [],
};

/** The rows of the report in import order: the types the run has counts for (unknown keys last). */
export function reportRows(run: Pick<SnipeItRun, 'counts'>): ReportRow[] {
  const counts = run.counts ?? {};
  const known = REPORT_TYPES.filter((type) => counts[type]).map((type) => ({
    type,
    counts: { ...EMPTY_COUNTS, ...counts[type] },
  }));
  return known;
}

export interface ReportTotals {
  source: number;
  staged: number;
  plan: SnipeItObjectCounts['plan'];
  result: SnipeItObjectCounts['result'];
}

export function reportTotals(rows: readonly ReportRow[]): ReportTotals {
  const totals: ReportTotals = {
    source: 0,
    staged: 0,
    plan: { create: 0, update: 0, skip: 0, error: 0 },
    result: { created: 0, updated: 0, skipped: 0, error: 0 },
  };
  for (const { counts } of rows) {
    totals.source += counts.source ?? 0;
    totals.staged += counts.staged;
    for (const key of ['create', 'update', 'skip', 'error'] as const)
      totals.plan[key] += counts.plan[key];
    for (const key of ['created', 'updated', 'skipped', 'error'] as const)
      totals.result[key] += counts.result[key];
  }
  return totals;
}

/** The record type of a child import (`child_imports` key) behind a report row, if any. */
const CHILD_ENTITY: Partial<Record<SnipeReportType, string>> = {
  locations: 'location',
  users: 'person',
  assets: 'asset',
  licenses: 'license',
  license_seats: 'license_seat',
};

/** The id of the child import whose row-level dry run shows this object type, or null. */
export function childImportOf(
  run: Pick<SnipeItRun, 'child_imports'>,
  type: SnipeReportType,
): string | null {
  const entity = CHILD_ENTITY[type];
  return (entity && run.child_imports?.[entity]) || null;
}

/** Reasons of one phase, largest first. */
export function reasonsOf(
  counts: Pick<SnipeItObjectCounts, 'reasons'>,
  phases: ReadonlyArray<'fetch' | 'dry_run' | 'commit'>,
) {
  return counts.reasons.filter((r) => phases.includes(r.phase)).sort((a, b) => b.n - a.n);
}

// ---- the connect step ----------------------------------------------------------------------------------

/**
 * The address as the admin means it: trimmed, without a trailing slash or `/api/v1` (the importer adds
 * that itself). Returns '' for blank input.
 */
export function normaliseBaseUrl(input: string): string {
  return input
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/i, '')
    .replace(/\/+$/, '');
}

/** Whether the text can be sent as a base URL at all (an http(s) address with a host). */
export function looksLikeUrl(input: string): boolean {
  try {
    const url = new URL(normaliseBaseUrl(input));
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname;
  } catch {
    return false;
  }
}

/** A default name for a saved connection: the host of its address. */
export function defaultLabel(baseUrl: string): string {
  try {
    return new URL(normaliseBaseUrl(baseUrl)).host;
  } catch {
    return 'Snipe-IT';
  }
}

export const TEST_KINDS: readonly SnipeItTestKind[] = [
  'invalid-url',
  'blocked-address',
  'dns',
  'tls',
  'timeout',
  'network',
  'too-large',
  'unauthorized',
  'forbidden',
  'not-found',
  'not-snipeit',
  'throttled',
  'server',
];

/** The plain sentence for a failed connection test; an unknown kind falls back to the server's message. */
export function testFailureText(
  t: Translator['t'],
  result: { kind: string | null; message: string },
): string {
  const kind = result.kind;
  if (kind && (TEST_KINDS as readonly string[]).includes(kind)) {
    return t(`snipeit.test.kinds.${kind as SnipeItTestKind}`);
  }
  return result.message || t('snipeit.test.failedUnknown');
}

/**
 * "about 3 minutes", "less than a minute", "about 2 hours": the wording of an estimate in minutes.
 */
export function durationText(t: Translator['t'], minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) return t('snipeit.duration.lessThanMinute');
  if (minutes < 90) return t('snipeit.duration.minutes', { count: Math.round(minutes) });
  return t('snipeit.duration.hours', { count: Math.round(minutes / 60) });
}
