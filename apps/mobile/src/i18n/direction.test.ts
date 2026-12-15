import { I18nManager } from 'react-native';
import {
  createDirectionSync,
  DIRECTION_RELOAD_KEY,
  type DirectionDeps,
  iconMirror,
  ltrIsolate,
  mirrorsInRtl,
  RELOAD_GUARD_MS,
} from './direction';
import { LANGUAGES, directionOf } from './languages';
import { createTranslator } from './translator';

/**
 * A phone in memory: `isRTL` is what the layout runs with (it changes only at a "reload", as in React Native),
 * `forced` what forceRTL last set, the store survives reloads like the secure store does.
 */
function phone(startRTL = false) {
  const data = new Map<string, string>();
  const state = {
    isRTL: startRTL,
    forced: startRTL,
    allowed: startRTL,
    reloads: 0,
    clock: 1_000_000,
  };
  const deps: DirectionDeps = {
    isRTL: () => state.isRTL,
    allowRTL: jest.fn((allow: boolean) => {
      state.allowed = allow;
    }),
    forceRTL: jest.fn((force: boolean) => {
      state.forced = force;
    }),
    reload: jest.fn(() => {
      state.reloads += 1;
    }),
    store: {
      get: async (key) => data.get(key) ?? null,
      set: async (key, value) => {
        data.set(key, value);
      },
      remove: async (key) => {
        data.delete(key);
      },
    },
    now: () => state.clock,
  };
  /** The app restarts: the native direction becomes what was forced (or, `ignore`, stays as it was). */
  const restart = (ignore = false) => {
    if (!ignore) state.isRTL = state.forced && state.allowed;
    return createDirectionSync(deps);
  };
  return { deps, state, data, sync: createDirectionSync(deps), restart };
}

describe('the layout direction (step 3: Arabic mirrors the layout)', () => {
  it('Arabic is right to left in the languages table and has its texts (0.8.2)', () => {
    expect(directionOf('ar')).toBe('rtl');
    expect(directionOf('ar-EG')).toBe('rtl');
    const ar = LANGUAGES.find((l) => l.code === 'ar');
    expect(ar?.available).toBe(true);
    expect(ar?.catalogue).toBeDefined();
    expect(LANGUAGES.filter((l) => l.code !== 'ar').every((l) => l.dir === 'ltr')).toBe(true);
  });

  it('a right-to-left language forces RTL and reloads the app once', async () => {
    const p = phone(false);
    await expect(p.sync('rtl')).resolves.toBe('reloading');
    expect(p.deps.allowRTL).toHaveBeenCalledWith(true);
    expect(p.deps.forceRTL).toHaveBeenCalledWith(true);
    expect(p.deps.reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(p.data.get(DIRECTION_RELOAD_KEY)!)).toEqual({ dir: 'rtl', at: 1_000_000 });

    // after the reload the layout is right to left: nothing more happens, and the note is gone
    const next = p.restart();
    expect(p.state.isRTL).toBe(true);
    await expect(next('rtl')).resolves.toBe('matching');
    expect(p.deps.reload).toHaveBeenCalledTimes(1);
    expect(p.data.has(DIRECTION_RELOAD_KEY)).toBe(false);
  });

  it('does nothing when the layout already has the direction', async () => {
    const p = phone(false);
    await expect(p.sync('ltr')).resolves.toBe('matching');
    await expect(p.sync('ltr')).resolves.toBe('matching');
    expect(p.deps.forceRTL).not.toHaveBeenCalled();
    expect(p.deps.reload).not.toHaveBeenCalled();
  });

  it('back to left to right (signed out, or another language): RTL is switched off and not allowed', async () => {
    const p = phone(true);
    await expect(p.sync('ltr')).resolves.toBe('reloading');
    // not allowed either: else an English app on a phone set to Arabic would be mirrored again
    expect(p.deps.allowRTL).toHaveBeenCalledWith(false);
    expect(p.deps.forceRTL).toHaveBeenCalledWith(false);
    expect(p.deps.reload).toHaveBeenCalledTimes(1);
    await expect(p.restart()('ltr')).resolves.toBe('matching');
    expect(p.state.isRTL).toBe(false);
  });

  it('never loops: if the direction did not change after the reload, it does not reload again', async () => {
    const p = phone(false);
    await p.sync('rtl');
    const afterIgnoredReload = p.restart(true);
    expect(p.state.isRTL).toBe(false);
    await expect(afterIgnoredReload('rtl')).resolves.toBe('gave-up');
    await expect(p.restart(true)('rtl')).resolves.toBe('gave-up');
    expect(p.deps.reload).toHaveBeenCalledTimes(1);

    // much later (a new start, a new sign-in) it may try once more
    p.state.clock += RELOAD_GUARD_MS + 1;
    await expect(p.restart(true)('rtl')).resolves.toBe('reloading');
    expect(p.deps.reload).toHaveBeenCalledTimes(2);
  });

  it('one reload at a time: a second Me while the first sync runs does not reload twice', async () => {
    const p = phone(false);
    const [a, b] = await Promise.all([p.sync('rtl'), p.sync('rtl')]);
    expect([a, b].sort()).toEqual(['busy', 'reloading']);
    expect(p.deps.reload).toHaveBeenCalledTimes(1);
  });

  it('a failing store or reload keeps the current layout instead of throwing', async () => {
    const p = phone(false);
    p.deps.store.set = async () => {
      throw new Error('locked');
    };
    await expect(p.sync('rtl')).resolves.toBe('matching');
    expect(p.deps.reload).not.toHaveBeenCalled();
  });

  it('a pseudo right-to-left catalogue (a stand-in, never shipped) isolates the values in its sentences', () => {
    const tr = createTranslator(
      { language: 'xx', locale: 'en', dir: 'rtl' },
      { scan: { last: { label: '{item} - {title}' } } },
    );
    expect(tr.t('scan.last.label', { item: 'AT-0042', title: 'Laptop' })).toBe(
      '\u2068AT-0042\u2069 - \u2068Laptop\u2069',
    );
    // left-to-right languages are untouched
    expect(
      createTranslator({ dir: 'ltr' }).t('scan.last.label', { item: 'AT-1', title: 'x' }),
    ).not.toMatch(/[⁦-\u2069]/);
  });
});

describe('icons and left-to-right content in a right-to-left layout', () => {
  it('mirrors the icons that point along the reading direction', () => {
    for (const name of [
      'chevron-right',
      'chevron-left',
      'arrow-left',
      'arrow-right',
      'log-out',
      'send',
    ])
      expect(iconMirror(name, true)).toEqual({ transform: [{ scaleX: -1 }] });
  });

  it('never mirrors checks, clocks, circular arrows, the camera or the scan shapes', () => {
    for (const name of [
      'check',
      'x',
      'clock',
      'refresh-cw',
      'rotate-ccw',
      'camera',
      'maximize',
      'play',
      'search',
    ])
      expect(mirrorsInRtl(name)).toBe(false);
  });

  it('leaves every icon alone in a left-to-right layout', () => {
    expect(iconMirror('chevron-right', false)).toBeUndefined();
    // the test runs left to right, as the app does today
    expect(I18nManager.isRTL).toBe(false);
    expect(iconMirror('chevron-right')).toBeUndefined();
  });

  it('keeps an address or a phone number left to right only in a right-to-left layout', () => {
    expect(ltrIsolate('+91 98765 43210', true)).toBe('⁦+91 98765 43210\u2069');
    expect(ltrIsolate('ana@example.com', false)).toBe('ana@example.com');
    expect(ltrIsolate('', true)).toBe('');
  });
});
