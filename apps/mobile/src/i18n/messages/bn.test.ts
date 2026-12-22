import { toLatinDigits } from '@assettracker/schemas';
import { createTranslator } from '../translator';
import { bn } from './bn';
import { en } from './en';

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }`. */
function flatten(
  node: object,
  prefix = '',
  out: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(node)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as object, at, out);
    else out[at] = String(value);
  }
  return out;
}

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort((a, b) => a!.localeCompare(b!));

describe('the Bengali catalogue (ED-106, docs/translations/glossary-bn.md)', () => {
  const english = flatten(en);
  const bengali = flatten(bn);

  it('has no key English lacks and leaves none out', () => {
    expect(Object.keys(bengali).filter((key) => !(key in english))).toEqual([]);
    expect(Object.keys(english).filter((key) => !(key in bengali))).toEqual([]);
  });

  it('keeps the placeholders of every English text and no text is empty', () => {
    for (const [key, text] of Object.entries(bengali)) {
      expect([key, text.trim() !== '']).toEqual([key, true]);
      expect([key, placeholders(text)]).toEqual([key, placeholders(english[key]!)]);
    }
  });

  it('keeps the plural forms of English (`_one` and `_other`)', () => {
    const forms = (flat: Record<string, string>) =>
      Object.keys(flat)
        .filter((key) => /_(zero|one|two|few|many|other)$/.test(key))
        .sort();
    expect(forms(bengali)).toEqual(forms(english));
  });

  it('writes no Bengali digit (0-9 only) and keeps the product name in Latin letters', () => {
    for (const [key, text] of Object.entries(bengali)) {
      expect([key, toLatinDigits(text) === text]).toEqual([key, true]);
    }
    expect(Object.values(bengali).join('\n')).toContain('Axemtra');
  });

  it('is used for Bengali, with `_one` for 0 and 1', () => {
    const t = createTranslator({ language: 'bn', locale: 'bn-IN', dir: 'ltr' }, bn);
    expect(t.t('common.cancel')).toBe(bn.common?.cancel);
    expect(t.t('common.cancel')).not.toBe(en.common.cancel);
    // the one-form serves 0 too, so it shows the number
    expect(t.t('stocktakes.list.starting', { count: 0 })).toContain('0');
    expect(t.t('stocktakes.list.starting', { count: 1 })).toContain('1');
    expect(t.t('stocktakes.list.starting', { count: 2 })).toContain('2');
  });
});
