import type { OutboxStorage } from './outbox';
import type { Decided, Decision } from './stocktake';

/**
 * What the phone remembers of a stocktake between launches (M3-STK-02 "resume after interruption"):
 * the session the person is in (reopened when the app starts again after being killed) and the choice
 * made for each unexpected item (Move / Ignore / Flag; sent as `resolutions` when the stocktake is
 * submitted). The counts are never kept here: they come from the server. One file next to the retry
 * queue, bound like it to the server and the sign-in, and wiped with it (sign-out, a sign-in ended
 * elsewhere, another server).
 */

interface MemoryFile {
  version: 1;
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
    if (file && file.version === 1 && file.owner === owner) {
      memory.current = typeof file.current === 'string' ? file.current : null;
      memory.resume = memory.current;
      memory.decisions = file.decisions && typeof file.decisions === 'object' ? file.decisions : {};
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

  decide(stocktakeId: string, itemId: string, action: Decision, tag: string | null): Promise<void> {
    this.decisions = {
      ...this.decisions,
      [stocktakeId]: { ...this.decisionsOf(stocktakeId), [itemId]: { action, tag } },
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
        version: 1,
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
