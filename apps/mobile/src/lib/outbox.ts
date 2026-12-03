import { AuthError, NetworkError, UpdateRequiredError } from './auth-client';
import { type ActionBody, type ActionDone, type ActionKind, explainAction } from './actions';
import { isTransientRefusal, onlyPhotosRefused, refusedPhotoIndexes } from './custody';
import { PhotoError, type PhotoUpload } from './custody-api';

/**
 * The retry queue of the phone's writes (M3-FLOW-03, wireframe MOB-10; ED-47): custody actions since
 * 0.3.3; loans, returns, repairs and quick-created assets since 0.3.4 (ED-49); the stocktake's start,
 * scans, marks, completion and cancel since 0.3.5. Online-first: an action is sent at once; only when no answer came back (no connection, a dropped connection, a timeout) is
 * it kept and sent again later, with the SAME `Idempotency-Key`, the same body and the same `If-Match`,
 * so the server applies it exactly once (a replay of a request it already applied answers the stored
 * result). A refusal (`4xx`) is never queued.
 *
 * How "exactly once" holds even if the app dies at any moment:
 * - the action is written to the phone's storage (state `sending`) BEFORE its first request leaves;
 * - its body is frozen (photos resolved to attachment ids) and written BEFORE the first custody request,
 *   so every retry sends byte-for-byte the same request (the server refuses a changed body under a used
 *   key with `422 idempotency-key-reuse`);
 * - on start an entry still marked `sending` is simply sent again: the server either applies it (it
 *   never arrived) or replays its stored answer (it did);
 * - one drain at a time, in the order the actions were taken; an asset's later actions wait while an
 *   earlier one for the same asset is waiting or failed.
 *
 * Plain TypeScript with injected storage and senders, so it is unit tested without a phone and run
 * against a live API by the chaos tests (`src/integration/live-custody.test.ts`).
 */

export type EntryState = 'sending' | 'waiting' | 'failed';

export interface OutboxPhoto extends PhotoUpload {
  /** Set once the photo is stored and completed (`pending` or `clean` scan). */
  attachmentId: string | null;
  /** Given up on (refused by the server or the file check): the action goes without it. */
  dropped: string | null;
  /** Failed PUTs to the storage (an expired upload URL...): after three the photo is dropped. */
  failures: number;
}

export interface OutboxEntry {
  id: string;
  kind: ActionKind;
  /**
   * The asset the action is for: its id, or `code:<scanned code>` for a loan or return sent before the
   * device was looked up, `new:<tag or serial>` for an asset being created. Actions of the same
   * `assetId` are sent in order, a later one waiting behind an earlier one.
   */
  assetId: string;
  /** The other id of the request's path: the pool of a loan, the repair being closed, the stocktake. */
  ref?: string | null;
  /** A second id of the path (the stocktake item of a mark). */
  ref2?: string | null;
  assetTag: string;
  /** For "Open the asset" from the queue. */
  labelCode: string | null;
  /** "Check out AT-00123 to A. Chen". */
  summary: string;
  /** The request body; `attachment_ids` is added when the photos are resolved (`frozen`). */
  body: ActionBody;
  key: string;
  ifMatch: string | null;
  photos: OutboxPhoto[];
  /** The body is final: the custody request may have left, so it never changes again. */
  frozen: boolean;
  createdAt: number;
  attempts: number;
  lastTriedAt: number | null;
  state: EntryState;
  /** Why the last attempt did not go through (shown in the queue). */
  error: { title: string; body: string; status?: number; code?: string } | null;
  /** What happened on the way (a photo left out...), shown with the result. */
  notes: string[];
}

export interface RecentPerson {
  id: string;
  label: string;
}

/** What the phone keeps: no token, no secret; ids, dates, the note, the photo file paths. */
interface OutboxFile {
  version: 1;
  /** `<server url> <user id>`: another server or user never sees (or sends) these actions. */
  owner: string;
  entries: OutboxEntry[];
  recent: RecentPerson[];
}

