import { ApiError } from '@assettracker/api-client';
import { AuthError, NetworkError } from './auth-client';
import { type CustodyDone, PhotoError } from './custody-api';
import { type DraftAction, Outbox, type OutboxDeps, type OutboxEntry, waitingText } from './outbox';

/** A storage that keeps the text, can "die" (drops writes after `kill()`, as a killed app would). */
function memoryStorage(initial: string | null = null) {
  let text = initial;
  let dead = false;
  return {
    get text() {
      return text;
    },
    kill() {
      dead = true;
    },
    read: jest.fn(async () => text),
    write: jest.fn(async (t: string) => {
      if (!dead) text = t;
    }),
    clear: jest.fn(async () => {
      if (!dead) text = null;
    }),
  };
}

const done = (assetId = 'a1'): CustodyDone => ({
  asset: { id: assetId } as never,
  assignment: { id: `as-${assetId}` } as never,
  etag: 'W/"2"',
  replayed: false,
});

let keys = 0;
function deps(over: Partial<OutboxDeps> = {}, storage = memoryStorage()) {
  const sent: Array<{ id: string; key: string; body: unknown; ifMatch: string | null }> = [];
  const send = jest.fn(async (e: OutboxEntry) => {
    sent.push({ id: e.assetId, key: e.key, body: e.body, ifMatch: e.ifMatch });
    return done(e.assetId);
  });
  const base: OutboxDeps = {
    storage,
    owner: 'https://s 1',
    send,
    upload: jest.fn(async () => ({ id: 'att-1' })),
    removeFile: jest.fn(async () => undefined),
    removeAllFiles: jest.fn(async () => undefined),
    newKey: () => `key-${++keys}`,
    newId: () => `id-${Math.random().toString(36).slice(2)}`,
    now: () => 1_000,
  };
  return { deps: { ...base, ...over }, storage, sent, send: (over.send ?? send) as jest.Mock };
}

const draft = (over: Partial<DraftAction> = {}): DraftAction => ({
  kind: 'checkout',
  assetId: 'a1',
  assetTag: 'AT-1',
  labelCode: 'L1',
  summary: 'Check out AT-1 to Ana',
  body: { person_id: 'p1' },
  key: 'sheet-key',
  ifMatch: 'W/"1"',
  photos: [],
  ...over,
});

const stored = (storage: { text: string | null }) =>
  storage.text ? (JSON.parse(storage.text) as { entries: OutboxEntry[]; owner: string }) : null;

beforeEach(() => {
  keys = 0;
});

describe('submit (online-first)', () => {
  it('sends at once with the sheet key and If-Match, and leaves nothing behind', async () => {
    const d = deps();
    const box = await Outbox.open(d.deps);
    const outcome = await box.submit(draft());
    expect(outcome.status).toBe('done');
    expect(d.sent).toEqual([
      { id: 'a1', key: 'sheet-key', body: { person_id: 'p1' }, ifMatch: 'W/"1"' },
    ]);
    expect(box.snapshot().entries).toEqual([]);
    expect(stored(d.storage)!.entries).toEqual([]);
  });

  it('is written to storage before the request leaves (state sending, body frozen)', async () => {
    const storage = memoryStorage();
    let seen: OutboxEntry[] | null = null;
    const d = deps(
      {
        send: jest.fn(async () => {
          seen = stored(storage)!.entries;
          return done();
        }),
      },
      storage,
    );
    const box = await Outbox.open(d.deps);
    await box.submit(draft());
    expect(seen).toHaveLength(1);
    expect(seen![0]).toMatchObject({ state: 'sending', frozen: true, key: 'sheet-key' });
  });

  it('no answer (network): kept, waiting, same key; never a refusal', async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    const outcome = await box.submit(draft());
    expect(outcome.status).toBe('queued');
    const [entry] = box.snapshot().entries;
    expect(entry).toMatchObject({ state: 'waiting', key: 'sheet-key', error: { code: 'network' } });
    expect(waitingText(1)).toBe('1 action waiting to send');
    expect(waitingText(2)).toBe('2 actions waiting to send');
  });

  it.each([
    [409, 'asset-already-checked-out'],
    [412, 'precondition-failed'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [422, 'validation'],
  ])('a %i refusal is never queued', async (status, code) => {
    const d = deps({
      send: jest.fn(async () => Promise.reject(new ApiError('x', status, { code }))),
    });
    const box = await Outbox.open(d.deps);
    const outcome = await box.submit(draft());
    expect(outcome.status).toBe('refused');
    expect(box.snapshot().entries).toEqual([]);
    expect(stored(d.storage)!.entries).toEqual([]);
  });

  it('the server still running the same key (409 in flight) is kept and tried again', async () => {
    const d = deps({
      send: jest.fn(async () =>
        Promise.reject(new ApiError('x', 409, { code: 'idempotency-key-in-flight' })),
      ),
    });
    const box = await Outbox.open(d.deps);
    expect((await box.submit(draft())).status).toBe('queued');
    expect(box.snapshot().entries[0]!.state).toBe('waiting');
  });
});

