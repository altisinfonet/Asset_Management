import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { hasPermission } from '@/lib/auth/permissions';
import { problem, requireSession } from './http';
import { newResourceId, type MockAsset, type MockModel } from './registry-fixtures';
import {
  nextAutoTag,
  nowIso,
  paginate,
  pushHistory,
  readBody,
  text,
  validation,
  type Body,
  type FieldError,
} from './registry-handlers';
import { mutateRegistry, registry } from './registry-state';
import { mutateModelStock, modelStock } from './model-stock-state';
import { inScope, scopedLocationErrors, withScope } from './scope';
import { SEED_USERS } from './state';
import {
  checkDate,
  checkMoney,
  checkText,
  checkUuids,
  fail,
  isUuid,
  missing,
  rejectUnknown,
} from './w2-common';
import { mutateW2, notify } from './w2-state';

/**
 * Model stock and receiving (M2-REG-04, ED-42): the units of each model by state
 * (`GET /v1/model-stock`, `GET /v1/models/{id}/stock`), the receipt of N units of one model in one
 * all-or-nothing request (`POST /v1/asset-receipts`, `Idempotency-Key` required) and the serial
 * check the receive form calls as lines are entered (`POST /v1/asset-receipts/check`). Counts follow
 * the location scope of the principal (ED-26); the low-stock alert fires once per crossing.
 */
type S = components['schemas'];
type Counts = S['ModelStockCounts'];

export const MAX_RECEIPT_SERIALS = 500;

/** The units of a model by state, inside `scope` (null = the whole organisation). */
export function modelCounts(modelId: string, scope: string[] | null): Counts {
  const data = registry();
  const stateOf = new Map(data.statusLabels.map((s) => [s.id, s.state_type]));
  const counts: Counts = {
    total: 0,
    in_stock: 0,
    assigned: 0,
    not_deployable: 0,
    lost: 0,
    archived: 0,
  };
  for (const asset of data.assets) {
    if (asset.model_id !== modelId || !inScope(scope, asset.location_id)) continue;
    if (asset.archived_at) {
      counts.archived += 1;
      continue;
    }
    const state = stateOf.get(asset.status_id);
    // every live unit, whatever its status: in_stock + assigned + not_deployable + lost
    counts.total += 1;
    if (state === 'deployable') counts.in_stock += 1;
    else if (state === 'deployed') counts.assigned += 1;
    else if (state === 'lost') counts.lost += 1;
    else counts.not_deployable += 1;
  }
  return counts;
}

const isLow = (model: MockModel, counts: Counts) =>
  model.min_in_stock !== null &&
  model.min_in_stock !== undefined &&
  counts.in_stock <= model.min_in_stock;

export function modelStockView(model: MockModel, scope: string[] | null): S['ModelStock'] {
  const data = registry();
  const category = data.categories.find((c) => c.id === model.category_id);
  const manufacturer = data.manufacturers.find((m) => m.id === model.manufacturer_id);
  const counts = modelCounts(model.id, scope);
  return {
    model_id: model.id,
    name: model.name,
    model_number: model.model_number ?? null,
    category: { id: model.category_id, name: category?.name ?? '' },
    manufacturer: manufacturer ? { id: manufacturer.id, name: manufacturer.name } : null,
    image_attachment_id: model.image_attachment_id ?? null,
    min_in_stock: model.min_in_stock ?? null,
    counts,
    low_stock: isLow(model, counts),
  };
}

/**
 * The low-stock latch (`asset_model_stock_alert`), evaluated over the whole organisation: a model
 * that falls to or below its minimum alerts once (`asset_model.low_stock`, to the users who add
 * assets for the whole organisation), and re-arms when its count rises above it. The first run only
 * records what is low already, so the seed starts with no alert pending.
 */
