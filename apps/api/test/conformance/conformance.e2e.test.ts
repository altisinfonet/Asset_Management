import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createUser, dbEnabled, ownerTenantSql, type Resp } from '../auth/support.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  startRegistryApp,
} from '../registry/support.js';
import { type Check, EXEMPT } from './exemptions.js';
import { type Operation, grants, isTenantOperation, operations } from './spec.js';

/**
 * API conformance suite (M5-API-05, ED-76). Walks EVERY operation of docs/engineering/openapi.yaml and checks the API
 * conventions generically, from the contract's own metadata (`security`, `x-permission`, the `If-Match` and
 * `Idempotency-Key` parameters, `PageInfo` answers, bulk bodies, the documented statuses and problem codes), so a new
 * operation is covered without writing a test for it:
 *
 *   unauthenticated   no credential: 401, an RFC 9457 problem (content type, type/title/status/code, request id)
 *   forbidden         a Viewer on an operation whose `x-permission` a Viewer lacks: 403 `forbidden`
 *   notFound          an unknown id in the path: 404 with a documented code
 *   validation        a body with a wrong-typed field: 422 `validation` whose `errors[]` points at that field
 *   malformedJson     a body that is not JSON: 400 `bad-request`
 *   create            every create succeeds with the contract's own example (ids replaced by real ones), and with an
 *                     Idempotency-Key a retry replays the answer (`Idempotent-Replayed: true`) while the same key with
 *                     another body is 422 `idempotency-key-reuse`
 *   idempotencyRequired  an operation that requires the key, sent without one: 400 `idempotency-key-required`
 *   pagination        every list: `limit` bounds (400), a garbled cursor (400), pages of 2 followed to the end with
 *                     no duplicate, `has_more` agreeing with `next_cursor`, the same first page twice (stable order)
 *   etag              every single-resource GET has a weak ETag; its PATCH/DELETE without If-Match is 428, with a stale
 *                     one 412 (nothing changed), and a PATCH with the right one answers a new ETag
 *   bulk              `ids` of unknown records: 200 with one 404 result per id in order and the summary; too many ids: 4xx
 *   audit / outbox    every write that succeeded wrote an audit row with its request id, and every create an outbox event
 *   statuses          every status the walk provoked is documented for its operation (the contract observer)
 *
 * Operations a check cannot cover generically are listed with a reason in ./exemptions.ts.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const OPS = operations();
const byId = new Map(OPS.map((o) => [o.operationId, o]));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exempt = (check: Check, op: Operation) => op.operationId in EXEMPT[check];

/** Path segment of a collection -> fixture key of its records. */
const SEGMENT: Record<string, string> = {
  assets: 'asset',
  people: 'person',
  locations: 'location',
  categories: 'category',
  manufacturers: 'manufacturer',
  models: 'asset_model',
  vendors: 'vendor',
  'status-labels': 'status_label',
  'custom-fields': 'custom_field_def',
  departments: 'department',
  accessories: 'accessory',
  consumables: 'consumable',
  licenses: 'license',
  'loaner-pools': 'loaner_pool',
  repairs: 'repair',
  templates: 'label_template',
  'saved-views': 'saved_view',
  stocktakes: 'stocktake',
  users: 'user',
  webhooks: 'webhook_endpoint_with_secret',
  'notification-channels': 'notification_channel',
  imports: 'import_job',
  'import-templates': 'import_template',
  'api-keys': 'api_key_created',
  'asset-receipts': 'asset_receipt',
  connections: 'integration_connection',
};
/** Body field (without `_id`) -> fixture key, where the field is not named after the record. */
const FIELD: Record<string, string> = {
  parent: 'location',
  home_location: 'location',
  checkin_location: 'location',
  to_location: 'location',
  from_location: 'location',
  expected_location: 'location',
  scanned_location: 'location',
  borrower: 'person',
  holder: 'person',
  manager_person: 'person',
  performed_by_person: 'person',
  assigned_person: 'person',
  target_asset: 'asset',
  parent_asset: 'asset',
  status: 'status_label',
  set_status: 'status_label',
  restore_status: 'status_label',
  model: 'asset_model',
  role: 'role',
  actor_user: 'user',
  owner_user: 'user',
  company: 'company',
  saved_view: 'saved_view',
};
/** Records of these tags need a category of their own kind. */
const CATEGORY_KIND: Record<string, string> = {
  Accessories: 'accessory',
  Consumables: 'consumable',
  Licenses: 'license',
};
/** An outgoing URL the app accepts (allow-listed below) and never reaches: nothing listens on port 9 (discard). */
const LOCAL_RECEIVER = 'http://127.0.0.1:9/conformance';
const DROP = Symbol('drop');
/** Fields made unique per create (the same example is posted several times). */
const UNIQUE = new Set([
  'name',
  'asset_tag',
  'serial',
  'email',
  'employee_ref',
  'key',
  'code',
  'model_number',
  'display_name',
  'order_number',
  'url',
]);

