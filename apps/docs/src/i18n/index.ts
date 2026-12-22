import { docsConfig } from '@docs/config';
import ar from './locales/ar.json';
import bn from './locales/bn.json';
import de from './locales/de.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import hi from './locales/hi.json';
import { en } from './messages/en';
import { localePath, type DocsLanguage } from './languages';

export * from './languages';

/**
 * The texts of the documentation site's chrome: `messages/en.ts` (the source) and `locales/<code>.json` (the
 * translations, checked by scripts/ci/i18n-check.mjs, set `docs`). Server side only (every catalogue is imported):
 * client components get their texts as props. A new language: its file in locales/, one entry in CATALOGUES here
 * and in `./languages.ts` (docs/engineering/translations.md).
 */
const CATALOGUES: Record<DocsLanguage, unknown> = { en, hi, es, fr, de, ar, bn };

export type Values = Record<string, string | number>;

function lookup(messages: unknown, key: string): string | undefined {
  let cursor: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === 'string' ? cursor : undefined;
}

export interface DocsTranslator {
  lang: DocsLanguage;
  /** The text of `key` with its placeholders filled (`{product}`, `{email}` and `values`); English when missing. */
  t: (key: string, values?: Values) => string;
  /** A number in the language's format. */
  number: (n: number) => string;
  /** A docs path in this language. */
  path: (path: string) => string;
}

export function getTranslator(lang: DocsLanguage): DocsTranslator {
  const messages = CATALOGUES[lang] ?? en;
  const base: Values = { product: docsConfig.productName, email: docsConfig.supportEmail };
  const t: DocsTranslator['t'] = (key, values = {}) => {
    const text = lookup(messages, key) ?? lookup(en, key);
    if (text === undefined) return key;
    const all = { ...base, ...values };
    return text.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in all ? String(all[name]) : match,
    );
  };
  // Bengali with Latin digits (1,234, never ১,২৩৪), as `intlLocale('bn-IN')` of packages/schemas (the docs site does not
  // depend on that package; a test keeps them equal)
  const locale =
    lang === 'ar' ? 'ar-AE' : lang === 'bn' ? 'bn-IN-u-nu-latn' : lang === 'en' ? 'en-IN' : lang;
  return {
    lang,
    t,
    number: (n) => new Intl.NumberFormat(locale).format(n),
    path: (p) => localePath(lang, p),
  };
}
