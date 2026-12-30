// @ts-check
/**
 * The public API contract of the documentation site: docs/engineering/openapi.yaml without the operator console.
 *
 * The operator console (`/v1/operator/*`, operations marked `x-operator: true`, tag Operator; ED-58) is our own
 * staff's tool, never reachable with a customer's login or API key and not covered by the deprecation promise
 * (ED-76), so the public reference leaves it out. Everything else is published as it is, with the product name of the
 * settings and, when one is configured, the API address as the only server.
 *
 * Used by scripts/prepare-assets.mjs (writes public/downloads/openapi.json, which the API reference page renders) and
 * by the operations list page (src/app/.../api/operations).
 */
import { readFileSync } from 'node:fs';
import YAML from 'yaml';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const SOURCE_NAME = 'Axemtra';

/**
 * @typedef {{ id: string, method: string, path: string, summary: string, tag: string, deprecated: boolean }} Operation
 * @typedef {{ productName?: string, apiUrl?: string }} PublicOptions
 */

// The same rules as apps/api/scripts/bundle-openapi.mjs (the docs image does not hold apps/api):
// staff sessions are no customer credential, and a component only the operator console used is not published.
const STAFF_SCHEMES = ['operatorSession', 'supportSession'];
const PRUNED_KINDS = ['schemas', 'responses', 'parameters', 'headers', 'requestBodies', 'examples'];

/** @param {Record<string, any>} spec */
function dropStaffSchemes(spec) {
  for (const name of STAFF_SCHEMES) delete spec.components?.securitySchemes?.[name];
  const owners = [
    spec,
    ...Object.values(spec.paths ?? {}).flatMap((item) => METHODS.map((m) => item[m])),
  ];
  for (const owner of owners) {
    if (!owner?.security) continue;
    owner.security = owner.security.filter(
      (/** @type {object} */ r) => !STAFF_SCHEMES.some((name) => name in r),
    );
  }
}

/** @param {any} node @param {Set<string>} found @returns {Set<string>} */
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

/** @param {Record<string, any>} spec */
function pruneComponents(spec) {
  const { components = {}, ...rest } = spec;
  const kept = refsIn(rest, new Set());
  const queue = [...kept];
  while (queue.length > 0) {
    const [, , kind = '', name = ''] = (queue.pop() ?? '').split('/');
    for (const ref of refsIn(components[kind]?.[name], new Set())) {
      if (kept.has(ref)) continue;
      kept.add(ref);
      queue.push(ref);
    }
  }
  for (const kind of PRUNED_KINDS) {
    for (const name of Object.keys(components[kind] ?? {})) {
      if (!kept.has(`#/components/${kind}/${name}`)) delete components[kind][name];
    }
  }
}

/**
 * @param {string} file the contract (YAML)
 * @param {PublicOptions} [options]
 * @returns {Record<string, any>} the public contract
 */
export function publicSpec(file, options = {}) {
  const productName = options.productName || SOURCE_NAME;
  const text = readFileSync(file, 'utf8');
  /** @type {Record<string, any>} */
  const spec = YAML.parse(
    productName === SOURCE_NAME ? text : text.split(SOURCE_NAME).join(productName),
  );
  /** @type {Set<string>} */
  const usedTags = new Set();
  for (const [p, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      if (op['x-operator'] === true || p.startsWith('/v1/operator/')) delete item[method];
      else for (const tag of op.tags ?? []) usedTags.add(tag);
    }
    if (!METHODS.some((m) => item[m])) delete spec.paths[p];
  }
  spec.tags = (spec.tags ?? []).filter((/** @type {{ name: string }} */ t) => usedTags.has(t.name));
  dropStaffSchemes(spec);
  pruneComponents(spec);
  if (options.apiUrl) spec.servers = [{ url: options.apiUrl, description: productName }];
  return spec;
}

/**
 * A Postman collection (docs/developers/axemtra.postman_collection.json) without the operator console's
 * requests (`/v1/operator/...`) and without the folders that leaves empty.
 * @param {Record<string, any>} collection
 * @returns {Record<string, any>}
 */
export function withoutOperatorRequests(collection) {
  /** @param {any[]} items @returns {any[]} */
  const keep = (items) =>
    items
      .map((item) => (Array.isArray(item.item) ? { ...item, item: keep(item.item) } : item))
      .filter((item) => {
        if (Array.isArray(item.item)) return item.item.length > 0;
        const url = item.request?.url;
        const raw = typeof url === 'string' ? url : (url?.raw ?? (url?.path ?? []).join('/'));
        return !/(^|\/)v1\/operator\//.test(raw);
      });
  return { ...collection, item: keep(collection.item ?? []) };
}

/**
 * Every operation of a (public) contract, in the order of its tags, then its paths.
 * @param {Record<string, any>} spec
 * @returns {{ tag: string, description: string, operations: Operation[] }[]}
 */
export function operationsByTag(spec) {
  /** @type {Map<string, Operation[]>} */
  const byTag = new Map((spec.tags ?? []).map((/** @type {{ name: string }} */ t) => [t.name, []]));
  for (const [p, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const tag = op.tags?.[0] ?? 'Other';
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag)?.push({
        id: op.operationId,
        method: method.toUpperCase(),
        path: p,
        summary: op.summary ?? op.operationId,
        tag,
        deprecated: op.deprecated === true,
      });
    }
  }
  const descriptions = new Map(
    (spec.tags ?? []).map((/** @type {{ name: string, description?: string }} */ t) => [
      t.name,
      t.description ?? '',
    ]),
  );
  return [...byTag.entries()]
    .filter(([, ops]) => ops.length > 0)
    .map(([tag, operations]) => ({ tag, description: descriptions.get(tag) ?? '', operations }));
}
