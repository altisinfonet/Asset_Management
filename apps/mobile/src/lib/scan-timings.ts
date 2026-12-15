import { useSyncExternalStore } from 'react';
import { i18n, t } from '@/i18n';

/**
 * Scan-to-result times (M3-SCAN-01, for the native-vs-web comparison of M3-QA-04; ED-45): from the
 * moment the camera reported a code (or the typed tag was sent) to the moment its result is on screen
 * (the asset card, or the scanner's answer). Kept in memory only, the last `KEEP` scans, no codes;
 * logged to the Metro console in development. Wiped with the rest of the session on sign-out.
 */
export type TimingOutcome = 'card' | 'chip' | 'not-found' | 'other' | 'problem';

export interface ScanTiming {
  ms: number;
  outcome: TimingOutcome;
  source: 'camera' | 'manual';
  at: number;
}

export const KEEP = 20;

/** A monotonic clock where there is one (React Native has `performance.now()`), else the wall clock. */
export function clock(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === 'function' ? perf.now() : Date.now();
}

export class ScanTimings {
  private items: ScanTiming[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly log: (line: string) => void = defaultLog) {}

  record(timing: Omit<ScanTiming, 'at'> & { at?: number }): void {
    const entry: ScanTiming = {
      ...timing,
      ms: Math.max(0, Math.round(timing.ms)),
      at: timing.at ?? Date.now(),
    };
    this.items = [entry, ...this.items].slice(0, KEEP);
    this.log(`[scan] ${entry.source} -> ${entry.outcome} in ${entry.ms} ms`);
    for (const l of this.listeners) l();
  }

  /** Newest first. The same array until the next change (for `useSyncExternalStore`). */
  list(): readonly ScanTiming[] {
    return this.items;
  }

  clear(): void {
    if (this.items.length === 0) return;
    this.items = [];
    for (const l of this.listeners) l();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function defaultLog(line: string) {
  if (typeof __DEV__ !== 'undefined' && __DEV__ && process.env.NODE_ENV !== 'test') {
    console.log(line);
  }
}

/** The app's one store. */
export const scanTimings = new ScanTimings();

export function useScanTimings(store: ScanTimings = scanTimings): readonly ScanTiming[] {
  return useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.list(),
  );
}

/** "Last 3: 412, 380, 951 ms · median 412 ms" (Me tab). */
export function summarizeTimings(items: readonly ScanTiming[], show = 5): string | null {
  if (items.length === 0) return null;
  const recent = items.slice(0, show).map((item) => item.ms);
  const sorted = items.map((item) => item.ms).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
  // no thousands separator: these are short times and the Me tab has always read "1234 ms"
  const number = (n: number) => i18n().formatNumber(n, { useGrouping: false });
  return t('scan.timings.summary', {
    shown: number(recent.length),
    values: recent.map(number).join(', '),
    total: number(items.length),
    median: number(median),
  });
}
