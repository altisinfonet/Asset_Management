import 'reflect-metadata';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, dbEnabled, ownerSql } from '../auth/support.js';
import { mode } from '../support/db.js';
import { discoverRoutes } from '../support/routes.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from '../registry/support.js';
import { createScopedUser } from '../scoping/support.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import { PERMISSIONS } from '../../src/auth/permissions.js';

/** A JSON body as the test client returns it (untyped on purpose). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

/**
 * M2-LOC-03 SCOPED ROUTE REPLAY (ED-26). The companion of `route-replay.e2e.test.ts`: the same
 * organisation holds two sites, "In" and "Out". Every HTTP route of the application is replayed by a
 * LOCATION ADMINISTRATOR (the built-in Administrator role, `*`, assigned with `scope_type=location`
 * to "In") against records at "Out" and records with no location at all. Each replay must answer
 * 404 (path id outside the scope), refuse the write (422: the target does not exist for them), 403
 * (an org-only permission, which a scoped assignment never grants), or return a list that contains
 * none of the out-of-scope data. The suite FAILS when a route has neither a replay case nor a reasoned
 * exemption, so a new route cannot ship unscoped. It runs in direct and in pooled mode.
 *
 * "Never a data leak": no response, whatever its status, may contain a marker of the out-of-scope
 * records (ids, tags, serials, label codes, names, emails), and after the replay those records still
 * have the versions they had (no write outside the scope). Tenant-wide catalogue records (categories,
 * models, status labels, departments, templates) are visible to everybody by design and carry no marker.
 */
