import { clock, KEEP, ScanTimings, summarizeTimings } from './scan-timings';

describe('ScanTimings', () => {
  it('keeps the newest first, the last 20 only, rounded, and logs each one', () => {
    const lines: string[] = [];
    const store = new ScanTimings((l) => lines.push(l));
    for (let i = 1; i <= KEEP + 5; i++) {
      store.record({ ms: i + 0.4, outcome: 'card', source: 'camera' });
    }
    const items = store.list();
    expect(items).toHaveLength(KEEP);
    expect(items[0]!.ms).toBe(KEEP + 5);
    expect(items[KEEP - 1]!.ms).toBe(6);
    expect(lines[0]).toBe('[scan] camera -> card in 1 ms');
  });

  it('tells subscribers, keeps the same list between changes and clears', () => {
    const store = new ScanTimings(() => undefined);
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.record({ ms: 300, outcome: 'not-found', source: 'manual' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.list()).toBe(store.list());
    store.clear();
    expect(store.list()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    store.record({ ms: 1, outcome: 'card', source: 'camera' });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('summarizeTimings', () => {
  const t = (ms: number) => ({ ms, outcome: 'card' as const, source: 'camera' as const, at: 0 });

  it('nothing yet', () => {
    expect(summarizeTimings([])).toBeNull();
  });

  it('the last five and the median of all', () => {
    expect(summarizeTimings([t(400), t(380), t(951)])).toBe(
      'Last 3: 400, 380, 951 ms · median of 3: 400 ms',
    );
    expect(summarizeTimings([1, 2, 3, 4, 5, 6].map(t))).toBe(
      'Last 5: 1, 2, 3, 4, 5 ms · median of 6: 4 ms',
    );
  });
});

describe('clock', () => {
  it('is monotonic enough to measure', () => {
    const a = clock();
    const b = clock();
    expect(b).toBeGreaterThanOrEqual(a);
  });
});
