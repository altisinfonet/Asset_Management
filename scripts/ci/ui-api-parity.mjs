#!/usr/bin/env node
// UI-API parity gate (M5-API-03, ED-76): everything the web app can do must be a documented API operation.
//
// The list of UI actions is DERIVED from the code, so it cannot drift: every call the web app makes through
// the typed client (`http().GET('/v1/...')`, `.POST(...)`, ... in apps/web/src, tests and mocks excluded) and
// every plain file download (`download('/v1/...')`, `fetch('/v1/...')`) is matched to an operation of
// docs/engineering/openapi.yaml. The result is written to the manifest apps/web/src/lib/ui-actions.ts
// (operationId, method, path, the files that call it); the web app type-checks every operationId of the
// manifest against the generated client (`keyof operations`).
//
//   node scripts/ci/ui-api-parity.mjs           check (CI): exit 1 when
//                                                - a web API call has no OpenAPI operation (a UI action the API
//                                                  does not document: add it to gen.mjs), or
//                                                - the manifest is stale (a call was added, moved or removed
//                                                  and the manifest was not regenerated), or
//                                                - a manifest action names an operationId the contract no longer has
//   node scripts/ci/ui-api-parity.mjs --write   regenerate the manifest after changing web API calls
//   node scripts/ci/ui-api-parity.mjs --report  also list the operations no screen uses (API only; not an error)
//
// Exit code: 0 ok, 1 parity failure, 2 usage error.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SPEC = path.join(ROOT, 'docs/engineering/openapi.yaml');
const WEB_SRC = path.join(ROOT, 'apps/web/src');
const MANIFEST = path.join(WEB_SRC, 'lib/ui-actions.ts');
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const args = process.argv.slice(2);
const unknown = args.filter((a) => !['--write', '--report'].includes(a));
if (unknown.length) {
  console.error(`usage: ui-api-parity.mjs [--write] [--report]  (unknown: ${unknown.join(' ')})`);
  process.exit(2);
}
const WRITE = args.includes('--write');
const REPORT = args.includes('--report');

// ---------------------------------------------------------------- the contract
const spec = YAML.parse(readFileSync(SPEC, 'utf8'));
/** `GET /v1/assets/{id}` -> operationId */
const operations = new Map();
for (const [p, item] of Object.entries(spec.paths)) {
  for (const m of METHODS) {
    const op = item[m.toLowerCase()];
    if (op?.operationId)
      operations.set(`${m} ${p}`, { operationId: op.operationId, method: m, path: p });
  }
}
const operationIds = new Set([...operations.values()].map((o) => o.operationId));

/** A concrete path (`/v1/imports/abc/errors.csv`) to its template; the template with fewest parameters wins. */
function matchConcrete(method, concrete) {
  const candidates = [...operations.values()]
    .filter((o) => o.method === method)
    .filter((o) =>
      new RegExp(`^${o.path.replace(/[.]/g, '\\.').replace(/\{[^}]+\}/g, '[^/]+')}$`).test(
        concrete,
      ),
    );
  candidates.sort(
    (a, b) => (a.path.match(/\{/g)?.length ?? 0) - (b.path.match(/\{/g)?.length ?? 0),
  );
  return candidates[0];
}

// ---------------------------------------------------------------- the web app's calls
function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'mocks' || entry.name === 'node_modules') continue;
      yield* sourceFiles(full);
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name) &&
      full !== MANIFEST
    ) {
      yield full;
    }
  }
}

