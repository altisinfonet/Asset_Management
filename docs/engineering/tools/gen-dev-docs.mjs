// Generates the developer-docs artifacts from docs/engineering/openapi.yaml (M5-API-04, ED-76):
//
//   docs/developers/errors.md                              the error catalogue (between the error-catalogue markers)
//   docs/developers/axemtra.postman_collection.json  a Postman collection (format v2.1), one request per operation
//
//   node docs/engineering/tools/gen-dev-docs.mjs           write both
//   node docs/engineering/tools/gen-dev-docs.mjs --check   exit 1 when one of them is stale (CI; nothing is written)
//
// Run it after every contract change (gen.mjs first, then gen-api-md.mjs and this script). Deterministic: the same
// contract gives byte-identical output (ids are hashes of the operationId, no timestamps).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { publicContract } from '../../../apps/api/scripts/bundle-openapi.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../../..');
const SPEC = path.join(ROOT, 'docs/engineering/openapi.yaml');
const ERRORS_MD = path.join(ROOT, 'docs/developers/errors.md');
const POSTMAN = path.join(ROOT, 'docs/developers/axemtra.postman_collection.json');
const CHECK = process.argv.includes('--check');

const doc = YAML.parse(fs.readFileSync(SPEC, 'utf8'));
const METHOD_ORDER = ['get', 'post', 'put', 'patch', 'delete'];
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
const idFor = (s) => {
  const h = createHash('sha256').update(s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

// ---------------------------------------------------------------- error catalogue
function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, 3, ...rows.map((r) => r[i].length)));
  const line = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [line(headers), `| ${widths.map((w) => '-'.repeat(w)).join(' | ')} |`, ...rows.map(line)];
}
const codes = Object.entries(doc['x-problem-codes'] ?? {});
codes.sort(([a, x], [b, y]) => Math.min(...x.status) - Math.min(...y.status) || a.localeCompare(b));
const catalogue = [
  `Generated from the API description (\`x-problem-codes\` of \`GET /v1/openapi.json\`): **${codes.length} codes**. The \`type\` of each problem is \`https://api.assettracker.test/problems/<code>\` (an installation can change the base).`,
  '',
  ...table(
    ['HTTP', 'Code', 'What it means', 'How to fix it'],
    codes.map(([code, v]) => [v.status.join(' / '), `\`${code}\``, esc(v.description), esc(v.fix)]),
  ),
];
function splice(text, name, body) {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 || j < i) throw new Error(`markers ${start} / ${end} not found`);
  return `${text.slice(0, i + start.length)}\n\n${body.join('\n').trimEnd()}\n\n${text.slice(j)}`;
}
const errorsCurrent = fs.readFileSync(ERRORS_MD, 'utf8');
const errorsNext = splice(errorsCurrent, 'error-catalogue', catalogue);

