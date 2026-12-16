import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n/translator';
import { scanProblemText } from './messages';

describe('scanProblemText', () => {
  const { t } = createTranslator({ locale: 'en' });

  it('names the signature of a virus', () => {
    expect(
      scanProblemText(t, { scan_status: 'infected', scan_detail: 'Win.Test.EICAR_HDB-1' }),
    ).toBe('A virus was found in this file (Win.Test.EICAR_HDB-1), so it was rejected.');
  });

  it('a file the scanner could not check to the end is not called a virus (security review 2026-12-16)', () => {
    for (const detail of [
      'Heuristics.Limits.Exceeded.MaxRecursion',
      'Heuristics.Limits.Exceeded.MaxFiles',
      'Heuristics.Encrypted.Zip',
    ]) {
      expect(scanProblemText(t, { scan_status: 'infected', scan_detail: detail })).toMatch(
        /could not be checked to the end/,
      );
    }
  });
});
