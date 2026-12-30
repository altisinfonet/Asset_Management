#!/usr/bin/env node
// Translation catalogue check (ED-87, plan decision 37). Every language other than English is a file next to the
// English source catalogue, nested exactly like it (docs/engineering/translations.md). This check fails when such
// a catalogue
//   - misses a key of the English catalogue (or leaves it empty),
//   - has a key the English catalogue does not have,
//   - changes the placeholders of a text (`{name}`: none lost, none invented), or
//   - breaks the plural forms: a plural text (`key_one` / `key_other` in English) needs exactly the forms its language
//     uses (`Intl.PluralRules`: `_one` and `_other` for German, `_zero`, `_one`, `_two`, `_few`, `_many` and `_other`
//     for Arabic), and ICU message syntax (`{count, plural, ...}`) is refused: the apps use `_<form>` keys, or
//   - writes Bengali digits in Bengali: the product uses Latin digits there (ED-106).
// With only English present it passes (nothing to compare).
//
//   node scripts/ci/i18n-check.mjs                  check every catalogue set below (CI)
//   node scripts/ci/i18n-check.mjs --set <name>     one set
//   node scripts/ci/i18n-check.mjs --source <file> --export <name> --dir <dir>   any set (tests, the phone app)
//
// The English source is a TypeScript module (`export const en = {...}`); it is loaded with Node's own type stripping
// (Node 24, the repo's .nvmrc), with relative imports resolved to their `.ts` file. Exit code: 0 ok, 1 problems, 2 usage.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The catalogue sets of the repository: an English source and the folder of its translations. */
export const SETS = [
  {
    name: 'web',
    source: 'apps/web/src/i18n/messages/en.ts',
    exportName: 'en',
    dir: 'apps/web/src/i18n/locales',
  },
  {
    name: 'api-mail',
    source: 'apps/api/src/mail/i18n.ts',
    exportName: 'en',
    dir: 'apps/api/src/mail/locales',
  },
  {
    name: 'api-notifications',
    source: 'apps/api/src/notifications/templates.ts',
    exportName: 'en',
    dir: 'apps/api/src/notifications/locales',
  },
  {
    name: 'api-invoices',
    source: 'apps/api/src/billing/invoice-texts.ts',
    exportName: 'en',
    dir: 'apps/api/src/billing/locales',
  },
  {
    // the public website (apps/site): its pages in every language (0.8.1)
    name: 'site',
    source: 'apps/site/src/i18n/messages/en.ts',
    exportName: 'en',
    dir: 'apps/site/src/i18n/locales',
  },
  {
    // the documentation site (apps/docs): its menus, search and labels; the guides themselves stay Markdown
    name: 'docs',
    source: 'apps/docs/src/i18n/messages/en.ts',
    exportName: 'en',
    dir: 'apps/docs/src/i18n/locales',
  },
];