// ---------------------------------------------------------------- Postman collection (v2.1)
const resolveParam = (p) => (p.$ref ? doc.components.parameters[p.$ref.split('/').pop()] : p);
const exampleValue = (p) => {
  const s = p.schema ?? {};
  if (p.example !== undefined) return String(p.example);
  if (s.examples?.length) return String(s.examples[0]);
  if (s.format === 'uuid') return '';
  if (s.default !== undefined) return Array.isArray(s.default) ? s.default.join(',') : String(s.default);
  return '';
};
function requestOf(pathTemplate, method, op) {
  const params = (op.parameters ?? []).map(resolveParam);
  const segments = pathTemplate.replace(/^\//, '').split('/').map((s) => s.replace(/^\{(.+)\}$/, ':$1'));
  const url = {
    raw: `{{baseUrl}}/${segments.join('/')}`,
    host: ['{{baseUrl}}'],
    path: segments,
  };
  const pathVars = params.filter((p) => p.in === 'path');
  if (pathVars.length) url.variable = pathVars.map((p) => ({ key: p.name, value: exampleValue(p), description: esc(p.description) }));
  const query = params.filter((p) => p.in === 'query');
  if (query.length) {
    url.query = query.map((p) => ({ key: p.name, value: exampleValue(p), description: esc(p.description), disabled: true }));
  }
  const header = [];
  for (const p of params.filter((x) => x.in === 'header')) {
    if (p.name === 'X-CSRF-Token') {
      if (op['x-self-service'] || op['x-operator']) header.push({ key: p.name, value: '{{csrfToken}}', description: 'Browser sessions only.' });
      continue;
    }
    if (p.name === 'Idempotency-Key') header.push({ key: p.name, value: '{{$guid}}', description: esc(p.description), ...(p.required ? {} : { disabled: true }) });
    else if (p.name === 'If-Match') header.push({ key: p.name, value: '{{etag}}', description: esc(p.description), ...(p.required ? {} : { disabled: true }) });
    else header.push({ key: p.name, value: exampleValue(p), description: esc(p.description), disabled: !p.required });
  }
  const media = op.requestBody?.content?.['application/json'];
  const example = media?.example ?? Object.values(media?.examples ?? {})[0]?.value;
  if (media) header.push({ key: 'Content-Type', value: 'application/json' });
  const request = {
    method: method.toUpperCase(),
    header,
    url,
    description: op.description ?? '',
  };
  if (media) request.body = { mode: 'raw', raw: JSON.stringify(example ?? {}, null, 2), options: { raw: { language: 'json' } } };
  const anon = Array.isArray(op.security) && op.security.length === 0;
  if (anon || op['x-operator'] || op['x-self-service']) request.auth = { type: 'noauth' };
  return request;
}
const tagOrder = (publicContract(doc).tags ?? []).map((t) => t.name);
const folders = new Map(tagOrder.map((t) => [t, []]));
// the collection is published: without the operator console, like GET /v1/openapi.json
for (const [p, item] of Object.entries(publicContract(doc).paths)) {
  for (const m of METHOD_ORDER) {
    const op = item[m];
    if (!op) continue;
    const tag = op.tags?.[0] ?? 'Other';
    if (!folders.has(tag)) folders.set(tag, []);
    folders.get(tag).push({ p, m, op });
  }
}
const tagText = Object.fromEntries((doc.tags ?? []).map((t) => [t.name, t.description ?? '']));
const collection = {
  info: {
    _postman_id: idFor('asset-tracker-collection'),
    name: 'Axemtra API',
    description: [
      `Generated from docs/engineering/openapi.yaml (contract ${doc.info.version}) by docs/engineering/tools/gen-dev-docs.mjs. Do not edit: regenerate.`,
      '',
      'Set the collection variables `baseUrl` (for example https://app.axemtra.com, no trailing slash) and `apiKey` (an API key, `<prefix>.<secret>`). Requests marked "Browser sessions only" need the session cookie and `csrfToken` instead; the rest use the key.',
      '',
      'Each change request gets a fresh `Idempotency-Key` (`{{$guid}}`). Updates and deletes need `If-Match`: copy the `ETag` header of the GET into the `etag` variable. Example bodies are made up: replace the ids with ids of your own records.',
    ].join('\n'),
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{apiKey}}', type: 'string' }] },
  variable: [
    { key: 'baseUrl', value: 'https://app.axemtra.com', type: 'string' },
    { key: 'apiKey', value: '', type: 'string' },
    { key: 'etag', value: 'W/"1"', type: 'string' },
    { key: 'csrfToken', value: '', type: 'string' },
  ],
  item: [...folders]
    .filter(([, list]) => list.length)
    .map(([tag, list]) => ({
      name: tag,
      description: tagText[tag] ?? '',
      item: list
        .sort((a, b) => a.p.localeCompare(b.p) || METHOD_ORDER.indexOf(a.m) - METHOD_ORDER.indexOf(b.m))
        .map(({ p, m, op }) => ({
          id: idFor(op.operationId),
          name: op.summary ?? op.operationId,
          request: requestOf(p, m, op),
          response: [],
        })),
    })),
};
const postmanNext = `${JSON.stringify(collection, null, 2)}\n`;
const postmanCurrent = fs.existsSync(POSTMAN) ? fs.readFileSync(POSTMAN, 'utf8').replace(/\r\n/g, '\n') : '';

// ---------------------------------------------------------------- write or check
const stale = [];
if (errorsCurrent.replace(/\r\n/g, '\n') !== errorsNext.replace(/\r\n/g, '\n')) stale.push(path.relative(ROOT, ERRORS_MD));
if (postmanCurrent !== postmanNext) stale.push(path.relative(ROOT, POSTMAN));
const requests = collection.item.reduce((n, f) => n + f.item.length, 0);
if (CHECK) {
  if (stale.length) {
    console.error(`stale: ${stale.join(', ')}. Run node docs/engineering/tools/gen-dev-docs.mjs and commit the result.`);
    process.exit(1);
  }
  console.log(`developer docs are up to date (${codes.length} problem codes, ${requests} Postman requests)`);
} else {
  fs.writeFileSync(ERRORS_MD, errorsNext);
  fs.writeFileSync(POSTMAN, postmanNext);
  console.log(`wrote ${path.relative(ROOT, ERRORS_MD)} (${codes.length} codes) and ${path.relative(ROOT, POSTMAN)} (${requests} requests)`);
}
