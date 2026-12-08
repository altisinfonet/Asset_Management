// Builds the self-contained HTML API reference from docs/engineering/openapi.yaml (M5-API-04, ED-76).
//
//   node docs/engineering/tools/build-api-reference.mjs [--out <file>]
//
// Writes build/api-reference/index.html (git-ignored): one file with the whole reference (navigation, search, the
// examples and curl samples of every operation, the schemas), rendered by Redoc through the Redocly CLI at a pinned
// version (the same one docs/engineering/tools/README.md uses to lint the contract). It is fetched by `npx` on first
// use and is not a dependency of the repository. The page needs no server: open it in a browser.
//
// It lints the contract first (the recommended rules, which also check every example against its schema) and stops
// on an error. NOT published anywhere yet (no domain): publishing the docs site is a founder decision (ED-76).
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REDOCLY = '@redocly/cli@2.79.0';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SPEC = path.join(ROOT, 'docs/engineering/openapi.yaml');
const i = process.argv.indexOf('--out');
const OUT = i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'build/api-reference/index.html');

function run(args) {
  // Windows runs npx.cmd through the shell, which splits on spaces: quote those arguments there.
  const win = process.platform === 'win32';
  const argv = ['-y', REDOCLY, ...args].map((a) => (win && /\s/.test(a) ? `"${a}"` : a));
  const res = win
    ? spawnSync(['npx', ...argv].join(' '), { stdio: 'inherit', shell: true, cwd: ROOT })
    : spawnSync('npx', argv, { stdio: 'inherit', cwd: ROOT });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

mkdirSync(path.dirname(OUT), { recursive: true });
run(['lint', SPEC]);
run([
  'build-docs', SPEC,
  '--output', OUT,
  '--title', 'Asset Tracker API reference',
  // Redoc's script inside the page, so it works offline and loads nothing from a CDN.
  '--inlineBundle',
]);
console.log(`API reference: ${path.relative(ROOT, OUT)} (${Math.round(statSync(OUT).size / 1024)} KB). Open it in a browser.`);
