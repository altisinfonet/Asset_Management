#!/usr/bin/env node
// Right-to-left check (plan decision 37, step 3). The web app, the public website and the docs site mirror for Arabic
// (`<html dir="rtl">`), so their code uses **logical** directions: `ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`,
// `text-start`/`text-end`, `border-s`/`border-e`, `rounded-s`/`rounded-e`... (Tailwind v4) and in CSS or style
// objects `margin-inline-start`, `inset-inline-end`, `text-align: start`. This check fails on a **physical** one
// (`ml-2`, `pr-4`, `left-0`, `text-right`, `border-l`, `rounded-tr`, `marginLeft`, `padding-right: ...`) in app code
// and names the logical replacement. A deliberate physical direction (centring with `left-1/2 -translate-x-1/2`, a
// chart's time axis, a switch knob that moves with `rtl:` already) gets `rtl-ignore: <reason>` in a comment on its
// line or the line above. Developer rules: docs/engineering/translations.md, "Right to left".
//
//   node scripts/ci/rtl-check.mjs                 check the web app, the website and the docs (CI, `lint` of each)
//   node scripts/ci/rtl-check.mjs --set web|site|docs  one of them
//   node scripts/ci/rtl-check.mjs --fix           rewrite the mechanical cases (class names), report the rest
//   node scripts/ci/rtl-check.mjs <files...>      only these files (its own test)
//
// Exit code: 0 ok, 1 problems.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const SETS = {
  web: { dirs: ['apps/web/src'] },
  site: { dirs: ['apps/site/src'] },
  docs: { dirs: ['apps/docs/src'] },
};

const SKIP = [
  /\.test\.tsx?$/,
  /[\\/]test[\\/]/,
  /[\\/]mocks[\\/]/,
  /[\\/]i18n[\\/](locales|messages)[\\/]/,
];
const EXT = /\.(tsx?|css|astro|mjs)$/;

/** Physical utility (after its variants and an optional `-`) -> its logical twin; null: no twin, review by hand. */
const UTILITY_RULES = [
  [/^(-?)ml-(.+)$/, (m) => `${m[1]}ms-${m[2]}`],
  [/^(-?)mr-(.+)$/, (m) => `${m[1]}me-${m[2]}`],
  [/^pl-(.+)$/, (m) => `ps-${m[1]}`],
  [/^pr-(.+)$/, (m) => `pe-${m[1]}`],
  [/^(-?)left-(.+)$/, (m) => `${m[1]}start-${m[2]}`],
  [/^(-?)right-(.+)$/, (m) => `${m[1]}end-${m[2]}`],
  [/^text-left$/, () => 'text-start'],
  [/^text-right$/, () => 'text-end'],
  [/^border-l(-.+)?$/, (m) => `border-s${m[1] ?? ''}`],
  [/^border-r(-.+)?$/, (m) => `border-e${m[1] ?? ''}`],
  [/^rounded-l(-.+)?$/, (m) => `rounded-s${m[1] ?? ''}`],
  [/^rounded-r(-.+)?$/, (m) => `rounded-e${m[1] ?? ''}`],
  [/^rounded-tl(-.+)?$/, (m) => `rounded-ss${m[1] ?? ''}`],
  [/^rounded-tr(-.+)?$/, (m) => `rounded-se${m[1] ?? ''}`],
  [/^rounded-bl(-.+)?$/, (m) => `rounded-es${m[1] ?? ''}`],
  [/^rounded-br(-.+)?$/, (m) => `rounded-ee${m[1] ?? ''}`],
  [/^scroll-(m|p)l-(.+)$/, (m) => `scroll-${m[1]}s-${m[2]}`],
  [/^scroll-(m|p)r-(.+)$/, (m) => `scroll-${m[1]}e-${m[2]}`],
  [/^float-left$/, () => 'float-start'],
  [/^float-right$/, () => 'float-end'],
  [/^clear-left$/, () => 'clear-start'],
  [/^clear-right$/, () => 'clear-end'],
  // no logical twin: mirror with an `rtl:` variant, or mark `rtl-ignore` with the reason
  [/^(space|divide)-x-reverse$/, null],
  [/^bg-(gradient|linear)-to-(l|r|tl|tr|bl|br)$/, null],
  [/^origin-(top-|bottom-)?(left|right)$/, null],
  [/^(-?)translate-x-(.+)$/, null],
  [/^slide-(in|out)-from-(left|right)(-.+)?$/, null],
];

