import { de } from './messages/de';
import { en } from './messages/en';
import { createTranslator } from './translator';

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }`. */
function flatten(node: object, prefix = '', out: Record<string, unknown> = {}) {
  for (const [key, value] of Object.entries(node)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object') flatten(value as object, at, out);
    else out[at] = value;
  }
  return out;
}

const placeholders = (text: unknown) =>
  [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

describe('the German catalogue (0.8.1, beta)', () => {
  const english = flatten(en);
  const german = flatten(de);

  it('has every English key and no other, each a text', () => {
    expect(Object.keys(german).sort()).toEqual(Object.keys(english).sort());
    for (const value of Object.values(german)) {
      expect(typeof value).toBe('string');
      expect(String(value).trim()).not.toBe('');
    }
  });

  it('keeps the placeholders of every English text', () => {
    const lost = Object.keys(english).filter(
      (key) => placeholders(german[key]).join() !== placeholders(english[key]).join(),
    );
    expect(lost).toEqual([]);
  });

  it('translates with plural forms and placeholders', () => {
    const t = createTranslator({ language: 'de', locale: 'de-DE', dir: 'ltr' }, de);
    expect(t.t('common.done')).not.toBe('Done');
    expect(t.t('queue.waiting', { count: 1 })).toMatch(/1/);
    expect(t.t('queue.waiting', { count: 3 })).toMatch(/3/);
  });
});
