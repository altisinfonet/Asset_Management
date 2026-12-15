import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const APP = join(__dirname, '..', '..');

function check(...paths: string[]) {
  const run = spawnSync(process.execPath, ['scripts/check-i18n.mjs', ...paths], {
    cwd: APP,
    encoding: 'utf8',
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

describe('scripts/check-i18n.mjs (part of the mobile lint)', () => {
  it('fails on the fixture with literals and unknown keys, line by line', () => {
    const { status, out } = check('scripts/fixtures/i18n/Bad.tsx');
    expect(status).toBe(1);
    const lines = out.split(/\r?\n/).filter((l) => l.startsWith('scripts/'));
    const found = lines.map((l) => l.replace(/^[^:]+:(\d+):\d+ /, '$1 '));
    expect(found).toEqual([
      '9 text in accessibilityLabel=: "Asset card" (use t())',
      '10 text in JSX: "Check out" (use t())',
      '11 text in JSX: "Overdue" (use t())',
      '12 text in placeholder=: "Search assets" (use t())',
      '12 unknown key "common.nothingLikeThis" (not in the English catalogue)',
      '13 no key starts with "nowhere." (not in the English catalogue)',
      '21 text in { title: }: "Saved on this phone" (use t())',
      '24 text in Alert: "Delete the asset?" (use t())',
    ]);
  });

  it('passes on the app', () => {
    const { status, out } = check();
    expect(out).toContain('no problems');
    expect(status).toBe(0);
  });
});
