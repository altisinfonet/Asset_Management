// @vitest-environment node
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// the CI check of the translation catalogues (scripts/ci/i18n-check.mjs, ED-87)
import { checkCatalogue, pluralForms } from '../../../../scripts/ci/i18n-check.mjs';

const ROOT = path.resolve(__dirname, '../../../..');
const SCRIPT = path.join(ROOT, 'scripts/ci/i18n-check.mjs');
const FIXTURES = 'scripts/ci/fixtures/i18n';

/** Runs the script as CI does; returns its exit code and output. */
function run(args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status: number; stdout: string; stderr: string };
    return { code: e.status, out: `${e.stdout}${e.stderr}` };
  }
}

const english = {
  app: { name: 'Axemtra', greeting: 'Hello {name}' },
  table: { selected_one: '1 row selected', selected_other: '{count} rows selected' },
};

describe('the translation check (ED-87)', () => {
  it('knows the plural forms of each language', () => {
    expect([...pluralForms('de')].sort()).toEqual(['one', 'other']);
    expect([...pluralForms('ar')].sort()).toEqual(['few', 'many', 'one', 'other', 'two', 'zero']);
    expect([...pluralForms('hi')].sort()).toEqual(['one', 'other']);
  });

  it('accepts a complete translation, nested or flat', () => {
    const nested = {
      app: { name: 'Axemtra', greeting: 'Hallo {name}' },
      table: { selected_one: '1 Zeile', selected_other: '{count} Zeilen' },
    };
    expect(checkCatalogue(english, nested, 'de')).toEqual([]);
    const flat = {
      'app.name': 'Axemtra',
      'app.greeting': 'Hallo {name}',
      'table.selected_one': '1 Zeile',
      'table.selected_other': '{count} Zeilen',
    };
    expect(checkCatalogue(english, flat, 'de')).toEqual([]);
  });

  it('reports a missing key, an extra key, an empty text and changed placeholders', () => {
    const problems = checkCatalogue(
      english,
      {
        app: { greeting: 'Hallo {nom}', extra: 'x', name: ' ' },
        table: { selected_one: '1', selected_other: '{count}' },
      },
      'de',
    );
    expect(problems).toEqual([
      { key: 'app.extra', problem: expect.stringContaining('extra key') },
      {
        key: 'app.greeting',
        problem: 'has the placeholder {nom}, which the English text does not have',
      },
      { key: 'app.greeting', problem: 'lost the placeholder {name}' },
      { key: 'app.name', problem: 'is empty' },
    ]);
  });

  it('needs exactly the plural forms of the language, and refuses ICU syntax', () => {
    const arabic = checkCatalogue(
      english,
      {
        app: { name: 'x', greeting: '{name}' },
        table: { selected_one: 'a', selected_other: '{count, plural, one {#} other {#}}' },
      },
      'ar',
    );
    expect(arabic.map((p) => p.key)).toEqual([
      'table.selected_few',
      'table.selected_many',
      'table.selected_other',
      'table.selected_two',
      'table.selected_zero',
    ]);
    expect(arabic.find((p) => p.key === 'table.selected_other')!.problem).toContain('ICU');
    const german = checkCatalogue(
      english,
      {
        app: { name: 'x', greeting: '{name}' },
        table: { selected_one: 'a', selected_other: '{count} b', selected_few: 'c' },
      },
      'de',
    );
    expect(german).toEqual([
      { key: 'table.selected_few', problem: expect.stringContaining('extra plural form') },
    ]);
  });

  it('refuses Bengali digits: Bengali is written with Latin digits (ED-106)', () => {
    const problems = checkCatalogue(
      english,
      {
        app: { name: 'Axemtra', greeting: '\u09e8\u09e7 {name}' },
        table: { selected_one: '\u09e7', selected_other: '{count} \u099f\u09bf' },
      },
      'bn',
    );
    expect(problems).toEqual([
      { key: 'app.greeting', problem: expect.stringContaining('Latin digits') },
      { key: 'table.selected_one', problem: expect.stringContaining('Latin digits') },
    ]);
  });

  it('passes the fixtures that are right and fails those that are not (as CI runs it)', () => {
    const good = run(['--source', `${FIXTURES}/source.ts`, '--dir', `${FIXTURES}/good`]);
    expect(good.out).toContain('ar.json, de.json: 0 problem(s)');
    expect(good.code).toBe(0);
    const bad = run(['--source', `${FIXTURES}/source.ts`, '--dir', `${FIXTURES}/bad`]);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('fr.json app.extra');
    expect(bad.out).toContain('fr.json app.greeting: lost the placeholder {name}');
    expect(bad.out).toContain('fr.json table.selected_other: uses ICU message syntax');
    expect(bad.out).toContain('fr.json table.selected_few: is an extra plural form');
    expect(bad.out).toContain('fr.json files.count_other: is missing');
    expect(bad.out).toContain('fr.json files.count_one: lost the placeholder {owner}');
  });

  it('passes on the repository as it is (every translation complete)', () => {
    const repo = run([]);
    expect(repo.code).toBe(0);
    expect(repo.out).toContain('i18n-check: web: ');
    expect(repo.out).not.toMatch(/: [1-9]\d* problem/);
  });
});
