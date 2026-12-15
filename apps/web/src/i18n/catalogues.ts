import { DEFAULT_LANGUAGE, normaliseLanguage } from '@assettracker/schemas';

/**
 * The message catalogues of the languages other than English (ED-86). English is the source (`messages/en.ts`,
 * bundled); every other language is ONE file, `locales/<code>.json`, nested exactly like the English catalogue
 * (`docs/engineering/translations.md`). It is loaded on demand when a person's effective language needs it, as its own
 * small chunk; a key it lacks is shown in English. Adding a language is adding its file (the CI check
 * `scripts/ci/i18n-check.mjs` proves it is complete) and switching it on in the operator console: no code change.
 */
export type Catalogue = Record<string, unknown>;

const cache = new Map<string, Promise<Catalogue | null>>();

/** The catalogue of `language`, or null for English, an unknown code or a language without a file in this build. */
export function loadCatalogue(language: string | null | undefined): Promise<Catalogue | null> {
  const code = normaliseLanguage(language);
  if (!code || code === DEFAULT_LANGUAGE) return Promise.resolve(null);
  let pending = cache.get(code);
  if (!pending) {
    pending = import(`./locales/${code}.json`)
      .then((mod: { default?: Catalogue }) => mod.default ?? (mod as Catalogue))
      .catch(() => null);
    cache.set(code, pending);
  }
  return pending;
}
