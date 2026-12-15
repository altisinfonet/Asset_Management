import { createTranslator } from '../translator';
import { en } from './en';
import { hi } from './hi';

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

describe('the Hindi catalogue (docs/engineering/translations-mobile.md section 5)', () => {
  const english = flatten(en);
  const hindi = flatten(hi);

  it('has no key English lacks and leaves none out', () => {
    expect(Object.keys(hindi).filter((key) => !(key in english))).toEqual([]);
    expect(Object.keys(english).filter((key) => !(key in hindi))).toEqual([]);
  });

  it('keeps the placeholders of every English text and no text is empty', () => {
    for (const [key, text] of Object.entries(hindi)) {
      expect([key, text.trim() !== '']).toEqual([key, true]);
      expect([key, placeholders(text)]).toEqual([key, placeholders(english[key]!)]);
    }
  });

  it('is used for Hindi, with `_one` for 0 and 1', () => {
    const t = createTranslator({ language: 'hi', locale: 'hi-IN', dir: 'ltr' }, hi);
    expect(t.t('common.cancel')).toBe(hi.common?.cancel);
    expect(t.t('common.cancel')).not.toBe(en.common.cancel);
    // the one-form serves 0 too, so it shows the number
    expect(t.t('stocktakes.list.starting', { count: 0 })).toMatch(/^0 /);
  });
});