export function evaluateStockAlerts(): void {
  const models = registry().models.filter((m) => !m.archived_at);
  const low = models.filter((m) => isLow(m, modelCounts(m.id, null)));
  const state = modelStock();
  const lowIds = new Set(low.map((m) => m.id));
  const fresh = low.filter((m) => !state.alerted.includes(m.id));
  const rearmed = state.alerted.filter((id) => !lowIds.has(id));
  if (!state.initialised) {
    mutateModelStock((data) => {
      data.alerted = [...lowIds];
      data.initialised = true;
    });
    return;
  }
  if (fresh.length === 0 && rearmed.length === 0) return;
  mutateModelStock((data) => {
    data.alerted = [...lowIds];
  });
  if (fresh.length === 0) return;
  const recipients = Object.values(SEED_USERS)
    .map((user) => withScope(user))
    .filter(
      (user) => user.locationScope === null && hasPermission(user.permissions, 'asset:create'),
    );
  mutateW2((data) => {
    for (const model of fresh) {
      const counts = modelCounts(model.id, null);
      for (const user of recipients) {
        notify(data, user.id, {
          type: 'asset_model.low_stock',
          title: `Low stock: ${model.name}`,
          body: `${model.name} is at or below its minimum. ${counts.in_stock} in stock (minimum ${model.min_in_stock}).`,
          link: `/stock/model?id=${model.id}`,
          entity_type: 'asset_model',
          entity_id: model.id,
        });
      }
    }
  });
}

// ---- serial numbers -------------------------------------------------------------------------------

type Problem = S['ReceiptSerialProblem'];

/**
 * Which serials a receipt would refuse: a repeat inside the list (`duplicate`, ignoring case) and a
 * serial a live asset already has (`serial-taken`, ED-35). `every` marks every entry of a repeat
 * (the receipt refuses both places); otherwise only the entries after the first (the check).
 */