export interface OutboxStorage {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  clear(): Promise<void>;
}

export interface OutboxDeps {
  storage: OutboxStorage;
  owner: string;
  /** The custody request (`sendCustody` with the entry's kind, key and `If-Match`). */
  send(entry: OutboxEntry): Promise<ActionDone>;
  /** One photo through the attachment pipeline; throws {@link PhotoError}. */
  upload(
    entry: OutboxEntry,
    photo: OutboxPhoto,
    onProgress: (f: number) => void,
  ): Promise<{ id: string }>;
  /** Deletes a local photo file (never throws). */
  removeFile(uri: string): Promise<void>;
  /** Deletes every local photo file of the queue (sign-out). */
  removeAllFiles(): Promise<void>;
  newKey(): string;
  newId?: () => string;
  now?: () => number;
}

export type SubmitOutcome =
  | { status: 'done'; done: ActionDone; notes: string[] }
  | { status: 'queued'; entry: OutboxEntry }
  | { status: 'refused'; error: unknown; notes: string[]; photos?: OutboxPhoto[] };

export interface DraftAction {
  kind: ActionKind;
  assetId: string;
  assetTag: string;
  labelCode: string | null;
  summary: string;
  body: ActionBody;
  key: string;
  ifMatch: string | null;
  photos: Array<PhotoUpload & { attachmentId?: string | null }>;
  ref?: string | null;
  ref2?: string | null;
  /**
   * Strict order of its `assetId` (the stocktake's writes): while an earlier action of the same
   * `assetId` waits or failed, this one is not sent at once either; it is queued behind it, so a scan
   * never overtakes an earlier scan and the completion never overtakes a scan.
   */
  inOrder?: boolean;
}

/** What the queue answered for an action it sent later (a drain): done, or refused (failed). */
export type SettledListener = (entry: OutboxEntry, outcome: SubmitOutcome) => void;

export interface OutboxSnapshot {
  entries: OutboxEntry[];
  draining: boolean;
  /** Upload progress (0-1) of the photo being sent, by entry id. */
  progress: Record<string, number>;
  /** Summaries of the actions the last drain sent (the "All sent" banner). */
  lastSent: string[];
}

const MAX_RECENT = 5;
const MAX_STORAGE_FAILURES = 3;

