// @vitest-environment node
import { describe, expect, it } from 'vitest';
// the CI check of logical directions (scripts/ci/rtl-check.mjs, step 3 of plan decision 37)
import { checkText } from '../../../../scripts/ci/rtl-check.mjs';

type Problem = { line: number; text: string; hint: string; fixable: boolean };
const check = (text: string, file = 'x.tsx') =>
  checkText(text, file) as { problems: Problem[]; fixed: string };

describe('rtl-check', () => {
  it('rewrites physical utilities to their logical twins, keeping variants and the sign', () => {
    const { problems, fixed } = check(
      `<div className="ml-2 pr-4 md:-mr-1 left-0 right-[3px] text-left sm:text-right border-l-2 rounded-tr-lg hover:pl-3 !pl-1" />`,
    );
    expect(problems.every((p) => p.fixable)).toBe(true);
    expect(fixed).toBe(
      `<div className="ms-2 pe-4 md:-me-1 start-0 end-[3px] text-start sm:text-end border-s-2 rounded-se-lg hover:ps-3 !ps-1" />`,
    );
  });

  it('leaves logical utilities and look-alike words alone', () => {
    const text = `cn('ms-2 ps-4 start-0 text-start placeholder:text-muted prose pl', "left", 'inset-x-0')`;
    expect(check(text).problems).toEqual([]);
  });

  it('reports what has no logical twin, and physical style keys and CSS', () => {
    const tsx = check(
      `<p className="-translate-x-1/2 space-x-reverse" style={{ marginLeft: 4 }} />`,
    );
    expect(tsx.problems.map((p) => p.fixable)).toEqual([false, false, false]);
    const css = check(`a {\n  padding-left: 1em;\n  text-align: right;\n  left: 0;\n}`, 'x.css');
    expect(css.problems.map((p) => p.line)).toEqual([2, 3, 4]);
  });

  it('accepts a direction-aware variant and an rtl-ignore comment', () => {
    expect(check(`<i className="rtl:-rotate-90 ltr:ml-2 rtl:mr-2" />`).problems).toEqual([]);
    expect(
      check(`// rtl-ignore: centred, the same both ways\n'fixed left-1/2 -translate-x-1/2'`)
        .problems,
    ).toEqual([]);
  });
});
