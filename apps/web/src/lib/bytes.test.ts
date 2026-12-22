import { describe, expect, it } from 'vitest';
import { formatByteUnit } from './bytes';

describe('formatByteUnit', () => {
  it('writes the unit the way the regional format does', () => {
    expect(formatByteUnit(1.5, 'megabyte', 'en')).toBe('1.5 MB');
    expect(formatByteUnit(1.5, 'megabyte', 'de-DE')).toBe('1,5 MB');
  });

  it('keeps Latin digits for Bengali (ED-106)', () => {
    for (const locale of ['bn-IN', 'bn-BD', 'bn']) {
      for (const unit of ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const) {
        const text = formatByteUnit(1234.5, unit, locale);
        expect(text).not.toMatch(/[০-৯]/);
        expect(text).toMatch(/1,?234/);
      }
    }
  });
});