export function serialProblems(
  serials: readonly string[],
  scope: string[] | null,
  { every = false }: { every?: boolean } = {},
): Problem[] {
  const assets = registry().assets.filter((a) => !a.archived_at && a.serial);
  const bySerial = new Map<string, MockAsset>();
  for (const asset of assets) bySerial.set(asset.serial!.trim().toLowerCase(), asset);
  const seen = new Map<string, number>();
  const occurrences = new Map<string, number>();
  for (const raw of serials) {
    const key = raw.trim().toLowerCase();
    if (key) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  const problems: Problem[] = [];
  serials.forEach((raw, index) => {
    const serial = raw.trim();
    const key = serial.toLowerCase();
    if (!key) return;
    const first = seen.get(key);
    if (first === undefined) seen.set(key, index);
    const repeated = (occurrences.get(key) ?? 0) > 1 && (every || first !== undefined);
    if (repeated) {
      problems.push({
        index,
        serial,
        code: 'duplicate',
        message: `Serial number ${serial} appears more than once in the list.`,
        asset_id: null,
        asset_tag: null,
      });
      return;
    }
    const taken = bySerial.get(key);
    if (taken) {
      const visible = inScope(scope, taken.location_id);
      problems.push({
        index,
        serial,
        code: 'serial-taken',
        message: `Serial number ${serial} is already used by ${visible ? taken.asset_tag : 'another asset'}.`,
        asset_id: visible ? taken.id : null,
        asset_tag: visible ? taken.asset_tag : null,
      });
    }
  });
  return problems;
}

// ---- receipts -------------------------------------------------------------------------------------

const RECEIPT_KEYS = [
  'model_id',
  'serials',
  'status_id',
  'location_id',
  'department_id',
  'vendor_id',
  'purchase_date',
  'purchase_cost',
  'order_number',
  'notes',
  'name',
];

function validateReceipt(body: Body, scope: string[] | null): FieldError[] {
  const data = registry();
  const errors: FieldError[] = [
    ...rejectUnknown(body, RECEIPT_KEYS),
    ...checkUuids(body, ['status_id']),
    ...checkUuids(
      body,
      ['location_id', 'department_id', 'vendor_id'],
      ['location_id', 'department_id', 'vendor_id'],
    ),
    ...checkDate(body, 'purchase_date'),
    ...checkMoney(body, 'purchase_cost'),
    ...checkText(body, 'order_number', { max: 200, nullable: true }),
    ...checkText(body, 'notes', { max: 10_000, nullable: true }),
    ...checkText(body, 'name', { max: 200, nullable: true }),
  ];
  if (!isUuid(body.model_id)) {
    errors.push({ pointer: '/model_id', message: 'Invalid UUID', code: 'format' });
  } else if (!data.models.some((m) => m.id === body.model_id && !m.archived_at)) {
    errors.push(missing('/model_id', 'No such model.'));
  }
  const serials = body.serials;
  if (!Array.isArray(serials)) {
    errors.push({
      pointer: '/serials',
      message: 'Invalid input: expected array',
      code: 'invalid_type',
    });
  } else if (serials.length < 1) {
    errors.push({
      pointer: '/serials',
      message: 'Enter at least one serial number.',
      code: 'too_small',
    });
  } else if (serials.length > MAX_RECEIPT_SERIALS) {
    errors.push({
      pointer: '/serials',
      message: `At most ${MAX_RECEIPT_SERIALS} serial numbers per receipt.`,
      code: 'too_big',
    });
  } else {
    const bad = serials.findIndex(
      (s) => typeof s !== 'string' || !s.trim() || s.trim().length > 200,
    );
    if (bad >= 0) {
      errors.push({
        pointer: `/serials/${bad}`,
        message: 'A serial number has 1 to 200 characters.',
        code: 'invalid_value',
      });
    } else {
      for (const p of serialProblems(serials as string[], scope, { every: true })) {
        errors.push({ pointer: `/serials/${p.index}`, message: p.message, code: p.code });
      }
    }
  }
  if (isUuid(body.status_id)) {
    const status = data.statusLabels.find((s) => s.id === body.status_id && !s.archived_at);
    if (!status) errors.push(missing('/status_id', 'No such status label.'));
    else if (status.state_type === 'deployed') {
      errors.push({
        pointer: '/status_id',
        message: 'Received units cannot have a deployed status: nobody holds them yet.',
        code: 'invalid',
      });
    }
  }
  if (isUuid(body.location_id) && !data.locations.some((l) => l.id === body.location_id)) {
    errors.push(missing('/location_id', 'No such location.'));
  } else {
    errors.push(...scopedLocationErrors(scope, body.location_id, '/location_id', true));
  }
  if (isUuid(body.department_id) && !data.departments.some((d) => d.id === body.department_id)) {
    errors.push(missing('/department_id', 'No such department.'));
  }
  if (isUuid(body.vendor_id) && !data.vendors.some((v) => v.id === body.vendor_id)) {
    errors.push(missing('/vendor_id', 'No such vendor.'));
  }
  return errors;
}

function createReceipt(body: Body, userId: string): S['AssetReceipt'] {
  const serials = (body.serials as string[]).map((s) => s.trim());
  const receiptId = newResourceId('receipt');
  const stamp = nowIso();
  const created = mutateRegistry((data) => {
    const model = data.models.find((m) => m.id === body.model_id)!;
    const category = data.categories.find((c) => c.id === model.category_id)!;
    const defaultStatus = data.statusLabels.find((s) => s.is_default && !s.archived_at)!;
    return serials.map((serial) => {
      const asset: MockAsset = {
        id: newResourceId('asset'),
        created_at: stamp,
        updated_at: stamp,
        archived_at: null,
        asset_tag: nextAutoTag(data, category),
        name: text(body.name) ?? null,
        serial,
        category_id: category.id,
        model_id: model.id,
        status_id: (body.status_id as string | undefined) ?? defaultStatus.id,
        location_id: (body.location_id as string | null | undefined) ?? null,
        department_id: (body.department_id as string | null | undefined) ?? null,
        vendor_id: (body.vendor_id as string | null | undefined) ?? null,
        parent_asset_id: null,
        purchase_date: text(body.purchase_date) ?? null,
        purchase_cost: (body.purchase_cost as S['Money'] | null | undefined) ?? null,
        order_number: text(body.order_number) ?? null,
        warranty_end: null,
        notes: text(body.notes) ?? null,
        custom_data: {},
        label_code: `LBL${Date.now().toString(36).toUpperCase()}${serial.slice(-3)}`,
        current_assignment: null,
        _v: 1,
      };
      data.assets.push(asset);
      pushHistory(data, asset, 'created', `Asset ${asset.asset_tag} created`, userId, {
        status_id: asset.status_id,
        location_id: asset.location_id,
        receipt_id: receiptId,
      });
      return asset;
    });
  });
  mutateModelStock((data) => {
    data.receipts.push({
      id: receiptId,
      model_id: body.model_id as string,
      location_id: (body.location_id as string | null | undefined) ?? null,
      created_at: stamp,
      asset_ids: created.map((a) => a.id),
      user_id: userId,
    });
  });
  // the units' in-stock count may re-arm the model's alert
  evaluateStockAlerts();
  return {
    id: receiptId,
    model_id: body.model_id as string,
    location_id: (body.location_id as string | null | undefined) ?? null,
    count: created.length,
    created_at: stamp,
    assets: created.map((a) => ({ id: a.id, asset_tag: a.asset_tag, serial: a.serial ?? '' })),
  };
}

export const modelStockHandlers: HttpHandler[] = [
  http.get('/v1/model-stock', ({ request }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    evaluateStockAlerts();
    const scope = guard.user.locationScope;
    return paginate(
      request,
      registry().models,
      {
        sorts: { name: (m) => m.name },
        defaultSort: 'name',
        haystack: (m) => [m.name, m.model_number],
        filter: (m, p) => {
          if (p.get('category_id') && m.category_id !== p.get('category_id')) return false;
          if (p.get('manufacturer_id') && m.manufacturer_id !== p.get('manufacturer_id')) {
            return false;
          }
          const low = p.get('low_stock');
          if (low === 'true' || low === 'false') {
            if (isLow(m, modelCounts(m.id, scope)) !== (low === 'true')) return false;
          }
          return true;
        },
      },
      (m) => modelStockView(m, scope),
    );
  }),

  http.get('/v1/models/:id/stock', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'asset:read' });
    if (!guard.ok) return guard.response;
    const model = registry().models.find((m) => m.id === params.id);
    if (!model) return problem(404, 'not-found', 'Not found');
    return HttpResponse.json(modelStockView(model, guard.user.locationScope));
  }),

  http.post('/v1/asset-receipts/check', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'asset:create' });
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = rejectUnknown(body, ['serials']);
    const serials = body.serials;
    if (
      !Array.isArray(serials) ||
      serials.length > MAX_RECEIPT_SERIALS ||
      serials.some((s) => typeof s !== 'string' || s.length > 200)
    ) {
      errors.push({
        pointer: '/serials',
        message: `Up to ${MAX_RECEIPT_SERIALS} serial numbers of at most 200 characters.`,
        code: 'invalid_value',
      });
    }
    if (errors.length > 0) return validation(errors);
    return HttpResponse.json({
      data: serialProblems(serials as string[], guard.user.locationScope),
    });
  }),

  http.post('/v1/asset-receipts', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'asset:create' });
    if (!guard.ok) return guard.response;
    const key = request.headers.get('idempotency-key');
    if (!key) return fail('idempotency-key-required');
    const signature = await request.clone().text();
    // a retry with the same key replays the stored answer and creates nothing
    const known = modelStock().idempotency[`${guard.user.id}:${key}`];
    if (known) {
      if (known.signature !== signature) return fail('idempotency-key-reuse');
      return HttpResponse.json(known.body, {
        status: known.status,
        headers: { 'Idempotent-Replayed': 'true' },
      });
    }
    const body = await readBody(request);
    if (!body) return fail('bad-request', { detail: 'Malformed JSON body' });
    const errors = validateReceipt(body, guard.user.locationScope);
    if (errors.length > 0) return validation(errors);
    const receipt = createReceipt(body, guard.user.id);
    mutateModelStock((data) => {
      data.idempotency[`${guard.user.id}:${key}`] = { signature, status: 201, body: receipt };
    });
    return HttpResponse.json(receipt, { status: 201 });
  }),
];