export class Outbox {
  private entries: OutboxEntry[] = [];
  private recent: RecentPerson[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  private draining = false;
  private progress: Record<string, number> = {};
  private lastSent: string[] = [];
  private closed = false;
  private readonly listeners = new Set<(s: OutboxSnapshot) => void>();
  private readonly settledListeners = new Set<SettledListener>();
  private readonly now: () => number;
  private readonly newId: () => string;

  private constructor(private readonly deps: OutboxDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? deps.newKey;
  }

  /**
   * Reads the queue from the phone. A queue of another server or user, or one that cannot be read,
   * is wiped. An entry the app was sending when it stopped is sent again (same key): see above.
   */
  static async open(deps: OutboxDeps): Promise<Outbox> {
    const box = new Outbox(deps);
    let file: OutboxFile | null = null;
    let found = false;
    try {
      const raw = await deps.storage.read();
      found = !!raw;
      file = raw ? (JSON.parse(raw) as OutboxFile) : null;
    } catch {
      file = null;
    }
    if (file && file.version === 1 && file.owner === deps.owner && Array.isArray(file.entries)) {
      box.entries = file.entries.map((e) =>
        e.state === 'sending' ? { ...e, state: 'waiting' } : e,
      );
      box.recent = Array.isArray(file.recent) ? file.recent.slice(0, MAX_RECENT) : [];
    } else if (found) {
      await deps.storage.clear();
      await deps.removeAllFiles();
    }
    return box;
  }

  // ----------------------------------------------------------------------------- reading

  snapshot(): OutboxSnapshot {
    return {
      entries: this.entries.map((e) => ({ ...e, photos: e.photos.map((p) => ({ ...p })) })),
      draining: this.draining,
      progress: { ...this.progress },
      lastSent: [...this.lastSent],
    };
  }

  subscribe(listener: (s: OutboxSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Hears the answers of actions sent by a drain (the stocktake's counts update from a scan that was
   * queued offline). Not called for `submit`, whose caller gets the answer itself.
   */
  onSettled(listener: SettledListener): () => void {
    this.settledListeners.add(listener);
    return () => this.settledListeners.delete(listener);
  }

  /** Actions of this asset not sent yet (waiting or failed). */
  pendingFor(assetId: string): OutboxEntry[] {
    return this.entries.filter((e) => e.assetId === assetId);
  }

  /** Is this local photo file held by a queued action (so the sheet must not delete it)? */
  ownsFile(uri: string): boolean {
    return this.entries.some((e) => e.photos.some((p) => p.uri === uri));
  }

  recentPeople(): RecentPerson[] {
    return [...this.recent];
  }

  // ----------------------------------------------------------------------------- actions

  /**
   * Sends an action now (online-first). Written to the queue first; removed again when the server
   * answered (done or refused). Only "no answer" leaves it queued (`queued`).
   */
  submit(draft: DraftAction): Promise<SubmitOutcome> {
    const entry: OutboxEntry = {
      id: this.newId(),
      kind: draft.kind,
      assetId: draft.assetId,
      assetTag: draft.assetTag,
      labelCode: draft.labelCode,
      ...(draft.ref ? { ref: draft.ref } : {}),
      ...(draft.ref2 ? { ref2: draft.ref2 } : {}),
      summary: draft.summary,
      body: draft.body,
      key: draft.key,
      ifMatch: draft.ifMatch,
      photos: draft.photos.map((p) => ({
        uri: p.uri,
        size: p.size,
        filename: p.filename,
        contentType: p.contentType,
        createKey: p.createKey,
        attachmentId: p.attachmentId ?? null,
        dropped: null,
        failures: 0,
      })),
      frozen: false,
      createdAt: this.now(),
      attempts: 0,
      lastTriedAt: null,
      state: 'sending',
      error: null,
      notes: [],
    };
    return this.exclusive(async () => {
      if (this.closed)
        return {
          status: 'refused',
          error: new AuthError(401, 'signed-out', 'Signed out.'),
          notes: [],
        };
      const ahead =
        draft.inOrder &&
        this.entries.some(
          (e) => e.assetId === entry.assetId && (e.state === 'waiting' || e.state === 'failed'),
        );
      this.entries.push(entry);
      if (ahead) {
        // Behind an earlier action of the same assetId: kept, never sent before it (sent by a drain).
        entry.state = 'waiting';
        entry.error = {
          title: 'Waiting for the action before it',
          body: 'Sent as soon as the earlier action has reached the server. Nothing is applied twice.',
          code: 'behind',
        };
        await this.persist();
        return { status: 'queued', entry };
      }
      await this.persist();
      return this.attempt(entry, true);
    });
  }

  /**
   * Sends what is waiting, oldest first (on start, when the connection returns, when the app comes to
   * the front, on **Retry now**). Stops at the first "no answer" (the connection is still down).
   */
  drain(): Promise<{ sent: number; waiting: number; failed: number }> {
    return this.exclusive(async () => {
      if (this.closed || !this.entries.some((e) => e.state === 'waiting')) return this.counts(0);
      this.draining = true;
      this.lastSent = [];
      this.emit();
      let sent = 0;
      try {
        const blocked = new Set<string>();
        for (const entry of [...this.entries]) {
          if (this.closed) break;
          if (!this.entries.includes(entry)) continue;
          if (entry.state !== 'waiting' || blocked.has(entry.assetId)) {
            blocked.add(entry.assetId);
            continue;
          }
          const outcome = await this.attempt(entry, false);
          if (outcome.status !== 'queued') this.settled(entry, outcome);
          if (outcome.status === 'done') {
            sent += 1;
            this.lastSent.push(entry.summary);
            continue;
          }
          blocked.add(entry.assetId);
          // No connection, or the server needs a newer app (ED-56): the rest waits too.
          if (
            outcome.status === 'queued' &&
            (entry.error?.code === 'network' || entry.error?.code === 'app-update-required')
          )
            break;
        }
      } finally {
        this.draining = false;
        this.emit();
      }
      return this.counts(sent);
    });
  }

  /** Removes an action without sending it (and its photo files). */
  discard(id: string): Promise<void> {
    return this.exclusive(async () => {
      const entry = this.entries.find((e) => e.id === id);
      if (!entry) return;
      this.entries = this.entries.filter((e) => e !== entry);
      await this.persist();
      for (const p of entry.photos) await this.deps.removeFile(p.uri);
      this.emit();
    });
  }

  /** Remembers who something was handed to (the picker's "Recent" list). */
  rememberPerson(person: RecentPerson): Promise<void> {
    return this.exclusive(async () => {
      this.recent = [person, ...this.recent.filter((p) => p.id !== person.id)].slice(0, MAX_RECENT);
      await this.persist();
    });
  }

  /** Sign-out or revocation: everything goes, with the tokens (M3-FLOW-03). */
  wipe(): Promise<void> {
    this.closed = true;
    this.entries = [];
    this.recent = [];
    this.emit();
    return this.exclusive(async () => {
      this.entries = [];
      this.recent = [];
      await this.deps.storage.clear();
      await this.deps.removeAllFiles();
      this.emit();
    });
  }

  // ----------------------------------------------------------------------------- internals

  private counts(sent: number) {
    return {
      sent,
      waiting: this.entries.filter((e) => e.state !== 'failed').length,
      failed: this.entries.filter((e) => e.state === 'failed').length,
    };
  }

  private exclusive<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async persist(): Promise<void> {
    if (this.closed) return;
    const file: OutboxFile = {
      version: 1,
      owner: this.deps.owner,
      entries: this.entries,
      recent: this.recent,
    };
    await this.deps.storage.write(JSON.stringify(file));
    this.emit();
  }

  private settled(entry: OutboxEntry, outcome: SubmitOutcome): void {
    for (const l of this.settledListeners) {
      try {
        l(entry, outcome);
      } catch {
        // a screen's listener never stops the drain
      }
    }
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const l of this.listeners) l(snap);
  }

  private async remove(entry: OutboxEntry, deleteFiles: boolean): Promise<void> {
    this.entries = this.entries.filter((e) => e !== entry);
    delete this.progress[entry.id];
    await this.persist();
    if (deleteFiles) for (const p of entry.photos) await this.deps.removeFile(p.uri);
  }

  private async keepWaiting(entry: OutboxEntry, err: unknown): Promise<SubmitOutcome> {
    entry.state = 'waiting';
    if (err instanceof UpdateRequiredError) {
      // Refused before anything was done (ED-56): kept with its key and body, sent after the update.
      entry.error = {
        title: 'Waiting for the app update',
        body: 'This server needs a newer version of the app. The action is kept on this phone and sent after you update.',
        status: 426,
        code: 'app-update-required',
      };
      await this.persist();
      return { status: 'queued', entry };
    }
    const explained = explainAction(entry.kind, err);
    entry.error = {
      title: explained.title,
      body: explained.body,
      ...(err instanceof NetworkError ? { code: 'network' } : {}),
      ...(errStatus(err) ? { status: errStatus(err)! } : {}),
      ...(errCode(err) && !(err instanceof NetworkError) ? { code: errCode(err)! } : {}),
    };
    await this.persist();
    return { status: 'queued', entry };
  }

  /** Uploads the photos that still need it; false = no connection (try again later). */
  private async resolvePhotos(entry: OutboxEntry): Promise<boolean> {
    for (const photo of entry.photos) {
      while (!photo.attachmentId && !photo.dropped) {
        try {
          const done = await this.deps.upload(entry, photo, (f) => {
            this.progress[entry.id] = f;
            this.emit();
          });
          photo.attachmentId = done.id;
          await this.persist();
        } catch (err) {
          const reason = err instanceof PhotoError ? err.reason : 'refused';
          if (reason === 'network') return false;
          if (reason === 'storage' && photo.failures + 1 < MAX_STORAGE_FAILURES) {
            // An expired or refused upload URL: start the photo over with a new create.
            photo.failures += 1;
            photo.createKey = this.deps.newKey();
            await this.persist();
            continue;
          }
          photo.dropped = err instanceof Error ? err.message : 'refused';
          entry.notes.push(
            reason === 'rejected'
              ? 'A photo was rejected by the file check and was left out.'
              : 'A photo could not be uploaded and was left out.',
          );
          await this.persist();
        }
      }
    }
    delete this.progress[entry.id];
    return true;
  }

  private freeze(entry: OutboxEntry): void {
    const ids = entry.photos
      .filter((p) => p.attachmentId && !p.dropped)
      .map((p) => p.attachmentId!);
    const { attachment_ids: _old, ...rest } = entry.body;
    entry.body = ids.length > 0 ? { ...rest, attachment_ids: ids } : rest;
    entry.frozen = true;
  }

  private async attempt(entry: OutboxEntry, fromSheet: boolean): Promise<SubmitOutcome> {
    entry.attempts += 1;
    entry.lastTriedAt = this.now();
    if (!entry.frozen) {
      if (!(await this.resolvePhotos(entry))) {
        return this.keepWaiting(entry, new NetworkError());
      }
      this.freeze(entry);
      // Written before the request leaves: every retry sends exactly this body under this key.
      await this.persist();
    }
    for (let round = 0; round < 2; round++) {
      try {
        const done = await this.deps.send(entry);
        const notes = [...entry.notes];
        await this.remove(entry, true);
        return { status: 'done', done, notes };
      } catch (err) {
        if (err instanceof NetworkError || isTransientRefusal(err)) {
          return this.keepWaiting(entry, err);
        }
        if (round === 0 && onlyPhotosRefused(err)) {
          // A photo the server will not link (rejected by the file check meanwhile, gone): the photo is
          // optional, so the action goes without it. Nothing was applied, so a new key is safe.
          const ids = (entry.body as { attachment_ids?: string[] }).attachment_ids ?? [];
          for (const index of refusedPhotoIndexes(err)) {
            const photo = entry.photos.find((p) => p.attachmentId === ids[index]);
            if (photo) photo.dropped = 'refused by the server';
          }
          entry.notes.push('A photo was refused by the server and was left out.');
          entry.key = this.deps.newKey();
          this.freeze(entry);
          await this.persist();
          continue;
        }
        if (err instanceof AuthError) {
          // Signed out meanwhile: the session wipes the queue.
          return this.keepWaiting(entry, err);
        }
        const explained = explainAction(entry.kind, err);
        if (fromSheet) {
          // Refused while the person is still at the sheet: never queued; the sheet shows why.
          await this.remove(entry, false);
          return { status: 'refused', error: err, notes: [...entry.notes], photos: entry.photos };
        }
        entry.state = 'failed';
        entry.error = {
          title: explained.title,
          body: explained.body,
          ...(errStatus(err) ? { status: errStatus(err)! } : {}),
          ...(errCode(err) ? { code: errCode(err)! } : {}),
        };
        await this.persist();
        return { status: 'refused', error: err, notes: [...entry.notes] };
      }
    }
    return this.keepWaiting(entry, new NetworkError());
  }
}

function errStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status > 0 ? status : undefined;
}

function errCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** "1 action waiting to send" (MOB-10). */
export function waitingText(count: number): string {
  return `${count} ${count === 1 ? 'action' : 'actions'} waiting to send`;
}
