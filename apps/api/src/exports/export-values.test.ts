import { describe, expect, it } from 'vitest';
import { dayCell, decimalCell, numberCell } from './export-runner.js';

/** ED-106: an export in the regional format of a Bengali organisation writes Latin digits, never ০-৯. */
describe('exports in a Bengali regional format', () => {
  it.each(['bn-IN', 'bn-BD'])('writes days and numbers in %s with 0-9', (locale) => {
    const values = { regional: true, locale };
    const cells = [
      dayCell('2026-12-15', values),
      decimalCell('1234.50', values),
      numberCell(42, values),
    ].map((c) => (c && typeof c === 'object' && 'raw' in c ? c.raw : String(c)));
    expect(cells).toEqual(['15/12/2026', '1234.50', '42']);
    for (const cell of cells) expect(cell).not.toMatch(/[০-৯]/);
  });
});
