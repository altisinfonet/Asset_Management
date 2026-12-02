import type { OutboxStorage } from './outbox';
import { StocktakeMemory } from './stocktake-memory';

function file(initial: string | null = null) {
  let text = initial;
  const storage: OutboxStorage & { text: () => string | null } = {
    text: () => text,
    read: async () => text,
    write: async (t) => {
      text = t;
    },
    clear: async () => {
      text = null;
    },
  };
  return storage;
}

describe('the stocktake memory (resume, decisions)', () => {
  it('keeps the current session and the choices across a restart of the app', async () => {
    const storage = file();
    const first = await StocktakeMemory.open(storage, 'srv user');
    await first.setCurrent('s1');
    await first.decide('s1', 'item-9', 'move', 'AT-00911');
    await first.decide('s1', 'item-8', 'flag', 'AT-00912');
    // the app is killed; a new start reads the file
    const again = await StocktakeMemory.open(storage, 'srv user');
    expect(again.currentId()).toBe('s1');
    expect(again.decisionsOf('s1')).toEqual({
      'item-9': { action: 'move', tag: 'AT-00911' },
      'item-8': { action: 'flag', tag: 'AT-00912' },
    });
    expect(again.decisionsOf('other')).toEqual({});
    // reopened once at that start, never again in the same run
    expect(again.takeResume()).toBe('s1');
    expect(again.takeResume()).toBeNull();
  });

  it('a session entered during this run is not a resume (only the one open when the app was killed)', async () => {
    const m = await StocktakeMemory.open(file(), 'o');
    await m.setCurrent('s9');
    expect(m.takeResume()).toBeNull();
    // left on purpose before the app was killed: nothing to reopen
    const storage = file();
    const first = await StocktakeMemory.open(storage, 'o');
    await first.setCurrent('s1');
    await first.setCurrent(null);
    expect((await StocktakeMemory.open(storage, 'o')).takeResume()).toBeNull();
  });

  it('a choice can change; forget drops a finished session and its choices', async () => {
    const storage = file();
    const m = await StocktakeMemory.open(storage, 'o');
    await m.setCurrent('s1');
    await m.decide('s1', 'i', 'move', 'AT-1');
    await m.decide('s1', 'i', 'ignore', 'AT-1');
    expect(m.decisionsOf('s1')).toEqual({ i: { action: 'ignore', tag: 'AT-1' } });
    await m.decide('s2', 'j', 'flag', null);
    await m.forget('s1');
    expect(m.currentId()).toBeNull();
    expect(m.snapshot().decisions).toEqual({ s2: { j: { action: 'flag', tag: null } } });
    expect(JSON.parse(storage.text()!).decisions).toEqual({
      s2: { j: { action: 'flag', tag: null } },
    });
  });

  it('a file of another server or sign-in, or a broken one, is wiped', async () => {
    const storage = file(
      JSON.stringify({ version: 1, owner: 'other', current: 's1', decisions: {} }),
    );
    const m = await StocktakeMemory.open(storage, 'me');
    expect(m.currentId()).toBeNull();
    expect(storage.text()).toBeNull();
    const broken = file('{not json');
    await StocktakeMemory.open(broken, 'me');
    expect(broken.text()).toBeNull();
  });

  it('a version 1 file (Move / Ignore / Flag, no reason) still loads; Check in here is kept with its reason', async () => {
    const storage = file(
      JSON.stringify({
        version: 1,
        owner: 'me',
        current: 's1',
        decisions: {
          s1: {
            a: { action: 'move', tag: 'AT-1' },
            b: { action: 'ignore', tag: null },
            c: { action: 'flag', tag: 'AT-3' },
            // a choice this app does not know is left out, the rest is kept
            d: { action: 'teleport', tag: 'AT-4' },
          },
        },
      }),
    );
    const m = await StocktakeMemory.open(storage, 'me');
    expect(m.currentId()).toBe('s1');
    expect(m.decisionsOf('s1')).toEqual({
      a: { action: 'move', tag: 'AT-1' },
      b: { action: 'ignore', tag: null },
      c: { action: 'flag', tag: 'AT-3' },
    });
    await m.decide('s1', 'e', 'check_in', 'MOB00019', 'checked_out');
    const written = JSON.parse(storage.text()!);
    expect(written.version).toBe(2);
    const again = await StocktakeMemory.open(storage, 'me');
    expect(again.decisionsOf('s1').e).toEqual({
      action: 'check_in',
      tag: 'MOB00019',
      reason: 'checked_out',
    });
    expect(again.decisionsOf('s1').a).toEqual({ action: 'move', tag: 'AT-1' });
  });

  it('sign-out wipes it; nothing is written after', async () => {
    const storage = file();
    const m = await StocktakeMemory.open(storage, 'me');
    const heard: Array<string | null> = [];
    m.subscribe((s) => heard.push(s.current));
    await m.setCurrent('s1');
    await m.wipe();
    expect(storage.text()).toBeNull();
    await m.setCurrent('s2');
    expect(storage.text()).toBeNull();
    expect(heard).toEqual(['s1', null, 's2']);
  });
});
