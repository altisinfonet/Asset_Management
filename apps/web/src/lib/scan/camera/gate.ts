/**
 * Which camera reads count (M3-WEB-01), the web twin of the phone's `ScanGate` (apps/mobile
 * src/lib/scan.ts, ED-45): none while the previous code is still being handled, and not the same code
 * again within `REPEAT_WINDOW_MS`. A camera sees a label in view many times a second; without this one
 * label would be counted again and again on a continuous-scan screen (stocktake counting).
 */

/** A second read of the same code within this window is the same label still in view: ignored. */
export const REPEAT_WINDOW_MS = 2000;

export class ScanGate {
  private busy = false;
  private lastCode: string | null = null;
  private lastAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly windowMs = REPEAT_WINDOW_MS) {}

  /** `true`: handle this code now (the gate is then busy until `release`). */
  accept(code: string, now: number): boolean {
    if (this.busy) return false;
    if (code === this.lastCode && now - this.lastAt < this.windowMs) {
      // still in view: keep the window open from the latest sighting
      this.lastAt = now;
      return false;
    }
    this.busy = true;
    this.lastCode = code;
    this.lastAt = now;
    return true;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  /** The code was handled: reads count again (the same label still waits out its window). */
  release(now?: number): void {
    this.busy = false;
    if (now !== undefined) this.lastAt = now;
  }
}