const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const PLACEHOLDER = /\{(\w+)\}/g;

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }` (a flat catalogue stays as it is: its keys may contain dots). */
export function flatten(node, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(node ?? {})) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value))
      flatten(value, at, out);
    else out[at] = value;
  }
  return out;
}

const placeholders = (text) => new Set([...String(text).matchAll(PLACEHOLDER)].map((m) => m[1]));

/** A key's plural base and form (`items_one` -> ['items', 'one']), or null. */
function pluralOf(key) {
  const m = /^(.*)_(zero|one|two|few|many|other)$/.exec(key);
  return m ? [m[1], m[2]] : null;
}

/** The plural forms a language uses (`ar`: all six; `de`: one and other; `ja`: other). */
export function pluralForms(language) {
  try {
    return new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  } catch {
    return ['one', 'other'];
  }
}

/**
 * Compares one translation with the English source. `english` and `translation` are catalogue objects (nested or
 * flat). Returns the list of problems, each `{ key, problem }`.
 */
export function checkCatalogue(english, translation, language) {
  const en = flatten(english);
  const tr = flatten(translation);
  const problems = [];
  const report = (key, problem) => problems.push({ key, problem });

  // the plural bases of English: a base with `_other` (and maybe `_one`)
  const bases = new Map();
  for (const key of Object.keys(en)) {
    const p = pluralOf(key);
    if (p && en[`${p[0]}_other`] !== undefined) {
      const set = bases.get(p[0]) ?? new Set();
      for (const name of placeholders(en[key])) set.add(name);
      bases.set(p[0], set);
    }
  }
  const forms = pluralForms(language);

  for (const [key, value] of Object.entries(tr)) {
    if (typeof value !== 'string') {
      report(key, `is a ${Array.isArray(value) ? 'list' : typeof value}, not a text`);
      continue;
    }
    if (/\{\s*\w+\s*,\s*(plural|select|selectordinal)\s*,/.test(value)) {
      report(
        key,
        'uses ICU message syntax: write one key per plural form (`_one`, `_other`...) instead',
      );
      continue;
    }
    const opens = (value.match(/\{/g) ?? []).length;
    const closes = (value.match(/\}/g) ?? []).length;
    if (opens !== closes || value.replace(PLACEHOLDER, '').includes('{')) {
      report(key, 'has a brace that is not a {placeholder}');
      continue;
    }
    // Bengali is written with Latin digits (ED-106)
    if (language.startsWith('bn') && /[\u09e6-\u09ef]/.test(value)) {
      report(key, 'has Bengali digits: Bengali is written with Latin digits (0-9)');
      continue;
    }
    const p = pluralOf(key);
    if (p && bases.has(p[0])) {
      if (!forms.includes(p[1])) {
        report(
          key,
          `is an extra plural form: ${language} uses ${forms.map((f) => `_${f}`).join(', ')}`,
        );
        continue;
      }
      const allowed = bases.get(p[0]);
      for (const name of placeholders(value)) {
        if (!allowed.has(name))
          report(key, `has the placeholder {${name}}, which the English text does not have`);
      }
      for (const name of allowed) {
        if (name !== 'count' && !placeholders(value).has(name))
          report(key, `lost the placeholder {${name}}`);
      }
      if (value.trim() === '') report(key, 'is empty');
      continue;
    }
    if (!(key in en)) {
      report(key, 'is not in the English catalogue (an extra key: removed or renamed in English?)');
      continue;
    }
    if (value.trim() === '') {
      report(key, 'is empty');
      continue;
    }
    const want = placeholders(en[key]);
    const got = placeholders(value);
    for (const name of want) if (!got.has(name)) report(key, `lost the placeholder {${name}}`);
    for (const name of got)
      if (!want.has(name))
        report(key, `has the placeholder {${name}}, which the English text does not have`);
  }

  for (const key of Object.keys(en)) {
    const p = pluralOf(key);
    if (p && bases.has(p[0])) continue;
    if (!(key in tr)) report(key, 'is missing');
  }
  for (const base of bases.keys()) {
    for (const form of forms) {
      if (tr[`${base}_${form}`] === undefined)
        report(`${base}_${form}`, `is missing (a plural form ${language} uses)`);
    }
  }
  return problems.sort((a, b) => a.key.localeCompare(b.key) || a.problem.localeCompare(b.problem));
}

let hooked = false;
/** Lets Node load the TypeScript source with its extension-less relative imports (`./departments` -> `.ts`). */
function hookTypeScript() {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(specifier, context, next) {
      if (/^\.\.?\//.test(specifier) && context.parentURL?.endsWith('.ts')) {
        const base = specifier.replace(/\.js$/, '');
        for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
          const url = new URL(candidate, context.parentURL);
          if (existsSync(fileURLToPath(url))) return next(url.href, context);
        }
      }
      // a workspace package (`@assettracker/schemas`) from its source, so the check needs no build first (CI runs it
      // before any build; the notifications import `intlLocale`, ED-106)
      const workspace = /^@assettracker\/([a-z0-9-]+)$/.exec(specifier);
      if (workspace && context.parentURL?.endsWith('.ts')) {
        const entry = path.join(ROOT, 'packages', workspace[1], 'src', 'index.ts');
        if (existsSync(entry)) return next(pathToFileURL(entry).href, context);
      }
      return next(specifier, context);
    },
    // an ES module also in a package without `"type": "module"` (apps/site), without Node's reparse warning
    load(url, context, next) {
      if (url.endsWith('.ts')) return next(url, { ...context, format: 'module-typescript' });
      return next(url, context);
    },
  });
}

/** Checks one set: its English source against every `<code>.json` of its folder. */
export async function checkSet({ name, source, exportName = 'en', dir }) {
  const sourcePath = path.resolve(ROOT, source);
  const dirPath = path.resolve(ROOT, dir);
  const files = existsSync(dirPath)
    ? readdirSync(dirPath).filter(
        (f) => /^[a-z]{2,3}(-[A-Z]{2})?\.json$/.test(f) && f !== 'en.json',
      )
    : [];
  if (files.length === 0) return { name, checked: [], problems: [] };
  hookTypeScript();
  const mod = await import(pathToFileURL(sourcePath).href);
  const english = mod[exportName];
  if (!english || typeof english !== 'object')
    throw new Error(`${source} has no export ${exportName}`);
  const problems = [];
  for (const file of files) {
    const language = file.replace(/\.json$/, '');
    let translation;
    try {
      translation = JSON.parse(readFileSync(path.join(dirPath, file), 'utf8'));
    } catch (err) {
      problems.push({ file, key: '(file)', problem: `is not valid JSON: ${err.message}` });
      continue;
    }
    for (const p of checkCatalogue(english, translation, language)) problems.push({ file, ...p });
  }
  return { name, checked: files, problems };
}

async function main(argv) {
  const arg = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const known = ['--set', '--source', '--export', '--dir'];
  const bad = argv.filter(
    (a, i) => a.startsWith('--') && !known.includes(a) && !known.includes(argv[i - 1]),
  );
  if (bad.length) {
    console.error(
      `usage: i18n-check.mjs [--set <name>] | [--source <file> --export <name> --dir <dir>]`,
    );
    return 2;
  }
  let sets = SETS;
  if (arg('--source') || arg('--dir')) {
    if (!arg('--source') || !arg('--dir')) {
      console.error('i18n-check: --source and --dir go together');
      return 2;
    }
    sets = [
      {
        name: 'custom',
        source: arg('--source'),
        exportName: arg('--export') ?? 'en',
        dir: arg('--dir'),
      },
    ];
  } else if (arg('--set')) {
    sets = SETS.filter((s) => s.name === arg('--set'));
    if (sets.length === 0) {
      console.error(`i18n-check: no set ${arg('--set')} (${SETS.map((s) => s.name).join(', ')})`);
      return 2;
    }
  }
  let total = 0;
  for (const set of sets) {
    const result = await checkSet(set);
    if (result.checked.length === 0) {
      console.log(`i18n-check: ${set.name}: English only (nothing to compare)`);
      continue;
    }
    for (const p of result.problems)
      console.error(`  ${set.name} ${p.file} ${p.key}: ${p.problem}`);
    console.log(
      `i18n-check: ${set.name}: ${result.checked.join(', ')}: ${result.problems.length} problem(s)`,
    );
    total += result.problems.length;
  }
  return total > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