/** CSS properties and style-object keys that are physical. */
const CSS_RULES = [
  [
    /\b(margin|padding|border)-(left|right)\b(?=[\w-]*\s*:)/,
    'margin/padding/border-inline-start/end',
  ],
  [/(^|[;{\s])(left|right)\s*:\s*[^;}]/, 'inset-inline-start/end'],
  [/\btext-align\s*:\s*(left|right)\b/, 'text-align: start/end'],
  [/\bfloat\s*:\s*(left|right)\b/, 'float: inline-start/inline-end'],
  [/\bborder-(top|bottom)-(left|right)-radius\b/, 'border-start-start-radius...'],
];
const STYLE_KEYS = [
  [
    /\b(margin|padding|border)(Left|Right)\b\s*:/,
    'marginInlineStart / paddingInlineEnd / borderInlineStart...',
  ],
  [/\btextAlign\s*:\s*['"](left|right)['"]/, "textAlign: 'start' / 'end'"],
];

const IGNORE = /rtl-ignore\b/;

/** The class-like tokens of a line: whitespace-separated words inside quotes/backticks. */
function classTokens(line) {
  const out = [];
  const re = /(^|[\s"'`{(])([!\w:\-[\]/.%#&>@*()=,+~]+)(?=$|[\s"'`})])/g;
  let m;
  while ((m = re.exec(line))) out.push({ token: m[2], index: m.index + m[1].length });
  return out;
}

/** `md:hover:-ml-2!` -> { variants: 'md:hover:', base: '-ml-2', important } */
function splitToken(token) {
  let depth = 0;
  let cut = -1;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === ':' && depth === 0) cut = i;
  }
  let variants = token.slice(0, cut + 1);
  let base = token.slice(cut + 1);
  let important = '';
  if (base.startsWith('!')) {
    important = '!';
    base = base.slice(1);
  } else if (base.endsWith('!')) {
    important = '!$';
    base = base.slice(0, -1);
  }
  return { variants, base, important };
}

/** Checks one source text; returns { problems, fixed }. */
export function checkText(text, file = '') {
  const isCss = file.endsWith('.css');
  const lines = text.split('\n');
  const problems = [];
  const out = [];
  for (let n = 0; n < lines.length; n++) {
    let line = lines[n];
    const ignored = IGNORE.test(line) || (n > 0 && IGNORE.test(lines[n - 1]));
    if (ignored) {
      out.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
      out.push(line);
      continue;
    }
    if (isCss) {
      for (const [re, hint] of CSS_RULES)
        if (re.test(line)) problems.push({ line: n + 1, text: trimmed, hint, fixable: false });
      out.push(line);
      continue;
    }
    for (const [re, hint] of STYLE_KEYS)
      if (re.test(line)) problems.push({ line: n + 1, text: trimmed, hint, fixable: false });
    // class names (string literals in className, cn(), cva(), ...)
    const replacements = [];
    for (const { token, index } of classTokens(line)) {
      const { variants, base, important } = splitToken(token);
      if (variants.includes('rtl:') || variants.includes('ltr:')) continue; // already direction-aware
      for (const [re, to] of UTILITY_RULES) {
        const m = re.exec(base);
        if (!m) continue;
        if (to) {
          const logical = to(m);
          const fixedToken =
            important === '!'
              ? `${variants}!${logical}`
              : important === '!$'
                ? `${variants}${logical}!`
                : `${variants}${logical}`;
          replacements.push({ index, from: token, to: fixedToken });
          problems.push({ line: n + 1, text: token, hint: fixedToken, fixable: true });
        } else {
          problems.push({
            line: n + 1,
            text: token,
            hint: 'no logical twin: add an rtl: variant or rtl-ignore',
            fixable: false,
          });
        }
        break;
      }
    }
    for (const r of replacements.reverse())
      line = line.slice(0, r.index) + r.to + line.slice(r.index + r.from.length);
    out.push(line);
  }
  return { problems, fixed: out.join('\n') };
}

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      walk(full, files);
    } else if (EXT.test(name) && !SKIP.some((re) => re.test(full))) files.push(full);
  }
  return files;
}

function main(argv) {
  const fix = argv.includes('--fix');
  const setAt = argv.indexOf('--set');
  const explicit = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--set');
  let files;
  if (explicit.length) files = explicit.map((f) => path.resolve(f));
  else {
    const sets = setAt >= 0 ? [argv[setAt + 1]] : Object.keys(SETS);
    files = sets.flatMap((s) => {
      if (!SETS[s]) {
        console.error(`rtl-check: unknown set ${s}`);
        process.exit(2);
      }
      return SETS[s].dirs.flatMap((d) => walk(path.join(ROOT, d)));
    });
  }
  let left = 0;
  let fixedCount = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const { problems, fixed } = checkText(text, file);
    if (!problems.length) continue;
    const rel = path.relative(ROOT, file).replaceAll('\\', '/');
    const remaining = fix ? problems.filter((p) => !p.fixable) : problems;
    if (fix) {
      const n = problems.length - remaining.length;
      if (n) {
        writeFileSync(file, fixed);
        fixedCount += n;
      }
    }
    for (const p of remaining) {
      left++;
      console.error(`${rel}:${p.line}  ${p.text}  ->  ${p.hint}`);
    }
  }
  if (fix) console.log(`rtl-check: ${fixedCount} physical direction(s) rewritten to logical ones`);
  if (left) {
    console.error(
      `\nrtl-check: ${left} physical direction(s). Use the logical utility or property (docs/engineering/translations.md, "Right to left"), or mark a deliberate one with "rtl-ignore: <reason>".`,
    );
    process.exit(1);
  }
  if (!fix) console.log(`rtl-check: ${files.length} files, no physical directions`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
