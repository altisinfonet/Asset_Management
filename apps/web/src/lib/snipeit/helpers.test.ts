import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n';
import type { SnipeItRun } from './api';
import {
  canCancelRun,
  canResumeRun,
  childImportOf,
  defaultLabel,
  durationText,
  looksLikeUrl,
  normaliseBaseUrl,
  pollRun,
  reasonsOf,
  REPORT_TYPES,
  reportRows,
  reportTotals,
  runPercent,
  runStepIndex,
  SNIPE_OBJECTS,
  stepForRun,
  testFailureText,
  throttledUntil,
} from './helpers';

const { t } = createTranslator();

const counts = (staged: number, plan = { create: staged, update: 0, skip: 0, error: 0 }) => ({
  source: staged,
  staged,
  plan,
  result: { created: 0, updated: 0, skipped: 0, error: 0 },
  reasons: [],
});

describe('Snipe-IT wizard helpers', () => {
  it('lists the 15 object types in import order and the report types with seats, files and history', () => {
    expect(SNIPE_OBJECTS).toHaveLength(15);
    expect(SNIPE_OBJECTS[0]).toBe('custom_fields');
    expect(REPORT_TYPES).toHaveLength(18);
    expect(REPORT_TYPES.indexOf('license_seats')).toBe(REPORT_TYPES.indexOf('licenses') + 1);
    expect(REPORT_TYPES.slice(-2)).toEqual(['files', 'history']);
  });

  it('puts a run on the step its state calls for and polls only while a worker is busy', () => {
    expect(stepForRun('fetching')).toBe('fetch');
    expect(stepForRun('fetched')).toBe('dry_run');
    expect(stepForRun('dry_running')).toBe('dry_run');
    expect(stepForRun('dry_run_done')).toBe('dry_run');
    expect(stepForRun('committing')).toBe('import');
    for (const state of ['completed', 'failed', 'cancelled'] as const) {
      expect(stepForRun(state)).toBe('done');
    }
    expect(runStepIndex('connect')).toBe(0);
    expect(runStepIndex('done')).toBe(4);
    expect(pollRun('fetching')).toBe(1000);
    expect(pollRun('committing')).toBe(1000);
    expect(pollRun('dry_run_done')).toBe(false);
    expect(pollRun(undefined)).toBe(false);
  });

  it('allows cancel until the run is over and resume only when it failed', () => {
    expect(canCancelRun({ state: 'fetching', cancel_requested: false })).toBe(true);
    expect(canCancelRun({ state: 'fetching', cancel_requested: true })).toBe(false);
    expect(canCancelRun({ state: 'failed', cancel_requested: false })).toBe(true);
    expect(canCancelRun({ state: 'completed', cancel_requested: false })).toBe(false);
    expect(canResumeRun({ state: 'failed' })).toBe(true);
    expect(canResumeRun({ state: 'fetched' })).toBe(false);
  });

  it('computes the percent from the server numbers, never beyond 100', () => {
    const progress = (done: number, total: number, percent = 0) => ({
      phase: 'fetch' as const,
      stage: null,
      done,
      total,
      percent,
    });
    expect(runPercent({ state: 'fetching', progress: progress(0, 0) })).toBe(0);
    expect(runPercent({ state: 'fetching', progress: progress(50, 200) })).toBe(25);
    expect(runPercent({ state: 'fetching', progress: progress(5, 10, 140) })).toBe(100);
    expect(runPercent({ state: 'completed', progress: progress(0, 0) })).toBe(100);
  });

  it('says when a throttled run carries on, only while it waits', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    const run = {
      state: 'fetching' as const,
      throttled: 1,
      next_request_at: '2026-12-07T10:00:30Z',
    };
    expect(throttledUntil(run, now)?.toISOString()).toBe('2026-12-07T10:00:30.000Z');
    expect(throttledUntil({ ...run, next_request_at: '2026-12-07T09:59:00Z' }, now)).toBeNull();
    expect(throttledUntil({ ...run, state: 'fetched' }, now)).toBeNull();
    expect(throttledUntil({ ...run, next_request_at: null }, now)).toBeNull();
  });

  it('orders the report rows, totals them and finds the child imports', () => {
    const run = {
      counts: {
        history: counts(10),
        assets: counts(300, { create: 295, update: 0, skip: 2, error: 3 }),
        locations: counts(12),
      },
      child_imports: { asset: 'job-a', location: 'job-l' },
    } as unknown as SnipeItRun;
    const rows = reportRows(run);
    expect(rows.map((r) => r.type)).toEqual(['locations', 'assets', 'history']);
    const totals = reportTotals(rows);
    expect(totals.staged).toBe(322);
    expect(totals.plan).toEqual({ create: 317, update: 0, skip: 2, error: 3 });
    expect(childImportOf(run, 'assets')).toBe('job-a');
    expect(childImportOf(run, 'users')).toBeNull();
    expect(childImportOf(run, 'models')).toBeNull();
  });

  it('picks the reasons of the phases asked for, largest first', () => {
    const reasons = [
      { phase: 'fetch' as const, code: 'a', message: 'A', n: 1 },
      { phase: 'dry_run' as const, code: 'b', message: 'B', n: 5 },
      { phase: 'commit' as const, code: 'c', message: 'C', n: 9 },
    ];
    expect(reasonsOf({ reasons }, ['fetch', 'dry_run']).map((r) => r.code)).toEqual(['b', 'a']);
  });

  it('cleans up an address and checks it can be sent', () => {
    expect(normaliseBaseUrl(' https://snipe.example.com/api/v1/ ')).toBe(
      'https://snipe.example.com',
    );
    expect(normaliseBaseUrl('https://snipe.example.com///')).toBe('https://snipe.example.com');
    expect(looksLikeUrl('https://snipe.example.com')).toBe(true);
    expect(looksLikeUrl('snipe.example.com')).toBe(false);
    expect(looksLikeUrl('ftp://snipe.example.com')).toBe(false);
    expect(defaultLabel('https://snipe.example.com/api/v1')).toBe('snipe.example.com');
  });

  it('words a failed test by its kind and falls back to the server message', () => {
    expect(testFailureText(t, { kind: 'unauthorized', message: 'x' })).toMatch(
      /refused the API token/,
    );
    expect(testFailureText(t, { kind: 'blocked-address', message: 'x' })).toMatch(
      /private or internal network/,
    );
    expect(testFailureText(t, { kind: 'something-new', message: 'The server said no.' })).toBe(
      'The server said no.',
    );
    expect(testFailureText(t, { kind: null, message: '' })).toBe('The connection test failed.');
  });

  it('words an estimate in minutes or hours', () => {
    expect(durationText(t, 0)).toBe('less than a minute');
    expect(durationText(t, 1)).toBe('about 1 minute');
    expect(durationText(t, 42)).toBe('about 42 minutes');
    expect(durationText(t, 150)).toBe('about 3 hours');
  });
});
