import { availableLanguage, baseLanguage, directionOf, SOURCE_LANGUAGE } from './languages';

/**
 * Which language and regional format the phone uses.
 *
 * 1. The server's choice for the person (`effective_language` / `effective_locale` of `GET /v1/auth/me`: their
 *    own setting, else the organisation's default). These fields arrive with 0.8.0's language settings; until the
 *    contract has them the adapter below simply finds nothing (it feature-detects the fields, so no change is
 *    needed here when they appear).
 * 2. Else English texts (since step 2 of the plan: the phone's own language is not used for texts, because only the
 *    server knows which languages the operator switched on) in the phone's own region.
 * A language the phone has no catalogue for yet falls back to English texts; the regional format still follows
 * the person (an English text with Indian dates is fine; German month names inside English sentences are not, so
 * a device format is only used whole when its language is the one shown).
 */
export interface LocaleChoice {
  language: string;
  locale: string;
  dir: 'ltr' | 'rtl';
}

/** What `Me` says about the person's language, when the server sends it. */
export interface MeLocale {
  language?: string;
  locale?: string;
}

let deviceOverride: readonly string[] | null = null;

/**
 * The phone's preferred locales, best first. Read from the JavaScript engine's default locale (Hermes follows
 * the phone's language and region; no extra package). Step 2 of the plan adds `expo-localization` for the
 * full preference list and the per-app language of Android 13+ and iOS.
 */
export function deviceLocales(): readonly string[] {
  if (deviceOverride) return deviceOverride;
  try {
    const locale = new Intl.DateTimeFormat().resolvedOptions().locale;
    return locale ? [locale] : [];
  } catch {
    return [];
  }
}

/** Tests only: pretend the phone is set to these locales (null: the real ones). */
export function setDeviceLocalesForTests(locales: readonly string[] | null): void {
  deviceOverride = locales;
}

/** A tag `Intl` accepts, canonicalised (`en-in` -> `en-IN`), or undefined. */
export function validLocale(tag: unknown): string | undefined {
  if (typeof tag !== 'string' || !tag.trim()) return undefined;
  const dashed = tag.trim().replace(/_/g, '-');
  if (typeof Intl.getCanonicalLocales !== 'function') {
    // an engine without it: accept `ll`, `ll-RR`, `ll-Ssss-RR` and canonicalise the case by hand
    const m = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i.exec(dashed);
    if (!m) return undefined;
    const script = m[2] ? `-${m[2][0]!.toUpperCase()}${m[2].slice(1).toLowerCase()}` : '';
    return `${m[1]!.toLowerCase()}${script}${m[3] ? `-${m[3].toUpperCase()}` : ''}`;
  }
  try {
    return Intl.getCanonicalLocales(dashed)[0];
  } catch {
    return undefined;
  }
}

/**
 * The adapter for `Me` (0.8.0): reads `effective_language` and `effective_locale` when present. Takes `unknown`
 * on purpose: the generated `Me` type of the contract this phone was built with may not have them yet.
 */
export function readMeLocale(me: unknown): MeLocale {
  if (typeof me !== 'object' || me === null) return {};
  const fields = me as { effective_language?: unknown; effective_locale?: unknown };
  const out: MeLocale = {};
  const language = validLocale(fields.effective_language);
  if (language) out.language = baseLanguage(language);
  const locale = validLocale(fields.effective_locale);
  if (locale) out.locale = locale;
  return out;
}

/** The region of a tag (`en-IN` -> `IN`), or undefined. */
function regionOf(tag: string): string | undefined {
  try {
    return new Intl.Locale(tag).region;
  } catch {
    return /^[a-z]{2,3}[-_]([A-Z]{2}|\d{3})\b/i.exec(tag)?.[1]?.toUpperCase();
  }
}

/** Decide the language and the formatting locale from `Me` (or null) and the phone's locales. */
export function resolveLocale(
  me: unknown,
  device: readonly string[] = deviceLocales(),
): LocaleChoice {
  const server = readMeLocale(me);
  const deviceTags = device.map(validLocale).filter((tag): tag is string => !!tag);
  // Step 2 (plan decision 37): only the server knows which languages the operator switched on, and `Me` sends only
  // such a language; the phone's own language therefore never picks the texts (signed out: English), only the region.
  const language = availableLanguage(server.language)?.code ?? SOURCE_LANGUAGE;

  let locale = server.locale;
  if (!locale) {
    const sameLanguage = deviceTags.find((tag) => baseLanguage(tag) === language);
    const region = deviceTags[0] ? regionOf(deviceTags[0]) : undefined;
    locale = sameLanguage ?? validLocale(region ? `${language}-${region}` : language) ?? language;
  }
  return { language, locale, dir: directionOf(language) };
}
