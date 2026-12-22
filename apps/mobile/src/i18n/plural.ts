/**
 * The CLDR plural category of a number (`one`, `other`, ...), as `Intl.PluralRules` answers it.
 *
 * Hermes (the phone's JavaScript engine) has `Intl.NumberFormat` and `Intl.DateTimeFormat` but not
 * `Intl.PluralRules`, so the phone carries the rules of the planned languages (cardinal numbers only, the
 * CLDR rules for integers). Where the engine does have `Intl.PluralRules` (Node in the tests, a future Hermes)
 * it is used. A language not listed here uses English's rule.
 */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

type Rule = (n: number) => PluralCategory;

const english: Rule = (n) => (n === 1 ? 'one' : 'other');

const FALLBACK_RULES: Record<string, Rule> = {
  en: english,
  de: english,
  es: (n) => (n === 1 ? 'one' : n !== 0 && n % 1_000_000 === 0 ? 'many' : 'other'),
  fr: (n) => (n === 0 || n === 1 ? 'one' : n !== 0 && n % 1_000_000 === 0 ? 'many' : 'other'),
  hi: (n) => (n === 0 || n === 1 ? 'one' : 'other'),
  // Bengali: `one` covers 0 and 1, like Hindi
  bn: (n) => (n === 0 || n === 1 ? 'one' : 'other'),
  ar: (n) => {
    const mod100 = n % 100;
    if (n === 0) return 'zero';
    if (n === 1) return 'one';
    if (n === 2) return 'two';
    if (mod100 >= 3 && mod100 <= 10) return 'few';
    if (mod100 >= 11 && mod100 <= 99) return 'many';
    return 'other';
  },
};

/** The rule set of `locale` (`en-IN` uses `en`). */
export function pluralRule(locale: string): Rule {
  const PluralRules = (globalThis.Intl as { PluralRules?: typeof Intl.PluralRules } | undefined)
    ?.PluralRules;
  if (typeof PluralRules === 'function') {
    try {
      const rules = new PluralRules(locale);
      return (n) => rules.select(n) as PluralCategory;
    } catch {
      // an unknown locale: the fallback below
    }
  }
  return fallbackPluralRule(locale);
}

/** The phone's own rules (what Hermes uses); exported for the tests. */
export function fallbackPluralRule(locale: string): Rule {
  const language = locale.toLowerCase().split(/[-_]/)[0] ?? 'en';
  const rule = FALLBACK_RULES[language] ?? english;
  // CLDR: a non-integer (1.5) is `other` in every planned language except French (`one` for 0 <= n < 2) and
  // Hindi and Bengali (`one` for 0 <= n < 1: the integer part is 0).
  return (n) => {
    const abs = Math.abs(n);
    if (!Number.isInteger(abs)) {
      if (language === 'fr' && abs < 2) return 'one';
      return (language === 'hi' || language === 'bn') && abs < 1 ? 'one' : 'other';
    }
    return rule(abs);
  };
}
