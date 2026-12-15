import { reloadAppAsync } from 'expo';
import { I18nManager, type TextStyle } from 'react-native';
import { KEYS, type KeyValueStore, secureStore } from '@/lib/storage';

/**
 * The layout direction of the phone (step 3 of the plan, decision 37): Arabic (`dir: 'rtl'` in ./languages) needs
 * the whole layout mirrored. React Native mirrors through `I18nManager`, natively, and only from the next start of
 * the JavaScript: `forceRTL` is remembered by the phone, `I18nManager.isRTL` keeps its value until the app
 * reloads. So when the language the app shows has another direction than the layout, this module sets the
 * direction and reloads the app once (`reloadAppAsync` of the `expo` package: works in Expo Go, in development and
 * in a store build; no extra package).
 *
 * Called by `applyMe` (./index) when a `Me` arrives and by the session when the phone is signed out (English, left
 * to right). Never during loading or an organisation switch: the language is not known then, and flipping to the
 * left-to-right of the signed-out English would cost an Arabic user two reloads at every start.
 *
 * Loop guard: before reloading it writes which direction it reloaded for, and when (`KEYS.directionReload`). If the
 * layout still has the other direction after that reload (a phone that ignores the setting), it does not reload
 * again for 10 minutes: the app stays usable in the wrong direction instead of restarting for ever. The note is
 * removed once the direction matches.
 */
export type Direction = 'ltr' | 'rtl';

/** `reloading`: the app is about to restart; `gave-up`: already reloaded for this direction (loop guard). */
export type DirectionOutcome = 'matching' | 'reloading' | 'gave-up' | 'busy';

export const DIRECTION_RELOAD_KEY = KEYS.directionReload;
/** How long a reload for a direction counts as "just tried" (the loop guard). */
export const RELOAD_GUARD_MS = 10 * 60 * 1000;

export interface DirectionDeps {
  /** The layout direction the app runs with now (`I18nManager.isRTL`). */
  isRTL: () => boolean;
  allowRTL: (allow: boolean) => void;
  forceRTL: (force: boolean) => void;
  /** Restart the JavaScript (the native direction applies from then on). */
  reload: (reason: string) => Promise<void> | void;
  store: KeyValueStore;
  now: () => number;
}

interface ReloadNote {
  dir: Direction;
  at: number;
}

function readNote(raw: string | null): ReloadNote | null {
  if (!raw) return null;
  try {
    const note = JSON.parse(raw) as Partial<ReloadNote>;
    return (note.dir === 'ltr' || note.dir === 'rtl') && typeof note.at === 'number'
      ? { dir: note.dir, at: note.at }
      : null;
  } catch {
    return null;
  }
}

/** A direction sync with its own state; the app uses `syncLayoutDirection`, tests build their own. */
export function createDirectionSync(
  deps: DirectionDeps,
): (dir: Direction) => Promise<DirectionOutcome> {
  let busy = false;
  let noteCleared = false;
  return async (dir) => {
    const wantRTL = dir === 'rtl';
    if (busy) return 'busy';
    busy = true;
    try {
      if (deps.isRTL() === wantRTL) {
        if (!noteCleared) {
          noteCleared = true;
          if (await deps.store.get(DIRECTION_RELOAD_KEY))
            await deps.store.remove(DIRECTION_RELOAD_KEY);
        }
        return 'matching';
      }
      const note = readNote(await deps.store.get(DIRECTION_RELOAD_KEY));
      if (note && note.dir === dir && deps.now() - note.at < RELOAD_GUARD_MS) {
        if (__DEV__)
          console.warn(`[direction] still not ${dir} after a reload; not reloading again`);
        return 'gave-up';
      }
      await deps.store.set(DIRECTION_RELOAD_KEY, JSON.stringify({ dir, at: deps.now() }));
      // allowRTL follows the language too: allowed, React Native would also mirror an English app on a phone set
      // to Arabic (the phone's own language), and the next start would find the direction wrong again.
      deps.allowRTL(wantRTL);
      deps.forceRTL(wantRTL);
      await deps.reload(`layout direction: ${dir}`);
      return 'reloading';
    } catch {
      // the store or the reload failed: keep the current layout, try again with the next `Me`
      return 'matching';
    } finally {
      busy = false;
    }
  };
}

/** The app's direction sync (React Native's `I18nManager`, the secure store, `reloadAppAsync`). */
export const syncLayoutDirection = createDirectionSync({
  isRTL: () => I18nManager.isRTL,
  allowRTL: (allow) => I18nManager.allowRTL(allow),
  forceRTL: (force) => I18nManager.forceRTL(force),
  reload: (reason) => reloadAppAsync(reason),
  store: secureStore,
  now: () => Date.now(),
});

// ------------------------------------------------------------------ icons and left-to-right content

/**
 * Feather icons that point along the reading direction and so mirror in a right-to-left layout (Material's
 * bidirectionality guidance): arrows, chevrons, "go"/"send", sign in/out. Not mirrored, on purpose: checks and
 * crosses, clocks and circular arrows (refresh, undo: a clock turns the same way in every script), media controls,
 * the camera, scan/QR/barcode shapes, logos and every symmetric icon.
 */
export const DIRECTIONAL_ICONS: ReadonlySet<string> = new Set([
  'arrow-left',
  'arrow-right',
  'arrow-up-left',
  'arrow-up-right',
  'arrow-down-left',
  'arrow-down-right',
  'arrow-left-circle',
  'arrow-right-circle',
  'chevron-left',
  'chevron-right',
  'chevrons-left',
  'chevrons-right',
  'corner-down-left',
  'corner-down-right',
  'corner-left-down',
  'corner-left-up',
  'corner-right-down',
  'corner-right-up',
  'corner-up-left',
  'corner-up-right',
  'external-link',
  'log-in',
  'log-out',
  'send',
]);

/** Whether an icon mirrors in a right-to-left layout. */
export function mirrorsInRtl(name: string): boolean {
  return DIRECTIONAL_ICONS.has(name);
}

/** The flip of a directional icon in a right-to-left layout (`style` of the icon), else undefined. */
export function iconMirror(name: string, rtl: boolean = I18nManager.isRTL): TextStyle | undefined {
  return rtl && mirrorsInRtl(name) ? { transform: [{ scaleX: -1 }] } : undefined;
}

const LRI = '\u2066';
const PDI = '\u2069';

/**
 * Text that must read left to right whatever the layout, shown on its own (an e-mail address, a phone number, a
 * server address): wrapped in Unicode's LEFT-TO-RIGHT ISOLATE in a right-to-left layout, unchanged otherwise. (In
 * a right-to-left paragraph `+91 98765 43210` would otherwise show its groups in reverse order; `writingDirection`
 * is iOS only.) A value inside a translated sentence is isolated by the translator (`interpolate`).
 */
export function ltrIsolate(text: string, rtl: boolean = I18nManager.isRTL): string {
  return rtl && text ? `${LRI}${text}${PDI}` : text;
}
