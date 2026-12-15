import { describe, expect, it } from 'vitest';
import { importFormatsFor, previewDates, previewNumbers } from './formats';

describe('import formats from the regional format (ED-86)', () => {
  it('suggests the day order and the decimal separator of the organisation', () => {
    expect(importFormatsFor('en-IN')).toEqual({ date_format: 'dmy', number_format: 'dot' });
    expect(importFormatsFor('en-US')).toEqual({ date_format: 'mdy', number_format: 'dot' });
    expect(importFormatsFor('de-DE')).toEqual({ date_format: 'dmy', number_format: 'comma' });
    expect(importFormatsFor('fr-FR')).toEqual({ date_format: 'dmy', number_format: 'comma' });
    expect(importFormatsFor('zh-CN')).toEqual({ date_format: 'iso', number_format: 'dot' });
    expect(importFormatsFor(null)).toEqual({ date_format: 'dmy', number_format: 'dot' });
  });

  it('previews each written date order, and never guesses 03/04', () => {
    expect(previewDates(['15.12.2026', '03.04.2026'], 'dmy')).toEqual([
      { kind: 'date', text: '15.12.2026', value: '2026-12-15' },
      { kind: 'date', text: '03.04.2026', value: '2026-04-03' },
    ]);
    expect(previewDates(['03/04/2026'], 'mdy')).toEqual([
      { kind: 'date', text: '03/04/2026', value: '2026-03-04' },
    ]);
    expect(previewDates(['2026-12-15'], 'iso')).toEqual([
      { kind: 'date', text: '2026-12-15', value: '2026-12-15' },
    ]);
    expect(previewDates(['03/04/2026', '25/12/2026'], 'auto')).toEqual([
      { kind: 'ambiguous', text: '03/04/2026' },
      { kind: 'date', text: '25/12/2026', value: '2026-12-25' },
    ]);
    expect(previewDates(['25/12/2026'], 'mdy')).toEqual([
      { kind: 'invalid-date', text: '25/12/2026' },
    ]);
    // repeated and empty samples are shown once, at most the limit
    expect(
      previewDates(['1/2/2026', '1/2/2026', '', '3/2/2026', '4/2/2026'], 'dmy', 2),
    ).toHaveLength(2);
  });

  it('previews the decimal comma and the decimal point', () => {
    expect(previewNumbers(['1.234,50', '12,5'], 'comma')).toEqual([
      { kind: 'number', text: '1.234,50', value: 1234.5 },
      { kind: 'number', text: '12,5', value: 12.5 },
    ]);
    expect(previewNumbers(['1,234.50'], 'dot')).toEqual([
      { kind: 'number', text: '1,234.50', value: 1234.5 },
    ]);
    expect(previewNumbers(['n/a'], 'dot')).toEqual([{ kind: 'invalid-number', text: 'n/a' }]);
  });
});
