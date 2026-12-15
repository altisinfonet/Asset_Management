import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const APP = join(__dirname, '..', '..');

function check(...paths: string[]) {
  const run = spawnSync(process.execPath, ['scripts/check-rtl.mjs', ...paths], {
    cwd: APP,
    encoding: 'utf8',
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

describe('scripts/check-rtl.mjs (part of the mobile lint)', () => {
  it('fails on the fixture with physical sides, line by line, honouring rtl-ignore', () => {
    const { status, out } = check('scripts/fixtures/rtl/Bad.tsx');
    expect(status).toBe(1);
    const lines = out.split(/\r?\n/).filter((l) => l.startsWith('scripts/'));
    const found = lines.map((l) => l.replace(/^[^:]+:(\d+):\d+ /, '$1 '));
    expect(found).toEqual([
      '6 physical style marginLeft (use marginStart)',
      '6 physical style paddingRight (use paddingEnd)',
      '7 physical style left: (use start:)',
      '7 physical style right: (use end:)',
      "8 textAlign 'right' (use 'end')",
      '16 physical style borderLeftWidth (use borderStartWidth)',
      '16 physical style borderTopRightRadius (use borderTopEndRadius)',
      '16 physical style right: (use end:)',
    ]);
  });

  it('passes on the app', () => {
    const { status, out } = check();
    expect(out).toContain('no problems');
    expect(status).toBe(0);
  });
});
