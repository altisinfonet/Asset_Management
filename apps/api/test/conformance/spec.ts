/**
 * The contract as the conformance suite reads it (M5-API-05, ED-76): every operation of
 * docs/engineering/openapi.yaml with what the generic checks need (parameters resolved, the body schema and
 * example, the documented statuses and problem codes, list / bulk / ETag / Idempotency-Key traits). Test-only.
 */
import { loadDocument } from '../support/contract.js';

type Json = Record<string, unknown>;
export interface Param {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
  schema?: Json & { format?: string; enum?: unknown[]; examples?: unknown[]; default?: unknown };
}
export interface Operation {
  operationId: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  tag: string;
  /** `security: []`: no credential. */
  public: boolean;
  operator: boolean;
  selfService: boolean;
  permission: string | null;
  /** The permission depends on a parameter (`x-permission-by-type`): not checked generically. */
  permissionByType: boolean;
  params: Param[];
  pathParams: Param[];
  requiredQuery: Param[];
  idempotency: 'required' | 'optional' | 'none';
  ifMatch: 'required' | 'optional' | 'none';
  /** JSON request body: its schema name (when a `$ref`) and its example. */
  body: { required: boolean; schemaRef: string | null; example: unknown } | null;
  /** Documented statuses. */
  statuses: number[];
  /** Problem codes documented per status. */
  codes: Record<number, string[]>;
  /**
   * The documented success: the first 2xx status and its JSON schema name; for an operation that only redirects
   * (no 2xx, e.g. the browser's return from a hosted checkout, `303 See Other`), its first 3xx status.
   */
  success: { status: number; schema: string | null; etag: boolean };
  /** Succeeds only by redirecting (no 2xx documented, a 3xx is): answers no JSON body, sets `Location`. */
  redirect: boolean;
  /** A cursor-paginated list (`page: PageInfo` in the answer, `limit` and `cursor` parameters). */
  list: boolean;
  /** Takes `ids` and answers `{results, summary}`. */
  bulk: boolean;
}

interface RawOp {
  operationId: string;
  tags?: string[];
  security?: unknown[];
  'x-permission'?: string;
  'x-permission-by-type'?: unknown;
  'x-self-service'?: boolean;
  'x-operator'?: boolean;
  parameters?: Array<Param | { $ref: string }>;
  requestBody?: {
    required?: boolean;
    content: Record<string, { schema?: { $ref?: string }; example?: unknown }>;
  };
  responses: Record<
    string,
    {
      $ref?: string;
      headers?: Record<string, unknown>;
      content?: Record<string, { schema?: { $ref?: string } }>;
      'x-problem-codes'?: string[];
    }
  >;
}
interface RawDoc {
  paths: Record<string, Record<string, RawOp>>;
  components: {
    parameters: Record<string, Param>;
    responses: Record<string, { 'x-problem-codes'?: string[] }>;
    schemas: Record<string, { properties?: Record<string, unknown> }>;
  };
}

const refName = (ref?: string) => (ref ? ref.split('/').pop()! : null);

let cached: Operation[] | undefined;
export function operations(): Operation[] {
  if (cached) return cached;
  const doc = loadDocument() as unknown as RawDoc;
  const out: Operation[] = [];
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const m of ['get', 'post', 'put', 'patch', 'delete'] as const) {
      const op = item[m];
      if (!op) continue;
      const params = (op.parameters ?? []).map((p) =>
        '$ref' in p ? doc.components.parameters[refName(p.$ref)!]! : p,
      );
      const header = (name: string) => params.find((p) => p.in === 'header' && p.name === name);
      const idem = header('Idempotency-Key');
      const ifm = header('If-Match');
      const media = op.requestBody?.content['application/json'];
      const statuses = Object.keys(op.responses).map(Number);
      const codes: Record<number, string[]> = {};
      for (const [status, res] of Object.entries(op.responses)) {
        const list = res.$ref
          ? doc.components.responses[refName(res.$ref)!]?.['x-problem-codes']
          : res['x-problem-codes'];
        if (list) codes[Number(status)] = list;
      }
      const byStatus = (lo: number, hi: number) =>
        statuses.filter((s) => s >= lo && s < hi).sort((a, b) => a - b)[0];
      const twoXx = byStatus(200, 300);
      const ok = twoXx ?? byStatus(300, 400);
      if (ok === undefined)
        throw new Error(`${op.operationId}: the contract documents no 2xx or 3xx success status`);
      const okRes = op.responses[String(ok)]!;
      const okSchema = refName(okRes.content?.['application/json']?.schema?.$ref);
      const okProps = okSchema ? (doc.components.schemas[okSchema]?.properties ?? {}) : {};
      const bodyProps = media?.schema?.$ref
        ? (doc.components.schemas[refName(media.schema.$ref)!]?.properties ?? {})
        : {};
      out.push({
        operationId: op.operationId,
        method: m.toUpperCase() as Operation['method'],
        path,
        tag: op.tags?.[0] ?? '',
        public: Array.isArray(op.security) && op.security.length === 0,
        operator: op['x-operator'] === true,
        selfService: op['x-self-service'] === true,
        permission: op['x-permission'] ?? null,
        permissionByType: op['x-permission-by-type'] !== undefined,
        params,
        pathParams: params.filter((p) => p.in === 'path'),
        requiredQuery: params.filter((p) => p.in === 'query' && p.required),
        idempotency: idem ? (idem.required ? 'required' : 'optional') : 'none',
        ifMatch: ifm ? (ifm.required ? 'required' : 'optional') : 'none',
        body: media
          ? {
              required: op.requestBody?.required === true,
              schemaRef: refName(media.schema?.$ref),
              example: media.example,
            }
          : null,
        statuses,
        codes,
        success: { status: ok, schema: okSchema, etag: !!okRes.headers?.ETag },
        redirect: twoXx === undefined,
        list:
          m === 'get' &&
          'page' in okProps &&
          params.some((p) => p.name === 'limit') &&
          params.some((p) => p.name === 'cursor'),
        bulk: 'ids' in bodyProps && 'results' in okProps && 'summary' in okProps,
      });
    }
  }
  cached = out;
  return out;
}

/** A tenant operation a script can call with an API key or a session (not public, not the operator console). */
export const isTenantOperation = (op: Operation) => !op.public && !op.operator;

/** Does a permission set (`*`, `resource:*`, `resource:action`) grant `permission`? */
export function grants(held: readonly string[], permission: string): boolean {
  const [resource] = permission.split(':');
  return held.includes('*') || held.includes(permission) || held.includes(`${resource}:*`);
}