describe('replay', () => {
  it('drains with the SAME key, body and If-Match as the first attempt', async () => {
    let online = false;
    const d = deps();
    const send = jest.fn(async (e: OutboxEntry) => {
      d.sent.push({ id: e.assetId, key: e.key, body: e.body, ifMatch: e.ifMatch });
      if (!online) throw new NetworkError();
      return done();
    });
    const box = await Outbox.open({ ...d.deps, send });
    await box.submit(draft({ body: { person_id: 'p1', note: 'exam week' } }));
    await box.drain();
    online = true;
    const result = await box.drain();
    expect(result).toEqual({ sent: 1, waiting: 0, failed: 0 });
    expect(d.sent).toHaveLength(3);
    expect(new Set(d.sent.map((s) => JSON.stringify(s))).size).toBe(1);
    expect(box.snapshot().lastSent).toEqual(['Check out AT-1 to Ana']);
  });

  it('an app killed while sending: a new queue from storage sends it again with the same key', async () => {
    const storage = memoryStorage();
    const first = deps(
      { send: jest.fn(() => new Promise<CustodyDone>(() => undefined)) }, // never answers
      storage,
    );
    const dying = await Outbox.open(first.deps);
    void dying.submit(draft());
    await new Promise((r) => setTimeout(r, 0));
    storage.kill(); // the process is gone: nothing more is written
    expect(stored(storage)!.entries[0]).toMatchObject({ state: 'sending', key: 'sheet-key' });

    const restarted = memoryStorage(storage.text);
    const second = deps({}, restarted);
    const box = await Outbox.open(second.deps);
    expect(box.snapshot().entries[0]!.state).toBe('waiting');
    await box.drain();
    expect(second.sent).toEqual([
      { id: 'a1', key: 'sheet-key', body: { person_id: 'p1' }, ifMatch: 'W/"1"' },
    ]);
    expect(stored(restarted)!.entries).toEqual([]);
  });

  it('keeps the order per asset: a later action of the same asset waits behind an earlier one', async () => {
    let online = false;
    const order: string[] = [];
    const d = deps();
    const box = await Outbox.open({
      ...d.deps,
      send: jest.fn(async (e: OutboxEntry) => {
        if (!online) throw new NetworkError();
        order.push(`${e.assetId}:${e.kind}`);
        return done(e.assetId);
      }),
    });
    await box.submit(draft({ assetId: 'a1', kind: 'checkout', key: 'k1' }));
    await box.submit(draft({ assetId: 'b2', kind: 'checkout', key: 'k2' }));
    await box.submit(draft({ assetId: 'a1', kind: 'checkin', key: 'k3', body: {} }));
    online = true;
    await box.drain();
    expect(order).toEqual(['a1:checkout', 'b2:checkout', 'a1:checkin']);
  });

  it('a refusal on replay is kept as failed (with why) and blocks that asset only', async () => {
    let online = false;
    const order: string[] = [];
    const d = deps();
    const box = await Outbox.open({
      ...d.deps,
      send: jest.fn(async (e: OutboxEntry) => {
        if (!online) throw new NetworkError();
        order.push(e.key);
        if (e.key === 'k1') throw new ApiError('x', 409, { code: 'asset-already-checked-out' });
        return done(e.assetId);
      }),
    });
    await box.submit(draft({ assetId: 'a1', key: 'k1' }));
    await box.submit(draft({ assetId: 'a1', key: 'k2', kind: 'transfer' }));
    await box.submit(draft({ assetId: 'b2', key: 'k3' }));
    online = true;
    const result = await box.drain();
    expect(order).toEqual(['k1', 'k3']);
    expect(result).toEqual({ sent: 1, waiting: 1, failed: 1 });
    const [failed, blocked] = box.snapshot().entries;
    expect(failed).toMatchObject({
      key: 'k1',
      state: 'failed',
      error: { title: 'Already checked out' },
    });
    expect(blocked).toMatchObject({ key: 'k2', state: 'waiting' });
  });

  it('stops at the first "no answer" (the connection is still down)', async () => {
    const send = jest.fn(async () => Promise.reject(new NetworkError()));
    const d = deps({ send });
    const box = await Outbox.open(d.deps);
    await box.submit(draft({ assetId: 'a1' }));
    await box.submit(draft({ assetId: 'b2' }));
    send.mockClear();
    await box.drain();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('signed out during a drain: kept (the session wipes the queue)', async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    await box.submit(draft());
    const auth = deps({
      send: jest.fn(async () => Promise.reject(new AuthError(401, 'device-signed-out', 'x'))),
    });
    const again = await Outbox.open({ ...auth.deps, storage: d.storage });
    await again.drain();
    expect(again.snapshot().entries[0]!.state).toBe('waiting');
  });
});

describe('photos', () => {
  const photo = {
    uri: 'file:///doc/outbox/photos/p.jpg',
    size: 300,
    filename: 'photo.jpg',
    contentType: 'image/jpeg',
    createKey: 'create-1',
  };

  it('an already uploaded photo goes in attachment_ids; the file is deleted after success', async () => {
    const d = deps();
    const box = await Outbox.open(d.deps);
    await box.submit(draft({ photos: [{ ...photo, attachmentId: 'att-9' }] }));
    expect(d.sent[0]!.body).toEqual({ person_id: 'p1', attachment_ids: ['att-9'] });
    expect(d.deps.upload).not.toHaveBeenCalled();
    expect(d.deps.removeFile).toHaveBeenCalledWith(photo.uri);
  });

  it('a photo taken offline is uploaded first, then the action is sent with it', async () => {
    let online = false;
    const d = deps();
    const upload = jest.fn(async () => {
      if (!online) throw new PhotoError('network', 'offline');
      return { id: 'att-2' };
    });
    const box = await Outbox.open({ ...d.deps, upload });
    expect((await box.submit(draft({ photos: [photo] }))).status).toBe('queued');
    expect(d.sent).toEqual([]); // the action never left without its photo
    expect(box.snapshot().entries[0]!.frozen).toBe(false);
    online = true;
    await box.drain();
    expect(d.sent).toEqual([
      {
        id: 'a1',
        key: 'sheet-key',
        body: { person_id: 'p1', attachment_ids: ['att-2'] },
        ifMatch: 'W/"1"',
      },
    ]);
  });

  it('a photo the server refuses never blocks the action (left out, with a note)', async () => {
    const d = deps({
      upload: jest.fn(async () => Promise.reject(new PhotoError('refused', 'too large'))),
    });
    const box = await Outbox.open(d.deps);
    const outcome = await box.submit(draft({ photos: [photo] }));
    expect(outcome).toMatchObject({
      status: 'done',
      notes: ['A photo could not be uploaded and was left out.'],
    });
    expect(d.sent[0]!.body).toEqual({ person_id: 'p1' });
  });

  it('a failed PUT (expired upload URL) starts the photo over with a new create key, up to 3 times', async () => {
    const keysSeen: string[] = [];
    const upload = jest.fn(async (_e: OutboxEntry, p: { createKey: string }) => {
      keysSeen.push(p.createKey);
      if (keysSeen.length < 3) throw new PhotoError('storage', 'storage answered 403');
      return { id: 'att-3' };
    });
    const d = deps({ upload: upload as never });
    const box = await Outbox.open(d.deps);
    await box.submit(draft({ photos: [photo] }));
    expect(keysSeen).toEqual(['create-1', 'key-1', 'key-2']);
    expect(d.sent[0]!.body).toEqual({ person_id: 'p1', attachment_ids: ['att-3'] });
  });

  it('a photo refused by the custody request (422 /attachment_ids/0): resent once without it, new key', async () => {
    const d = deps();
    const send = jest.fn(async (e: OutboxEntry) => {
      d.sent.push({ id: e.assetId, key: e.key, body: e.body, ifMatch: e.ifMatch });
      if ((e.body as { attachment_ids?: string[] }).attachment_ids) {
        throw new ApiError('x', 422, {
          code: 'validation',
          errors: [{ pointer: '/attachment_ids/0', message: 'rejected', code: 'rejected' }],
        });
      }
      return done();
    });
    const box = await Outbox.open({ ...d.deps, send });
    const outcome = await box.submit(draft({ photos: [{ ...photo, attachmentId: 'att-bad' }] }));
    expect(outcome.status).toBe('done');
    expect(d.sent.map((s) => [s.key, s.body])).toEqual([
      ['sheet-key', { person_id: 'p1', attachment_ids: ['att-bad'] }],
      ['key-1', { person_id: 'p1' }],
    ]);
  });
});

describe('the queue file', () => {
  it('discard removes the action and its photo files', async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    await box.submit(
      draft({
        photos: [
          {
            uri: 'file:///doc/outbox/photos/x.jpg',
            size: 1,
            filename: 'x.jpg',
            contentType: 'image/jpeg',
            createKey: 'c',
            attachmentId: 'att',
          },
        ],
      }),
    );
    expect(box.ownsFile('file:///doc/outbox/photos/x.jpg')).toBe(true);
    await box.discard(box.snapshot().entries[0]!.id);
    expect(box.snapshot().entries).toEqual([]);
    expect(d.deps.removeFile).toHaveBeenCalledWith('file:///doc/outbox/photos/x.jpg');
  });

  it('wipe (sign-out) deletes the file and every photo; nothing more is sent', async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    await box.submit(draft());
    await box.rememberPerson({ id: 'p1', label: 'Ana' });
    await box.wipe();
    expect(d.storage.text).toBeNull();
    expect(d.deps.removeAllFiles).toHaveBeenCalled();
    expect(box.snapshot().entries).toEqual([]);
    expect(box.recentPeople()).toEqual([]);
    expect((await box.submit(draft())).status).toBe('refused');
  });

  it("another sign-in's or another server's queue is wiped, never sent", async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    await box.submit(draft());
    const other = deps({}, memoryStorage(d.storage.text));
    const mine = await Outbox.open({ ...other.deps, owner: 'https://s 2' });
    expect(mine.snapshot().entries).toEqual([]);
    await mine.drain();
    expect(other.sent).toEqual([]);
    expect(other.storage.text).toBeNull();
    expect(other.deps.removeAllFiles).toHaveBeenCalled();
  });

  it('an unreadable file is wiped', async () => {
    const d = deps({}, memoryStorage('{not json'));
    const box = await Outbox.open(d.deps);
    expect(box.snapshot().entries).toEqual([]);
    expect(d.storage.text).toBeNull();
  });

  it('holds only the minimum: no token, ids and the note only', async () => {
    const d = deps({ send: jest.fn(async () => Promise.reject(new NetworkError())) });
    const box = await Outbox.open(d.deps);
    await box.submit(draft());
    const text = d.storage.text!;
    expect(text).not.toMatch(/atm_|atr_|Bearer|password/i);
    expect(Object.keys(JSON.parse(text))).toEqual(['version', 'owner', 'entries', 'recent']);
  });

  it('remembers the last five people, most recent first', async () => {
    const d = deps();
    const box = await Outbox.open(d.deps);
    for (const n of [1, 2, 3, 4, 5, 6, 2])
      await box.rememberPerson({ id: `p${n}`, label: `P${n}` });
    expect(box.recentPeople().map((p) => p.id)).toEqual(['p2', 'p6', 'p5', 'p4', 'p3']);
    const again = await Outbox.open({ ...d.deps });
    expect(again.recentPeople()).toHaveLength(5);
  });
});
