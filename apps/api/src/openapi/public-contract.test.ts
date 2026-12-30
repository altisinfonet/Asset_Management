import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { OPENAPI_SOURCE, publicContract } from '../../scripts/bundle-openapi.mjs';

type Doc = {
  paths: Record<string, Record<string, { 'x-operator'?: boolean; tags?: string[] }>>;
  tags?: { name: string }[];
  components: Record<string, Record<string, unknown>>;
  security?: Record<string, string[]>[];
};

/**
 * What must never be in public material: decision, audit and requirement ids, notes about who decided, the operator
 * console, server setting names, internal cookie names and tools. Field and value names of the API (`operator_name`,
 * `$AT_API_KEY` of the curl samples) are not words of the text and pass.
 */
const INTERNAL = [
  /\bED-\d+/,
  /\b[BM]\.\d+\b/,
  /\bM\d[- ](?:[A-Z]|wave)/,
  /\bAT-\d{3}\b(?!-)/,
  /\bF-\d+\b/,
  /founder|lawyer brief|plan decision|bug report|code review/i,
  /\boperator(?:s|['’]s)?\b|\/v1\/operator|x-operator/i,
  /\b(?!AT_)[A-Z][A-Z0-9]*_(?:[A-Z0-9]+_)*(?:ENABLED|MINUTES?|SECONDS|HOURS|DAYS|MONTHS|VERSION|URL|SECRET|ALLOWLIST|EMAIL|COUNTRY|PERCENT|CONCURRENT|SECURE|BASE)\b/,
  /at_operator|at_support|at_oidc|at_device/,
  /\bCI\b|PgBouncer|row-level security|pg-boss|Prisma|@assettracker|docs\/(?:developers|engineering)\//,
  /unreleased|development and tests|\bAUDIT\b/,
];

function internalMaterial(node: unknown, at = ''): string[] {
  if (typeof node === 'string') {
    return INTERNAL.flatMap((pattern) => {
      const hit = pattern.exec(node);
      return hit ? [`${at}: ...${node.slice(Math.max(0, hit.index - 40), hit.index + 60)}...`] : [];
    });
  }
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) => [
    ...internalMaterial(key, `${at}/${key} (name)`),
    ...internalMaterial(value, `${at}/${key}`),
  ]);
}

const ref = (kind: string, name: string) => ({ $ref: `#/components/${kind}/${name}` });

/** A tiny contract: one tenant operation, one operator path, one operation marked x-operator elsewhere. */
function fixture(): Doc {
  return {
    paths: {
      '/v1/assets': {
        get: { tags: ['Assets'], responses: { 200: ref('responses', 'AssetList') } } as never,
        post: {
          tags: ['Assets'],
          'x-operator': true,
          requestBody: ref('requestBodies', 'OnlyOperator'),
        } as never,
      },
      '/v1/operator/organisations': {
        get: { tags: ['Operator'], responses: { 200: ref('responses', 'OperatorList') } } as never,
      },
    },
    tags: [{ name: 'Assets' }, { name: 'Operator' }],
    components: {
      schemas: {
        Asset: { properties: { model: ref('schemas', 'Model') } },
        Model: {},
        OperatorOrg: {},
      },
      responses: {
        AssetList: { content: { 'application/json': { schema: ref('schemas', 'Asset') } } },
        OperatorList: {
          content: { 'application/json': { schema: ref('schemas', 'OperatorOrg') } },
        },
      },
      requestBodies: { OnlyOperator: {} },
      securitySchemes: {
        sessionCookie: { type: 'apiKey' },
        operatorSession: { type: 'apiKey' },
        supportSession: { type: 'apiKey' },
      },
    },
    security: [{ sessionCookie: [] }, { supportSession: [] }],
  };
}

describe('publicContract (GET /v1/openapi.json)', () => {
  it('leaves out operator paths, operations marked x-operator, their tags and what only they used', () => {
    const source = fixture();
    const doc = publicContract(source);
    expect(Object.keys(doc.paths)).toEqual(['/v1/assets']);
    expect(Object.keys(doc.paths['/v1/assets']!)).toEqual(['get']);
    expect(doc.tags).toEqual([{ name: 'Assets' }]);
    // reached directly (Asset through AssetList) and through another component (Model through Asset)
    expect(Object.keys(doc.components.schemas!).sort()).toEqual(['Asset', 'Model']);
    expect(Object.keys(doc.components.responses!)).toEqual(['AssetList']);
    expect(doc.components.requestBodies).toEqual({});
    // named in `security`, never by $ref: kept, except the sessions of our own staff
    expect(Object.keys(doc.components.securitySchemes!)).toEqual(['sessionCookie']);
    expect(doc.security).toEqual([{ sessionCookie: [] }]);
    // the source is not changed
    expect(Object.keys(source.paths)).toHaveLength(2);
  });

  it('the real contract: no operator operation left, every tenant operation kept, every $ref resolves', () => {
    const source = yaml.load(readFileSync(OPENAPI_SOURCE, 'utf8')) as Doc;
    const doc = publicContract(source);
    const operations = (d: Doc) =>
      Object.entries(d.paths).flatMap(([path, item]) =>
        Object.entries(item)
          .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
          .map(([m, op]) => ({ path, m, op })),
      );
    const all = operations(source);
    const isOperator = (o: (typeof all)[number]) =>
      o.op['x-operator'] === true || o.path.startsWith('/v1/operator/');
    expect(all.some(isOperator)).toBe(true);
    expect(operations(doc).some(isOperator)).toBe(false);
    expect(operations(doc)).toHaveLength(all.filter((o) => !isOperator(o)).length);
    const text = JSON.stringify(doc);
    for (const [, kind, name] of text.matchAll(/"#\/components\/(\w+)\/([^"]+)"/g)) {
      expect(doc.components[kind!]?.[name!], `${kind}/${name}`).toBeDefined();
    }
  });

  it('the real contract: no internal ids, notes, names or server settings in what is published', () => {
    const doc = publicContract(yaml.load(readFileSync(OPENAPI_SOURCE, 'utf8')) as Doc);
    expect(internalMaterial(doc)).toEqual([]);
  });
});