const TYPED_LITERAL = /\.(GET|POST|PUT|PATCH|DELETE)\(\s*(['"`])(\/v1\/[^'"`]*)\2/g;
const TYPED_CONST = /\.(GET|POST|PUT|PATCH|DELETE)\(\s*([A-Za-z_$][\w$]*)\s*[,)]/g;
const CONST_DECL = /const\s+([A-Za-z_$][\w$]*)\s*=\s*(['"])(\/v1\/[^'"]*)\2/g;
// Plain downloads: a GET outside the typed client (the bytes are saved as a file).
const RAW_GET = /\b(?:download|fetch)\(\s*(['"`])(\/v1\/[^'"`]*)\1/g;

/** `key` -> { method, path, operationId|null, files:Set } */
const calls = new Map();
const problems = [];
function record(method, template, op, file, line) {
  const key = `${method} ${template}`;
  const entry = calls.get(key) ?? {
    method,
    path: template,
    operationId: op?.operationId ?? null,
    files: new Set(),
  };
  entry.files.add(path.relative(WEB_SRC, file).replace(/\\/g, '/'));
  calls.set(key, entry);
  if (!op)
    problems.push(
      `${path.relative(ROOT, file).replace(/\\/g, '/')}:${line}: ${method} ${template} is not an operation of openapi.yaml`,
    );
}
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

for (const file of sourceFiles(WEB_SRC)) {
  const text = readFileSync(file, 'utf8');
  const consts = new Map([...text.matchAll(CONST_DECL)].map((m) => [m[1], m[3]]));
  for (const m of text.matchAll(TYPED_LITERAL)) {
    const [, method, quote, p] = m;
    if (quote === '`' && p.includes('${')) {
      problems.push(
        `${path.relative(ROOT, file)}:${lineOf(text, m.index)}: a typed call must use the path template, not a built string`,
      );
      continue;
    }
    record(method, p, operations.get(`${method} ${p}`), file, lineOf(text, m.index));
  }
  for (const m of text.matchAll(TYPED_CONST)) {
    const [, method, name] = m;
    const p = consts.get(name);
    if (!p) {
      problems.push(
        `${path.relative(ROOT, file)}:${lineOf(text, m.index)}: ${method}(${name}): the path must be a string literal or a const of this file`,
      );
      continue;
    }
    record(method, p, operations.get(`${method} ${p}`), file, lineOf(text, m.index));
  }
  for (const m of text.matchAll(RAW_GET)) {
    // `${...}` parts are path parameters; the query string is not part of the template.
    const concrete = m[2].split('?')[0].replace(/\$\{[^}]*\}/g, 'x');
    const op = matchConcrete('GET', concrete);
    record('GET', op?.path ?? concrete, op, file, lineOf(text, m.index));
  }
}

const actions = [...calls.values()]
  .filter((c) => c.operationId)
  .sort((a, b) => a.operationId.localeCompare(b.operationId) || a.method.localeCompare(b.method));

// ---------------------------------------------------------------- the manifest
function render() {
  const lines = [
    '/**',
    ' * GENERATED FILE - DO NOT EDIT. UI-API parity manifest (M5-API-03, ED-76).',
    ' *',
    ' * Every action the web app can perform, as the OpenAPI operation it calls: derived from the typed client calls',
    ' * (and plain file downloads) in apps/web/src by `node scripts/ci/ui-api-parity.mjs --write`. CI runs the same',
    ' * script without `--write` and fails when a call has no operation in docs/engineering/openapi.yaml or when this',
    ' * file is stale. `operationId` is checked against the generated client at compile time. See',
    ' * docs/engineering/ci.md, "UI-API parity".',
    ' */',
    "import type { operations } from '@assettracker/api-client';",
    '',
    'export interface UiAction {',
    '  /** The OpenAPI operation the action calls. */',
    '  readonly operationId: keyof operations;',
    "  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';",
    '  /** The path template of the operation. */',
    '  readonly path: string;',
    '  /** The files under apps/web/src that make the call. */',
    '  readonly usedIn: readonly string[];',
    '}',
    '',
    'export const UI_ACTIONS = [',
  ];
  for (const a of actions) {
    lines.push('  {');
    lines.push(`    operationId: '${a.operationId}',`);
    lines.push(`    method: '${a.method}',`);
    lines.push(`    path: '${a.path}',`);
    const files = [...a.files].sort();
    const inline = `    usedIn: [${files.map((f) => `'${f}'`).join(', ')}],`;
    if (inline.length <= 100) lines.push(inline);
    else {
      lines.push('    usedIn: [');
      for (const f of files) lines.push(`      '${f}',`);
      lines.push('    ],');
    }
    lines.push('  },');
  }
  lines.push('] as const satisfies readonly UiAction[];', '');
  return lines.join('\n');
}

const expected = render();
const current = existsSync(MANIFEST) ? readFileSync(MANIFEST, 'utf8').replace(/\r\n/g, '\n') : '';

if (WRITE) {
  writeFileSync(MANIFEST, expected);
  console.log(`ui-api-parity: wrote ${path.relative(ROOT, MANIFEST)} (${actions.length} actions)`);
} else if (current !== expected) {
  problems.push(
    `${path.relative(ROOT, MANIFEST).replace(/\\/g, '/')} is stale: run \`node scripts/ci/ui-api-parity.mjs --write\` and commit it`,
  );
}
// A manifest action whose operation left the contract (also caught by the web typecheck).
for (const m of current.matchAll(/operationId: '([^']+)'/g)) {
  if (!operationIds.has(m[1]))
    problems.push(`manifest action ${m[1]} has no operation in openapi.yaml`);
}

if (REPORT) {
  const used = new Set(actions.map((a) => a.operationId));
  const apiOnly = [...operations.values()].filter((o) => !used.has(o.operationId));
  console.log(`operations no web screen calls (API only, ${apiOnly.length}):`);
  for (const o of apiOnly) console.log(`  ${o.operationId}  ${o.method} ${o.path}`);
}

console.log(
  `ui-api-parity: ${actions.length} web actions over ${operations.size} contract operations; ${problems.length} problem(s)`,
);
if (problems.length) {
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
