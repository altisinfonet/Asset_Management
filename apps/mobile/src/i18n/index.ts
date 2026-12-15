import { useSyncExternalStore } from 'react';
import { syncLayoutDirection } from './direction';
import { LANGUAGES } from './languages';
import { resolveLocale, type LocaleChoice } from './locale';
import { createTranslator, type Translator, type TranslationValues } from './translator';
import type { TranslationKey } from './messages/en';

export type { TranslationKey, Messages, Catalogue } from './messages/en';
export type { I18nConfig, Translator, TranslationValues } from './translator';
export { createTranslator } from './translator';
export { LANGUAGES, availableLanguage, directionOf } from './languages';
export {
  iconMirror,
  ltrIsolate,
  mirrorsInRtl,
  syncLayoutDirection,
  type Direction,
} from './direction';
export {
  deviceLocales,
  readMeLocale,
  resolveLocale,
  setDeviceLocalesForTests,
  type LocaleChoice,
  type MeLocale,
} from './locale';

/**
 * The phone's current translator. Like the time zones of `@/lib/time-zone` it is set by the session from the
 * `Me` it loads (`applyMe`), and starts from the phone's own language before that (signed out, loading).
 *
 *  - Components: `const i18n = useI18n();` then `i18n.t('scan.title')`, `i18n.formatNumber(n)`. The hook
 *    re-renders when the language changes. (`t` is the theme in most screens, hence `i18n.t`.)
 *  - Code outside React (error mappings, notices built in `src/lib`): `t('problems.notFound')` from this module,
 *    called when the text is needed (never stored in a module-level constant, or it would keep the first language).
 */
interface State {
  choice: LocaleChoice;
  timeZone: string | undefined;
  translator: Translator;
}

function build(choice: LocaleChoice, timeZone: string | undefined): State {
  const catalogue = LANGUAGES.find((l) => l.code === choice.language)?.catalogue;
  return {
    choice,
    timeZone,
    translator: createTranslator(
      {
        language: choice.language,
        locale: choice.locale,
        dir: choice.dir,
        ...(timeZone ? { timeZone } : {}),
      },
      catalogue,
    ),
  };
}

let state: State = build(resolveLocale(null), undefined);
const listeners = new Set<() => void>();

function publish(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * Called by the session with the `Me` it loaded (null when signed out) and the person's effective time zone
 * (`effectiveZone()` of `@/lib/time-zone`). Re-renders every `useI18n()` only when something changed.
 *
 * With a `Me`, the layout direction follows the language (./direction: Arabic mirrors the layout, which takes one
 * reload of the app). Without one (loading, signed out, switching organisation) the direction is left alone here;
 * the session sets left to right once the phone is really signed out (`syncLayoutDirection('ltr')`).
 */
export function applyMe(me: unknown, timeZone: string | null = null): void {
  const choice = resolveLocale(me);
  const zone = timeZone ?? undefined;
  const same =
    choice.language === state.choice.language &&
    choice.locale === state.choice.locale &&
    zone === state.timeZone;
  if (!same) publish(build(choice, zone));
  if (me) void syncLayoutDirection(choice.dir);
}

/** The current translator (outside React). */
export function i18n(): Translator {
  return state.translator;
}

/** The text of `key` in the current language (outside React; components use `useI18n()`). */
export function t(key: TranslationKey, values?: TranslationValues): string {
  return state.translator.t(key, values);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => state.translator;

/** The current translator; the component re-renders when the language, the locale or the time zone change. */
export function useI18n(): Translator {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Tests only: back to the phone's own language, no time zone. */
export function resetI18nForTests(): void {
  publish(build(resolveLocale(null), undefined));
}
