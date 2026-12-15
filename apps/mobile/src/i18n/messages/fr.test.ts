import { en } from './en';
import { fr } from './fr';
import { createTranslator } from '../translator';

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }` */
function flatten(node: unknown, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[at] = value;
    else flatten(value, at, out);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;

describe('French catalogue', () => {
  const english = flatten(en);
  const french = flatten(fr);
  const pluralBases = new Set(
    Object.keys(english)
      .map((key) => PLURAL.exec(key)?.[1])
      .filter((base): base is string => !!base && english[`${base}_other`] !== undefined),
  );

  it('has every English text and no key English lacks', () => {
    for (const key of Object.keys(english)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) continue;
      expect([key, typeof french[key]]).toEqual([key, 'string']);
    }
    for (const key of Object.keys(french)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) continue;
      expect([key, key in english]).toEqual([key, true]);
    }
  });

  it('has the French plural forms (one, many, other) of every plural text, and no others', () => {
    for (const base of pluralBases) {
      for (const form of ['one', 'many', 'other'])
        expect([base, form, typeof french[`${base}_${form}`]]).toEqual([base, form, 'string']);
      for (const form of ['zero', 'two', 'few'])
        expect([base, form, french[`${base}_${form}`]]).toEqual([base, form, undefined]);
    }
  });

  it('keeps the placeholders of every English text', () => {
    for (const [key, text] of Object.entries(french)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) {
        const allowed = new Set(placeholders(english[`${base}_other`]!));
        for (const name of placeholders(text))
          expect([key, allowed.has(name)]).toEqual([key, true]);
        continue;
      }
      expect([key, placeholders(text)]).toEqual([key, placeholders(english[key]!)]);
    }
  });

  it('translates with French plurals (0 and 1 are singular)', () => {
    const tr = createTranslator({ locale: 'fr-FR' }, fr);
    expect(tr.t('queue.waiting', { count: 0 })).toBe("0 action en attente d'envoi");
    expect(tr.t('queue.waiting', { count: 1 })).toBe("1 action en attente d'envoi");
    expect(tr.t('queue.waiting', { count: 3 })).toBe("3 actions en attente d'envoi");
  });
});
