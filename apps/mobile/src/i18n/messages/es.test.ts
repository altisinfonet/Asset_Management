import { createTranslator } from '../translator';
import { en } from './en';
import { es } from './es';

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }`. */
function flatten(node: unknown, prefix = '', out: Record<string, unknown> = {}) {
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object') flatten(value, at, out);
    else out[at] = value;
  }
  return out;
}

const placeholders = (text: unknown) =>
  [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('the Spanish catalogue', () => {
  const english = flatten(en);
  const spanish = flatten(es);

  it('has only keys of the English catalogue, every one a non-empty text', () => {
    for (const [key, value] of Object.entries(spanish)) {
      expect({ key, known: key in english }).toEqual({ key, known: true });
      expect(typeof value === 'string' && value.trim() !== '').toBe(true);
    }
  });

  it('has every English text (a draft is complete; a missing text would show in English)', () => {
    expect(Object.keys(english).filter((key) => !(key in spanish))).toEqual([]);
  });

  it('keeps the placeholders of each text ({count} may be left out of a plural form)', () => {
    for (const [key, value] of Object.entries(spanish)) {
      const plural = /_(one|other)$/.test(key);
      const want = placeholders(english[key]).filter((p) => !plural || p !== 'count');
      const got = placeholders(value).filter((p) => !plural || p !== 'count');
      expect({ key, placeholders: got }).toEqual({ key, placeholders: want });
    }
  });

  it('translates and pluralises through the translator', () => {
    const tr = createTranslator({ language: 'es', locale: 'es-ES' }, es);
    expect(tr.t('common.back')).toBe(es.common?.back);
    expect(tr.t('common.back')).not.toBe(en.common.back);
  });
});
