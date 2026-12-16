const MINUTE_MS = 60_000;

/** What to do with one invalid credential from an address ({@link InvalidCredentialLimiter.observe}). */
export interface InvalidCredentialVerdict {
  /** Over the address's limit this minute: answer `429` (with `retryAfter` seconds) instead of `401`. */
  throttled: boolean;
  retryAfter: number;
  /** Write this one to the security log (the first of its kind from the address this minute). */
  log: boolean;
  /** Summaries of finished minutes to write now: how many more of a kind came from an address than were logged. */
  summaries: Array<{ ip: string; kind: string; count: number; minute: Date }>;
}

interface Window {
  minute: number;
  total: number;
  /** Per kind (event type): how many in this minute. */
  kinds: Map<string, number>;
}

/**
 * Invalid credentials per client address (independent security review 2026-12-16, L1): a made-up API key, an unknown
 * session cookie or phone access token used to answer `401` and write one `identity.security_event` row EVERY time, so
 * a flood of them was not throttled and filled the security log. Counted per address and minute, in memory (per api
 * instance: no database write for a stranger's garbage): over `max` the answer is `429 too-many-requests`; the first
 * of each kind in a minute is logged in full, the others are summed into ONE row per address and kind when the minute
 * is over (`detail.reason: 'aggregated'`, `detail.count`). A valid credential from the same address is never affected.
 */
export class InvalidCredentialLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  observe(ip: string | null, kind: string): InvalidCredentialVerdict {
    const at = this.now();
    const minute = Math.floor(at / MINUTE_MS);
    const summaries = this.sweep(minute);
    const key = ip ?? 'unknown';
    let w = this.windows.get(key);
    if (!w || w.minute !== minute) {
      if (w) summaries.push(...this.summarise(key, w));
      w = { minute, total: 0, kinds: new Map() };
      this.windows.set(key, w);
    }
    w.total += 1;
    const n = (w.kinds.get(kind) ?? 0) + 1;
    w.kinds.set(kind, n);
    const retryAfter = Math.max(1, Math.ceil(((minute + 1) * MINUTE_MS - at) / 1000));
    return { throttled: w.total > this.max, retryAfter, log: n === 1, summaries };
  }

  /** Windows of earlier minutes (other addresses), summarised and forgotten; at most once a minute. */
  private lastSweep = -1;
  private sweep(minute: number): InvalidCredentialVerdict['summaries'] {
    if (minute === this.lastSweep) return [];
    this.lastSweep = minute;
    const out: InvalidCredentialVerdict['summaries'] = [];
    for (const [key, w] of this.windows) {
      if (w.minute < minute) {
        out.push(...this.summarise(key, w));
        this.windows.delete(key);
      }
    }
    return out;
  }

  private summarise(ip: string, w: Window): InvalidCredentialVerdict['summaries'] {
    return [...w.kinds.entries()]
      .filter(([, n]) => n > 1)
      .map(([kind, n]) => ({ ip, kind, count: n - 1, minute: new Date(w.minute * MINUTE_MS) }));
  }
}
