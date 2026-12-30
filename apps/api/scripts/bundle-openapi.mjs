// Bundles docs/engineering/openapi.yaml (the contract, source of truth) into
// apps/api/openapi.generated.json, which the API serves at GET /v1/openapi.json and ships in the
// image (package.json "files"). The document is self-contained (no external $ref), so bundling is a
// YAML -> JSON conversion without the operator console (publicContract) plus a sanity check that every
// internal $ref resolves.
//
//   node scripts/bundle-openapi.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OPENAPI_SOURCE = join(apiRoot, '..', '..', 'docs', 'engineering', 'openapi.yaml');
export const OPENAPI_BUNDLE = join(apiRoot, 'openapi.generated.json');

function dangling(doc) {
  const missing = new Set();
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === '$ref' && typeof v === 'string' && v.startsWith('#/')) {
          let cur = doc;
          for (const part of v.slice(2).split('/'))
            cur = cur?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
          if (cur === undefined) missing.add(v);
        } else visit(v);
      }
    }
  };
  visit(doc);
  return [...missing];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
// components found by $ref; securitySchemes are named in `security`, never by $ref, so they always stay
const PRUNED_KINDS = ['schemas', 'responses', 'parameters', 'headers', 'requestBodies', 'examples'];

const isOperatorOperation = (path, op) =>
  op['x-operator'] === true || path.startsWith('/v1/operator/');

function refsIn(node, found) {
  if (Array.isArray(node)) node.forEach((n) => refsIn(n, found));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/')) found.add(v);
      else refsIn(v, found);
    }
  }
  return found;
}

// the sessions of our own staff (operator console, support session): no customer credential, so not published
const STAFF_SCHEMES = ['operatorSession', 'supportSession'];

function dropStaffSchemes(doc) {
  for (const name of STAFF_SCHEMES) delete doc.components?.securitySchemes?.[name];
  const owners = [doc, ...Object.values(doc.paths).flatMap((item) => METHODS.map((m) => item[m]))];
  for (const owner of owners) {
    if (!owner?.security) continue;
    owner.security = owner.security.filter((r) => !STAFF_SCHEMES.some((name) => name in r));
  }
}

/**
 * The contract the API serves at GET /v1/openapi.json: the whole contract without the operator console (the
 * operations marked `x-operator: true` or under /v1/operator/), which is our own staff's tool and not part of the
 * public API. Same rule as the docs site (apps/docs/scripts/lib/openapi-public.mjs); here also the tags and the
 * components that only those operations used are left out.
 */
export function publicContract(source) {
  const doc = structuredClone(source);
  const usedTags = new Set();
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      if (isOperatorOperation(path, op)) delete item[method];
      else for (const tag of op.tags ?? []) usedTags.add(tag);
    }
    if (!METHODS.some((m) => item[m])) delete doc.paths[path];
  }
  if (Array.isArray(doc.tags)) doc.tags = doc.tags.filter((t) => usedTags.has(t.name));
  dropStaffSchemes(doc);

  // keep a component only when something outside the components reaches it, directly or through another component
  const { components = {}, ...rest } = doc;
  const kept = refsIn(rest, new Set());
  const queue = [...kept];
  while (queue.length > 0) {
    const [, , kind, name] = queue.pop().split('/');
    for (const ref of refsIn(components[kind]?.[name], new Set())) {
      if (kept.has(ref)) continue;
      kept.add(ref);
      queue.push(ref);
    }
  }
  for (const kind of PRUNED_KINDS) {
    if (!components[kind]) continue;
    for (const name of Object.keys(components[kind])) {
      if (!kept.has(`#/components/${kind}/${name}`)) delete components[kind][name];
    }
  }
  return doc;
}

export function bundleOpenApi() {
  const source = yaml.load(readFileSync(OPENAPI_SOURCE, 'utf8'));
  if (!source || source.openapi !== '3.1.0' || !source.paths) {
    throw new Error(`${OPENAPI_SOURCE} is not an OpenAPI 3.1 document`);
  }
  const doc = publicContract(source);
  const missing = dangling(doc);
  if (missing.length > 0) throw new Error(`unresolved $ref in the contract: ${missing.join(', ')}`);
  mkdirSync(dirname(OPENAPI_BUNDLE), { recursive: true });
  writeFileSync(OPENAPI_BUNDLE, `${JSON.stringify(doc)}\n`);
  console.log(`openapi: bundled ${Object.keys(doc.paths).length} paths -> ${OPENAPI_BUNDLE}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) bundleOpenApi();
