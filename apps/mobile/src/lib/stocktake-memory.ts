import type { OutboxStorage } from './outbox';
import { DECISIONS, type Decided, type Decision, type UnexpectedReason } from './stocktake';

/**
 * What the phone remembers of a stocktake between launches (M3-STK-02 "resume after interruption"):
 * the session the person is in (reopened when the app starts again after being killed) and the choice
 * made for each unexpected item (Move / Ignore / Flag; sent as `resolutions` when the stocktake is
 * submitted). The counts are never kept here: they come from the server. One file next to the retry
 * queue, bound like it to the server and the sign-in, and wiped with it (sign-out, a sign-in ended
 * elsewhere, another server).
 */

/**
 * Version 2 (ED-54) adds the Check in here choice and the item's reason to each choice; a version 1
 * file (Move / Ignore / Flag, no reason) still loads as it is.
 */
interface MemoryFile {
  version: 1 | 2;
  owner: string;
  current: string | null;
  decisions: Record<string, Record<string, Decided>>;
}

export interface MemorySnapshot {
  current: string | null;
  decisions: Record<string, Record<string, Decided>>;
}

export class StocktakeMemory {
  private current: string | null = null;
  /** The session open when the file was read (the app was killed in it), until the app reopens it. */
  private resume: string | null = null;
  private decisions: Record<string, Record<string, Decided>> = {};
  private closed = false;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(s: MemorySnapshot) => void>();

  private constructor(
    private readonly storage: OutboxStorage,
    private readonly owner: string,
  ) {}

  /** Reads the file; one of another server or sign-in, or one that cannot be read, is wiped. */
  static async open(storage: OutboxStorage, owner: string): Promise<StocktakeMemory> {
    const memory = new StocktakeMemory(storage, owner);
    let file: MemoryFile | null = null;
    let found = false;
    try {
      const raw = await storage.read();
      found = !!raw;
      file = raw ? (JSON.parse(raw) as MemoryFile) : null;
    } catch {
      file = null;
    }
    if (file && (file.version === 1 || file.version === 2) && file.owner === owner) {
      memory.current = typeof file.current === 'string' ? file.current : null;
      memory.resume = memory.current;
      memory.decisions = readDecisions(file.decisions);
    } else if (found) {
      await storage.clear();
    }
    return memory;
  }

  snapshot(): MemorySnapshot {
    return { current: this.current, decisions: this.decisions };
  }

  subscribe(listener: (s: MemorySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The session to reopen (null: none). */
  currentId(): string | null {
    return this.current;
  }

  /** The session to reopen at this start, once (null afterwards, or when there is none). */
  takeResume(): string | null {
    const id = this.resume && this.resume === this.current ? this.resume : null;
    this.resume = null;
    return id;
  }

  decisionsOf(stocktakeId: string): Record<string, Decided> {
    return this.decisions[stocktakeId] ?? {};
  }

  /** The person is in this session (null: they left it on purpose). */
  setCurrent(id: string | null): Promise<void> {
    if (this.current === id) return Promise.resolve();
    this.current = id;
    return this.save();
  }

  decide(
    stocktakeId: string,
    itemId: string,
    action: Decision,
    tag: string | null,
    reason?: UnexpectedReason | null,
  ): Promise<void> {
    const decided: Decided = reason === undefined ? { action, tag } : { action, tag, reason };
    this.decisions = {
      ...this.decisions,
      [stocktakeId]: { ...this.decisionsOf(stocktakeId), [itemId]: decided },
    };
    return this.save();
  }

  /** The session is over (submitted, cancelled, gone): its choices are dropped. */
  forget(stocktakeId: string): Promise<void> {
    const { [stocktakeId]: _gone, ...rest } = this.decisions;
    this.decisions = rest;
    if (this.current === stocktakeId) this.current = null;
    return this.save();
  }

  /** Sign-out or revocation: everything goes, with the queue. */
  wipe(): Promise<void> {
    this.closed = true;
    this.current = null;
    this.resume = null;
    this.decisions = {};
    this.emit();
    return this.exclusive(() => this.storage.clear());
  }

  private save(): Promise<void> {
    this.emit();
    return this.exclusive(async () => {
      if (this.closed) return;
      const file: MemoryFile = {
        version: 2,
        owner: this.owner,
        current: this.current,
        decisions: this.decisions,
      };
      await this.storage.write(JSON.stringify(file));
    });
  }

  private exclusive(job: () => Promise<void>): Promise<void> {
    const run = this.chain.then(job, job);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const l of this.listeners) l(snap);
  }
}

const REASONS: ReadonlyArray<UnexpectedReason> = ['checked_out', 'elsewhere', 'in_place'];

/** The choices of a file, each checked: one this app does not know (a newer app's) is left out. */
function readDecisions(raw: unknown): Record<string, Record<string, Decided>> {
  const out: Record<string, Record<string, Decided>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [stocktakeId, items] of Object.entries(raw as Record<string, unknown>)) {
    if (!items || typeof items !== 'object') continue;
    const kept: Record<string, Decided> = {};
    for (const [itemId, d] of Object.entries(items as Record<string, unknown>)) {
      const v = d as Partial<Decided> | null;
      if (!v || !DECISIONS.includes(v.action as Decision)) continue;
      const decided: Decided = {
        action: v.action as Decision,
        tag: typeof v.tag === 'string' ? v.tag : null,
      };
      if (v.reason === null || REASONS.includes(v.reason as UnexpectedReason)) {
        decided.reason = v.reason ?? null;
      }
      kept[itemId] = decided;
    }
    out[stocktakeId] = kept;
  }
  return out;
}
