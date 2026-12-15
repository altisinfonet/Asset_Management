import { ar } from './ar';
import { en } from './en';
import { createTranslator } from '../translator';
import { directionOf } from '../languages';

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
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];

describe('Arabic catalogue', () => {
  const english = flatten(en);
  const arabic = flatten(ar);
  const pluralBases = new Set(
    Object.keys(english)
      .map((key) => PLURAL.exec(key)?.[1])
      .filter((base): base is string => !!base && english[`${base}_other`] !== undefined),
  );

  it('has every English text and no key English lacks', () => {
    for (const key of Object.keys(english)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) continue;
      expect([key, typeof arabic[key]]).toEqual([key, 'string']);
    }
    for (const key of Object.keys(arabic)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) continue;
      expect([key, key in english]).toEqual([key, true]);
    }
  });

  it('has the six Arabic plural forms of every plural text', () => {
    for (const base of pluralBases) {
      for (const form of FORMS)
        expect([base, form, typeof arabic[`${base}_${form}`]]).toEqual([base, form, 'string']);
    }
  });

  it('keeps the placeholders of every English text ({count} may be left out of a plural form)', () => {
    for (const [key, text] of Object.entries(arabic)) {
      const base = PLURAL.exec(key)?.[1];
      if (base && pluralBases.has(base)) {
        const allowed = placeholders(english[`${base}_other`]!);
        for (const name of placeholders(text))
          expect([key, allowed.includes(name)]).toEqual([key, true]);
        for (const name of allowed.filter((n) => n !== 'count'))
          expect([key, placeholders(text).includes(name)]).toEqual([key, true]);
        continue;
      }
      expect([key, placeholders(text)]).toEqual([key, placeholders(english[key]!)]);
    }
  });

  it('writes no Arabic-Indic digits and no Latin percent after a number', () => {
    for (const [key, text] of Object.entries(arabic)) {
      expect([key, /[٠-٩]/.test(text)]).toEqual([key, false]);
      expect([key, /[0-9}]\s?%/.test(text)]).toEqual([key, false]);
    }
  });

  it('translates with the six Arabic plural forms, right to left', () => {
    const tr = createTranslator({ locale: 'ar-AE' }, ar);
    expect(tr.t('queue.waiting', { count: 0 })).toBe('لا توجد إجراءات بانتظار الإرسال');
    expect(tr.t('queue.waiting', { count: 1 })).toBe('إجراء واحد بانتظار الإرسال');
    expect(tr.t('queue.waiting', { count: 2 })).toBe('إجراءان بانتظار الإرسال');
    expect(tr.t('queue.waiting', { count: 3 })).toBe('3 إجراءات بانتظار الإرسال');
    expect(tr.t('queue.waiting', { count: 11 })).toBe('11 إجراءً بانتظار الإرسال');
    expect(tr.t('queue.waiting', { count: 100 })).toBe('100 إجراء بانتظار الإرسال');
    expect(directionOf('ar')).toBe('rtl');
  });
});