describe.skipIf(!dbEnabled)(
  `scoped route replay: a location administrator against another site (${mode})`,
  () => {
    const tenancy = newTenancy();
    let app: App;
    let t: TenantFixture;
    let scoped: Client;
    let scopedUser: { id: string; email: string; password: string; client: Client };
    let fx: Fx;

    interface Fx {
      categoryId: string;
      accCategoryId: string;
      conCategoryId: string;
      modelId: string;
      statusLabelId: string;
      departmentId: string;
      siteIn: string;
      siteOut: string;
      siteOutName: string;
      // outside the scope (at "Out", or nowhere)
      assetOut: string;
      assetOutTag: string;
      assetOutSerial: string;
      assetOutLabel: string;
      assetNone: string;
      assetNoneTag: string;
      personOut: string;
      personOutEmail: string;
      personNone: string;
      /** the accepted boundary (ED-26): an in-scope asset lent to a person outside the scope */
      holderOut: string;
      holderOutName: string;
      lentIn: string;
      accOut: string;
      accOutLabel: string;
      accAssignmentOut: string;
      conOut: string;
      conOutLabel: string;
      poolOut: string;
      loanerOut: string;
      loanOut: string;
      repairOut: string;
      repairAssetOut: string;
      attachmentOut: string;
      // the administrator's own (personal) records
      adminBatch: string;
      adminExport: string;
      adminImport: string;
      adminNotification: string;
      adminPrivateView: string;
      sharedView: string;
      importTemplate: string;
      adminSession: string;
      adminUserId: string;
      adminKey: string;
      roleId: string;
      // inside the scope, for "own record pointing outside" cases
      assetIn: string;
      personIn: string;
      accIn: string;
      conIn: string;
      poolIn: string;
      // [STK] stocktakes: one at "Out", one without a place (organisation-wide), one at "In"
      stkOut: string;
      stkOutItem: string;
      stkNone: string;
      stkIn: string;
      markers: string[];
    }

    interface Replay {
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      url: string;
      body?: unknown;
      expect: number[];
      headers?: Record<string, string>;
    }

    const notFound = (method: Replay['method'], url: string, body?: unknown): Replay => ({
      method,
      url,
      body,
      expect: [404],
    });
    const list = (url: string): Replay => ({ method: 'GET', url, expect: [200] });
    const ok = (method: Replay['method'], url: string, body?: unknown, status = 200): Replay => ({
      method,
      url,
      body,
      expect: [status],
    });
    const refused = (method: Replay['method'], url: string, body: unknown): Replay => ({
      method,
      url,
      body,
      expect: [404, 422],
    });
    /** An org-only permission (users, roles, keys, catalogue and department management, rules). */
    const orgOnly = (method: Replay['method'], url: string, body?: unknown): Replay => ({
      method,
      url,
      body,
      expect: [403],
    });
    let keyN = 0;
    const keyed = (url: string, body: unknown, expect: number[] = [404]): Replay => ({
      method: 'POST',
      url,
      body,
      expect,
      headers: { 'idempotency-key': `scope-replay-${Date.now()}-${keyN++}` },
    });

    const cases = (): Record<string, Replay[]> => {
      const c = fx;
      const catalogue = (path: string, id: string, patch: unknown): Record<string, Replay[]> => ({
        [`get /v1/${path}/:id`]: [ok('GET', `/v1/${path}/${id}`)],
        [`patch /v1/${path}/:id`]: [orgOnly('PATCH', `/v1/${path}/${id}`, patch)],
        [`delete /v1/${path}/:id`]: [orgOnly('DELETE', `/v1/${path}/${id}`)],
      });
      const scopedCrud = (
        path: string,
        ids: string[],
        patch: unknown,
      ): Record<string, Replay[]> => ({
        [`get /v1/${path}/:id`]: ids.map((id) => notFound('GET', `/v1/${path}/${id}`)),
        [`patch /v1/${path}/:id`]: ids.map((id) => notFound('PATCH', `/v1/${path}/${id}`, patch)),
        [`delete /v1/${path}/:id`]: ids.map((id) => notFound('DELETE', `/v1/${path}/${id}`)),
      });
      return {
        // ---- the tenant-wide catalogue: readable, never changed by a scoped assignment
        ...catalogue('categories', c.categoryId, { description: 'scoped was here' }),
        ...catalogue('manufacturers', randomUUID(), { notes: 'x' }),
        ...catalogue('models', c.modelId, { notes: 'scoped was here' }),
        ...catalogue('status-labels', c.statusLabelId, { description: 'scoped was here' }),
        ...catalogue('vendors', randomUUID(), { notes: 'x' }),
        ...catalogue('custom-fields', randomUUID(), { label: 'x' }),
        ...catalogue('departments', c.departmentId, { description: 'scoped was here' }),
        'get /v1/manufacturers/:id': [notFound('GET', `/v1/manufacturers/${randomUUID()}`)],
        'get /v1/vendors/:id': [notFound('GET', `/v1/vendors/${randomUUID()}`)],
        'get /v1/custom-fields/:id': [notFound('GET', `/v1/custom-fields/${randomUUID()}`)],
        'get /v1/categories': [list('/v1/categories?limit=200')],
        'post /v1/categories': [orgOnly('POST', '/v1/categories', { name: unique('S') })],
        // ED-43: restoring a category needs catalog:manage, an org-only permission
        'post /v1/categories/:id/restore': [
          orgOnly('POST', `/v1/categories/${c.categoryId}/restore`),
        ],
        'get /v1/manufacturers': [list('/v1/manufacturers?limit=200')],
        'post /v1/manufacturers': [orgOnly('POST', '/v1/manufacturers', { name: unique('S') })],
        'get /v1/models': [list('/v1/models?limit=200')],
        'post /v1/models': [
          orgOnly('POST', '/v1/models', { category_id: c.categoryId, name: unique('S') }),
        ],
        // ---- [M2-REG-04] model stock and receiving (ED-42): the models are the catalogue, the counts
        // cover the scope only (asserted number by number in registry/model-stock.e2e.test.ts)
        'get /v1/model-stock': [
          list('/v1/model-stock?limit=200&include_total=true'),
          list('/v1/model-stock?low_stock=true&limit=200'),
          list(`/v1/model-stock?category_id=${c.categoryId}`),
        ],
        'get /v1/models/:id/stock': [ok('GET', `/v1/models/${c.modelId}/stock`)],
        'post /v1/asset-receipts': [
          keyed('/v1/asset-receipts', { model_id: c.modelId, serials: [unique('S-RR')] }, [422]),
          keyed(
            '/v1/asset-receipts',
            { model_id: c.modelId, serials: [unique('S-RR')], location_id: c.siteOut },
            [422],
          ),
          // a serial an out-of-scope asset has: refused as "another asset", its tag never shown
          keyed(
            '/v1/asset-receipts',
            { model_id: c.modelId, serials: [c.assetOutSerial], location_id: c.siteIn },
            [422],
          ),
        ],
        'post /v1/asset-receipts/check': [
          ok('POST', '/v1/asset-receipts/check', { serials: [c.assetOutSerial] }),
        ],
        'get /v1/status-labels': [list('/v1/status-labels')],
        'post /v1/status-labels': [
          orgOnly('POST', '/v1/status-labels', { name: unique('S'), state_type: 'pending' }),
        ],
        'get /v1/vendors': [list('/v1/vendors?limit=200')],
        'post /v1/vendors': [orgOnly('POST', '/v1/vendors', { name: unique('S') })],
        'get /v1/custom-fields': [list('/v1/custom-fields')],
        'post /v1/custom-fields': [
          orgOnly('POST', '/v1/custom-fields', {
            category_id: c.categoryId,
            key: 'x',
            label: 'x',
            data_type: 'text',
          }),
        ],
        'get /v1/departments': [list('/v1/departments?limit=200&archived=include')],
        'post /v1/departments': [orgOnly('POST', '/v1/departments', { name: unique('S') })],
        'get /v1/settings/asset-tag-template': [list('/v1/settings/asset-tag-template')],
        'put /v1/settings/asset-tag-template': [
          orgOnly('PUT', '/v1/settings/asset-tag-template', {
            prefix: 'SS-',
            width: 4,
            use_category_prefix: false,
          }),
        ],
        'get /v1/settings/files': [list('/v1/settings/files')],
        'put /v1/settings/files': [
          orgOnly('PUT', '/v1/settings/files', { strip_exif_original: true }),
        ],
        // M4-TOPS-03 (ED-60): organisation-wide only (`organisation:manage` is never granted by a scoped role)
        'get /v1/settings/organisation': [orgOnly('GET', '/v1/settings/organisation')],
        // ED-82: support access is organisation-wide only (`organisation:manage`, never granted by a scoped role)
        'get /v1/settings/support-access': [orgOnly('GET', '/v1/settings/support-access')],
        'post /v1/settings/support-access': [
          orgOnly('POST', '/v1/settings/support-access', { duration: '1h' }),
        ],
        'delete /v1/settings/support-access': [orgOnly('DELETE', '/v1/settings/support-access')],
        'get /v1/settings/support-access/sessions/:id/activity': [
          orgOnly('GET', `/v1/settings/support-access/sessions/${c.adminSession}/activity`),
        ],
        // ED-83: Contact support is self-service: a scoped person sends their own message (no record of a site)
        'post /v1/support/requests': [
          ok(
            'POST',
            '/v1/support/requests',
            { category: 'question', message: 'A question from a site administrator.' },
            201,
          ),
        ],
        'put /v1/settings/organisation': [
          orgOnly('PUT', '/v1/settings/organisation', { name: 'Scoped', base_currency: 'EUR' }),
        ],
        // M6 (ED-77): every signed-in principal reads the plan (no counts for a scoped one); the checkout is
        // organisation-wide only
        'get /v1/plan': [list('/v1/plan')],
        'post /v1/plan/checkout': [orgOnly('POST', '/v1/plan/checkout', { plan: 'starter' })],
        // ED-79: confirming a payment, cancelling the subscription and the invoices are organisation-wide only
        'post /v1/plan/checkout/confirm': [
          orgOnly('POST', '/v1/plan/checkout/confirm', {
            razorpay_payment_id: 'pay_REPLAY00000001',
            razorpay_order_id: 'order_REPLAY0000001',
            razorpay_signature: 'ab'.repeat(32),
          }),
        ],
        'post /v1/plan/subscription/cancel': [orgOnly('POST', '/v1/plan/subscription/cancel')],
        // ED-85: approving a renewal, the invoices' PDFs and the billing details are organisation-wide only
        'post /v1/plan/subscription/approve-renewal': [
          orgOnly('POST', '/v1/plan/subscription/approve-renewal'),
        ],
        'get /v1/plan/invoices': [orgOnly('GET', '/v1/plan/invoices')],
        'get /v1/plan/invoices/:id/pdf': [
          orgOnly('GET', '/v1/plan/invoices/0193c1a0-0000-7000-8000-000000000001/pdf'),
        ],
        'get /v1/plan/billing-details': [orgOnly('GET', '/v1/plan/billing-details')],
        'put /v1/plan/billing-details': [
          orgOnly('PUT', '/v1/plan/billing-details', {
            legal_name: 'Scoped',
            address_line1: '1 Street',
            city: 'Pune',
            state_code: '27',
            country: 'IN',
          }),
        ],
        'get /v1/onboarding': [orgOnly('GET', '/v1/onboarding')],
        'post /v1/onboarding/start': [orgOnly('POST', '/v1/onboarding/start')],
        'post /v1/onboarding/dismiss': [orgOnly('POST', '/v1/onboarding/dismiss')],
        'put /v1/onboarding/steps/:step': [
          orgOnly('PUT', '/v1/onboarding/steps/details', { state: 'done' }),
        ],
        // [M5-AUD] (ED-73): the audit log is organisation-wide only (`audit:read` and `organisation:manage` are never
        // granted by a scoped role)
        'get /v1/audit-log': [orgOnly('GET', '/v1/audit-log')],
        'get /v1/audit-log/facets': [orgOnly('GET', '/v1/audit-log/facets')],
        'get /v1/settings/audit-log': [orgOnly('GET', '/v1/settings/audit-log')],
        'put /v1/settings/audit-log': [
          orgOnly('PUT', '/v1/settings/audit-log', { retention_months: 1 }),
        ],
        'get /v1/settings/custody': [list('/v1/settings/custody')],
        'put /v1/settings/custody': [
          orgOnly('PUT', '/v1/settings/custody', { default_expected_return_days: 3 }),
        ],
        'get /v1/companies': [list('/v1/companies')],

        // ---- assets
        ...scopedCrud('assets', [c.assetOut, c.assetNone], { name: 'scoped was here' }),
        'get /v1/assets': [
          list(`/v1/assets?tag=${c.assetOutTag}`),
          list(`/v1/assets?serial=${c.assetOutSerial}`),
          list(`/v1/assets?tag=${c.assetNoneTag}`),
          list(`/v1/assets?category_id=${c.categoryId}&limit=200`),
          list(`/v1/assets?location_id=${c.siteOut}`),
          list(`/v1/assets?location_id=${c.siteOut}&include_sublocations=false`),
          list(`/v1/assets?assigned_person_id=${c.personOut}`),
          list(`/v1/assets?department_id=${c.departmentId}&expand=location,department`),
          list(`/v1/assets?loaner_pool_id=${c.poolOut}`),
          list('/v1/assets?limit=200&archived=include&include_total=true'),
          list('/v1/assets?assigned=true&limit=200&sort=location'),
          list('/v1/assets?in_loaner_pool=true&limit=200&sort=assignee'),
        ],
        'get /v1/assets/summary': [list('/v1/assets/summary')],
        'post /v1/assets': [
          refused('POST', '/v1/assets', { category_id: c.categoryId, location_id: c.siteOut }),
          refused('POST', '/v1/assets', { category_id: c.categoryId }),
          refused('POST', '/v1/assets', {
            category_id: c.categoryId,
            location_id: c.siteIn,
            parent_asset_id: c.assetOut,
          }),
        ],
        'post /v1/assets/:id/restore': [notFound('POST', `/v1/assets/${c.assetOut}/restore`)],
        'post /v1/assets/:id/clone': [
          notFound('POST', `/v1/assets/${c.assetOut}/clone`, { count: 1 }),
        ],
        'post /v1/assets/bulk-update': [
          ok('POST', '/v1/assets/bulk-update', {
            ids: [c.assetOut, c.assetNone],
            changes: { department_id: null },
          }),
        ],
        'post /v1/assets/bulk-archive': [
          ok('POST', '/v1/assets/bulk-archive', { ids: [c.assetOut, c.assetNone] }),
        ],
        'post /v1/assets/bulk-restore': [
          ok('POST', '/v1/assets/bulk-restore', { ids: [c.assetOut] }),
        ],
        'post /v1/assets/bulk-move': [
          ok('POST', '/v1/assets/bulk-move', {
            ids: [c.assetOut, c.assetNone],
            location_id: c.siteIn,
          }),
        ],
        'post /v1/assets/:id/move': [
          notFound('POST', `/v1/assets/${c.assetOut}/move`, { location_id: c.siteIn }),
          notFound('POST', `/v1/assets/${c.assetNone}/move`, { location_id: c.siteIn }),
          refused('POST', `/v1/assets/${c.assetIn}/move`, { location_id: c.siteOut }),
          refused('POST', `/v1/assets/${c.assetIn}/move`, { location_id: null }),
        ],
        'post /v1/assets/:id/dispose': [
          notFound('POST', `/v1/assets/${c.assetOut}/dispose`, { reason: 'scrapped' }),
        ],
        'post /v1/assets/:id/mark-lost': [
          notFound('POST', `/v1/assets/${c.assetOut}/mark-lost`, {}),
        ],
        'post /v1/assets/:id/mark-found': [
          notFound('POST', `/v1/assets/${c.assetOut}/mark-found`, {}),
          // (the state check answers first: their asset is not lost; nothing outside is revealed)
          {
            method: 'POST',
            url: `/v1/assets/${c.assetIn}/mark-found`,
            body: { location_id: c.siteOut },
            expect: [409, 422],
          },
        ],
        'get /v1/assets/:id/assignments': [notFound('GET', `/v1/assets/${c.assetOut}/assignments`)],
        'get /v1/assets/:id/history': [notFound('GET', `/v1/assets/${c.assetOut}/history`)],
        'get /v1/assets/:id/repair-summary': [
          notFound('GET', `/v1/assets/${c.repairAssetOut}/repair-summary`),
        ],
        'get /v1/scan/resolve': [
          notFound('GET', `/v1/scan/resolve?code=${c.assetOutTag}`),
          notFound('GET', `/v1/scan/resolve?code=${c.assetOutLabel}`),
          notFound('GET', `/v1/scan/resolve?code=${c.assetOutSerial}`),
          notFound('GET', `/v1/scan/resolve?code=${c.assetNoneTag}`),
          notFound('GET', `/v1/scan/resolve?code=${c.accOutLabel}`),
          notFound('GET', `/v1/scan/resolve?code=${c.conOutLabel}`),
          notFound(
            'GET',
            `/v1/scan/resolve?code=${encodeURIComponent(`https://app.example/a/${c.assetOutLabel}`)}`,
          ),
        ],
        'get /v1/search': [
          list(`/v1/search?q=${c.assetOutTag}`),
          list(`/v1/search?q=${c.assetOutSerial}`),
          list(`/v1/search?q=${c.personOutEmail}`),
          list(`/v1/search?q=${encodeURIComponent(c.siteOutName)}&types=location,person,asset`),
        ],

        // ---- custody
        'post /v1/assets/:id/checkout': [
          keyed(`/v1/assets/${c.assetOut}/checkout`, { person_id: c.personIn }),
          keyed(`/v1/assets/${c.assetNone}/checkout`, { person_id: c.personIn }),
        ],
        'post /v1/assets/:id/checkin': [keyed(`/v1/assets/${c.assetOut}/checkin`, {})],
        'post /v1/assets/:id/transfer': [
          keyed(`/v1/assets/${c.assetOut}/transfer`, { person_id: c.personIn }),
          // their own asset (checked out inside the scope) to people and places outside it
          keyed(`/v1/assets/${c.assetIn}/transfer`, { person_id: c.personOut }, [422]),
          keyed(`/v1/assets/${c.assetIn}/transfer`, { person_id: c.personNone }, [422]),
          keyed(`/v1/assets/${c.assetIn}/transfer`, { location_id: c.siteOut }, [422]),
          keyed(`/v1/assets/${c.assetIn}/transfer`, { target_asset_id: c.assetOut }, [422]),
          keyed(
            `/v1/assets/${c.assetIn}/transfer`,
            { person_id: c.personIn, to_location_id: c.siteOut },
            [422],
          ),
        ],
        'post /v1/assets/:id/undo-custody': [
          {
            ...keyed(`/v1/assets/${c.assetOut}/undo-custody`, { assignment_id: randomUUID() }),
            headers: {
              'idempotency-key': `scope-undo-${Date.now()}-${keyN++}`,
              'if-match': 'W/"1"',
            },
          },
        ],

        // ---- files
        'get /v1/attachments': [
          list(`/v1/attachments?entity_type=asset&entity_id=${c.assetOut}`),
          list(`/v1/attachments?entity_type=person&entity_id=${c.personOut}`),
          list(`/v1/attachments?entity_type=location&entity_id=${c.siteOut}`),
          list(`/v1/attachments?entity_type=maintenance_record&entity_id=${c.repairOut}`),
          list(`/v1/attachments?entity_type=import_job&entity_id=${c.adminImport}`),
        ],
        'post /v1/attachments': [
          refused('POST', '/v1/attachments', {
            entity_type: 'asset',
            entity_id: c.assetOut,
            filename: 'x.png',
            content_type: 'image/png',
            size_bytes: 10,
          }),
          refused('POST', '/v1/attachments', {
            entity_type: 'accessory',
            entity_id: c.accOut,
            filename: 'x.png',
            content_type: 'image/png',
            size_bytes: 10,
          }),
          refused('POST', '/v1/attachments', {
            entity_type: 'import_job',
            entity_id: c.adminImport,
            filename: 'x.csv',
            content_type: 'text/csv',
            size_bytes: 10,
            kind: 'import_file',
          }),
        ],
        'get /v1/attachments/:id': [notFound('GET', `/v1/attachments/${c.attachmentOut}`)],
        'post /v1/attachments/:id/complete': [
          notFound('POST', `/v1/attachments/${c.attachmentOut}/complete`),
        ],
        'delete /v1/attachments/:id': [notFound('DELETE', `/v1/attachments/${c.attachmentOut}`)],

        // ---- labels
        'get /v1/labels/templates': [list('/v1/labels/templates')],
        'get /v1/labels/templates/:id': [list(`/v1/labels/templates/${randomUUID()}`)].map((r) => ({
          ...r,
          expect: [404],
        })),
        'patch /v1/labels/templates/:id': [
          orgOnly('PATCH', `/v1/labels/templates/${randomUUID()}`, { offset_x_mm: 2 }),
        ],
        'post /v1/labels/batches': [
          keyed(
            '/v1/labels/batches',
            { template_key: 'letter-30up-qr', asset_ids: [c.assetOut] },
            [422],
          ),
          keyed(
            '/v1/labels/batches',
            { template_key: 'letter-30up-qr', filter: { tag: c.assetOutTag } },
            [422],
          ),
          keyed(
            '/v1/labels/batches',
            { template_key: 'letter-30up-qr', asset_ids: [c.assetIn] },
            [202],
          ),
        ],
        'get /v1/labels/batches': [list('/v1/labels/batches?limit=200')],
        'get /v1/labels/batches/:id': [notFound('GET', `/v1/labels/batches/${c.adminBatch}`)],

        // ---- locations
        ...scopedCrud('locations', [c.siteOut], { notes: 'scoped was here' }),
        'get /v1/locations': [
          list('/v1/locations?limit=200&archived=include'),
          list(`/v1/locations?parent_id=${c.siteOut}`),
          list(`/v1/locations?descendants_of=${c.siteOut}`),
          list('/v1/locations?root=true'),
          list(`/v1/locations?q=${encodeURIComponent(c.siteOutName)}`),
        ],
        'post /v1/locations': [
          refused('POST', '/v1/locations', { name: unique('S'), parent_id: c.siteOut }),
          refused('POST', '/v1/locations', { name: unique('S') }),
          ok('POST', '/v1/locations', { name: unique('S-own'), parent_id: c.siteIn }, 201),
        ],

        // ---- people
        ...scopedCrud('people', [c.personOut, c.personNone, c.holderOut], {
          notes: 'scoped was here',
        }),
        'get /v1/people': [
          list('/v1/people?limit=200&archived=include'),
          list(`/v1/people?q=${c.personOutEmail}`),
          list(`/v1/people?location_id=${c.siteOut}`),
          list(`/v1/people?department_id=${c.departmentId}`),
        ],
        'post /v1/people': [
          refused('POST', '/v1/people', { display_name: unique('S'), location_id: c.siteOut }),
          refused('POST', '/v1/people', { display_name: unique('S') }),
          ok('POST', '/v1/people', { display_name: unique('S-own'), location_id: c.siteIn }, 201),
        ],
        'post /v1/people/:id/link-user': [
          orgOnly('POST', `/v1/people/${c.personOut}/link-user`, { user_id: c.adminUserId }),
        ],
        'delete /v1/people/:id/link-user': [
          orgOnly('DELETE', `/v1/people/${c.personOut}/link-user`),
        ],
        // 0.8.5 (F-8): erasing a person is the organisation's Administrator's
        'post /v1/people/:id/erase': [orgOnly('POST', `/v1/people/${c.personOut}/erase`)],
        'get /v1/people/:id/assignments': [
          notFound('GET', `/v1/people/${c.holderOut}/assignments?state=all`),
          notFound('GET', `/v1/people/${c.personOut}/assignments?state=all`),
          // a person inside the scope lists none of the items outside it
          list(`/v1/people/${c.personIn}/assignments?state=all`),
        ],
        'get /v1/people/:id/history': [
          notFound('GET', `/v1/people/${c.personOut}/history`),
          list(`/v1/people/${c.personIn}/history`),
        ],
        'get /v1/people/:id/stock-movements': [
          notFound('GET', `/v1/people/${c.personOut}/stock-movements`),
          list(`/v1/people/${c.personIn}/stock-movements`),
        ],

        // ---- [M5-RPT] reports and dashboard (ED-72): a location administrator's reports and widgets cover its
        // site only, even when filtered by the other site's ids; the depreciation of an asset outside is a 404
        'get /v1/reports': [list('/v1/reports')],
        'get /v1/reports/:key': [
          ...[
            'inventory',
            'assets_by_location',
            'assets_by_assignee',
            'asset_aging',
            'warranty_expiry',
            'license_expiry',
            'checkout_history',
            'stocktake_variance',
            'cost_summary',
            'loaners_overdue',
            'depreciation',
          ].map((k) =>
            // the codes this principal scanned in its own stocktake come back as "unknown" items (what the
            // caller typed, like the item list above, which leaves them out the same way)
            k === 'stocktake_variance'
              ? list(`/v1/reports/${k}?result=pending,found,missing,unexpected&limit=200`)
              : list(`/v1/reports/${k}?limit=200&include_total=true`),
          ),
          list(`/v1/reports/inventory?location_id=${c.siteOut}`),
          list(`/v1/reports/inventory?q=${c.assetOutTag}&include_archived=true`),
          list(`/v1/reports/checkout_history?asset_id=${c.assetOut}`),
          list(`/v1/reports/stocktake_variance?stocktake_id=${c.stkOut}`),
          list(`/v1/reports/stocktake_variance?stocktake_id=${c.stkNone}`),
          list('/v1/reports/cost_summary?group_by=location&include_archived=true'),
          list('/v1/reports/warranty_expiry?within_days=3650&include_expired=true'),
          list('/v1/reports/loaners_overdue?kind=loan'),
        ],
        // the Reports overview (2026-12-08): numbers only, inside the site (checked by count in
        // test/reports/overview.e2e.test.ts)
        'get /v1/reports/overview': [
          list('/v1/reports/overview'),
          list('/v1/reports/overview?interval=month'),
        ],
        'get /v1/dashboard/counts': [list('/v1/dashboard/counts')],
        'get /v1/dashboard/expiring': [list('/v1/dashboard/expiring?days=365')],
        'get /v1/dashboard/overdue': [list('/v1/dashboard/overdue')],
        'get /v1/dashboard/activity': [list('/v1/dashboard/activity')],
        'get /v1/dashboard/low-stock': [list('/v1/dashboard/low-stock')],
        'get /v1/assets/:id/depreciation': [
          notFound('GET', `/v1/assets/${c.assetOut}/depreciation`),
          list(`/v1/assets/${c.assetIn}/depreciation`),
        ],

        // ---- [M5-LIC] licences are organisation-wide (ED-66): managing them and showing a key are org-only
        // (403 for a location administrator); reading is not (an unknown licence is a 404; the seats of
        // holders outside the scope are hidden, test/licenses); the alert settings follow the catalogue
        // permissions (read allowed, change org-only)
        ...(() => {
          const lic = randomUUID();
          const seat = randomUUID();
          return {
            'get /v1/licenses': [list('/v1/licenses?limit=200&over_assigned=false')],
            'post /v1/licenses': [orgOnly('POST', '/v1/licenses', { name: 'scoped', seats: 1 })],
            'get /v1/licenses/:id': [notFound('GET', `/v1/licenses/${lic}`)],
            'patch /v1/licenses/:id': [orgOnly('PATCH', `/v1/licenses/${lic}`, { notes: 'x' })],
            'delete /v1/licenses/:id': [orgOnly('DELETE', `/v1/licenses/${lic}`)],
            'post /v1/licenses/:id/reveal-key': [orgOnly('POST', `/v1/licenses/${lic}/reveal-key`)],
            'get /v1/licenses/:id/seats': [notFound('GET', `/v1/licenses/${lic}/seats`)],
            'post /v1/licenses/:id/seats': [
              {
                ...orgOnly('POST', `/v1/licenses/${lic}/seats`, { person_id: c.personIn }),
                headers: { 'idempotency-key': `scope-lic-${lic}` },
              },
            ],
            'post /v1/licenses/:id/seats/:seat_id/unassign': [
              orgOnly('POST', `/v1/licenses/${lic}/seats/${seat}/unassign`, {}),
            ],
            'post /v1/licenses/:id/seats/:seat_id/reassign': [
              {
                ...orgOnly('POST', `/v1/licenses/${lic}/seats/${seat}/reassign`, {
                  person_id: c.personIn,
                }),
                headers: { 'idempotency-key': `scope-lic-re-${lic}` },
              },
            ],
            'get /v1/people/:id/license-seats': [
              list(`/v1/people/${c.personIn}/license-seats`),
              notFound('GET', `/v1/people/${c.personOut}/license-seats`),
            ],
            'get /v1/assets/:id/license-seats': [
              list(`/v1/assets/${c.assetIn}/license-seats`),
              notFound('GET', `/v1/assets/${c.assetOut}/license-seats`),
            ],
            'get /v1/settings/expiry-alerts': [list('/v1/settings/expiry-alerts')],
            'put /v1/settings/expiry-alerts': [
              orgOnly('PUT', '/v1/settings/expiry-alerts', { license_days: [1] }),
            ],
          };
        })(),

        // ---- [M5-SNIPE] integrations and the Snipe-IT importer (ED-71): `integration:manage` is org-only, so a
        // location administrator is refused every route (403), reads included (connections hold org credentials)
        ...(() => {
          const id = randomUUID();
          return {
            'get /v1/integrations/connections': [orgOnly('GET', '/v1/integrations/connections')],
            'post /v1/integrations/connections': [
              orgOnly('POST', '/v1/integrations/connections', {
                provider: 'snipeit',
                label: 'scoped',
                base_url: 'https://snipe.example.com',
                token: 'DEMO-SNIPE-TOKEN',
              }),
            ],
            'get /v1/integrations/connections/:id': [
              orgOnly('GET', `/v1/integrations/connections/${id}`),
            ],
            'patch /v1/integrations/connections/:id': [
              orgOnly('PATCH', `/v1/integrations/connections/${id}`, { label: 'x' }),
            ],
            'delete /v1/integrations/connections/:id': [
              orgOnly('DELETE', `/v1/integrations/connections/${id}`),
            ],
            'post /v1/integrations/connections/:id/test': [
              orgOnly('POST', `/v1/integrations/connections/${id}/test`, {}),
            ],
            'post /v1/integrations/snipeit/test': [
              orgOnly('POST', '/v1/integrations/snipeit/test', {
                base_url: 'https://snipe.example.com',
                token: 'DEMO-SNIPE-TOKEN',
              }),
            ],
            'get /v1/integrations/snipeit/runs': [orgOnly('GET', '/v1/integrations/snipeit/runs')],
            'post /v1/integrations/snipeit/runs': [
              orgOnly('POST', '/v1/integrations/snipeit/runs', { connection_id: id }),
            ],
            'get /v1/integrations/snipeit/runs/:id': [
              orgOnly('GET', `/v1/integrations/snipeit/runs/${id}`),
            ],
            'post /v1/integrations/snipeit/runs/:id/dry-run': [
              orgOnly('POST', `/v1/integrations/snipeit/runs/${id}/dry-run`, {}),
            ],
            'post /v1/integrations/snipeit/runs/:id/commit': [
              {
                ...orgOnly('POST', `/v1/integrations/snipeit/runs/${id}/commit`, {
                  dry_run_digest: 'a'.repeat(64),
                }),
                headers: { 'idempotency-key': `scope-snipe-${id}` },
              },
            ],
            'post /v1/integrations/snipeit/runs/:id/cancel': [
              orgOnly('POST', `/v1/integrations/snipeit/runs/${id}/cancel`, {}),
            ],
            'post /v1/integrations/snipeit/runs/:id/resume': [
              orgOnly('POST', `/v1/integrations/snipeit/runs/${id}/resume`, {}),
            ],
          };
        })(),

        // ---- [V1.1-3] Slack and Teams channels (ED-108): `notification:manage` is org-only, so a location
        // administrator is refused every route (403)
        ...(() => {
          const base = '/v1/notification-channels';
          const id = randomUUID();
          const link = { app: 'slack', url: 'https://hooks.slack.com/services/T0/B0/x' };
          return {
            'get /v1/notification-channels': [orgOnly('GET', base)],
            'post /v1/notification-channels': [orgOnly('POST', base, { name: 'x', ...link })],
            'post /v1/notification-channels/test': [orgOnly('POST', `${base}/test`, link)],
            'get /v1/notification-channels/:id': [orgOnly('GET', `${base}/${id}`)],
            'patch /v1/notification-channels/:id': [
              orgOnly('PATCH', `${base}/${id}`, { name: 'x' }),
            ],
            'delete /v1/notification-channels/:id': [orgOnly('DELETE', `${base}/${id}`)],
            'post /v1/notification-channels/:id/pause': [
              orgOnly('POST', `${base}/${id}/pause`, {}),
            ],
            'post /v1/notification-channels/:id/resume': [
              orgOnly('POST', `${base}/${id}/resume`, {}),
            ],
            'post /v1/notification-channels/:id/test': [orgOnly('POST', `${base}/${id}/test`, {})],
          };
        })(),

        // ---- [M5-HOOK] webhooks (ED-74): `webhook:manage` is org-only, so a location administrator is refused every
        // route (403), reads included (endpoints send organisation data out and hold signing secrets)
        ...(() => {
          const id = randomUUID();
          const d = randomUUID();
          return {
            'get /v1/webhooks': [orgOnly('GET', '/v1/webhooks')],
            'post /v1/webhooks': [
              orgOnly('POST', '/v1/webhooks', {
                url: 'https://hooks.example.com/x',
                events: ['asset.created'],
              }),
            ],
            'get /v1/webhooks/event-types': [orgOnly('GET', '/v1/webhooks/event-types')],
            'get /v1/webhooks/:id': [orgOnly('GET', `/v1/webhooks/${id}`)],
            'patch /v1/webhooks/:id': [
              orgOnly('PATCH', `/v1/webhooks/${id}`, { description: 'x' }),
            ],
            'delete /v1/webhooks/:id': [orgOnly('DELETE', `/v1/webhooks/${id}`)],
            'post /v1/webhooks/:id/pause': [orgOnly('POST', `/v1/webhooks/${id}/pause`, {})],
            'post /v1/webhooks/:id/resume': [orgOnly('POST', `/v1/webhooks/${id}/resume`, {})],
            'post /v1/webhooks/:id/rotate-secret': [
              orgOnly('POST', `/v1/webhooks/${id}/rotate-secret`, {}),
            ],
            'post /v1/webhooks/:id/test': [orgOnly('POST', `/v1/webhooks/${id}/test`, {})],
            'get /v1/webhooks/:id/deliveries': [orgOnly('GET', `/v1/webhooks/${id}/deliveries`)],
            'get /v1/webhooks/:id/deliveries/:deliveryId': [
              orgOnly('GET', `/v1/webhooks/${id}/deliveries/${d}`),
            ],
            'post /v1/webhooks/:id/deliveries/:deliveryId/replay': [
              orgOnly('POST', `/v1/webhooks/${id}/deliveries/${d}/replay`, {}),
            ],
          };
        })(),

        // ---- stock
        ...scopedCrud('accessories', [c.accOut], { notes: 'scoped was here' }),
        'get /v1/accessories': [
          list('/v1/accessories?limit=200&archived=include'),
          list(`/v1/accessories?location_id=${c.siteOut}`),
          list(`/v1/accessories?category_id=${c.accCategoryId}&low_stock=false`),
        ],
        'post /v1/accessories': [
          refused('POST', '/v1/accessories', {
            category_id: c.accCategoryId,
            name: unique('S'),
            qty_total: 1,
            location_id: c.siteOut,
          }),
          refused('POST', '/v1/accessories', {
            category_id: c.accCategoryId,
            name: unique('S'),
            qty_total: 1,
          }),
        ],
        'post /v1/accessories/:id/checkout': [
          keyed(`/v1/accessories/${c.accOut}/checkout`, { person_id: c.personIn }),
          keyed(`/v1/accessories/${c.accIn}/checkout`, { person_id: c.personOut }, [422]),
          keyed(`/v1/accessories/${c.accIn}/checkout`, { location_id: c.siteOut }, [422]),
          keyed(`/v1/accessories/${c.accIn}/checkout`, { target_asset_id: c.assetOut }, [422]),
        ],
        'post /v1/accessories/:id/checkin': [
          keyed(`/v1/accessories/${c.accOut}/checkin`, { assignment_id: c.accAssignmentOut }),
          keyed(`/v1/accessories/${c.accIn}/checkin`, { assignment_id: c.accAssignmentOut }, [422]),
        ],
        'get /v1/accessories/:id/assignments': [
          notFound('GET', `/v1/accessories/${c.accOut}/assignments?state=all`),
        ],
        ...scopedCrud('consumables', [c.conOut], { notes: 'scoped was here' }),
        'get /v1/consumables': [
          list('/v1/consumables?limit=200&archived=include'),
          list(`/v1/consumables?location_id=${c.siteOut}`),
          list('/v1/consumables?low_stock=true'),
        ],
        'post /v1/consumables': [
          refused('POST', '/v1/consumables', {
            category_id: c.conCategoryId,
            name: unique('S'),
            location_id: c.siteOut,
          }),
          refused('POST', '/v1/consumables', { category_id: c.conCategoryId, name: unique('S') }),
        ],
        'get /v1/consumables/:id/movements': [
          notFound('GET', `/v1/consumables/${c.conOut}/movements`),
          list(`/v1/consumables/${c.conIn}/movements?person_id=${c.personOut}`),
        ],
        'post /v1/consumables/:id/movements': [
          keyed(`/v1/consumables/${c.conOut}/movements`, { qty_delta: -1, reason: 'issue' }),
          keyed(
            `/v1/consumables/${c.conIn}/movements`,
            { qty_delta: -1, reason: 'issue', person_id: c.personOut },
            [422],
          ),
        ],

        // ---- loaners
        ...scopedCrud('loaner-pools', [c.poolOut], { description: 'scoped was here' }),
        'get /v1/loaner-pools': [
          list('/v1/loaner-pools?limit=200&archived=include'),
          list(`/v1/loaner-pools?home_location_id=${c.siteOut}`),
        ],
        'post /v1/loaner-pools': [
          refused('POST', '/v1/loaner-pools', { name: unique('S'), home_location_id: c.siteOut }),
          refused('POST', '/v1/loaner-pools', { name: unique('S') }),
        ],
        'get /v1/loaner-pools/:id/members': [
          notFound('GET', `/v1/loaner-pools/${c.poolOut}/members`),
        ],
        'post /v1/loaner-pools/:id/members': [
          notFound('POST', `/v1/loaner-pools/${c.poolOut}/members`, { asset_id: c.assetIn }),
          refused('POST', `/v1/loaner-pools/${c.poolIn}/members`, { asset_id: c.assetOut }),
        ],
        'post /v1/loaner-pools/:id/members/bulk-add': [
          notFound('POST', `/v1/loaner-pools/${c.poolOut}/members/bulk-add`, { ids: [c.assetIn] }),
          ok('POST', `/v1/loaner-pools/${c.poolIn}/members/bulk-add`, { ids: [c.assetOut] }),
        ],
        'post /v1/loaner-pools/:id/members/bulk-remove': [
          notFound('POST', `/v1/loaner-pools/${c.poolOut}/members/bulk-remove`, {
            ids: [c.loanerOut],
          }),
          ok('POST', `/v1/loaner-pools/${c.poolIn}/members/bulk-remove`, { ids: [c.loanerOut] }),
        ],
        'delete /v1/loaner-pools/:id/members/:asset_id': [
          notFound('DELETE', `/v1/loaner-pools/${c.poolOut}/members/${c.loanerOut}`),
          notFound('DELETE', `/v1/loaner-pools/${c.poolIn}/members/${c.loanerOut}`),
        ],
        'post /v1/loaner-pools/:id/checkout': [
          keyed(`/v1/loaner-pools/${c.poolOut}/checkout`, { person_id: c.personIn }),
          keyed(`/v1/loaner-pools/${c.poolIn}/checkout`, { person_id: c.personOut }, [422]),
          keyed(
            `/v1/loaner-pools/${c.poolIn}/checkout`,
            { person_id: c.personIn, asset_id: c.loanerOut },
            [422],
          ),
        ],
        'post /v1/loaner-pools/:id/quick-checkout': [
          keyed(`/v1/loaner-pools/${c.poolOut}/quick-checkout`, {
            person_id: c.personIn,
            codes: ['no-such-code'],
          }),
          keyed(
            `/v1/loaner-pools/${c.poolIn}/quick-checkout`,
            { person_id: c.personOut, codes: ['no-such-code'] },
            [422],
          ),
          keyed(
            `/v1/loaner-pools/${c.poolIn}/quick-checkout`,
            { borrower: c.personOutEmail, codes: ['no-such-code'] },
            [422],
          ),
          // the scanned code of a device outside the scope: that item is a 404, the request is fine
          keyed(
            `/v1/loaner-pools/${c.poolIn}/quick-checkout`,
            { person_id: c.personIn, codes: [c.assetOutTag] },
            [200],
          ),
        ],
        'get /v1/loans': [
          list(`/v1/loans?loaner_pool_id=${c.poolOut}`),
          list(`/v1/loans?person_id=${c.personOut}&state=on_loan,due_today,overdue,returned`),
          list('/v1/loans?limit=200&include_total=true&state=on_loan,due_today,overdue,returned'),
        ],
        'get /v1/loans/overdue': [list('/v1/loans/overdue?limit=200')],
        'post /v1/loans/return': [keyed('/v1/loans/return', { codes: [c.assetOutTag] }, [200])],
        // [V1.1-6] the receiver's confirmation of a hand-over outside the scope (ED-109)
        'get /v1/assignments/:id/receipt': [
          notFound('GET', `/v1/assignments/${c.loanOut}/receipt`),
        ],
        'post /v1/assignments/:id/receipt/confirm-here': [
          keyed(`/v1/assignments/${c.loanOut}/receipt/confirm-here`, {
            answer: 'confirmed',
            typed_name: 'Replay',
            device: 'web',
          }),
        ],
        'post /v1/assignments/:id/receipt/sorted': [
          keyed(`/v1/assignments/${c.loanOut}/receipt/sorted`, {}),
        ],
        'post /v1/assignments/:id/receipt/send-link': [
          keyed(`/v1/assignments/${c.loanOut}/receipt/send-link`, {}),
        ],
        'get /v1/loans/:id': [notFound('GET', `/v1/loans/${c.loanOut}`)],
        'post /v1/loans/:id/extend': [
          notFound('POST', `/v1/loans/${c.loanOut}/extend`, { expected_return: '2099-01-01' }),
        ],
        'get /v1/loaners/dashboard': [list('/v1/loaners/dashboard')],

        // ---- repairs
        'get /v1/repairs': [
          list('/v1/repairs?limit=200&archived=include'),
          list(`/v1/repairs?asset_id=${c.repairAssetOut}`),
        ],
        'post /v1/repairs': [
          refused('POST', '/v1/repairs', { asset_id: c.repairAssetOut, title: 'x' }),
          refused('POST', '/v1/repairs', {
            asset_id: c.assetIn,
            title: 'x',
            performed_by_person_id: c.personOut,
          }),
        ],
        'get /v1/repairs/:id': [notFound('GET', `/v1/repairs/${c.repairOut}`)],
        'patch /v1/repairs/:id': [
          notFound('PATCH', `/v1/repairs/${c.repairOut}`, { description: 'x' }),
        ],
        'delete /v1/repairs/:id': [notFound('DELETE', `/v1/repairs/${c.repairOut}`)],
        'post /v1/repairs/:id/complete': [
          notFound('POST', `/v1/repairs/${c.repairOut}/complete`, { resolution_notes: 'x' }),
        ],

        // ---- notifications (personal) and the tenant rules (org-only)
        'get /v1/notifications': [list('/v1/notifications?limit=200')],
        'get /v1/notifications/unread-count': [list('/v1/notifications/unread-count')],
        'post /v1/notifications/read-all': [ok('POST', '/v1/notifications/read-all', {})],
        'post /v1/notifications/:id/read': [
          notFound('POST', `/v1/notifications/${c.adminNotification}/read`, {}),
        ],
        'get /v1/notification-preferences': [list('/v1/notification-preferences')],
        'put /v1/notification-preferences/:type': [
          ok('PUT', '/v1/notification-preferences/export.completed', {
            in_app: false,
            email: 'off',
          }),
        ],
        'get /v1/notification-rules': [orgOnly('GET', '/v1/notification-rules')],
        'put /v1/notification-rules/:type': [
          orgOnly('PUT', '/v1/notification-rules/consumable.low_stock', { enabled: false }),
        ],
        'get /v1/notification-deliveries': [orgOnly('GET', '/v1/notification-deliveries')],

        // ---- saved views: filters only; a private view is its owner's
        'get /v1/saved-views': [list('/v1/saved-views?limit=200')],
        'post /v1/saved-views': [ok('POST', '/v1/saved-views', { name: unique('S-own') }, 201)],
        'get /v1/saved-views/:id': [notFound('GET', `/v1/saved-views/${c.adminPrivateView}`)],
        'patch /v1/saved-views/:id': [
          notFound('PATCH', `/v1/saved-views/${c.adminPrivateView}`, { name: 'x' }),
          {
            method: 'PATCH',
            url: `/v1/saved-views/${c.sharedView}`,
            body: { name: 'x' },
            expect: [403, 404],
          },
        ],
        'delete /v1/saved-views/:id': [
          notFound('DELETE', `/v1/saved-views/${c.adminPrivateView}`),
          { method: 'DELETE', url: `/v1/saved-views/${c.sharedView}`, expect: [403, 404] },
        ],
        'put /v1/saved-views/:id/sharing': [
          notFound('PUT', `/v1/saved-views/${c.adminPrivateView}/sharing`, { shared: true }),
        ],

        // ---- exports and imports: personal; the worker applies the requester's scope
        // ---- [STK] stocktakes: by their place; one without a place is outside every scope (ED-26)
        'get /v1/stocktakes': [
          list('/v1/stocktakes?limit=200'),
          list(`/v1/stocktakes?location_id=${c.siteOut}`),
          list('/v1/stocktakes?status=open,in_progress&limit=200'),
        ],
        'post /v1/stocktakes': [
          refused('POST', '/v1/stocktakes', { location_id: c.siteOut }),
          refused('POST', '/v1/stocktakes', { category_id: c.categoryId }),
          refused('POST', '/v1/stocktakes', { saved_view_id: c.sharedView }),
          refused('POST', '/v1/stocktakes', {
            location_id: c.siteIn,
            saved_view_id: c.adminPrivateView,
          }),
          ok('POST', '/v1/stocktakes', { location_id: c.siteIn, category_id: c.categoryId }, 201),
        ],
        'get /v1/stocktakes/:id': [
          notFound('GET', `/v1/stocktakes/${c.stkOut}`),
          notFound('GET', `/v1/stocktakes/${c.stkNone}`),
        ],
        'get /v1/stocktakes/:id/variance': [
          notFound('GET', `/v1/stocktakes/${c.stkOut}/variance`),
          notFound('GET', `/v1/stocktakes/${c.stkNone}/variance`),
        ],
        'get /v1/stocktakes/:id/items': [
          notFound('GET', `/v1/stocktakes/${c.stkOut}/items`),
          notFound('GET', `/v1/stocktakes/${c.stkNone}/items?variance=true`),
          // (its unknown rows keep the text the scoped user typed: what they sent, not what they may not see)
          list(`/v1/stocktakes/${c.stkIn}/items?result=pending,found,missing,unexpected&limit=200`),
        ],
        'post /v1/stocktakes/:id/scans': [
          keyed(`/v1/stocktakes/${c.stkOut}/scans`, { code: c.assetOutTag }),
          keyed(`/v1/stocktakes/${c.stkNone}/scans`, { code: c.assetNoneTag }),
          // inside the scope: an asset at "Out" or nowhere scans as unknown, like no asset at all
          keyed(`/v1/stocktakes/${c.stkIn}/scans`, { code: c.assetOutTag }, [200]),
          keyed(`/v1/stocktakes/${c.stkIn}/scans`, { code: c.assetOutLabel }, [200]),
          keyed(`/v1/stocktakes/${c.stkIn}/scans`, { code: c.assetNoneTag }, [200]),
          keyed(`/v1/stocktakes/${c.stkIn}/scans`, { code: 'X', location_id: c.siteOut }, [422]),
        ],
        'post /v1/stocktakes/:id/items/:item_id/mark': [
          notFound('POST', `/v1/stocktakes/${c.stkOut}/items/${c.stkOutItem}/mark`, {
            result: 'missing',
          }),
          notFound('POST', `/v1/stocktakes/${c.stkIn}/items/${c.stkOutItem}/mark`, {
            result: 'found',
          }),
        ],
        'post /v1/stocktakes/:id/items/:item_id/flag': [
          notFound('POST', `/v1/stocktakes/${c.stkOut}/items/${c.stkOutItem}/flag`, {
            flagged: true,
          }),
          notFound('POST', `/v1/stocktakes/${c.stkIn}/items/${c.stkOutItem}/flag`, {
            flagged: true,
          }),
        ],
        'post /v1/stocktakes/:id/complete': [
          keyed(`/v1/stocktakes/${c.stkOut}/complete`, { missing_action: 'mark_lost' }),
          keyed(`/v1/stocktakes/${c.stkNone}/complete`, {}),
          keyed(`/v1/stocktakes/${c.stkOut}/complete`, {
            resolutions: [{ item_id: c.stkOutItem, action: 'check_in' }],
          }),
        ],
        'post /v1/stocktakes/:id/cancel': [
          notFound('POST', `/v1/stocktakes/${c.stkOut}/cancel`, {}),
          notFound('POST', `/v1/stocktakes/${c.stkNone}/cancel`, {}),
        ],
        'get /v1/exports': [list('/v1/exports?limit=200')],
        'post /v1/exports': [
          ok('POST', '/v1/exports', { resource: 'assets' }, 202),
          // [M5-AUD] the audit log export needs the org-only `audit:read`
          orgOnly('POST', '/v1/exports', { resource: 'audit_log', filters: {} }),
          refused('POST', '/v1/exports', {
            resource: 'stocktake_items',
            filters: { stocktake_id: c.stkOut },
          }),
        ],
        'get /v1/exports/:id': [notFound('GET', `/v1/exports/${c.adminExport}`)],
        // M4-SHA-02 (ED-63): the full data export is organisation-wide only (`organisation:manage`)
        'post /v1/data-exports': [orgOnly('POST', '/v1/data-exports', {})],
        'get /v1/data-exports': [orgOnly('GET', '/v1/data-exports')],
        'get /v1/data-exports/:id': [orgOnly('GET', `/v1/data-exports/${c.adminExport}`)],
        'post /v1/data-exports/:id/download': [
          orgOnly('POST', `/v1/data-exports/${c.adminExport}/download`, {}),
        ],
        'get /v1/imports/presets': [list('/v1/imports/presets')],
        'get /v1/imports/presets/:key/template': [
          list('/v1/imports/presets/assets/template?format=csv'),
        ],
        'get /v1/imports': [list('/v1/imports?limit=200')],
        'post /v1/imports': [
          ok('POST', '/v1/imports', { entity_type: 'person' }, 201),
          orgOnly('POST', '/v1/imports', { entity_type: 'department' }),
        ],
        'get /v1/imports/:id': [notFound('GET', `/v1/imports/${c.adminImport}`)],
        'patch /v1/imports/:id': [
          notFound('PATCH', `/v1/imports/${c.adminImport}`, { options: { on_match: 'update' } }),
        ],
        'post /v1/imports/:id/analyze': [
          notFound('POST', `/v1/imports/${c.adminImport}/analyze`, {
            file_attachment_id: c.attachmentOut,
          }),
        ],
        'post /v1/imports/:id/apply-template': [
          notFound('POST', `/v1/imports/${c.adminImport}/apply-template`, {
            template_id: c.importTemplate,
          }),
        ],
        'get /v1/imports/:id/values': [
          notFound('GET', `/v1/imports/${c.adminImport}/values?field=category`),
        ],
        'post /v1/imports/:id/dry-run': [
          notFound('POST', `/v1/imports/${c.adminImport}/dry-run`, {}),
        ],
        'get /v1/imports/:id/rows': [notFound('GET', `/v1/imports/${c.adminImport}/rows`)],
        'get /v1/imports/:id/errors.csv': [
          notFound('GET', `/v1/imports/${c.adminImport}/errors.csv`),
        ],
        'post /v1/imports/:id/commit': [
          keyed(`/v1/imports/${c.adminImport}/commit`, { dry_run_digest: 'a'.repeat(64) }),
        ],
        'post /v1/imports/:id/cancel': [
          notFound('POST', `/v1/imports/${c.adminImport}/cancel`, {}),
        ],
        // mapping templates are tenant-wide (like the catalogue); only their source import is personal
        'get /v1/import-templates': [list('/v1/import-templates?limit=200')],
        'post /v1/import-templates': [
          refused('POST', '/v1/import-templates', {
            name: unique('S'),
            from_import_id: c.adminImport,
          }),
        ],
        'get /v1/import-templates/:id': [ok('GET', `/v1/import-templates/${c.importTemplate}`)],
        'patch /v1/import-templates/:id': [
          {
            method: 'PATCH',
            url: `/v1/import-templates/${c.importTemplate}`,
            body: { name: 'x' },
            expect: [412],
            headers: { 'if-match': 'W/"999"' },
          },
        ],
        'delete /v1/import-templates/:id': [
          {
            method: 'DELETE',
            url: `/v1/import-templates/${c.importTemplate}`,
            expect: [412],
            headers: { 'if-match': 'W/"999"' },
          },
        ],

        // ---- access administration: org-only
        'get /v1/users': [orgOnly('GET', '/v1/users?limit=200')],
        'post /v1/users': [
          orgOnly('POST', '/v1/users', {
            email: `${unique('s')}@scope.example`,
            display_name: 'x',
            role_assignments: [{ role_id: c.roleId }],
          }),
        ],
        'get /v1/users/:id': [orgOnly('GET', `/v1/users/${c.adminUserId}`)],
        'patch /v1/users/:id': [
          orgOnly('PATCH', `/v1/users/${c.adminUserId}`, { display_name: 'x' }),
        ],
        'delete /v1/users/:id': [orgOnly('DELETE', `/v1/users/${c.adminUserId}`)],
        'delete /v1/users/:id/invitation': [
          orgOnly('DELETE', `/v1/users/${c.adminUserId}/invitation`),
        ],
        'post /v1/users/:id/invitation/resend': [
          orgOnly('POST', `/v1/users/${c.adminUserId}/invitation/resend`),
        ],
        'post /v1/users/:id/role-assignments': [
          orgOnly('POST', `/v1/users/${c.adminUserId}/role-assignments`, { role_id: c.roleId }),
        ],
        'delete /v1/users/:id/role-assignments/:assignment_id': [
          orgOnly(
            'DELETE',
            `/v1/users/${c.adminUserId}/role-assignments/0194a000-0000-7000-8000-000000000001`,
          ),
        ],
        'delete /v1/users/:id/mfa': [orgOnly('DELETE', `/v1/users/${c.adminUserId}/mfa`)],
        // ED-80: deleting an account is user:manage, organisation-wide
        'get /v1/users/:id/deletion': [orgOnly('GET', `/v1/users/${c.adminUserId}/deletion`)],
        'post /v1/users/:id/deletion': [orgOnly('POST', `/v1/users/${c.adminUserId}/deletion`)],
        'delete /v1/users/:id/deletion': [orgOnly('DELETE', `/v1/users/${c.adminUserId}/deletion`)],
        'get /v1/users/:id/sessions': [orgOnly('GET', `/v1/users/${c.adminUserId}/sessions`)],
        'delete /v1/users/:id/sessions/:session_id': [
          orgOnly('DELETE', `/v1/users/${c.adminUserId}/sessions/${c.adminSession}`),
        ],
        'get /v1/roles': [orgOnly('GET', '/v1/roles')],
        'get /v1/api-keys': [orgOnly('GET', '/v1/api-keys')],
        'post /v1/api-keys': [
          orgOnly('POST', '/v1/api-keys', { name: 's', scopes: ['asset:read'] }),
        ],
        'get /v1/api-keys/:id': [orgOnly('GET', `/v1/api-keys/${c.adminKey}`)],
        'delete /v1/api-keys/:id': [orgOnly('DELETE', `/v1/api-keys/${c.adminKey}`)],
        'delete /v1/auth/sessions/:id': [notFound('DELETE', `/v1/auth/sessions/${c.adminSession}`)],
      };
    };

    /** Routes that carry no location-bound record, with the reason (the tenant replay exempts the same). */
    const EXEMPT: Record<string, string> = {
      'post /v1/operator/auth/login':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/auth/logout':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'get /v1/operator/auth/me':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'get /v1/operator/organisations':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/organisations':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/organisations/:id/resend-invitation':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/organisations/:id/suspend':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/organisations/:id/reactivate':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'post /v1/operator/organisations/:id/cancel':
        'operator console, cancelling an organisation (M6-TOPS-02, ED-94): no tenant credential is accepted (test/operator/organisation-lifecycle)',
      'post /v1/operator/organisations/:id/undo-cancel':
        'operator console, cancelling an organisation (M6-TOPS-02, ED-94): no tenant credential is accepted (test/operator/organisation-lifecycle)',
      'put /v1/operator/organisations/:id/legal-hold':
        'operator console, cancelling an organisation (M6-TOPS-02, ED-94): no tenant credential is accepted (test/operator/organisation-lifecycle)',
      'get /v1/operator/audit-events':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      // M6 (ED-77, ED-78): the operator console's Plan action, second Free organisations and funnel (test/billing,
      // test/signup); public self-service sign-up has no tenant credential and no tenant id (test/signup)
      'get /v1/operator/organisations/:id/plan':
        'operator console (ED-58, ED-77): no tenant credential is accepted, the operator role reads no tenant data (test/billing)',
      'put /v1/operator/organisations/:id/plan':
        'operator console (ED-58, ED-77): no tenant credential is accepted, the operator role reads no tenant data (test/billing)',
      'get /v1/operator/funnel':
        'operator console (ED-58, ED-78): no tenant credential is accepted, counts only (test/signup)',
      'get /v1/operator/unfinished-signups':
        'operator console (ED-58, ED-81): no tenant credential is accepted, control-plane rows only (test/billing)',
      'post /v1/operator/unfinished-signups/:id/resolve':
        'operator console (ED-58, ED-81): no tenant credential is accepted, control-plane rows only (test/billing)',
      'get /v1/operator/support-grants':
        'operator console (ED-58, ED-82): no tenant credential is accepted, control-plane rows only; the session it starts is replayed by test/isolation/support-isolation (test/support-access)',
      'post /v1/operator/organisations/:id/support-sessions':
        'operator console (ED-58, ED-82): no tenant credential is accepted, control-plane rows only; the session it starts is replayed by test/isolation/support-isolation (test/support-access)',
      'get /v1/operator/support-sessions':
        'operator console (ED-58, ED-82): no tenant credential is accepted, control-plane rows only; the session it starts is replayed by test/isolation/support-isolation (test/support-access)',
      'post /v1/operator/support-sessions/:id/end':
        'operator console (ED-58, ED-82): no tenant credential is accepted, control-plane rows only; the session it starts is replayed by test/isolation/support-isolation (test/support-access)',
      // 0.6.7: the operator audit log's CSV export and the operator accounts (test/operator/operator-audit)
      'get /v1/operator/audit-events/export':
        'operator console (ED-58): no tenant credential is accepted, the operator role reads no tenant data (test/operator)',
      'get /v1/operator/operators':
        'operator console (ED-58): no tenant credential is accepted, control-plane rows only (test/operator)',
      // M6-TOPS-06 follow-up (ED-83): the Contact support messages, from their control-plane copy (test/operator)
      'get /v1/operator/support-requests':
        'operator console (ED-58, ED-83): no tenant credential is accepted, control-plane rows only (test/operator)',
      // M6-TOPS-03 (ED-96): one organisation's usage counts (test/operator/usage)
      'get /v1/operator/organisations/:id/usage':
        'operator console (ED-58, ED-96): no tenant credential is accepted, control-plane counts only (test/operator/usage)',
      // ED-110: "Reset demo data" of the sales demo organisation (test/sales-demo/demo-reset-operator)
      'post /v1/operator/organisations/:id/demo-reset':
        'operator console (ED-58, ED-110): no tenant credential is accepted (test/sales-demo/demo-reset-operator)',
      'get /v1/operator/organisations/:id/demo-reset':
        'operator console (ED-58, ED-110): no tenant credential is accepted (test/sales-demo/demo-reset-operator)',
      'get /v1/operator/payment-providers':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'post /v1/operator/payment-providers':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'get /v1/operator/payment-providers/:id':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'patch /v1/operator/payment-providers/:id':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'delete /v1/operator/payment-providers/:id':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'post /v1/operator/payment-providers/:id/test':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'post /v1/operator/payment-providers/:id/enable':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'post /v1/operator/payment-providers/:id/disable':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'get /v1/operator/payment-routing':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'put /v1/operator/payment-routing':
        'operator console (ED-58, ED-85): no tenant credential is accepted, control-plane rows only (test/billing/payments)',
      'post /v1/operator/organisations/:id/payments/:paymentId/refund':
        "operator console (ED-58, ED-85): no tenant credential is accepted; the payment must be the named organisation's (test/billing/payments)",
      'get /v1/operator/prices':
        'operator console (ED-58, ED-88): no tenant credential is accepted, control-plane rows only (test/billing/prices)',
      'put /v1/operator/prices/:currency':
        'operator console (ED-58, ED-88): no tenant credential is accepted, control-plane rows only (test/billing/prices)',
      'put /v1/operator/country-currencies':
        'operator console (ED-58, ED-88): no tenant credential is accepted, control-plane rows only (test/billing/prices)',
      'get /v1/signup': 'pre-tenant: public sign-up status, no tenant data (ED-78)',
      'post /v1/signup':
        'pre-tenant: public sign-up, no tenant credential or id (ED-78, test/signup)',
      'post /v1/signup/resend':
        'pre-tenant: public sign-up, always the same answer (ED-78, test/signup)',
      'post /v1/signup/verify':
        "pre-tenant: the sign-up's link is the credential; verifies the email and answers the second step: that email's own invitations (ED-78, test/signup)",
      'post /v1/signup/password':
        "pre-tenant: the sign-up's link is the credential; confirms that request's own password (ED-78, test/signup)",
      'post /v1/signup/password/new':
        "pre-tenant: the sign-up's link is the credential; sets that request's own password (ED-78, test/signup)",
      'post /v1/signup/organisation':
        'pre-tenant: the link of a verified sign-up is the credential; creates a new organisation (ED-78, test/signup)',
      'post /v1/signup/join':
        'pre-tenant: the link of a verified sign-up is the credential; joins only an invitation of that email (ED-78, test/signup)',
      'post /v1/signup/checkout':
        'pre-tenant: the single-use link is the credential; creates a new organisation (ED-78, test/signup)',
      'post /v1/billing/razorpay/webhook':
        "public, Razorpay's webhook (ED-79, deprecated in ED-85): no tenant credential, the signature is the credential (test/billing/razorpay)",
      'post /v1/billing/webhooks/:providerId':
        "public, a payment provider's webhook (ED-85): no tenant credential, the signature is the credential (test/billing/payments)",
      'post /v1/billing/checkout-return/:checkoutId':
        "public, the browser's way back from PayU's hosted page (ED-85 phase 2): no tenant credential, PayU's hash and verify_payment are the credential (test/billing/payu)",
      'get /healthz': 'probe: no tenant data',
      'get /readyz': 'probe: no tenant data',
      'get /v1/health': 'probe: no tenant data',
      'get /v1/version': 'probe: no tenant data',
      'get /v1/capabilities': 'probe: server capabilities, no tenant data',
      'post /v1/auth/mobile/authorize': 'pre-tenant: the credential selects the tenant (ED-44)',
      'post /v1/auth/mobile/authorize/mfa': 'pre-tenant: bound to the mobile login challenge',
      'post /v1/auth/mobile/token': 'pre-tenant: the code or refresh token is the credential',
      'post /v1/auth/mobile/revoke': 'pre-tenant: ends only the sign-in of its own token',
      'get /v1/openapi.json': 'public contract document',
      'post /v1/auth/login': 'pre-tenant: the credential selects the tenant',
      'post /v1/auth/mfa/verify': 'pre-tenant: bound to the login challenge',
      'get /v1/auth/federated/providers': 'public: the enabled sign-in providers, no tenant data',
      'post /v1/auth/federated/:provider/start':
        'pre-tenant: starts a provider sign-in in a sealed flow cookie of the caller',
      'post /v1/auth/federated/callback':
        'pre-tenant: bound to the sealed flow cookie and the provider code of the caller (ED-98)',
      'post /v1/auth/federated/continue':
        'pre-tenant: bound to the sealed ticket of the caller, a choice among its own logins (ED-98)',
      'post /v1/auth/mobile/federated/:provider/start':
        'pre-tenant: starts a provider sign-in of the phone, the flow sealed in the answer (ED-105)',
      'post /v1/auth/mobile/federated/callback':
        'pre-tenant: bound to the sealed one-use flow and the provider code of the caller (ED-105)',
      'post /v1/auth/mobile/federated/continue':
        'pre-tenant: bound to the sealed ticket of the phone, a choice among its own logins (ED-105)',
      'get /v1/auth/federated-identities':
        "principal-scoped: lists the caller's own linked providers",
      'post /v1/auth/federated-identities/:provider/start':
        "principal-scoped: starts linking a provider to the caller's own login",
      'post /v1/auth/federated-identities/:provider':
        "principal-scoped: links to the caller's own login, the flow bound to its session",
      'delete /v1/auth/federated-identities/:provider':
        "principal-scoped: unlinks from the caller's own login",
      'post /v1/signup/federated':
        'pre-tenant: sign-up from the sealed ticket of the caller, creates no tenant yet',
      'post /v1/auth/password/forgot': 'pre-tenant: always the same answer',
      'post /v1/auth/password/reset': 'pre-tenant: the single-use token is the credential',
      'get /v1/receipt-links/:token':
        'public: the token of the e-mailed link is the credential, no signed-in principal and no scope',
      'post /v1/receipt-links/answer':
        'public: the single-use token is the credential, no signed-in principal and no scope',
      'get /v1/auth/password-policy': 'public: static policy',
      'get /v1/languages':
        'public: the languages of the product and their switches, no tenant data (ED-87)',
      'get /v1/public/prices':
        'public: the list prices and the currency of a country, no tenant data (0.8.1, test/billing/public-prices)',
      'get /v1/operator/languages':
        'operator console (ED-58, ED-87): no tenant credential is accepted, control-plane rows only (test/languages)',
      'patch /v1/operator/languages/:code':
        'operator console (ED-58, ED-87): no tenant credential is accepted, control-plane rows only (test/languages)',
      'get /v1/operator/settings/email':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'put /v1/operator/settings/email':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/email/test':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/email/switch-on':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/email/use-server':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'get /v1/operator/settings/branding':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'put /v1/operator/settings/branding/:kind':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/branding/:kind/use-default':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'get /v1/operator/settings/general':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'put /v1/operator/settings/general':
        'operator console (ED-58, ED-101): no tenant credential is accepted, control-plane rows only (test/operator)',
      'get /v1/operator/settings/storage':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'put /v1/operator/settings/storage':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/storage/test':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/storage/test/browser':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/storage/switch-on':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'post /v1/operator/settings/storage/use-server':
        'operator console (ED-58, ED-102): no tenant credential is accepted, control-plane rows only (test/operator)',
      'get /v1/public/settings':
        'public: the support address, logo and favicon of the service, no tenant data (ED-101)',
      'get /v1/public/images/:file':
        'public: the logo or favicon of the service by its hash, no tenant data (ED-101)',
      'get /v1/auth/invitations/:token': 'pre-tenant: the single-use token is the credential',
      'post /v1/auth/invitations/accept': 'pre-tenant: the single-use token is the credential',
      'put /v1/files/:token': 'capability URL issued after the scope check of its attachment',
      'get /v1/files/:token': 'capability URL issued after the scope check of its attachment',
      'get /v1/auth/me':
        'principal-scoped: describes the caller (its location_scope is tested in test/scoping)',
      'patch /v1/auth/me': "principal-scoped: the caller's own preferences (ED-84)",
      'post /v1/auth/logout': "principal-scoped: the caller's own session",
      'get /v1/auth/sessions': "principal-scoped: the caller's own sessions",
      'delete /v1/auth/sessions': "principal-scoped: the caller's own sessions",
      // M6-MOBL-03 (ED-95): the phone's push token belongs to the caller's own sign-in (test/push)
      'get /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
      'put /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
      'delete /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
      'delete /v1/auth/mfa': "principal-scoped: the caller's own factor",
      'post /v1/auth/mfa/enrol': "principal-scoped: the caller's own factor",
      'post /v1/auth/mfa/enrol/confirm': "principal-scoped: the caller's own factor",
      'post /v1/auth/mfa/recovery-codes/regenerate': "principal-scoped: the caller's own codes",
      'get /v1/auth/organisations':
        "principal-scoped: the caller's own logins; the target transaction drops the location scope (ED-59)",
      'post /v1/auth/switch':
        "principal-scoped: a new sign-in of the caller's own email; the target transaction drops the location scope (ED-59)",
      'post /v1/auth/mobile/switch':
        "principal-scoped: a new sign-in of the caller's own email; the target transaction drops the location scope (ED-59)",
      'get /v1/auth/me/deletion':
        "principal-scoped: the caller's own login; its transactions drop the location scope (ED-80)",
      'post /v1/auth/me/deletion':
        "principal-scoped: deletes the caller's own login; its transactions drop the location scope (ED-80)",
      'post /v1/auth/account-deletion/confirm':
        'pre-tenant: the single-use mailed link is the credential (ED-80)',
      'post /v1/auth/account-deletion/cancel':
        'pre-tenant: the single-use mailed link is the credential (ED-80)',
      'get /v1/auth/new-organisation':
        "principal-scoped: the caller's own email; each invitation is read in its organisation's transaction without the location scope (ED-78)",
      'post /v1/auth/new-organisation':
        'principal-scoped: a NEW organisation for the caller, then a switch (the target transaction drops the location scope, ED-78, ED-59)',
      'post /v1/auth/new-organisation/join':
        "principal-scoped: an invitation of the caller's own email, then a switch (the target transaction drops the location scope, ED-78, ED-59)",
    };

    beforeAll(async () => {
      ({ app } = await startRegistryApp());
      t = await createTenant(app, tenancy, 'scopereplay');
      const a = t.admin;
      const m = unique('scr').replace(/-/g, '');
      const must = async (
        res: Promise<{ status: number; body: Json; raw: string }>,
        status = 201,
      ) => {
        const r = await res;
        if (r.status !== status) throw new Error(`fixture: ${r.status} ${r.raw}`);
        return r.body;
      };
      const category = await must(a.post('/v1/categories', { name: `cat ${m}` }));
      const accCategory = await must(
        a.post('/v1/categories', { name: `acc ${m}`, kind: 'accessory' }),
      );
      const conCategory = await must(
        a.post('/v1/categories', { name: `con ${m}`, kind: 'consumable' }),
      );
      const model = await must(
        a.post('/v1/models', { category_id: category.id, name: `model ${m}` }),
      );
      const label = await must(
        a.post('/v1/status-labels', { name: `label ${m}`, state_type: 'pending' }),
      );
      const department = await must(a.post('/v1/departments', { name: `dept ${m}` }));
      const siteIn = await must(a.post('/v1/locations', { name: `in ${m}`, kind: 'site' }));
      const siteOutName = `${m}-OUTSITE`;
      const siteOut = await must(a.post('/v1/locations', { name: siteOutName, kind: 'site' }));

      const asset = (extra: Record<string, unknown>) =>
        must(a.post('/v1/assets', { category_id: category.id, ...extra }));
      const assetOut = await asset({
        name: `${m}-OUTASSET`,
        asset_tag: `${m}-TAGOUT`,
        serial: `${m}-OUTSERIAL`,
        location_id: siteOut.id,
        department_id: department.id,
      });
      const assetNone = await asset({ name: `${m}-NOWHERE`, asset_tag: `${m}-TAGNONE` });
      const assetIn = await asset({ name: `in asset ${m}`, location_id: siteIn.id });
      const repairAssetOut = await asset({
        name: `${m}-OUTREPAIRABLE`,
        asset_tag: `${m}-TAGREP`,
        location_id: siteOut.id,
      });
      const loanerOut = await asset({
        name: `${m}-OUTLOANER`,
        asset_tag: `${m}-TAGLOAN`,
        location_id: siteOut.id,
      });
      const personOutEmail = `${m}-outperson@scope.example`;
      const personOut = await must(
        a.post('/v1/people', {
          display_name: `${m}-OUTPERSON`,
          email: personOutEmail,
          location_id: siteOut.id,
          department_id: department.id,
        }),
      );
      const personNone = await must(a.post('/v1/people', { display_name: `${m}-NOWHEREPERSON` }));
      const personIn = await must(
        a.post('/v1/people', { display_name: `in person ${m}`, location_id: siteIn.id }),
      );
      await must(
        a.post(
          `/v1/assets/${assetOut.id}/checkout`,
          { person_id: personOut.id },
          {
            headers: { 'idempotency-key': `scr-co-${m}` },
          },
        ),
      );
      await must(
        a.post(
          `/v1/assets/${assetIn.id}/checkout`,
          { person_id: personIn.id },
          {
            headers: { 'idempotency-key': `scr-co-in-${m}` },
          },
        ),
      );
      // ED-26 boundary: an asset at "In" lent to a person of "Out". The scoped user sees the holder's
      // id and name on the asset (accepted, founder 2026-11-25) but never the person record.
      const holderOutName = `holder ${m}`;
      const holderOut = await must(
        a.post('/v1/people', { display_name: holderOutName, location_id: siteOut.id }),
      );
      const lentIn = await asset({ name: `lent in ${m}`, location_id: siteIn.id });
      await must(
        a.post(
          `/v1/assets/${lentIn.id}/checkout`,
          { person_id: holderOut.id },
          { headers: { 'idempotency-key': `scr-co-lent-${m}` } },
        ),
      );
      const accOut = await must(
        a.post('/v1/accessories', {
          category_id: accCategory.id,
          name: `${m}-OUTACC`,
          qty_total: 5,
          location_id: siteOut.id,
        }),
      );
      const accAssignmentOut = await must(
        a.post(
          `/v1/accessories/${accOut.id}/checkout`,
          { person_id: personOut.id, quantity: 1 },
          {
            headers: { 'idempotency-key': `scr-acc-${m}` },
          },
        ),
      );
      const accIn = await must(
        a.post('/v1/accessories', {
          category_id: accCategory.id,
          name: `in acc ${m}`,
          qty_total: 5,
          location_id: siteIn.id,
        }),
      );
      const conOut = await must(
        a.post('/v1/consumables', {
          category_id: conCategory.id,
          name: `${m}-OUTCON`,
          initial_qty: 5,
          location_id: siteOut.id,
        }),
      );
      await must(
        a.post(
          `/v1/consumables/${conOut.id}/movements`,
          { qty_delta: -1, reason: 'issue', person_id: personOut.id },
          {
            headers: { 'idempotency-key': `scr-con-${m}` },
          },
        ),
      );
      const conIn = await must(
        a.post('/v1/consumables', {
          category_id: conCategory.id,
          name: `in con ${m}`,
          initial_qty: 5,
          location_id: siteIn.id,
        }),
      );
      const poolOut = await must(
        a.post('/v1/loaner-pools', { name: `${m}-OUTPOOL`, home_location_id: siteOut.id }),
      );
      const poolIn = await must(
        a.post('/v1/loaner-pools', { name: `in pool ${m}`, home_location_id: siteIn.id }),
      );
      await must(a.post(`/v1/loaner-pools/${poolOut.id}/members`, { asset_id: loanerOut.id }));
      const loan = await must(
        a.post(
          `/v1/loaner-pools/${poolOut.id}/checkout`,
          { person_id: personOut.id, asset_id: loanerOut.id },
          {
            headers: { 'idempotency-key': `scr-loan-${m}` },
          },
        ),
      );
      const repair = await must(
        a.post('/v1/repairs', { asset_id: repairAssetOut.id, title: `${m}-OUTREPAIR` }),
      );
      const attachmentName = `${m}-OUTFILE.png`;
      const attachment = (
        await must(
          a.post('/v1/attachments', {
            entity_type: 'asset',
            entity_id: assetOut.id,
            filename: attachmentName,
            content_type: 'image/png',
            size_bytes: 50,
          }),
        )
      ).attachment;
      const batch = await must(
        a.post(
          '/v1/labels/batches',
          { template_key: 'letter-30up-qr', asset_ids: [assetOut.id] },
          {
            headers: { 'idempotency-key': `scr-batch-${m}` },
          },
        ),
        202,
      );
      const adminExport = await must(a.post('/v1/exports', { resource: 'assets' }), 202);
      const adminImport = await must(a.post('/v1/imports', { entity_type: 'asset' }));
      const importTemplate = await must(
        a.post('/v1/import-templates', {
          name: `tpl ${m}`,
          entity_type: 'asset',
          columns: [{ header: 'Serial', target: 'serial' }],
        }),
      );
      const privateView = await must(
        a.post('/v1/saved-views', { name: `${m}-OUTVIEW`, filters: { location_id: siteOut.id } }),
      );
      const sharedViewRes = await a.post('/v1/saved-views', {
        name: `shared ${m}`,
        filters: { q: 'shared' },
      });
      await a.put(
        `/v1/saved-views/${sharedViewRes.body.id}/sharing`,
        { shared: true },
        {
          headers: { 'if-match': String(sharedViewRes.headers.etag) },
        },
      );
      const me = (await a.get('/v1/auth/me')).body;
      const notificationId = randomUUID();
      await ownerTenantSql(
        t.tenantId,
        `insert into app.notification (id, tenant_id, user_id, type, title, dedupe_key)
       values ($1, $2, $3, 'export.completed', $4, $5)`,
        [notificationId, t.tenantId, me.user.id, `${m}-OUTNOTICE`, `scr-${m}`],
      );
      const sessions = (await a.get('/v1/auth/sessions')).body.data as Array<{ id: string }>;
      const apiKey = await must(
        a.post('/v1/api-keys', { name: `key ${m}`, scopes: ['asset:read'] }),
      );

      // [STK] the organisation administrator's stocktakes at "Out", without a place, and at "In"
      const stkOut = await must(
        a.post('/v1/stocktakes', { name: `${m}-OUTSTK`, location_id: siteOut.id }),
      );
      const stkOutItems = (await a.get(`/v1/stocktakes/${stkOut.id}/items`)).body.data as Json[];
      expect(stkOutItems.length).toBeGreaterThan(0);
      const stkNone = await must(
        a.post('/v1/stocktakes', { name: `${m}-NOWHERESTK`, category_id: category.id }),
      );
      const stkIn = await must(a.post('/v1/stocktakes', { location_id: siteIn.id }));

      scopedUser = await createScopedUser(app, t, 'tenant_admin', [siteIn.id], 'scr');
      scoped = scopedUser.client;

      fx = {
        categoryId: category.id,
        accCategoryId: accCategory.id,
        conCategoryId: conCategory.id,
        modelId: model.id,
        statusLabelId: label.id,
        departmentId: department.id,
        siteIn: siteIn.id,
        siteOut: siteOut.id,
        siteOutName,
        assetOut: assetOut.id,
        assetOutTag: assetOut.asset_tag,
        assetOutSerial: assetOut.serial,
        assetOutLabel: assetOut.label_code,
        assetNone: assetNone.id,
        assetNoneTag: assetNone.asset_tag,
        personOut: personOut.id,
        personOutEmail,
        personNone: personNone.id,
        holderOut: holderOut.id,
        holderOutName,
        lentIn: lentIn.id,
        accOut: accOut.id,
        accOutLabel: accOut.label_code,
        accAssignmentOut: accAssignmentOut.id,
        conOut: conOut.id,
        conOutLabel: conOut.label_code,
        poolOut: poolOut.id,
        loanerOut: loanerOut.id,
        loanOut: loan.assignment.id,
        repairOut: repair.id,
        repairAssetOut: repairAssetOut.id,
        attachmentOut: attachment.id,
        adminBatch: batch.id,
        adminExport: adminExport.id,
        adminImport: adminImport.id,
        adminNotification: notificationId,
        adminPrivateView: privateView.id,
        sharedView: sharedViewRes.body.id,
        importTemplate: importTemplate.id,
        adminSession: sessions[0]!.id,
        adminUserId: me.user.id,
        adminKey: apiKey.id,
        roleId: t.roles.viewer!,
        assetIn: assetIn.id,
        personIn: personIn.id,
        accIn: accIn.id,
        conIn: conIn.id,
        poolIn: poolIn.id,
        stkOut: stkOut.id,
        stkOutItem: stkOutItems[0]!.id,
        stkNone: stkNone.id,
        stkIn: stkIn.id,
        markers: [
          stkOut.id,
          `${m}-OUTSTK`,
          stkOutItems[0]!.id,
          stkNone.id,
          `${m}-NOWHERESTK`,
          siteOut.id,
          siteOutName,
          assetOut.id,
          assetOut.asset_tag,
          assetOut.serial,
          assetOut.label_code,
          `${m}-OUTASSET`,
          assetNone.id,
          assetNone.asset_tag,
          assetNone.label_code,
          `${m}-NOWHERE`,
          repairAssetOut.id,
          repairAssetOut.asset_tag,
          loanerOut.id,
          loanerOut.asset_tag,
          loanerOut.label_code,
          personOut.id,
          personOutEmail,
          `${m}-OUTPERSON`,
          personNone.id,
          accOut.id,
          accOut.label_code,
          `${m}-OUTACC`,
          accAssignmentOut.id,
          conOut.id,
          conOut.label_code,
          `${m}-OUTCON`,
          poolOut.id,
          `${m}-OUTPOOL`,
          loan.assignment.id,
          repair.id,
          `${m}-OUTREPAIR`,
          attachment.id,
          attachmentName,
          batch.id,
          adminExport.id,
          adminImport.id,
          notificationId,
          `${m}-OUTNOTICE`,
          privateView.id,
          `${m}-OUTVIEW`,
          apiKey.id,
          sessions[0]!.id,
          t.adminEmail,
        ],
      };
    });
    afterAll(async () => {
      await app.close();
      await tenancy.onModuleDestroy();
    });

    /** The out-of-scope records as the org administrator sees them (versions, custody, ledgers). */
    async function snapshot(): Promise<Record<string, string>> {
      const a = t.admin;
      const etag = async (url: string) => String((await a.get(url)).headers.etag ?? 'none');
      const json = async (url: string, pick: (r: Json) => unknown) =>
        JSON.stringify(((await a.get(url)).body.data as Array<Json>).map(pick));
      return {
        assetOut: await etag(`/v1/assets/${fx.assetOut}`),
        assetNone: await etag(`/v1/assets/${fx.assetNone}`),
        repairAssetOut: await etag(`/v1/assets/${fx.repairAssetOut}`),
        loanerOut: await etag(`/v1/assets/${fx.loanerOut}`),
        siteOut: await etag(`/v1/locations/${fx.siteOut}`),
        personOut: await etag(`/v1/people/${fx.personOut}`),
        personNone: await etag(`/v1/people/${fx.personNone}`),
        holderOut: await etag(`/v1/people/${fx.holderOut}`),
        lentIn: await etag(`/v1/assets/${fx.lentIn}`),
        accOut: await etag(`/v1/accessories/${fx.accOut}`),
        conOut: await etag(`/v1/consumables/${fx.conOut}`),
        poolOut: await etag(`/v1/loaner-pools/${fx.poolOut}`),
        repairOut: await etag(`/v1/repairs/${fx.repairOut}`),
        import: await etag(`/v1/imports/${fx.adminImport}`),
        template: await etag(`/v1/import-templates/${fx.importTemplate}`),
        category: await etag(`/v1/categories/${fx.categoryId}`),
        department: await etag(`/v1/departments/${fx.departmentId}`),
        custody: await json(`/v1/assets/${fx.assetOut}/assignments`, (s) => [
          s.id,
          s.checked_in_at,
        ]),
        accCustody: await json(`/v1/accessories/${fx.accOut}/assignments?state=all`, (s) => [
          s.id,
          s.quantity_returned,
        ]),
        ledger: await json(`/v1/consumables/${fx.conOut}/movements`, (x) => [
          x.id,
          x.balance_after,
        ]),
        members: await json(`/v1/loaner-pools/${fx.poolOut}/members`, (x) => x.asset_id),
        loan: JSON.stringify((await a.get(`/v1/loans/${fx.loanOut}`)).body.expected_return),
        attachments: await json(
          `/v1/attachments?entity_type=asset&entity_id=${fx.assetOut}`,
          (x) => x.id,
        ),
        privateView: await etag(`/v1/saved-views/${fx.adminPrivateView}`),
        sharedView: await etag(`/v1/saved-views/${fx.sharedView}`),
        unread: JSON.stringify((await a.get('/v1/notifications/unread-count')).body),
        roots: JSON.stringify(
          ((await a.get('/v1/locations?root=true&limit=200')).body.data as Array<{ id: string }>)
            .map((l) => l.id)
            .sort(),
        ),
        categories: String((await a.get('/v1/categories?limit=200')).body.data.length),
        users: String((await a.get('/v1/users?limit=200')).body.data.length),
        keys: await json('/v1/api-keys', (k) => [k.id, k.revoked_at]),
        rules: await json('/v1/notification-rules', (r) => [r.type, r.enabled]),
        tagTemplate: await etag('/v1/settings/asset-tag-template'),
        custodySettings: await etag('/v1/settings/custody'),
        stkOut: await etag(`/v1/stocktakes/${fx.stkOut}`),
        stkOutCounts: JSON.stringify((await a.get(`/v1/stocktakes/${fx.stkOut}`)).body.counts),
        stkNone: await etag(`/v1/stocktakes/${fx.stkNone}`),
      };
    }

    it('every route of the application is registered with the scoped replay (or exempt, with a reason)', () => {
      const routes = discoverRoutes(app.get(ModulesContainer, { strict: false }));
      const known = cases();
      const keys = routes.map((r) => `${r.method} ${r.path}`);
      const missing = keys.filter((k) => !(k in known) && !(k in EXEMPT));
      expect(
        missing,
        'routes without a scoped replay case: add one in scope-replay.e2e.test.ts',
      ).toEqual([]);
      const stale = [...Object.keys(known), ...Object.keys(EXEMPT)].filter(
        (k) => !keys.includes(k),
      );
      expect(stale, 'scoped replay cases for routes that no longer exist').toEqual([]);
      // every route that reads or writes location-bound data is replayed, never exempt
      for (const r of routes.filter((r) =>
        /^\/v1\/(assets|attachments|scan|search|locations|people|accessories|consumables|repairs|loaner|loans|labels|exports|imports|saved-views|notifications|stocktakes)/.test(
          r.path,
        ),
      )) {
        expect(`${r.method} ${r.path}` in EXEMPT, `${r.method} ${r.path} must not be exempt`).toBe(
          false,
        );
      }
    });

    it('replays every route as a scoped principal: 404 / refused / 403 / in-scope only, never out-of-scope data, never a write outside', async () => {
      await replayAs(scoped);
      // 200+ sequential requests: vitest's 30 s default was exceeded once on a machine running two other
      // e2e suites (M2-SEC-01 verification), with nothing wrong in the replay itself
    }, 120_000);

    // M3-AUTH-01 (ED-44): the same scoped principal signed in on a phone: its bearer token carries the
    // same location scope, so every route answers as it does for the cookie.
    it('replays every route as the scoped principal with a MOBILE BEARER token: the same scope', async () => {
      const phone = await mobileSignIn(app, scopedUser.email, scopedUser.password);
      expect((await phone.client.get('/v1/auth/me')).body.location_scope).not.toBeNull();
      await replayAs(phone.client);
    }, 120_000);

    // M5-API-06 (ED-75): an API key OWNED by the location administrator carries the owner's location scope. A
    // scoped assignment never grants apikey:manage, so the key is planted the way the api stores one (a row in
    // app.api_key, the hash in identity.api_key_lookup) with every permission a key may hold: the request-time
    // intersection with the owner's grants and the owner's scope must still keep it inside "In".
    it('replays every route with an API KEY owned by the scoped principal: the same scope, never out-of-scope data', async () => {
      const id = randomUUID();
      const prefix = randomBytes(9)
        .toString('base64url')
        .replace(/[^A-Za-z0-9]/g, 'x')
        .slice(0, 12);
      const secret = randomBytes(32).toString('base64url');
      await ownerTenantSql(
        t.tenantId,
        `insert into app.api_key (id, tenant_id, name, key_prefix, scopes, created_by)
         values ($1, $2, 'scoped replay key', $3, $4, $5)`,
        [id, t.tenantId, prefix, PERMISSIONS.filter((p) => p !== 'apikey:manage'), scopedUser.id],
      );
      await ownerSql(
        `insert into identity.api_key_lookup (key_prefix, key_hash, tenant_id, api_key_id) values ($1, $2, $3, $4)`,
        [prefix, createHash('sha256').update(secret).digest(), t.tenantId, id],
      );
      const key = new Client(app);
      key.bearer = `${prefix}.${secret}`;
      const me = await key.get('/v1/auth/me');
      expect(me.body.auth.method).toBe('api_key');
      expect(me.body.location_scope).not.toBeNull();
      await replayAs(key, { apiKey: true });
    }, 120_000);

    async function replayAs(scoped: Client, opts: { apiKey?: boolean } = {}): Promise<void> {
      const before = await snapshot();
      const results: string[] = [];
      for (const [route, replays] of Object.entries(cases())) {
        for (const r of replays) {
          const headers: Record<string, string> = { ...(r.headers ?? {}) };
          if (
            !headers['if-match'] &&
            (r.method === 'PATCH' ||
              r.method === 'DELETE' ||
              r.method === 'PUT' ||
              (r.method === 'POST' && /\/(restore|complete)$/.test(r.url)))
          ) {
            headers['if-match'] = '*';
          }
          const res = await scoped.request(r.method, r.url, { body: r.body, headers });
          const where = `${route} <- ${r.method} ${r.url}`;
          // a key is refused the self-service routes (403) where a person is not: never a leak
          const allowed = opts.apiKey ? [...r.expect, 403] : r.expect;
          expect(allowed, `${where}: got ${res.status} ${res.raw.slice(0, 300)}`).toContain(
            res.status,
          );
          const answer =
            res.body && typeof res.body === 'object'
              ? { ...res.body, instance: undefined }
              : res.body;
          const text = JSON.stringify(answer ?? res.raw);
          // what the caller sent may come back (a scanned code in a per-item result); nothing else
          const sent = JSON.stringify(r.body ?? null);
          for (const marker of fx.markers.filter((x) => !sent.includes(x))) {
            expect(text.includes(marker), `${where}: the response leaks ${marker}`).toBe(false);
          }
          results.push(`${res.status} ${r.method} ${r.url.split('?')[0]}`);
        }
      }
      expect(results.length).toBeGreaterThanOrEqual(200);
      expect(await snapshot()).toEqual(before);
    }

    it('the accepted holder boundary (ED-26): the in-scope asset names its holder, the person stays 404', async () => {
      const asset = await scoped.get(`/v1/assets/${fx.lentIn}`);
      expect(asset.status).toBe(200);
      expect(asset.body.current_assignment).toMatchObject({
        target_type: 'person',
        target_id: fx.holderOut,
        target_name: fx.holderOutName,
      });
      expect((await scoped.get(`/v1/people/${fx.holderOut}`)).status).toBe(404);
      expect((await scoped.get(`/v1/people/${fx.holderOut}/history`)).status).toBe(404);
      const people = (await scoped.get('/v1/people?limit=200')).body.data as Array<{ id: string }>;
      expect(people.map((x) => x.id)).not.toContain(fx.holderOut);
      const byHolder = (await scoped.get(`/v1/assets?assigned_person_id=${fx.holderOut}`)).body
        .data as Array<{ id: string }>;
      expect(byHolder.map((x) => x.id)).toEqual([fx.lentIn]);
    });

    it('the positive control: the same principal sees and works on the records of its own site', async () => {
      const assets = (await scoped.get('/v1/assets?limit=200')).body.data.map(
        (x: { id: string }) => x.id,
      );
      expect(assets).toContain(fx.assetIn);
      expect((await scoped.get(`/v1/people/${fx.personIn}`)).status).toBe(200);
      expect((await scoped.get(`/v1/loaner-pools/${fx.poolIn}`)).status).toBe(200);
      expect((await scoped.get(`/v1/accessories/${fx.accIn}`)).status).toBe(200);
      expect((await scoped.get(`/v1/consumables/${fx.conIn}`)).status).toBe(200);
      // and the org administrator still sees everything
      expect((await t.admin.get(`/v1/assets/${fx.assetOut}`)).status).toBe(200);
    });
  },
);
