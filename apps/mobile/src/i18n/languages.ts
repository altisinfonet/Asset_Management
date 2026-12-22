import { ar } from './messages/ar';
import { bn } from './messages/bn';
import { de } from './messages/de';
import { en, type Catalogue } from './messages/en';
import { es } from './messages/es';
import { fr } from './messages/fr';
import { hi } from './messages/hi';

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
  /**
   * Chosen from the phone's own language (before sign-in, or without a server choice): only when true and a
   * catalogue is set. The server's choice (`Me.effective_language`) needs only the catalogue: it is always a
   * language the operator switched on. A language stays `false` here while the operator may still have it off
   * (the phone cannot know that before sign-in).
   */
  available: boolean;
  catalogue?: Catalogue;
}

export const LANGUAGES: readonly Language[] = [
  { code: 'en', name: 'English', dir: 'ltr', available: true, catalogue: en },
  { code: 'hi', name: 'Hindi', dir: 'ltr', available: true, catalogue: hi },
  { code: 'es', name: 'Spanish', dir: 'ltr', available: true, catalogue: es },
  { code: 'fr', name: 'French', dir: 'ltr', available: true, catalogue: fr },
  { code: 'de', name: 'German', dir: 'ltr', available: true, catalogue: de },
  { code: 'ar', name: 'Arabic', dir: 'rtl', available: true, catalogue: ar },
  { code: 'bn', name: 'Bengali', dir: 'ltr', available: true, catalogue: bn },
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

/**
 * The language of a tag that the phone has texts for, switched on or not: for the server's choice
 * (`Me.effective_language`), which is always one the operator switched on (GET /v1/languages).
 */
export function cataloguedLanguage(tag: string | null | undefined): Language | undefined {
  if (!tag) return undefined;
  const code = baseLanguage(tag);
  return LANGUAGES.find((l) => l.code === code && l.catalogue);
}

/** Writing direction of any language code, available or not (`ltr` when unknown). */
export function directionOf(tag: string): 'ltr' | 'rtl' {
  const code = baseLanguage(tag);
  return LANGUAGES.find((l) => l.code === code)?.dir ?? 'ltr';
}
