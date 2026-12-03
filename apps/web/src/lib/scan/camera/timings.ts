import { useSyncExternalStore } from 'react';
import type { DecoderKind } from './decoder';

/**
 * Camera scan-to-result times in the browser (M3-WEB-01, ED-57), the web twin of the phone's
 * `ScanTimings` (apps/mobile src/lib/scan-timings.ts, ED-45) for the native-vs-web comparison: from the
 * moment the decoder reported a code to the moment its result is on screen. Also kept: how long the
 * decoder took on the frame that found the code, and which decoder it was. Memory only, the last `KEEP`
 * scans, no codes; never sent to the server; gone on reload. Logged to the console in development.
 */
export type TimingOutcome = 'ok' | 'problem';

export interface ScanTiming {
  /** Decoded code to result on screen. */
  ms: number;
  /** The decoder's own time on the frame that found the code. */
  decodeMs: number;
  decoder: DecoderKind;
  outcome: TimingOutcome;
  at: number;
}

export const KEEP = 20;

export function clock(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export class ScanTimings {
  private items: ScanTiming[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly log: (line: string) => void = defaultLog) {}

  record(timing: Omit<ScanTiming, 'at'> & { at?: number }): void {
    const entry: ScanTiming = {
      ...timing,
      ms: Math.max(0, Math.round(timing.ms)),
      decodeMs: Math.max(0, Math.round(timing.decodeMs)),
      at: timing.at ?? Date.now(),
    };
    this.items = [entry, ...this.items].slice(0, KEEP);
    this.log(
      `[scan] camera (${entry.decoder}) -> ${entry.outcome} in ${entry.ms} ms, decode ${entry.decodeMs} ms`,
    );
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
  if (process.env.NODE_ENV === 'development') console.info(line);
}

/** The app's one store. */
export const scanTimings = new ScanTimings();

const EMPTY: readonly ScanTiming[] = [];

export function useScanTimings(store: ScanTimings = scanTimings): readonly ScanTiming[] {
  return useSyncExternalStore(
    (l) => store.subscribe(l),
    () => store.list(),
    () => EMPTY,
  );
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}
