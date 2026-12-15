import { en, type Catalogue } from './messages/en';
import { es } from './messages/es';
import { fr } from './messages/fr';

/**
 * The languages of plan decision 37 and what the phone has of each. Adding a language to the phone is:
 *  1. add its catalogue (`messages/<code>.ts`, the English shape with the texts translated; a missing text falls
 *     back to English), and
 *  2. here, set `catalogue` to it and flip `available` to true.
 * No screen changes. docs/engineering/translations-mobile.md has the whole checklist (the native permission texts
 * of the stores are separate).
 */
export interface Language {
  code: string;
  /** The name in English (docs, logs). */
  name: string;
  /** Writing direction; `rtl` needs the mirrored layout (step 3 of the plan) before it is switched on. */
  dir: 'ltr' | 'rtl';
  /** Shown to people: only when true and a catalogue is set. */
  available: boolean;
  catalogue?: Catalogue;
}

export const LANGUAGES: readonly Language[] = [
  { code: 'en', name: 'English', dir: 'ltr', available: true, catalogue: en },
  { code: 'hi', name: 'Hindi', dir: 'ltr', available: false },
  // `available` stays false: signed out, the phone falls back to its own language without asking `GET /v1/languages`
  // whether the operator switched Spanish on (docs/engineering/translations-mobile.md, section 3)
  { code: 'es', name: 'Spanish', dir: 'ltr', available: false, catalogue: es },
  { code: 'fr', name: 'French', dir: 'ltr', available: false, catalogue: fr },
  { code: 'de', name: 'German', dir: 'ltr', available: false },
  { code: 'ar', name: 'Arabic', dir: 'rtl', available: false },
];

export const SOURCE_LANGUAGE = 'en';

/** The base language of a tag (`en-IN` -> `en`, `pt_BR` -> `pt`), lower case. */
export function baseLanguage(tag: string): string {
  return (tag.split(/[-_]/)[0] ?? '').toLowerCase();
}

/** The available language of a tag, or undefined. */
export function availableLanguage(tag: string | null | undefined): Language | undefined {
  if (!tag) return undefined;
  const code = baseLanguage(tag);
  return LANGUAGES.find((l) => l.code === code && l.available && l.catalogue);
}

/** Writing direction of any language code, available or not (`ltr` when unknown). */
export function directionOf(tag: string): 'ltr' | 'rtl' {
  const code = baseLanguage(tag);
  return LANGUAGES.find((l) => l.code === code)?.dir ?? 'ltr';
}
