import { describe, expect, it } from 'vitest';
import {
  countLinks,
  localProblems,
  mergeProblems,
  problemsOnLines,
  serialIndexOf,
  serialLines,
} from './model-stock';

describe('receive form helpers (M2-REG-04)', () => {
  it('reads one serial per line, trimmed, and ignores blank lines but keeps the line numbers', () => {
    expect(serialLines('  A1 \r\n\n B2\n   \nC3\n')).toEqual([
      { serial: 'A1', line: 0 },
      { serial: 'B2', line: 2 },
      { serial: 'C3', line: 4 },
    ]);
    expect(serialLines('')).toEqual([]);
  });

  it('flags every repeat after the first (ignoring case) and a serial longer than 200', () => {
    const lines = serialLines(`A1\nb2\na1\nB2\n${'x'.repeat(201)}`);
    expect(localProblems(lines).map((p) => [p.line, p.code])).toEqual([
      [2, 'duplicate'],
      [3, 'duplicate'],
      [4, 'too-long'],
    ]);
  });

  it('puts the server problems (indexes of the sent serials) back on their lines', () => {
    const lines = serialLines('A1\n\nB2');
    expect(
      problemsOnLines(lines, [
        { index: 1, code: 'serial-taken', message: 'Serial number B2 is already used by LAP1.' },
        { index: 7, code: 'duplicate', message: 'out of range' },
      ]),
    ).toEqual([
      {
        line: 2,
        serial: 'B2',
        code: 'serial-taken',
        message: 'Serial number B2 is already used by LAP1.',
        assetId: null,
      },
    ]);
    expect(serialIndexOf('/serials/12')).toBe(12);
    expect(serialIndexOf('/location_id')).toBeNull();
  });

  it('keeps one problem per line, the first list winning', () => {
    const first = { line: 1, serial: 'A', code: 'duplicate' as const, message: '' };
    const second = { line: 1, serial: 'A', code: 'serial-taken' as const, message: 'taken' };
    const other = { line: 0, serial: 'B', code: 'serial-taken' as const, message: 'taken' };
    expect(mergeProblems([first], [second, other])).toEqual([other, first]);
  });

  it('links every count to the asset list with the filter of the count (ED-42)', () => {
    expect(countLinks('m1')).toEqual({
      total: '/assets?model_id=m1',
      in_stock: '/assets?model_id=m1&state_type=deployable',
      assigned: '/assets?model_id=m1&state_type=deployed',
      not_deployable: '/assets?model_id=m1&state_type=undeployable%2Cpending%2Carchived',
      lost: '/assets?model_id=m1&state_type=lost',
      archived: '/assets?model_id=m1&archived=only',
    });
  });
});