const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

describe.skipIf(!dbEnabled)(`API conformance, every operation of the contract (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let admin: Client;
  let viewer: Client;
  let viewerPermissions: string[] = [];
  /** fixture key -> ids of records the suite made or found */
  const fx = new Map<string, string[]>();
  /** Successful writes: request id, operation, and the id a create made. */
  const writes: Array<{ requestId: string; op: Operation; createdId?: string }> = [];
  const coverage: Record<string, number> = {};
  const covered = (check: string) => (coverage[check] = (coverage[check] ?? 0) + 1);
  const startedAt = Date.now();

  const fxOne = (key: string) => fx.get(key)?.[0];
  const addFx = (key: string, id: string) => fx.set(key, [...(fx.get(key) ?? []), id]);

  /** The concrete URL of an operation: uuid path parameters from `ids` (else random), others from their schema. */
  function urlOf(op: Operation, ids: Record<string, string | undefined> = {}, query = ''): string {
    let url = op.path;
    for (const p of op.pathParams) {
      const s = p.schema ?? {};
      const value =
        s.format === 'uuid'
          ? (ids[p.name] ?? randomUUID())
          : String(
              ids[p.name] ??
                s.examples?.[0] ??
                s.enum?.[0] ??
                (p.name === 'token' ? 'x'.repeat(40) : 'conformance'),
            );
      url = url.replace(`{${p.name}}`, encodeURIComponent(value));
    }
    // Required query parameters: their first allowed value; an id one, a record the suite made (`entity_id`
    // next to `entity_type=asset` is an asset).
    const values: Json = {};
    for (const p of op.requiredQuery) {
      values[p.name] =
        p.schema?.format === 'uuid'
          ? (fxOne(fixtureKeyOf(p.name.replace(/_id$/, ''), op, values)) ?? randomUUID())
          : String(p.schema?.enum?.[0] ?? p.schema?.examples?.[0] ?? p.schema?.default ?? 'x');
    }
    const required = Object.entries(values).map(
      ([k, v]) => `${k}=${encodeURIComponent(String(v))}`,
    );
    const qs = [...required, ...(query ? [query] : [])].join('&');
    return qs ? `${url}?${qs}` : url;
  }

  /** The record a path's `{id}` names, from the segment before it (`/v1/assets/{id}/...` -> an asset). */
  function parentIds(op: Operation): Record<string, string | undefined> | null {
    const ids: Record<string, string | undefined> = {};
    const segments = op.path.split('/');
    for (const p of op.pathParams) {
      if (p.schema?.format !== 'uuid') continue;
      const at = segments.indexOf(`{${p.name}}`);
      const key = SEGMENT[segments[at - 1] ?? ''];
      const id = key ? fxOne(key) : undefined;
      if (!id) return null;
      ids[p.name] = id;
    }
    return ids;
  }

  /** The fixture key of an id field; `category_id` takes the category kind the operation's records need. */
  function fixtureKeyOf(field: string, op: Operation | undefined, sibling: Json): string {
    if (field === 'entity' && typeof sibling.entity_type === 'string') return sibling.entity_type;
    if (field === 'category' && op && CATEGORY_KIND[op.tag])
      return `category_${CATEGORY_KIND[op.tag]}`;
    return FIELD[field] ?? field;
  }

  /**
   * The contract's example made real: example ids replaced by ids of records the suite made (an optional id it
   * cannot fill is left out, a list of them emptied), unique fields made unique (`n`), outgoing URLs pointed at a
   * local address the app allows.
   */
  function realise(value: unknown, n: number, op?: Operation, keepUnknownIds = false): unknown {
    const walk = (v: unknown, key: string, parent: Json): unknown => {
      if (Array.isArray(v)) {
        if (key.endsWith('_ids')) {
          const id = fxOne(fixtureKeyOf(key.slice(0, -4), op, parent));
          return id ? [id] : [];
        }
        return v.map((item) => walk(item, key.replace(/s$/, ''), parent));
      }
      // Custom fields are the organisation's own: the suite's organisation has none.
      if (key === 'custom_data') return {};
      if (v && typeof v === 'object') {
        const out: Json = {};
        for (const [k, item] of Object.entries(v as Json)) {
          const r = walk(item, k, v as Json);
          if (r !== DROP) out[k] = r;
        }
        return out;
      }
      if (typeof v === 'string' && key.endsWith('_id') && UUID.test(v)) {
        return fxOne(fixtureKeyOf(key.slice(0, -3), op, parent)) ?? (keepUnknownIds ? v : DROP);
      }
      if (typeof v === 'string' && key === 'url' && /^https?:\/\//.test(v))
        return `${LOCAL_RECEIVER}/c${n}`;
      if (typeof v === 'string' && UNIQUE.has(key) && n > 0) {
        if (key === 'email') return v.replace('@', `+c${n}@`);
        if (key === 'key' || key === 'code')
          return `${v}_c${n}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        return `${v}-c${n}`;
      }
      return v;
    };
    return walk(value, '', {});
  }

  async function call(
    client: Client,
    op: Operation,
    url: string,
    opts: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Resp> {
    const body = opts.body === undefined && op.body ? {} : opts.body;
    return client.request(op.method, url, { body, headers: opts.headers });
  }

  /** Headers a write needs to reach its handler: a fresh Idempotency-Key, and an If-Match when one is required. */
  const writeHeaders = (op: Operation, ifMatch = 'W/"1"'): Record<string, string> => ({
    ...(op.idempotency !== 'none' ? { 'idempotency-key': randomUUID() } : {}),
    ...(op.ifMatch === 'required' ? { 'if-match': ifMatch } : {}),
  });

  /** Problems of an error answer against RFC 9457 and the contract (empty = conforms). */
  function problemShape(op: Operation, res: Resp, status: number): string[] {
    const out: string[] = [];
    const ct = String(res.headers['content-type'] ?? '');
    if (!ct.startsWith('application/problem+json')) out.push(`content-type ${ct}`);
    const b = res.body as Json | undefined;
    if (!b || typeof b !== 'object') return [...out, 'no JSON body'];
    if (b.status !== status) out.push(`status member ${b.status}`);
    if (typeof b.title !== 'string' || !b.title) out.push('no title');
    if (typeof b.code !== 'string') out.push('no code');
    else {
      if (typeof b.type !== 'string' || !b.type.endsWith(`/${b.code}`))
        out.push(`type ${b.type} does not end in /${b.code}`);
      const documented = op.codes[status];
      if (
        documented &&
        !documented.includes(b.code) &&
        !(status === 400 || status === 401 || status === 403 || status === 429)
      ) {
        out.push(`code ${b.code} not documented for ${status} (${documented.join(', ')})`);
      }
    }
    if (!b.request_id || b.request_id !== res.headers['x-request-id'])
      out.push('request_id missing or not the X-Request-Id header');
    return out;
  }

  const describeRes = (res: Resp) => {
    const b = res.body as Json | undefined;
    return `${res.status} ${b?.code ?? ''} ${String(b?.detail ?? '').slice(0, 140)}${b?.errors ? ` ${JSON.stringify(b.errors).slice(0, 300)}` : ''}`;
  };

  beforeAll(async () => {
    ({ app } = await startRegistryApp({ OUTBOUND_PRIVATE_ALLOWLIST: '127.0.0.1:9' }));
    t = await createTenant(app, tenancy, 'conformance');
    admin = t.admin;
    viewer = (await createUser(app, t, 'viewer')).client;
    const me = await viewer.get('/v1/auth/me');
    viewerPermissions = me.body.permissions;
    // Records every organisation starts with.
    const statuses = await admin.get('/v1/status-labels?limit=200');
    const deployable = statuses.body.data.find((s: Json) => s.is_default) ?? statuses.body.data[0];
    addFx('status_label', deployable.id);
    for (const r of Object.values(t.roles)) addFx('role', r);
    const companies = await admin.get('/v1/companies');
    for (const c of companies.body.data) addFx('company', c.id);
    const templates = await admin.get('/v1/labels/templates');
    for (const lt of templates.body.data) addFx('label_template', lt.id);
    // A category of each kind that has records of its own (accessories, consumables, licences).
    for (const kind of Object.values(CATEGORY_KIND)) {
      const c = await admin.post('/v1/categories', { name: `Conformance ${kind}`, kind });
      if (c.status !== 201) throw new Error(`category ${kind}: ${c.status} ${c.raw}`);
      addFx(`category_${kind}`, c.body.id);
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
    console.log(
      `[conformance ${mode}] ${OPS.length} operations, ${((Date.now() - startedAt) / 1000).toFixed(1)} s; covered: ${JSON.stringify(coverage)}`,
    );
  });

  it('reads a success status for every operation; one that only redirects (3xx) answers no JSON', () => {
    // A redirect-only operation (the browser's return from a hosted checkout, `303`, ED-85) has no 2xx: its 3xx
    // is its success. It is public, so the tenant checks below leave it out, as they do the providers' webhooks.
    const missing = OPS.filter((o) => !(o.success.status >= 200 && o.success.status < 400));
    expect(missing.map((o) => o.operationId)).toEqual([]);
    const redirects = OPS.filter((o) => o.redirect);
    expect(
      redirects.filter((o) => o.success.status < 300 || o.success.schema !== null || o.list),
    ).toEqual([]);
    expect(redirects.map((o) => o.operationId)).toContain('returnFromHostedCheckout');
  });

  it('lists only exemptions of operations that exist', () => {
    const stale = Object.entries(EXEMPT).flatMap(([check, list]) =>
      Object.keys(list)
        .filter((id) => !byId.has(id))
        .map((id) => `${check}: ${id}`),
    );
    expect(stale).toEqual([]);
  });

  it("creates a record with every create operation's own example; Idempotency-Key replays, reuse is 422", async () => {
    const creates = OPS.filter(
      (o) =>
        isTenantOperation(o) &&
        o.method === 'POST' &&
        o.pathParams.length === 0 &&
        o.success.status === 201 &&
        o.body,
    ).filter((o) => !exempt('create', o));
    const pending = new Map(creates.map((o) => [o.operationId, o]));
    const lastFailure = new Map<string, string>();
    const failures: string[] = [];
    // Several passes: a create whose example refers to a record made by another create succeeds once that exists.
    for (let pass = 0; pass < 4 && pending.size > 0; pass++) {
      for (const op of [...pending.values()]) {
        const body = realise(op.body!.example ?? {}, 1, op);
        const key = randomUUID();
        const headers = op.idempotency !== 'none' ? { 'idempotency-key': key } : undefined;
        const res = await call(admin, op, op.path, { body, headers });
        if (res.status !== 201) {
          lastFailure.set(
            op.operationId,
            `${describeRes(res)} body ${JSON.stringify(body).slice(0, 200)}`,
          );
          continue;
        }
        pending.delete(op.operationId);
        covered('create');
        const id = (res.body as Json).id as string;
        const fixtureKey = snake(op.success.schema ?? op.operationId);
        addFx(fixtureKey, id);
        writes.push({ requestId: String(res.headers['x-request-id']), op, createdId: id });
        if (op.idempotency !== 'none') {
          const replay = await call(admin, op, op.path, { body, headers });
          if (
            replay.status !== 201 ||
            replay.headers['idempotent-replayed'] !== 'true' ||
            replay.body?.id !== id
          ) {
            failures.push(
              `${op.operationId}: replay with the same key answered ${replay.status}, replayed=${replay.headers['idempotent-replayed']}, id ${replay.body?.id} (first ${id})`,
            );
          } else covered('idempotencyReplay');
          const reuse = await call(admin, op, op.path, { body: differentBody(body), headers });
          if (reuse.status !== 422 || reuse.body?.code !== 'idempotency-key-reuse') {
            failures.push(
              `${op.operationId}: the same key with another body answered ${describeRes(reuse)}`,
            );
          } else covered('idempotencyReuse');
        }
        // Two more, so every list has more than one page of 2.
        for (const n of [2, 3]) {
          const more = await call(admin, op, op.path, {
            body: realise(op.body!.example ?? {}, n, op),
          });
          if (more.status === 201) {
            addFx(fixtureKey, more.body.id);
            writes.push({
              requestId: String(more.headers['x-request-id']),
              op,
              createdId: more.body.id,
            });
          }
        }
      }
    }
    for (const op of pending.values())
      failures.push(`${op.operationId}: ${lastFailure.get(op.operationId)}`);
    expect(failures).toEqual([]);
  });

  it('answers 401 with a problem document to a request without a credential', async () => {
    const failures: string[] = [];
    const anonymous = new Client(app);
    for (const op of OPS.filter((o) => !o.public && !exempt('unauthenticated', o))) {
      const res = await call(anonymous, op, urlOf(op), {
        body: op.body ? realise(op.body.example ?? {}, 0, op, true) : undefined,
      });
      const issues =
        res.status === 401 ? problemShape(op, res, 401) : [`status ${describeRes(res)}`];
      if (issues.length) failures.push(`${op.operationId}: ${issues.join('; ')}`);
      else covered('unauthenticated');
    }
    expect(failures).toEqual([]);
  });

  it('answers 403 forbidden to a Viewer on every operation whose permission a Viewer lacks', async () => {
    const failures: string[] = [];
    const targets = OPS.filter(
      (o) =>
        isTenantOperation(o) &&
        o.permission &&
        !o.permissionByType &&
        !o.selfService &&
        !grants(viewerPermissions, o.permission) &&
        !exempt('forbidden', o),
    );
    for (const op of targets) {
      const res = await call(viewer, op, urlOf(op), {
        body: op.body ? realise(op.body.example ?? {}, 0, op, true) : undefined,
        headers: writeHeaders(op),
      });
      const issues =
        res.status === 403 ? problemShape(op, res, 403) : [`status ${describeRes(res)}`];
      if (res.status === 403 && res.body?.code !== 'forbidden')
        issues.push(`code ${res.body?.code}`);
      if (issues.length) failures.push(`${op.operationId}: ${issues.join('; ')}`);
      else covered('forbidden');
    }
    expect(targets.length).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  });

  it('answers 404 with a documented problem for an id that does not exist', async () => {
    const failures: string[] = [];
    const targets = OPS.filter(
      (o) =>
        isTenantOperation(o) &&
        o.pathParams.some((p) => p.schema?.format === 'uuid') &&
        !exempt('notFound', o),
    );
    for (const op of targets) {
      const res = await call(admin, op, urlOf(op), {
        body: op.body ? realise(op.body.example ?? {}, 0, op, true) : undefined,
        headers: writeHeaders(op),
      });
      const issues =
        res.status === 404 ? problemShape(op, res, 404) : [`status ${describeRes(res)}`];
      if (issues.length) failures.push(`${op.operationId}: ${issues.join('; ')}`);
      else covered('notFound');
    }
    expect(failures).toEqual([]);
  });

  it('answers 422 validation with errors[] pointing at a wrong-typed field', async () => {
    const failures: string[] = [];
    const targets = OPS.filter(
      (o) =>
        isTenantOperation(o) &&
        !o.selfService &&
        o.body &&
        typeof o.body.example === 'object' &&
        o.body.example &&
        Object.keys(o.body.example).length > 0 &&
        !exempt('validation', o),
    );
    for (const op of targets) {
      const body = realise(op.body!.example, 0, op, true) as Json;
      const field = Object.keys(body)[0]!;
      const wrong = typeof body[field] === 'string' ? 12345 : 'not-the-right-type';
      const ids = parentIds(op) ?? {};
      const res = await call(admin, op, urlOf(op, ids), {
        body: { ...body, [field]: wrong },
        headers: writeHeaders(op),
      });
      const issues =
        res.status === 422 ? problemShape(op, res, 422) : [`status ${describeRes(res)}`];
      if (res.status === 422) {
        const errors = (res.body?.errors ?? []) as Array<{ pointer: string; message: string }>;
        if (res.body?.code !== 'validation') issues.push(`code ${res.body?.code}`);
        if (!errors.length) issues.push('no errors[]');
        if (
          errors.some(
            (e) =>
              typeof e.pointer !== 'string' ||
              !e.pointer.startsWith('/') ||
              typeof e.message !== 'string',
          )
        )
          issues.push(`malformed errors[] ${JSON.stringify(errors)}`);
        if (!errors.some((e) => e.pointer === `/${field}` || e.pointer.startsWith(`/${field}/`)))
          issues.push(`no error at /${field}: ${JSON.stringify(errors)}`);
      }
      if (issues.length) failures.push(`${op.operationId} (/${field}): ${issues.join('; ')}`);
      else covered('validation');
    }
    expect(failures).toEqual([]);
  });

  it('answers 400 bad-request to a body that is not JSON', async () => {
    const failures: string[] = [];
    for (const op of OPS.filter(
      (o) => isTenantOperation(o) && !o.selfService && o.body && !exempt('malformedJson', o),
    )) {
      const res = await app.inject({
        method: op.method,
        url: urlOf(op),
        headers: {
          cookie: admin.cookie!,
          'x-csrf-token': admin.csrf!,
          'x-forwarded-for': admin.ip,
          'content-type': 'application/json',
          ...writeHeaders(op),
        },
        payload: '{"broken": ',
      });
      const resp: Resp = {
        status: res.statusCode,
        body: safeJson(res.body),
        headers: res.headers,
        raw: res.body,
      };
      const issues =
        res.statusCode === 400 ? problemShape(op, resp, 400) : [`status ${describeRes(resp)}`];
      if (res.statusCode === 400 && resp.body?.code !== 'bad-request')
        issues.push(`code ${resp.body?.code}`);
      if (issues.length) failures.push(`${op.operationId}: ${issues.join('; ')}`);
      else covered('malformedJson');
    }
    expect(failures).toEqual([]);
  });

  it('pages every list with a cursor: bounds, garbled cursor, no duplicates, stable order', async () => {
    const failures: string[] = [];

    for (const op of OPS.filter(
      (o) => isTenantOperation(o) && o.list && !exempt('pagination', o),
    )) {
      const ids = parentIds(op);
      if (!ids) {
        failures.push(
          `${op.operationId}: no record to point its path at (make its parent creatable by example, or exempt it)`,
        );
        continue;
      }
      const fail = (msg: string) => failures.push(`${op.operationId}: ${msg}`);
      const bad = await call(admin, op, urlOf(op, ids, 'limit=0'));
      if (
        bad.status !== 400 ||
        !(bad.body?.errors ?? []).some((e: Json) => e.pointer === 'query:limit')
      )
        fail(`limit=0 answered ${describeRes(bad)}`);
      const max = Number(op.params.find((p) => p.name === 'limit')?.schema?.maximum ?? 200);
      const big = await call(admin, op, urlOf(op, ids, `limit=${max + 1}`));
      if (big.status !== 400)
        fail(`limit=${max + 1} (above the documented ${max}) answered ${big.status}`);
      const garbled = await call(admin, op, urlOf(op, ids, 'cursor=not-a-cursor'));
      if (garbled.status !== 400 || !['invalid-cursor', 'bad-request'].includes(garbled.body?.code))
        fail(`a garbled cursor answered ${describeRes(garbled)}`);

      const first = await call(admin, op, urlOf(op, ids, 'limit=2'));
      if (first.status !== 200) {
        fail(`first page ${describeRes(first)}`);
        continue;
      }
      const keyOf = (row: Json) => (typeof row.id === 'string' ? row.id : JSON.stringify(row));
      const seen = new Set<string>();
      let page = first;
      let pages = 0;
      for (;;) {
        pages++;
        const { data, page: info } = page.body as { data: Json[]; page: Json };
        if (!Array.isArray(data) || data.length > 2)
          fail(`page ${pages} has ${data?.length} rows for limit=2`);
        if (info.has_more !== (info.next_cursor !== null && info.next_cursor !== undefined))
          fail(`has_more ${info.has_more} with next_cursor ${info.next_cursor}`);
        for (const row of data) {
          const k = keyOf(row);
          if (seen.has(k)) fail(`row ${k} on two pages`);
          seen.add(k);
        }
        if (!info.next_cursor || pages >= 25) break;
        page = await call(
          admin,
          op,
          urlOf(op, ids, `limit=2&cursor=${encodeURIComponent(info.next_cursor)}`),
        );
        if (page.status !== 200) {
          fail(`page ${pages + 1} answered ${describeRes(page)}`);
          break;
        }
      }
      const again = await call(admin, op, urlOf(op, ids, 'limit=2'));
      if (
        JSON.stringify((again.body?.data ?? []).map(keyOf)) !==
        JSON.stringify(first.body.data.map(keyOf))
      )
        fail('the first page changed between two reads');
      covered(pages > 1 ? 'paginationMultiPage' : 'paginationSinglePage');
    }
    expect(failures).toEqual([]);
  });

  it('sends a weak ETag on every single-resource GET and enforces If-Match on its PATCH and DELETE', async () => {
    const failures: string[] = [];

    for (const get of OPS.filter(
      (o) => isTenantOperation(o) && o.method === 'GET' && o.success.etag && !exempt('etag', o),
    )) {
      const ids = parentIds(get);
      if (!ids) {
        failures.push(
          `${get.operationId}: no record to point its path at (make it creatable by example, or exempt it)`,
        );
        continue;
      }
      const url = urlOf(get, ids);
      const res = await call(admin, get, url);
      let etag = String(res.headers.etag ?? '');
      if (res.status !== 200 || !/^W\/"[^"]+"$/.test(etag)) {
        failures.push(`${get.operationId}: ${describeRes(res)} etag ${etag}`);
        continue;
      }
      covered('etagGet');
      for (const write of OPS.filter(
        (o) => o.path === get.path && o.ifMatch === 'required' && !exempt('etag', o),
      )) {
        const body = write.body ? realise(write.body.example ?? {}, 7, write) : undefined;
        const missing = await call(admin, write, url, {
          body,
          headers: { ...writeHeaders(write), 'if-match': '' },
        });
        if (missing.status !== 428 || missing.body?.code !== 'precondition-required')
          failures.push(`${write.operationId} without If-Match: ${describeRes(missing)}`);
        const stale = await call(admin, write, url, {
          body,
          headers: writeHeaders(write, 'W/"999999"'),
        });
        if (stale.status !== 412 || stale.body?.code !== 'precondition-failed')
          failures.push(`${write.operationId} with a stale If-Match: ${describeRes(stale)}`);
        const after = await call(admin, get, url);
        if (after.headers.etag !== etag)
          failures.push(
            `${write.operationId}: a refused write changed the record (${etag} -> ${after.headers.etag})`,
          );
        if (write.method === 'PATCH') {
          const ok = await call(admin, write, url, { body, headers: writeHeaders(write, etag) });
          if (ok.status !== 200 || !ok.headers.etag || ok.headers.etag === etag)
            failures.push(
              `${write.operationId} with the right If-Match: ${describeRes(ok)} etag ${ok.headers.etag}`,
            );
          else {
            writes.push({ requestId: String(ok.headers['x-request-id']), op: write });
            etag = String(ok.headers.etag);
          }
        }
        covered('etagWrite');
      }
    }
    expect(failures).toEqual([]);
  });

  it('answers 400 idempotency-key-required where the contract requires the key', async () => {
    const failures: string[] = [];
    for (const op of OPS.filter(
      (o) =>
        isTenantOperation(o) && o.idempotency === 'required' && !exempt('idempotencyRequired', o),
    )) {
      const ids = parentIds(op) ?? {};
      const res = await call(admin, op, urlOf(op, ids), {
        body: op.body ? realise(op.body.example ?? {}, 0, op, true) : undefined,
        headers: op.ifMatch === 'required' ? { 'if-match': 'W/"1"' } : {},
      });
      const issues =
        res.status === 400 ? problemShape(op, res, 400) : [`status ${describeRes(res)}`];
      if (res.status === 400 && res.body?.code !== 'idempotency-key-required')
        issues.push(`code ${res.body?.code}`);
      if (issues.length) failures.push(`${op.operationId}: ${issues.join('; ')}`);
      else covered('idempotencyRequired');
    }
    expect(failures).toEqual([]);
  });

  it('answers a bulk request item by item: one result per id, in order, with a summary', async () => {
    const failures: string[] = [];
    for (const op of OPS.filter((o) => isTenantOperation(o) && o.bulk)) {
      const ids = parentIds(op);
      if (!ids) {
        failures.push(`${op.operationId}: no fixture for its path`);
        continue;
      }
      const unknown = [randomUUID(), randomUUID()];
      const base = realise(op.body!.example ?? {}, 0, op, true) as Json;
      const res = await call(admin, op, urlOf(op, ids), {
        body: { ...base, ids: unknown },
        headers: writeHeaders(op),
      });
      if (res.status !== 200) {
        failures.push(`${op.operationId}: ${describeRes(res)}`);
        continue;
      }
      const { results, summary } = res.body as { results: Json[]; summary: Json };
      // Each item answers what the single operation would: 404 for an unknown id in its path, 422 (with a pointer
      // into `ids`) for an unknown id in its body.
      const itemOk = (r: Json, i: number) =>
        r.index === i &&
        ((r.status === 404 && r.error?.code === 'not-found') ||
          (r.status === 422 &&
            r.error?.code === 'validation' &&
            r.error.errors?.some((e: Json) => e.pointer === `/ids/${i}`))) &&
        r.error.status === r.status;
      if (results.length !== 2 || results.some((r, i) => !itemOk(r, i))) {
        failures.push(`${op.operationId}: results ${JSON.stringify(results)}`);
      }
      if (summary.total !== 2 || summary.succeeded !== 0 || summary.failed !== 2)
        failures.push(`${op.operationId}: summary ${JSON.stringify(summary)}`);
      const tooMany = await call(admin, op, urlOf(op, ids), {
        body: { ...base, ids: Array.from({ length: 101 }, () => randomUUID()) },
        headers: writeHeaders(op),
      });
      if (tooMany.status !== 422 && tooMany.status !== 400)
        failures.push(`${op.operationId}: 101 ids answered ${tooMany.status}`);
      covered('bulk');
    }
    expect(failures).toEqual([]);
  });

  it('wrote an audit row for every successful write and an outbox event for every create', async () => {
    const requestIds = [...new Set(writes.map((w) => w.requestId))];
    const audited = await ownerTenantSql(
      t.tenantId,
      `select distinct request_id from app.audit_log where request_id = any($1::text[])`,
      [requestIds],
    );
    const auditedIds = new Set(audited.rows.map((r: Json) => r.request_id));
    const created = writes.filter((w) => w.createdId).map((w) => w.createdId!);
    const events = await ownerTenantSql(
      t.tenantId,
      `select distinct aggregate_id::text from app.outbox_event where aggregate_id = any($1::uuid[])`,
      [created],
    );
    const withEvent = new Set(events.rows.map((r: Json) => r.aggregate_id));
    const failures: string[] = [];
    for (const w of writes) {
      if (!exempt('audit', w.op)) {
        if (!auditedIds.has(w.requestId))
          failures.push(`${w.op.operationId}: no audit row for request ${w.requestId}`);
        else covered('audit');
      }
      if (w.createdId && !exempt('outbox', w.op)) {
        if (!withEvent.has(w.createdId))
          failures.push(`${w.op.operationId}: no outbox event for ${w.createdId}`);
        else covered('outbox');
      }
    }
    expect(writes.length).toBeGreaterThan(20);
    expect([...new Set(failures)]).toEqual([]);
  });

  it('provoked only statuses the contract documents for each operation', () => {
    expect(contractViolations()).toEqual([]);
  });
});

/** The same request with one value changed: the first string member, else an extra member. */
function differentBody(body: unknown): unknown {
  const copy = structuredClone(body) as Json;
  const key = Object.keys(copy).find((k) => typeof copy[k] === 'string');
  if (key) copy[key] = `${copy[key]} (changed)`;
  else copy.conformance_changed = true;
  return copy;
}

function safeJson(text: string): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
