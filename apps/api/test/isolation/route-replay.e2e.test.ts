import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, dbEnabled, ownerSql } from '../auth/support.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import { PERMISSIONS } from '../../src/auth/permissions.js';
import { env, mode } from '../support/db.js';
import { discoverRoutes } from '../support/routes.js';
import { foreignKeyProbe, foreignKeyProbeControl, visibilityProbe } from './catalogue-probes.js';
import {
  type App,
  type TenantFixture,
  createTenant,
  createUser,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from '../registry/support.js';

/**
 * M1-TEN-04 ROUTE REPLAY. Every HTTP route of the application is replayed as tenant B against
 * tenant A's resource ids, tags and codes, and must answer 404 (or 403), refuse the write with a
 * validation error, or return a list that contains none of A's data. The suite FAILS when a route
 * is neither registered here with a replay case nor exempted with a reason, so a new route cannot
 * ship without being replayed (DoD 6). It runs in whichever mode the e2e suite runs: direct
 * (app_user -> Postgres) and pooled (app_user -> PgBouncer, transaction mode).
 *
 * "Never a data leak": for every replay the response must not contain any of A's markers (ids, tag,
 * serial, label code, names), whatever its status; and after the whole replay A's rows still have
 * the versions they had before it (no cross-tenant write), while B gained nothing it should not have.
 */
describe.skipIf(!dbEnabled)(`route replay: tenant B against tenant A's ids (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let A: TenantFixture;
  let B: TenantFixture;
  let fx: Fixtures;
  // ED-85: A's paid subscription, its payment and its GST invoice (control plane, with A's id), seeded below
  const billingA = { paymentId: '', invoiceId: '' };

  interface Fixtures {
    categoryId: string;
    manufacturerId: string;
    modelId: string;
    vendorId: string;
    statusLabelId: string;
    customFieldId: string;
    assetId: string;
    assetTag: string;
    serial: string;
    labelCode: string;
    /** M2-FILE: an attachment of A (upload never confirmed) and its file name */
    attachmentId: string;
    attachmentName: string;
    userId: string;
    invitedUserId: string;
    sessionId: string;
    apiKeyId: string;
    roleId: string;
    // M2 wave 1
    locationId: string;
    locationName: string;
    personId: string;
    personEmail: string;
    // [DEPT] a department of A (with A's person and A's asset in it) and one of B
    departmentId: string;
    departmentName: string;
    ownDepartmentId: string;
    /** an asset of tenant B (so B can try to hand it to A's person / A's location) */
    ownAssetId: string;
    // [LOAN] A's loaner pool with a device on loan to A's person; a pool, a device and a person of B
    loanerPoolId: string;
    loanerPoolName: string;
    loanerAssetId: string;
    loanId: string;
    ownPoolId: string;
    ownPersonId: string;
    ownLoanerAssetId: string;
    // [M2-W2 ACC]
    accessoryId: string;
    accessoryName: string;
    accessoryLabel: string;
    accessoryCategoryId: string;
    accessoryAssignmentId: string;
    consumableId: string;
    consumableName: string;
    consumableLabel: string;
    consumableCategoryId: string;
    /** an accessory and a consumable of tenant B */
    ownAccessoryId: string;
    ownConsumableId: string;
    /** [M5-LIC] A's licence (with a key), a seat of A's person and one of A's asset; B's own licence */
    licenseId: string;
    licenseKey: string;
    licensePersonSeatId: string;
    licenseAssetSeatId: string;
    ownLicenseId: string;
    /** [M5-SNIPE] A's saved connection and Snipe-IT run (with a staged object and a crosswalk entry) */
    snipeConnectionId: string;
    snipeRunId: string;
    /** [M5-HOOK] A's webhook endpoint and one of its deliveries */
    webhookId: string;
    webhookDeliveryId: string;
    /** [V1.1-3] A's Slack channel */
    channelId: string;
    // [M2-W2 LABELS] a template and a label batch of A
    labelTemplateId: string;
    labelBatchId: string;
    // M2 wave 2: repairs, notifications, saved views, exports
    repairId: string;
    repairAssetId: string;
    notificationId: string;
    sharedViewId: string;
    privateViewId: string;
    exportId: string;
    // M4-SHA-02: a full data export of A
    dataExportId: string;
    // M2 wave 3: an import and a saved mapping template of A
    importId: string;
    importTemplateId: string;
    /** [M2-REG-04] a receipt of A */
    receiptId: string;
    /** [STK] A's completed stocktake (an item counted and resolved), A's open one and its item */
    stocktakeId: string;
    openStocktakeId: string;
    stocktakeItemId: string;
    /** [ED-82] A's support grant and a support session of it (its activity is A's audit log) */
    supportSessionId: string;
    /** strings that must never show up in a response to tenant B */
    markers: string[];
  }

  interface Replay {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    url: string;
    body?: unknown;
    /** statuses that are acceptable (the isolation outcome), never 2xx with A's data */
    expect: number[];
    /** extra request headers (custody operations need an Idempotency-Key) */
    headers?: Record<string, string>;
  }

  /** A path id of tenant A, replayed with the headers a real client would send. */
  const notFound = (method: Replay['method'], url: string, body?: unknown): Replay => ({
    method,
    url,
    body,
    expect: [404],
  });
  const list = (url: string): Replay => ({ method: 'GET', url, expect: [200] });
  const refused = (method: Replay['method'], url: string, body: unknown): Replay => ({
    method,
    url,
    body,
    expect: [404, 422],
  });
  /** A custody operation: needs an Idempotency-Key, answers 404 for a foreign asset. */
  let keyN = 0;
  const custody = (url: string, body: unknown, expect: number[] = [404]): Replay => ({
    method: 'POST',
    url,
    body,
    expect,
    headers: { 'idempotency-key': `replay-key-${Date.now()}-${keyN++}` },
  });

  /** Replay cases by route (`method path` with `:param` templates, as the controllers declare them). */
  const cases = (): Record<string, Replay[]> => {
    const c = fx;
    const crud = (path: string, id: string, patch: unknown): Record<string, Replay[]> => ({
      [`get /v1/${path}/:id`]: [notFound('GET', `/v1/${path}/${id}`)],
      [`patch /v1/${path}/:id`]: [notFound('PATCH', `/v1/${path}/${id}`, patch)],
      [`delete /v1/${path}/:id`]: [notFound('DELETE', `/v1/${path}/${id}`)],
    });
    return {
      // ---- registry
      ...crud('categories', c.categoryId, { description: 'b was here' }),
      ...crud('manufacturers', c.manufacturerId, { notes: 'b was here' }),
      ...crud('models', c.modelId, { notes: 'b was here' }),
      ...crud('status-labels', c.statusLabelId, { description: 'b was here' }),
      ...crud('vendors', c.vendorId, { notes: 'b was here' }),
      ...crud('custom-fields', c.customFieldId, { label: 'b was here' }),
      ...crud('assets', c.assetId, { name: 'b was here' }),
      'get /v1/categories': [
        list(`/v1/categories?q=${c.markers[0]}`),
        list('/v1/categories?limit=200'),
      ],
      'post /v1/categories': [
        // the same name as A's category is fine in B: it must create B's own category, not collide
        { method: 'POST', url: '/v1/categories', body: { name: unique('B-own') }, expect: [201] },
      ],
      'get /v1/manufacturers': [list('/v1/manufacturers?limit=200')],
      'post /v1/manufacturers': [
        {
          method: 'POST',
          url: '/v1/manufacturers',
          body: { name: unique('B-own') },
          expect: [201],
        },
      ],
      'get /v1/models': [
        list(`/v1/models?category_id=${c.categoryId}`),
        list(`/v1/models?manufacturer_id=${c.manufacturerId}`),
        list('/v1/models?limit=200'),
      ],
      'post /v1/models': [
        refused('POST', '/v1/models', { category_id: c.categoryId, name: unique('X') }),
        refused('POST', '/v1/models', {
          category_id: c.categoryId,
          manufacturer_id: c.manufacturerId,
          name: unique('X'),
        }),
      ],
      // ---- [M2-REG-04] model stock and receiving (ED-42)
      'get /v1/model-stock': [
        list(`/v1/model-stock?category_id=${c.categoryId}`),
        list(`/v1/model-stock?manufacturer_id=${c.manufacturerId}`),
        list(`/v1/model-stock?q=${c.markers[0]}`),
        list('/v1/model-stock?limit=200&include_total=true'),
        list('/v1/model-stock?low_stock=true&limit=200'),
        list('/v1/model-stock?low_stock=false&limit=200'),
      ],
      'get /v1/models/:id/stock': [notFound('GET', `/v1/models/${c.modelId}/stock`)],
      // (the asset list case `receipt_id` of A's receipt is in the 'get /v1/assets' replays)
      'post /v1/asset-receipts': [
        custody('/v1/asset-receipts', { model_id: c.modelId, serials: [unique('B-RR')] }, [422]),
        custody(
          '/v1/asset-receipts',
          {
            model_id: c.modelId,
            serials: [unique('B-RR')],
            location_id: c.locationId,
            vendor_id: c.vendorId,
            status_id: c.statusLabelId,
          },
          [422],
        ),
      ],
      'post /v1/asset-receipts/check': [
        // A's serial is not B's: nothing is "taken", and A's tag never shows
        {
          method: 'POST',
          url: '/v1/asset-receipts/check',
          body: { serials: [c.serial] },
          expect: [200],
        },
      ],
      'get /v1/status-labels': [list('/v1/status-labels')],
      'post /v1/status-labels': [
        {
          method: 'POST',
          url: '/v1/status-labels',
          body: { name: unique('B-own'), state_type: 'pending' },
          expect: [201],
        },
      ],
      'get /v1/vendors': [list('/v1/vendors?limit=200')],
      'post /v1/vendors': [
        { method: 'POST', url: '/v1/vendors', body: { name: unique('B-own') }, expect: [201] },
      ],
      'get /v1/custom-fields': [
        list(`/v1/custom-fields?category_id=${c.categoryId}`),
        list('/v1/custom-fields'),
      ],
      'post /v1/custom-fields': [
        refused('POST', '/v1/custom-fields', {
          category_id: c.categoryId,
          key: 'x',
          label: 'x',
          data_type: 'text',
        }),
      ],
      'get /v1/settings/asset-tag-template': [list('/v1/settings/asset-tag-template')],
      'put /v1/settings/asset-tag-template': [
        // B changes ITS template; A's is checked untouched at the end
        {
          method: 'PUT',
          url: '/v1/settings/asset-tag-template',
          body: { prefix: 'BB-', width: 4, use_category_prefix: false },
          expect: [200],
        },
      ],
      'get /v1/assets': [
        list(`/v1/assets?tag=${c.assetTag}`),
        list(`/v1/assets?tag=${c.assetTag.toLowerCase()}`),
        list(`/v1/assets?serial=${c.serial}`),
        list(`/v1/assets?receipt_id=${c.receiptId}`),
        list(`/v1/assets?q=${c.markers[0]}`),
        list(`/v1/assets?category_id=${c.categoryId}`),
        list(`/v1/assets?model_id=${c.modelId}`),
        list(`/v1/assets?vendor_id=${c.vendorId}&include_total=true`),
        list(`/v1/assets?department_id=${c.departmentId}&expand=department`),
        list(`/v1/assets?status_id=${c.statusLabelId}`),
        list('/v1/assets?limit=200&archived=include'),
        list(`/v1/assets?location_id=${c.locationId}`),
        list(`/v1/assets?location_id=${c.locationId}&include_sublocations=false`),
        list(`/v1/assets?assigned_person_id=${c.personId}`),
        list('/v1/assets?assigned=true&overdue=false&limit=200'),
        // B has no custom field "tier": A's definitions are invisible to it
        { method: 'GET', url: '/v1/assets?cf[tier]=gold', expect: [400] },
      ],
      'get /v1/assets/summary': [list('/v1/assets/summary')],
      'post /v1/assets': [
        refused('POST', '/v1/assets', { category_id: c.categoryId, name: 'b was here' }),
        refused('POST', '/v1/assets', {
          category_id: c.categoryId,
          model_id: c.modelId,
          vendor_id: c.vendorId,
        }),
        refused('POST', '/v1/assets', { category_id: c.categoryId, status_id: c.statusLabelId }),
        refused('POST', '/v1/assets', { category_id: c.categoryId, department_id: c.departmentId }),
      ],
      'post /v1/assets/:id/restore': [notFound('POST', `/v1/assets/${c.assetId}/restore`)],
      // ED-43
      'post /v1/categories/:id/restore': [
        notFound('POST', `/v1/categories/${c.categoryId}/restore`),
      ],
      'post /v1/assets/:id/clone': [
        notFound('POST', `/v1/assets/${c.assetId}/clone`, { count: 2 }),
      ],
      'post /v1/assets/bulk-update': [
        // per-item 404s, the request itself is well formed: 200 and nothing of A's in the answer
        {
          method: 'POST',
          url: '/v1/assets/bulk-update',
          body: { ids: [c.assetId], changes: { vendor_id: null } },
          expect: [200],
        },
      ],
      'post /v1/assets/bulk-archive': [
        {
          method: 'POST',
          url: '/v1/assets/bulk-archive',
          body: { ids: [c.assetId] },
          expect: [200],
        },
      ],
      'post /v1/assets/bulk-restore': [
        {
          method: 'POST',
          url: '/v1/assets/bulk-restore',
          body: { ids: [c.assetId] },
          expect: [200],
        },
      ],
      'get /v1/scan/resolve': [
        notFound('GET', `/v1/scan/resolve?code=${c.assetTag}`),
        notFound('GET', `/v1/scan/resolve?code=${c.assetTag.toLowerCase()}`),
        notFound('GET', `/v1/scan/resolve?code=${c.labelCode}`),
        // [M2-W2 ACC] labels of A's accessory and consumable
        notFound('GET', `/v1/scan/resolve?code=${c.accessoryLabel}`),
        notFound('GET', `/v1/scan/resolve?code=${c.consumableLabel}`),
        notFound(
          'GET',
          `/v1/scan/resolve?code=${encodeURIComponent(`https://app.example/a/${c.labelCode}`)}`,
        ),
      ],
      // ---- files (M2-FILE-01/02, M2-SEC-02): B never sees, confirms, archives or attaches to A's records
      'get /v1/attachments': [
        list(`/v1/attachments?entity_type=asset&entity_id=${c.assetId}`),
        list(`/v1/attachments?entity_type=asset&entity_id=${c.assetId}&kind=photo&limit=200`),
      ],
      'post /v1/attachments': [
        refused('POST', '/v1/attachments', {
          entity_type: 'asset',
          entity_id: c.assetId,
          filename: 'b-was-here.png',
          content_type: 'image/png',
          size_bytes: 10,
        }),
        refused('POST', '/v1/attachments', {
          entity_type: 'asset_model',
          entity_id: c.modelId,
          filename: 'b-was-here.png',
          content_type: 'image/png',
          size_bytes: 10,
        }),
      ],
      'get /v1/attachments/:id': [notFound('GET', `/v1/attachments/${c.attachmentId}`)],
      'post /v1/attachments/:id/complete': [
        notFound('POST', `/v1/attachments/${c.attachmentId}/complete`),
      ],
      'delete /v1/attachments/:id': [notFound('DELETE', `/v1/attachments/${c.attachmentId}`)],
      'get /v1/settings/files': [list('/v1/settings/files')],
      'put /v1/settings/files': [
        // B changes ITS settings; A's are checked untouched at the end
        {
          method: 'PUT',
          url: '/v1/settings/files',
          body: { strip_exif_original: true, max_upload_bytes: 4096 },
          expect: [200],
        },
      ],
      // ---- [M2-W2 LABELS] templates are per tenant; a batch belongs to its requester
      'get /v1/labels/templates': [list('/v1/labels/templates')],
      'get /v1/labels/templates/:id': [
        notFound('GET', `/v1/labels/templates/${c.labelTemplateId}`),
      ],
      'patch /v1/labels/templates/:id': [
        notFound('PATCH', `/v1/labels/templates/${c.labelTemplateId}`, { offset_x_mm: 2 }),
      ],
      'post /v1/labels/batches': [
        // A's asset, A's asset by filter, A's logo: refused; B's own asset: B's own batch
        custody(
          '/v1/labels/batches',
          { template_key: 'letter-30up-qr', asset_ids: [c.assetId] },
          [422],
        ),
        custody(
          '/v1/labels/batches',
          { template_key: 'letter-30up-qr', filter: { tag: c.assetTag } },
          [422],
        ),
        // [M2-REG-04] A's receipt as a label filter selects nothing of A
        custody(
          '/v1/labels/batches',
          { template_key: 'letter-30up-qr', filter: { receipt_id: c.receiptId } },
          [422],
        ),
        custody(
          '/v1/labels/batches',
          {
            template_key: 'letter-30up-qr',
            asset_ids: [c.ownAssetId],
            logo_attachment_id: c.attachmentId,
          },
          [422],
        ),
        custody(
          '/v1/labels/batches',
          { template_key: 'letter-30up-qr', asset_ids: [c.ownAssetId] },
          [202],
        ),
      ],
      'get /v1/labels/batches': [list('/v1/labels/batches?limit=200')],
      'get /v1/labels/batches/:id': [notFound('GET', `/v1/labels/batches/${c.labelBatchId}`)],
      'get /v1/search': [
        list(`/v1/search?q=${c.assetTag}`),
        list(`/v1/search?q=${c.serial}`),
        list(`/v1/search?q=${c.markers[0]}`),
        list(`/v1/search?q=${c.markers[0]}&types=person,location`),
      ],
      // ---- M2 wave 1: locations
      ...crud('locations', c.locationId, { notes: 'b was here' }),
      'get /v1/locations': [
        list(`/v1/locations?q=${c.locationName}`),
        list(`/v1/locations?parent_id=${c.locationId}`),
        list(`/v1/locations?descendants_of=${c.locationId}`),
        list('/v1/locations?limit=200&archived=include'),
      ],
      'post /v1/locations': [
        // under A's location, or into A's company: refused, nothing created in A
        refused('POST', '/v1/locations', { name: unique('X'), parent_id: c.locationId }),
        { method: 'POST', url: '/v1/locations', body: { name: unique('B-own') }, expect: [201] },
      ],
      // ---- [DEPT] managed departments (ED-17)
      ...crud('departments', c.departmentId, { description: 'b was here' }),
      'get /v1/departments': [
        list(`/v1/departments?q=${c.departmentName}`),
        list('/v1/departments?limit=200&archived=include'),
      ],
      'post /v1/departments': [
        // A's person as manager: refused, nothing created in A
        refused('POST', '/v1/departments', { name: unique('X'), manager_person_id: c.personId }),
        { method: 'POST', url: '/v1/departments', body: { name: unique('B-own') }, expect: [201] },
      ],
      // ---- [LOAN] loaner pools, loans and the custody settings (ED-20, ED-21)
      ...crud('loaner-pools', c.loanerPoolId, { description: 'b was here' }),
      'get /v1/loaner-pools': [
        list(`/v1/loaner-pools?q=${c.loanerPoolName}`),
        list(`/v1/loaner-pools?home_location_id=${c.locationId}`),
        list('/v1/loaner-pools?limit=200&archived=include'),
      ],
      'post /v1/loaner-pools': [
        // A's location as home, A's user as owner: refused, nothing created in A
        refused('POST', '/v1/loaner-pools', { name: unique('X'), home_location_id: c.locationId }),
        refused('POST', '/v1/loaner-pools', { name: unique('X'), owner_user_id: c.userId }),
        { method: 'POST', url: '/v1/loaner-pools', body: { name: unique('B-own') }, expect: [201] },
      ],
      'get /v1/loaner-pools/:id/members': [
        notFound('GET', `/v1/loaner-pools/${c.loanerPoolId}/members`),
        list(`/v1/assets?loaner_pool_id=${c.loanerPoolId}`),
        list('/v1/assets?in_loaner_pool=true&limit=200'),
      ],
      'post /v1/loaner-pools/:id/members': [
        notFound('POST', `/v1/loaner-pools/${c.loanerPoolId}/members`, { asset_id: c.ownAssetId }),
        refused('POST', `/v1/loaner-pools/${c.ownPoolId}/members`, { asset_id: c.loanerAssetId }),
      ],
      'post /v1/loaner-pools/:id/members/bulk-add': [
        notFound('POST', `/v1/loaner-pools/${c.loanerPoolId}/members/bulk-add`, {
          ids: [c.ownAssetId],
        }),
        // A's device in B's own pool: that item fails, the request itself is fine
        {
          method: 'POST',
          url: `/v1/loaner-pools/${c.ownPoolId}/members/bulk-add`,
          body: { ids: [c.loanerAssetId] },
          expect: [200],
        },
      ],
      'post /v1/loaner-pools/:id/members/bulk-remove': [
        notFound('POST', `/v1/loaner-pools/${c.loanerPoolId}/members/bulk-remove`, {
          ids: [c.ownAssetId],
        }),
        {
          method: 'POST',
          url: `/v1/loaner-pools/${c.ownPoolId}/members/bulk-remove`,
          body: { ids: [c.loanerAssetId] },
          expect: [200],
        },
      ],
      'delete /v1/loaner-pools/:id/members/:asset_id': [
        notFound('DELETE', `/v1/loaner-pools/${c.loanerPoolId}/members/${c.loanerAssetId}`),
        notFound('DELETE', `/v1/loaner-pools/${c.ownPoolId}/members/${c.loanerAssetId}`),
      ],
      'post /v1/loaner-pools/:id/checkout': [
        custody(`/v1/loaner-pools/${c.loanerPoolId}/checkout`, { person_id: c.ownPersonId }),
        // B's own pool to A's person: refused
        custody(`/v1/loaner-pools/${c.ownPoolId}/checkout`, { person_id: c.personId }, [422]),
        custody(
          `/v1/loaner-pools/${c.ownPoolId}/checkout`,
          { person_id: c.ownPersonId, asset_id: c.loanerAssetId },
          [422],
        ),
      ],
      'post /v1/loaner-pools/:id/quick-checkout': [
        custody(`/v1/loaner-pools/${c.loanerPoolId}/quick-checkout`, {
          person_id: c.ownPersonId,
          codes: ['no-such-code'],
        }),
        custody(
          `/v1/loaner-pools/${c.ownPoolId}/quick-checkout`,
          { person_id: c.personId, codes: ['no-such-code'] },
          [422],
        ),
        custody(
          `/v1/loaner-pools/${c.ownPoolId}/quick-checkout`,
          { borrower: c.personEmail, codes: ['no-such-code'] },
          [422],
        ),
        // B scans a code that does not exist in B: the item is a 404, the request is fine
        custody(
          `/v1/loaner-pools/${c.ownPoolId}/quick-checkout`,
          { person_id: c.ownPersonId, codes: ['no-such-code'] },
          [200],
        ),
      ],
      'get /v1/loans': [
        list(`/v1/loans?loaner_pool_id=${c.loanerPoolId}`),
        list(`/v1/loans?person_id=${c.personId}&state=on_loan,due_today,overdue,returned`),
        list(`/v1/loans?asset_id=${c.loanerAssetId}&state=returned`),
        list('/v1/loans?limit=200&include_total=true&state=on_loan,due_today,overdue,returned'),
      ],
      'get /v1/loans/overdue': [
        list('/v1/loans/overdue?limit=200'),
        list(`/v1/loans/overdue?person_id=${c.personId}`),
        list(`/v1/loans/overdue?loaner_pool_id=${c.loanerPoolId}`),
      ],
      'post /v1/loans/return': [custody('/v1/loans/return', { codes: ['no-such-code'] }, [200])],
      'get /v1/loans/:id': [notFound('GET', `/v1/loans/${c.loanId}`)],
      'post /v1/loans/:id/extend': [
        notFound('POST', `/v1/loans/${c.loanId}/extend`, { expected_return: '2099-01-01' }),
      ],
      'get /v1/loaners/dashboard': [list('/v1/loaners/dashboard')],
      // ---- M4-TOPS-03 (ED-60): the organisation's name and currency and its set-up guide are B's own; A's are
      // checked untouched at the end (ETag of the organisation, the whole guide document)
      'get /v1/settings/organisation': [list('/v1/settings/organisation')],
      'put /v1/settings/organisation': [
        {
          method: 'PUT',
          url: '/v1/settings/organisation',
          body: { name: 'B renamed by the replay', base_currency: 'EUR' },
          expect: [200],
        },
      ],
      // ---- M6 (ED-77): B's own plan and counts; a checkout of an unknown plan is refused before anything happens
      'get /v1/plan': [list('/v1/plan')],
      'post /v1/plan/checkout': [refused('POST', '/v1/plan/checkout', { plan: 'enterprise' })],
      // ED-85: B confirms A's payment (A's checkout id): the payment is looked up in OUR table as A's and refused like
      // a bad signature (400), nothing changes for A
      'post /v1/plan/checkout/confirm': [
        {
          method: 'POST',
          url: '/v1/plan/checkout/confirm',
          body: {
            checkout_id: billingA.paymentId,
            razorpay_payment_id: 'pay_REPLAY00000001',
            razorpay_signature: 'ab'.repeat(32),
          },
          expect: [400],
        },
      ],
      'post /v1/plan/subscription/cancel': [
        { method: 'POST', url: '/v1/plan/subscription/cancel', expect: [409] },
      ],
      // B has no renewal waiting: A's is never reached
      'post /v1/plan/subscription/approve-renewal': [
        { method: 'POST', url: '/v1/plan/subscription/approve-renewal', expect: [409] },
      ],
      'get /v1/plan/invoices': [list('/v1/plan/invoices')],
      'get /v1/plan/invoices/:id/pdf': [
        notFound('GET', `/v1/plan/invoices/${billingA.invoiceId}/pdf`),
      ],
      'get /v1/plan/billing-details': [list('/v1/plan/billing-details')],
      'put /v1/plan/billing-details': [
        {
          method: 'PUT',
          url: '/v1/plan/billing-details',
          body: {
            legal_name: 'B Trust',
            address_line1: '1 B Street',
            city: 'Pune',
            state_code: '27',
            country: 'IN',
          },
          expect: [200],
        },
      ],
      'get /v1/onboarding': [list('/v1/onboarding')],
      'post /v1/onboarding/start': [{ method: 'POST', url: '/v1/onboarding/start', expect: [200] }],
      'post /v1/onboarding/dismiss': [
        { method: 'POST', url: '/v1/onboarding/dismiss', expect: [200] },
      ],
      'put /v1/onboarding/steps/:step': [
        {
          method: 'PUT',
          url: '/v1/onboarding/steps/details',
          body: { state: 'done' },
          expect: [200],
        },
      ],
      'get /v1/settings/custody': [list('/v1/settings/custody')],
      'put /v1/settings/custody': [
        // B changes ITS settings; A's are checked untouched at the end
        {
          method: 'PUT',
          url: '/v1/settings/custody',
          body: { default_expected_return_days: 30, loan_reminder_days: 7 },
          expect: [200],
        },
      ],
      // ---- [M5-AUD] the audit log screen (ED-73): B's log, facets and retention hold none of A's entries, even when
      // filtered by A's ids; B changing ITS retention leaves A's untouched (checked at the end)
      'get /v1/audit-log': [
        list('/v1/audit-log?limit=200'),
        list(`/v1/audit-log?entity_id=${c.assetId}`),
        list(`/v1/audit-log?entity_type=asset&entity_id=${c.personId}`),
        list(`/v1/audit-log?actor_type=user&action=asset.created&limit=200`),
      ],
      'get /v1/audit-log/facets': [list('/v1/audit-log/facets')],
      // ---- [ED-82] the support console: B's page shows none of A's grants or sessions; B grants and revokes ITS
      // own support access (A's grant stays); the activity of A's session is a 404
      'get /v1/settings/support-access': [list('/v1/settings/support-access')],
      'post /v1/settings/support-access': [
        {
          method: 'POST',
          url: '/v1/settings/support-access',
          body: { duration: '1h' },
          // 403 on the phone pass: support access is granted in the web app only (AUDIT B.109)
          expect: [201, 403],
        },
      ],
      'delete /v1/settings/support-access': [
        { method: 'DELETE', url: '/v1/settings/support-access', expect: [204, 404, 403] },
      ],
      'get /v1/settings/support-access/sessions/:id/activity': [
        notFound('GET', `/v1/settings/support-access/sessions/${c.supportSessionId}/activity`),
      ],
      // ---- [ED-83] Contact support: B's message is B's own (nothing of A in the answer; A's rows untouched)
      'post /v1/support/requests': [
        {
          method: 'POST',
          url: '/v1/support/requests',
          body: { category: 'question', message: `Replay from B about ${c.assetId}` },
          expect: [201],
        },
      ],
      'get /v1/settings/audit-log': [list('/v1/settings/audit-log')],
      'put /v1/settings/audit-log': [
        {
          method: 'PUT',
          url: '/v1/settings/audit-log',
          body: { retention_months: 6 },
          expect: [200],
        },
      ],
      // ---- [M5-RPT] reports and dashboard (ED-72): B's reports and widgets hold none of A's rows, even when
      // filtered by A's ids; the depreciation of A's asset is a 404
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
        ].map((k) => list(`/v1/reports/${k}?limit=200&include_total=true`)),
        list(`/v1/reports/inventory?location_id=${c.locationId}&category_id=${c.categoryId}`),
        list(`/v1/reports/inventory?q=${c.assetTag}&model_id=${c.modelId}`),
        list(`/v1/reports/assets_by_assignee?person_id=${c.personId}`),
        list(`/v1/reports/checkout_history?asset_id=${c.assetId}&person_id=${c.personId}`),
        list(`/v1/reports/license_expiry?vendor_id=${c.vendorId}&include_expired=true`),
        list(`/v1/reports/cost_summary?group_by=location&department_id=${c.departmentId}`),
        list(`/v1/reports/loaners_overdue?loaner_pool_id=${c.loanerPoolId}`),
        list('/v1/reports/warranty_expiry?within_days=3650&include_expired=true'),
      ],
      // the Reports overview (2026-12-08): B's cards and series count none of A's records (numbers only, checked
      // to be zero for A's activity in test/reports/overview.e2e.test.ts)
      'get /v1/reports/overview': [
        list('/v1/reports/overview'),
        list('/v1/reports/overview?interval=week'),
      ],
      'get /v1/dashboard/counts': [list('/v1/dashboard/counts')],
      'get /v1/dashboard/expiring': [list('/v1/dashboard/expiring?days=365')],
      'get /v1/dashboard/overdue': [list('/v1/dashboard/overdue')],
      'get /v1/dashboard/activity': [list('/v1/dashboard/activity')],
      'get /v1/dashboard/low-stock': [list('/v1/dashboard/low-stock')],
      'get /v1/assets/:id/depreciation': [notFound('GET', `/v1/assets/${c.assetId}/depreciation`)],
      // ---- [M5-LIC] licences (ED-66)
      ...crud('licenses', c.licenseId, { notes: 'b was here' }),
      'get /v1/licenses': [
        list(`/v1/licenses?q=${c.markers[0]}`),
        list(`/v1/licenses?vendor_id=${c.vendorId}`),
        list(`/v1/licenses?manufacturer_id=${c.manufacturerId}`),
        list('/v1/licenses?over_assigned=false&limit=200&archived=include'),
        list('/v1/licenses?has_free_seats=true&expiring_within_days=3650&include_total=true'),
        list('/v1/licenses?expired=false&sort=expiration_date'),
      ],
      'post /v1/licenses': [
        refused('POST', '/v1/licenses', { name: 'b', seats: 1, vendor_id: c.vendorId }),
        refused('POST', '/v1/licenses', { name: 'b', seats: 1, manufacturer_id: c.manufacturerId }),
      ],
      'post /v1/licenses/:id/reveal-key': [
        notFound('POST', `/v1/licenses/${c.licenseId}/reveal-key`),
      ],
      'get /v1/licenses/:id/seats': [
        notFound('GET', `/v1/licenses/${c.licenseId}/seats?state=all`),
      ],
      'post /v1/licenses/:id/seats': [
        custody(`/v1/licenses/${c.licenseId}/seats`, { person_id: c.ownPersonId }),
        // B's own licence to A's person / A's asset: refused
        custody(`/v1/licenses/${c.ownLicenseId}/seats`, { person_id: c.personId }, [422]),
        custody(`/v1/licenses/${c.ownLicenseId}/seats`, { asset_id: c.assetId }, [422]),
      ],
      'post /v1/licenses/:id/seats/:seat_id/unassign': [
        notFound('POST', `/v1/licenses/${c.licenseId}/seats/${c.licensePersonSeatId}/unassign`, {}),
        notFound(
          'POST',
          `/v1/licenses/${c.ownLicenseId}/seats/${c.licenseAssetSeatId}/unassign`,
          {},
        ),
      ],
      'post /v1/licenses/:id/seats/:seat_id/reassign': [
        custody(`/v1/licenses/${c.licenseId}/seats/${c.licensePersonSeatId}/reassign`, {
          person_id: c.ownPersonId,
        }),
        custody(`/v1/licenses/${c.ownLicenseId}/seats/${c.licensePersonSeatId}/reassign`, {
          person_id: c.ownPersonId,
        }),
      ],
      'get /v1/people/:id/license-seats': [
        notFound('GET', `/v1/people/${c.personId}/license-seats?state=all`),
      ],
      'get /v1/assets/:id/license-seats': [
        notFound('GET', `/v1/assets/${c.assetId}/license-seats?state=all`),
      ],
      // ---- [M5-SNIPE] integrations and the Snipe-IT importer (ED-71)
      ...crud('integrations/connections', c.snipeConnectionId, { label: 'b was here' }),
      'get /v1/integrations/connections': [list('/v1/integrations/connections?limit=200')],
      'post /v1/integrations/connections': [
        {
          method: 'POST',
          url: '/v1/integrations/connections',
          body: {
            provider: 'snipeit',
            label: unique('B-conn'),
            base_url: 'https://snipe.b.example',
            token: 'DEMO-SNIPE-TOKEN',
          },
          expect: [201],
        },
      ],
      'post /v1/integrations/connections/:id/test': [
        notFound('POST', `/v1/integrations/connections/${c.snipeConnectionId}/test`, {}),
      ],
      'post /v1/integrations/snipeit/test': [
        {
          method: 'POST',
          url: '/v1/integrations/snipeit/test',
          body: { base_url: 'http://169.254.169.254', token: 'DEMO-SNIPE-TOKEN' },
          expect: [200],
        },
      ],
      'get /v1/integrations/snipeit/runs': [list('/v1/integrations/snipeit/runs?limit=200')],
      'post /v1/integrations/snipeit/runs': [
        refused('POST', '/v1/integrations/snipeit/runs', { connection_id: c.snipeConnectionId }),
      ],
      'get /v1/integrations/snipeit/runs/:id': [
        notFound('GET', `/v1/integrations/snipeit/runs/${c.snipeRunId}`),
      ],
      'post /v1/integrations/snipeit/runs/:id/dry-run': [
        notFound('POST', `/v1/integrations/snipeit/runs/${c.snipeRunId}/dry-run`, {}),
      ],
      'post /v1/integrations/snipeit/runs/:id/commit': [
        custody(`/v1/integrations/snipeit/runs/${c.snipeRunId}/commit`, {
          dry_run_digest: 'a'.repeat(64),
        }),
      ],
      'post /v1/integrations/snipeit/runs/:id/cancel': [
        notFound('POST', `/v1/integrations/snipeit/runs/${c.snipeRunId}/cancel`, {}),
      ],
      'post /v1/integrations/snipeit/runs/:id/resume': [
        notFound('POST', `/v1/integrations/snipeit/runs/${c.snipeRunId}/resume`, {}),
      ],
      // ---- [M5-HOOK] webhooks (ED-74): A's endpoint and delivery are invisible to B
      ...crud('webhooks', c.webhookId, { description: 'b was here' }),
      'get /v1/webhooks': [list('/v1/webhooks?limit=200')],
      'post /v1/webhooks': [
        // B adds ITS endpoint (201; 422 when the test machine cannot resolve the name)
        {
          method: 'POST',
          url: '/v1/webhooks',
          body: { url: 'https://hooks.b.example/x', events: ['asset.created'] },
          expect: [201, 422],
        },
      ],
      'get /v1/webhooks/event-types': [list('/v1/webhooks/event-types')],
      'post /v1/webhooks/:id/pause': [notFound('POST', `/v1/webhooks/${c.webhookId}/pause`, {})],
      'post /v1/webhooks/:id/resume': [notFound('POST', `/v1/webhooks/${c.webhookId}/resume`, {})],
      'post /v1/webhooks/:id/rotate-secret': [
        notFound('POST', `/v1/webhooks/${c.webhookId}/rotate-secret`, {}),
      ],
      'post /v1/webhooks/:id/test': [notFound('POST', `/v1/webhooks/${c.webhookId}/test`, {})],
      'get /v1/webhooks/:id/deliveries': [
        notFound('GET', `/v1/webhooks/${c.webhookId}/deliveries`),
      ],
      'get /v1/webhooks/:id/deliveries/:deliveryId': [
        notFound('GET', `/v1/webhooks/${c.webhookId}/deliveries/${c.webhookDeliveryId}`),
      ],
      'post /v1/webhooks/:id/deliveries/:deliveryId/replay': [
        notFound(
          'POST',
          `/v1/webhooks/${c.webhookId}/deliveries/${c.webhookDeliveryId}/replay`,
          {},
        ),
      ],
      // ---- [V1.1-3] Slack and Teams channels (ED-108): A's channel is invisible to B
      ...crud('notification-channels', c.channelId, { name: 'b was here' }),
      'get /v1/notification-channels': [list('/v1/notification-channels')],
      // an http link is refused before anything is looked up or sent
      'post /v1/notification-channels': [
        {
          method: 'POST',
          url: '/v1/notification-channels',
          body: { name: 'B own', app: 'slack', url: 'http://hooks.b.example/x' },
          expect: [422],
        },
      ],
      'post /v1/notification-channels/test': [
        {
          method: 'POST',
          url: '/v1/notification-channels/test',
          body: { app: 'slack', url: 'http://hooks.b.example/x' },
          expect: [422],
        },
      ],
      'post /v1/notification-channels/:id/pause': [
        notFound('POST', `/v1/notification-channels/${c.channelId}/pause`, {}),
      ],
      'post /v1/notification-channels/:id/resume': [
        notFound('POST', `/v1/notification-channels/${c.channelId}/resume`, {}),
      ],
      'post /v1/notification-channels/:id/test': [
        notFound('POST', `/v1/notification-channels/${c.channelId}/test`, {}),
      ],
      'get /v1/settings/expiry-alerts': [list('/v1/settings/expiry-alerts')],
      'put /v1/settings/expiry-alerts': [
        // B changes ITS settings; A's are checked untouched at the end
        {
          method: 'PUT',
          url: '/v1/settings/expiry-alerts',
          body: { license_days: [90], warranty_days: [] },
          expect: [200],
        },
      ],
      // ---- M2 wave 1: people
      ...crud('people', c.personId, { notes: 'b was here' }),
      'get /v1/people': [
        list(`/v1/people?q=${c.personEmail}`),
        list(`/v1/people?location_id=${c.locationId}`),
        list(`/v1/people?department_id=${c.departmentId}`),
        list('/v1/people?limit=200&archived=include'),
      ],
      'post /v1/people': [
        refused('POST', '/v1/people', { display_name: unique('X'), location_id: c.locationId }),
        refused('POST', '/v1/people', { display_name: unique('X'), department_id: c.departmentId }),
        {
          method: 'POST',
          url: '/v1/people',
          body: { display_name: unique('B-own'), email: `${unique('b-own')}@replay.example` },
          expect: [201],
        },
      ],
      // ---- M2-USR-03: link and unlink a person and a login account (ED-22)
      'post /v1/people/:id/link-user': [
        notFound('POST', `/v1/people/${c.personId}/link-user`, { user_id: c.userId }),
        // B's own person to A's login account: there is no such account in B
        refused('POST', `/v1/people/${c.ownPersonId}/link-user`, { user_id: c.userId }),
      ],
      'delete /v1/people/:id/link-user': [notFound('DELETE', `/v1/people/${c.personId}/link-user`)],
      // 0.8.5 (F-8): an Administrator asks for the erasure of another organisation's person: not found
      'post /v1/people/:id/erase': [notFound('POST', `/v1/people/${c.personId}/erase`)],
      'get /v1/people/:id/assignments': [
        notFound('GET', `/v1/people/${c.personId}/assignments?state=all`),
      ],
      'get /v1/people/:id/history': [notFound('GET', `/v1/people/${c.personId}/history`)],
      // ---- [M2-W2 ACC]: BEGIN accessories and consumables
      ...crud('accessories', c.accessoryId, { notes: 'b was here' }),
      'get /v1/accessories': [
        list(`/v1/accessories?q=${c.markers[0]}`),
        list(`/v1/accessories?category_id=${c.accessoryCategoryId}`),
        list(`/v1/accessories?location_id=${c.locationId}`),
        list('/v1/accessories?low_stock=true&limit=200&archived=include'),
      ],
      'post /v1/accessories': [
        // A's category / location: refused, nothing created in A
        refused('POST', '/v1/accessories', {
          category_id: c.accessoryCategoryId,
          name: unique('X'),
          qty_total: 1,
        }),
        refused('POST', '/v1/accessories', {
          category_id: c.accessoryCategoryId,
          location_id: c.locationId,
          name: unique('X'),
          qty_total: 1,
        }),
      ],
      'post /v1/accessories/:id/checkout': [
        custody(`/v1/accessories/${c.accessoryId}/checkout`, { person_id: c.personId }),
        // B's own accessory to A's person / into A's location / onto A's asset: refused
        custody(`/v1/accessories/${c.ownAccessoryId}/checkout`, { person_id: c.personId }, [422]),
        custody(
          `/v1/accessories/${c.ownAccessoryId}/checkout`,
          { location_id: c.locationId },
          [422],
        ),
        custody(
          `/v1/accessories/${c.ownAccessoryId}/checkout`,
          { target_asset_id: c.assetId },
          [422],
        ),
      ],
      'post /v1/accessories/:id/checkin': [
        custody(`/v1/accessories/${c.accessoryId}/checkin`, {
          assignment_id: c.accessoryAssignmentId,
        }),
        // A's assignment on B's own accessory: not a valid reference
        custody(
          `/v1/accessories/${c.ownAccessoryId}/checkin`,
          { assignment_id: c.accessoryAssignmentId },
          [422],
        ),
      ],
      'get /v1/accessories/:id/assignments': [
        notFound('GET', `/v1/accessories/${c.accessoryId}/assignments?state=all`),
      ],
      ...crud('consumables', c.consumableId, { notes: 'b was here' }),
      'get /v1/consumables': [
        list(`/v1/consumables?q=${c.markers[0]}`),
        list(`/v1/consumables?category_id=${c.consumableCategoryId}`),
        list(`/v1/consumables?location_id=${c.locationId}`),
        list('/v1/consumables?low_stock=true&limit=200&archived=include'),
      ],
      'post /v1/consumables': [
        refused('POST', '/v1/consumables', {
          category_id: c.consumableCategoryId,
          name: unique('X'),
          initial_qty: 5,
        }),
        refused('POST', '/v1/consumables', {
          category_id: c.consumableCategoryId,
          location_id: c.locationId,
          name: unique('X'),
        }),
      ],
      'get /v1/consumables/:id/movements': [
        notFound('GET', `/v1/consumables/${c.consumableId}/movements`),
        // B's own consumable filtered by A's person: nothing of A's comes back
        {
          method: 'GET',
          url: `/v1/consumables/${c.ownConsumableId}/movements?person_id=${c.personId}`,
          expect: [200],
        },
      ],
      'post /v1/consumables/:id/movements': [
        custody(`/v1/consumables/${c.consumableId}/movements`, {
          qty_delta: -1,
          reason: 'issue',
        }),
        custody(
          `/v1/consumables/${c.consumableId}/movements`,
          { qty_delta: 5, reason: 'receive' },
          [404],
        ),
        // B's own consumable issued to A's person: refused
        custody(
          `/v1/consumables/${c.ownConsumableId}/movements`,
          { qty_delta: 1, reason: 'receive', person_id: c.personId },
          [422],
        ),
      ],
      'get /v1/people/:id/stock-movements': [
        notFound('GET', `/v1/people/${c.personId}/stock-movements`),
      ],
      // ---- [M2-W2 ACC]: END
      // ---- M2 wave 1: custody, history, moves, lifecycle actions
      'post /v1/assets/:id/checkout': [
        custody(`/v1/assets/${c.assetId}/checkout`, { person_id: c.personId }),
        // B's own asset to A's person / into A's location / onto A's asset: refused
        custody(`/v1/assets/${c.ownAssetId}/checkout`, { person_id: c.personId }, [422]),
        custody(`/v1/assets/${c.ownAssetId}/checkout`, { location_id: c.locationId }, [422]),
        custody(`/v1/assets/${c.ownAssetId}/checkout`, { target_asset_id: c.assetId }, [422]),
      ],
      'post /v1/assets/:id/checkin': [custody(`/v1/assets/${c.assetId}/checkin`, {})],
      'post /v1/assets/:id/transfer': [
        custody(`/v1/assets/${c.assetId}/transfer`, { person_id: c.personId }),
        custody(`/v1/assets/${c.ownAssetId}/transfer`, { person_id: c.personId }, [422]),
      ],
      // M2-UX-02: undo of a custody action (ED-23): A's asset is a 404 for B whatever the headers
      'post /v1/assets/:id/undo-custody': [
        {
          ...custody(`/v1/assets/${c.assetId}/undo-custody`, {
            assignment_id: c.accessoryAssignmentId,
          }),
          headers: {
            'idempotency-key': `replay-undo-${Date.now()}-${keyN++}`,
            'if-match': 'W/"1"',
          },
        },
      ],
      // [V1.1-6] the receiver's confirmation of A's hand-over (ED-109)
      'get /v1/assignments/:id/receipt': [notFound('GET', `/v1/assignments/${c.loanId}/receipt`)],
      'post /v1/assignments/:id/receipt/confirm-here': [
        custody(`/v1/assignments/${c.loanId}/receipt/confirm-here`, {
          answer: 'confirmed',
          typed_name: 'Replay',
          device: 'web',
        }),
      ],
      'post /v1/assignments/:id/receipt/sorted': [
        custody(`/v1/assignments/${c.loanId}/receipt/sorted`, {}),
      ],
      'post /v1/assignments/:id/receipt/send-link': [
        custody(`/v1/assignments/${c.loanId}/receipt/send-link`, {}),
      ],
      // public, no tenant id in the request: an id of A is not a token
      'get /v1/receipt-links/:token': [notFound('GET', `/v1/receipt-links/${c.loanId}`)],
      'post /v1/receipt-links/answer': [
        notFound('POST', '/v1/receipt-links/answer', { token: c.loanId, answer: 'confirmed' }),
      ],
      'get /v1/assets/:id/assignments': [notFound('GET', `/v1/assets/${c.assetId}/assignments`)],
      'get /v1/assets/:id/history': [notFound('GET', `/v1/assets/${c.assetId}/history`)],
      'post /v1/assets/:id/move': [
        notFound('POST', `/v1/assets/${c.assetId}/move`, { location_id: null }),
        refused('POST', `/v1/assets/${c.ownAssetId}/move`, { location_id: c.locationId }),
      ],
      'post /v1/assets/bulk-move': [
        {
          method: 'POST',
          url: '/v1/assets/bulk-move',
          body: { ids: [c.assetId], location_id: null },
          expect: [200],
        },
      ],
      'post /v1/assets/:id/dispose': [
        notFound('POST', `/v1/assets/${c.assetId}/dispose`, { reason: 'scrapped' }),
      ],
      'post /v1/assets/:id/mark-lost': [notFound('POST', `/v1/assets/${c.assetId}/mark-lost`, {})],
      'post /v1/assets/:id/mark-found': [
        notFound('POST', `/v1/assets/${c.assetId}/mark-found`, {}),
      ],
      // ---- M2 wave 2: repairs (M2-MNT-01)
      'get /v1/repairs': [
        list('/v1/repairs?limit=200&archived=include'),
        list(`/v1/repairs?asset_id=${c.repairAssetId}`),
        list(`/v1/repairs?vendor_id=${c.vendorId}&status=open,in_progress`),
      ],
      'post /v1/repairs': [
        // A's asset, A's vendor, A's status label: none exist in B
        refused('POST', '/v1/repairs', { asset_id: c.repairAssetId, title: 'b was here' }),
        refused('POST', '/v1/repairs', {
          asset_id: c.ownAssetId,
          title: 'b was here',
          vendor_id: c.vendorId,
          performed_by_person_id: c.personId,
          set_status_id: c.statusLabelId,
        }),
      ],
      'get /v1/repairs/:id': [notFound('GET', `/v1/repairs/${c.repairId}`)],
      'patch /v1/repairs/:id': [
        notFound('PATCH', `/v1/repairs/${c.repairId}`, { description: 'b was here' }),
      ],
      'delete /v1/repairs/:id': [notFound('DELETE', `/v1/repairs/${c.repairId}`)],
      'post /v1/repairs/:id/complete': [
        notFound('POST', `/v1/repairs/${c.repairId}/complete`, {
          resolution_notes: 'b was here',
        }),
      ],
      'get /v1/assets/:id/repair-summary': [
        notFound('GET', `/v1/assets/${c.repairAssetId}/repair-summary`),
      ],
      // ---- M2 wave 2: notifications (M2-NOT-01)
      'get /v1/notifications': [
        list('/v1/notifications?limit=200'),
        list('/v1/notifications?unread=true'),
      ],
      'get /v1/notifications/unread-count': [list('/v1/notifications/unread-count')],
      'post /v1/notifications/read-all': [
        { method: 'POST', url: '/v1/notifications/read-all', body: {}, expect: [200] },
      ],
      'post /v1/notifications/:id/read': [
        notFound('POST', `/v1/notifications/${c.notificationId}/read`, {}),
      ],
      'get /v1/notification-preferences': [list('/v1/notification-preferences')],
      'put /v1/notification-preferences/:type': [
        // B changes ITS preference; A's is checked untouched at the end
        {
          method: 'PUT',
          url: '/v1/notification-preferences/export.completed',
          body: { in_app: false, email: 'off' },
          expect: [200],
        },
      ],
      'get /v1/notification-rules': [list('/v1/notification-rules')],
      'put /v1/notification-rules/:type': [
        {
          method: 'PUT',
          url: '/v1/notification-rules/consumable.low_stock',
          body: { enabled: false },
          expect: [200],
        },
      ],
      'get /v1/notification-deliveries': [
        list('/v1/notification-deliveries?limit=200'),
        list(`/v1/notification-deliveries?user_id=${c.userId}`),
      ],
      // ---- M2 wave 2: saved views (M2-REG-01)
      'get /v1/saved-views': [
        list('/v1/saved-views?limit=200'),
        list('/v1/saved-views?scope=shared'),
      ],
      'post /v1/saved-views': [
        { method: 'POST', url: '/v1/saved-views', body: { name: unique('B-own') }, expect: [201] },
      ],
      'get /v1/saved-views/:id': [
        notFound('GET', `/v1/saved-views/${c.sharedViewId}`),
        notFound('GET', `/v1/saved-views/${c.privateViewId}`),
      ],
      'patch /v1/saved-views/:id': [
        notFound('PATCH', `/v1/saved-views/${c.sharedViewId}`, { name: 'b was here' }),
      ],
      'delete /v1/saved-views/:id': [notFound('DELETE', `/v1/saved-views/${c.sharedViewId}`)],
      'put /v1/saved-views/:id/sharing': [
        notFound('PUT', `/v1/saved-views/${c.privateViewId}/sharing`, { shared: true }),
      ],
      // ---- M2 wave 2: exports (M2-REG-02)
      'get /v1/exports': [list('/v1/exports?limit=200')],
      'post /v1/exports': [
        // B exports: accepted, and the worker only ever reads B's rows
        {
          method: 'POST',
          url: '/v1/exports',
          body: { resource: 'assets', filters: { q: 'no-such-asset-in-b' } },
          expect: [202],
        },
        // [M5-AUD] B exports its audit log: accepted, the worker only ever reads B's entries
        {
          method: 'POST',
          url: '/v1/exports',
          body: { resource: 'audit_log', filters: { entity_type: 'asset' } },
          // 409 on a later pass (the API key, ED-75): B's earlier exports still wait (at most 5 at a time)
          expect: [202, 409],
        },
      ],
      'get /v1/exports/:id': [notFound('GET', `/v1/exports/${c.exportId}`)],
      // ---- M4-SHA-02 (ED-63): B's own data export is accepted (the worker reads only B's rows); A's is unknown
      'get /v1/data-exports': [list('/v1/data-exports?limit=100')],
      'post /v1/data-exports': [
        // 409 on the second pass (mobile bearer): B's first export is still queued, one at a time
        { method: 'POST', url: '/v1/data-exports', body: {}, expect: [202, 409] },
      ],
      'get /v1/data-exports/:id': [notFound('GET', `/v1/data-exports/${c.dataExportId}`)],
      'post /v1/data-exports/:id/download': [
        notFound('POST', `/v1/data-exports/${c.dataExportId}/download`, {}),
      ],
      // ---- [STK] stocktakes (M3-STK-01): A's sessions, items and places are unknown to B
      'get /v1/stocktakes': [
        list('/v1/stocktakes?limit=200'),
        list(`/v1/stocktakes?location_id=${c.locationId}`),
        list('/v1/stocktakes?status=open,in_progress,completed,cancelled&limit=200'),
      ],
      'post /v1/stocktakes': [
        refused('POST', '/v1/stocktakes', { location_id: c.locationId }),
        refused('POST', '/v1/stocktakes', { category_id: c.categoryId }),
        refused('POST', '/v1/stocktakes', { saved_view_id: c.sharedViewId }),
        {
          method: 'POST',
          url: '/v1/stocktakes',
          body: { saved_view_id: c.privateViewId, name: unique('B') },
          expect: [422],
        },
      ],
      'get /v1/stocktakes/:id': [
        notFound('GET', `/v1/stocktakes/${c.stocktakeId}`),
        notFound('GET', `/v1/stocktakes/${c.openStocktakeId}`),
      ],
      'get /v1/stocktakes/:id/variance': [
        notFound('GET', `/v1/stocktakes/${c.stocktakeId}/variance`),
      ],
      'get /v1/stocktakes/:id/items': [
        notFound('GET', `/v1/stocktakes/${c.stocktakeId}/items`),
        notFound('GET', `/v1/stocktakes/${c.openStocktakeId}/items?variance=true`),
      ],
      'post /v1/stocktakes/:id/scans': [
        custody(`/v1/stocktakes/${c.openStocktakeId}/scans`, { code: c.assetTag }),
        custody(`/v1/stocktakes/${c.openStocktakeId}/scans`, { code: c.labelCode }),
      ],
      'post /v1/stocktakes/:id/items/:item_id/mark': [
        notFound('POST', `/v1/stocktakes/${c.openStocktakeId}/items/${c.stocktakeItemId}/mark`, {
          result: 'missing',
        }),
      ],
      'post /v1/stocktakes/:id/items/:item_id/flag': [
        notFound('POST', `/v1/stocktakes/${c.openStocktakeId}/items/${c.stocktakeItemId}/flag`, {
          flagged: true,
        }),
        notFound('POST', `/v1/stocktakes/${c.stocktakeId}/items/${c.stocktakeItemId}/flag`, {
          flagged: false,
        }),
      ],
      'post /v1/stocktakes/:id/complete': [
        custody(`/v1/stocktakes/${c.openStocktakeId}/complete`, { missing_action: 'mark_lost' }),
        custody(`/v1/stocktakes/${c.openStocktakeId}/complete`, {
          resolutions: [{ item_id: c.stocktakeItemId, action: 'check_in' }],
        }),
      ],
      'post /v1/stocktakes/:id/cancel': [
        notFound('POST', `/v1/stocktakes/${c.openStocktakeId}/cancel`, {}),
      ],
      // ---- M2 wave 3: imports (M2-IMP-01..07)
      'get /v1/imports/presets': [list('/v1/imports/presets')],
      'get /v1/imports/presets/:key/template': [
        list('/v1/imports/presets/assets/template?format=csv'),
        list('/v1/imports/presets/google_admin_chromeos/template?format=xlsx'),
      ],
      'get /v1/imports': [list('/v1/imports?limit=200')],
      'post /v1/imports': [
        { method: 'POST', url: '/v1/imports', body: { entity_type: 'person' }, expect: [201] },
      ],
      'get /v1/imports/:id': [notFound('GET', `/v1/imports/${c.importId}`)],
      'patch /v1/imports/:id': [
        notFound('PATCH', `/v1/imports/${c.importId}`, { options: { on_match: 'update' } }),
      ],
      'post /v1/imports/:id/analyze': [
        notFound('POST', `/v1/imports/${c.importId}/analyze`, {
          file_attachment_id: c.attachmentId,
        }),
      ],
      'post /v1/imports/:id/apply-template': [
        notFound('POST', `/v1/imports/${c.importId}/apply-template`, {
          template_id: c.importTemplateId,
        }),
      ],
      'get /v1/imports/:id/values': [
        notFound('GET', `/v1/imports/${c.importId}/values?field=category`),
      ],
      'post /v1/imports/:id/dry-run': [notFound('POST', `/v1/imports/${c.importId}/dry-run`, {})],
      'get /v1/imports/:id/rows': [notFound('GET', `/v1/imports/${c.importId}/rows`)],
      'get /v1/imports/:id/errors.csv': [notFound('GET', `/v1/imports/${c.importId}/errors.csv`)],
      'post /v1/imports/:id/commit': [
        custody(`/v1/imports/${c.importId}/commit`, { dry_run_digest: 'a'.repeat(64) }),
      ],
      'post /v1/imports/:id/cancel': [notFound('POST', `/v1/imports/${c.importId}/cancel`, {})],
      'get /v1/import-templates': [list('/v1/import-templates?limit=200')],
      'post /v1/import-templates': [
        {
          method: 'POST',
          url: '/v1/import-templates',
          body: {
            name: unique('B-tpl'),
            entity_type: 'asset',
            columns: [{ header: 'Serial', target: 'serial' }],
          },
          expect: [201],
        },
        refused('POST', '/v1/import-templates', {
          name: unique('B-from'),
          from_import_id: c.importId,
        }),
      ],
      'get /v1/import-templates/:id': [
        notFound('GET', `/v1/import-templates/${c.importTemplateId}`),
      ],
      'patch /v1/import-templates/:id': [
        notFound('PATCH', `/v1/import-templates/${c.importTemplateId}`, { name: 'b was here' }),
      ],
      'delete /v1/import-templates/:id': [
        notFound('DELETE', `/v1/import-templates/${c.importTemplateId}`),
      ],
      // ---- access
      'get /v1/users': [list('/v1/users?limit=200')],
      'post /v1/users': [
        refused('POST', '/v1/users', {
          email: 'x@y.example',
          display_name: 'x',
          role_assignments: [{ role_id: c.roleId }],
        }),
      ],
      'get /v1/users/:id': [notFound('GET', `/v1/users/${c.userId}`)],
      'patch /v1/users/:id': [
        notFound('PATCH', `/v1/users/${c.userId}`, { display_name: 'b was here' }),
      ],
      'delete /v1/users/:id': [notFound('DELETE', `/v1/users/${c.userId}`)],
      'delete /v1/users/:id/invitation': [
        notFound('DELETE', `/v1/users/${c.invitedUserId}/invitation`),
      ],
      'post /v1/users/:id/invitation/resend': [
        notFound('POST', `/v1/users/${c.invitedUserId}/invitation/resend`),
      ],
      'post /v1/users/:id/role-assignments': [
        {
          ...notFound('POST', `/v1/users/${c.userId}/role-assignments`, { role_id: c.roleId }),
          headers: { 'if-match': '*' },
        },
      ],
      'delete /v1/users/:id/role-assignments/:assignment_id': [
        notFound(
          'DELETE',
          `/v1/users/${c.userId}/role-assignments/0194a000-0000-7000-8000-000000000001`,
        ),
      ],
      'delete /v1/users/:id/mfa': [notFound('DELETE', `/v1/users/${c.userId}/mfa`)],
      // ED-80: an Administrator's deletion of another organisation's login
      'get /v1/users/:id/deletion': [notFound('GET', `/v1/users/${c.userId}/deletion`)],
      'post /v1/users/:id/deletion': [notFound('POST', `/v1/users/${c.userId}/deletion`)],
      'delete /v1/users/:id/deletion': [notFound('DELETE', `/v1/users/${c.userId}/deletion`)],
      'get /v1/users/:id/sessions': [notFound('GET', `/v1/users/${c.userId}/sessions`)],
      'delete /v1/users/:id/sessions/:session_id': [
        notFound('DELETE', `/v1/users/${c.userId}/sessions/${c.sessionId}`),
      ],
      'get /v1/roles': [list('/v1/roles')],
      'get /v1/companies': [list('/v1/companies')],
      'get /v1/api-keys': [list('/v1/api-keys')],
      'post /v1/api-keys': [
        {
          method: 'POST',
          url: '/v1/api-keys',
          body: { name: 'b-own', scopes: ['asset:read'] },
          expect: [201],
        },
      ],
      'get /v1/api-keys/:id': [notFound('GET', `/v1/api-keys/${c.apiKeyId}`)],
      'delete /v1/api-keys/:id': [notFound('DELETE', `/v1/api-keys/${c.apiKeyId}`)],
      'delete /v1/auth/sessions/:id': [notFound('DELETE', `/v1/auth/sessions/${c.sessionId}`)],
    };
  };

  /** Routes with no tenant-owned resource id in the request, with the reason they are exempt. */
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
    // ED-110: "Reset demo data" (test/sales-demo/demo-reset-operator): only the organisation marked as the sales demo
    'post /v1/operator/organisations/:id/demo-reset':
      'operator console (ED-58, ED-110): no tenant credential is accepted, refused for every organisation but the sales demo one (test/sales-demo/demo-reset-operator)',
    'get /v1/operator/organisations/:id/demo-reset':
      'operator console (ED-58, ED-110): no tenant credential is accepted, control-plane rows only (test/sales-demo/demo-reset-operator)',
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
      "public, Razorpay's webhook (ED-79, deprecated in ED-85): no tenant credential; the signature over the raw body is the credential and a payment is looked up in this server's own records, never by the payload's notes (test/billing/razorpay)",
    'post /v1/billing/webhooks/:providerId':
      "public, a payment provider's webhook (ED-85): no tenant credential; the provider's signature over the raw body is the credential and a payment is looked up in this server's own records per provider, its state fetched from the provider (test/billing/payments, test/billing/razorpay)",
    'post /v1/billing/checkout-return/:checkoutId':
      "public, the browser's way back from PayU's hosted page (ED-85 phase 2): no tenant credential; PayU's reverse hash over this server's own txnid and amount, then verify_payment asked of PayU, are the credential; it only marks that payment paid and redirects to the web app (test/billing/payu)",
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
    'get /healthz': 'probe: no tenant data',
    'get /readyz': 'probe: no tenant data',
    'get /v1/health': 'probe: no tenant data',
    'get /v1/version': 'probe: no tenant data',
    'get /v1/capabilities': 'probe: server capabilities, no tenant data (M3-MOB-03)',
    'post /v1/auth/mobile/authorize':
      'pre-tenant: the credential in the body selects the tenant (mobile sign-in, ED-44)',
    'post /v1/auth/mobile/authorize/mfa': 'pre-tenant: bound to the mobile login challenge',
    'post /v1/auth/mobile/token':
      'pre-tenant: the single-use code or the refresh token is the credential (test/auth/mobile-auth)',
    'post /v1/auth/mobile/revoke':
      'pre-tenant: the token is the credential; ends only its own sign-in',
    'get /v1/openapi.json': 'public contract document: no tenant data',
    'post /v1/auth/login': 'pre-tenant: the credential in the body selects the tenant',
    'post /v1/auth/mfa/verify': 'pre-tenant: bound to the login challenge of the caller',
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
    'post /v1/auth/password/forgot':
      'pre-tenant: always answers the same, no lookup result is revealed',
    'post /v1/auth/password/reset': 'pre-tenant: the single-use token is the credential',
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
    'put /v1/files/:token':
      'capability URL: the HMAC-signed token is the credential and names one object key; covered by test/files',
    'get /v1/files/:token':
      'capability URL: the HMAC-signed token is the credential and names one object key; covered by test/files',
    'get /v1/auth/me': 'principal-scoped: describes the caller only',
    'patch /v1/auth/me': "principal-scoped: the caller's own preferences (ED-84)",
    'post /v1/auth/logout': "principal-scoped: ends the caller's own session",
    'get /v1/auth/sessions': "principal-scoped: lists the caller's own sessions",
    'delete /v1/auth/sessions': "principal-scoped: revokes the caller's other sessions",
    // M6-MOBL-03 (ED-95): the phone's push token belongs to the caller's own sign-in (test/push)
    'get /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
    'put /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
    'delete /v1/auth/push-device': "principal-scoped: the caller's own sign-in",
    'delete /v1/auth/mfa': "principal-scoped: the caller's own factor",
    'post /v1/auth/mfa/enrol': "principal-scoped: the caller's own factor",
    'post /v1/auth/mfa/enrol/confirm': "principal-scoped: the caller's own factor",
    'post /v1/auth/mfa/recovery-codes/regenerate': "principal-scoped: the caller's own codes",
    'get /v1/auth/organisations':
      "principal-scoped: the caller's own logins only (test/auth/organisation-switch, ED-59)",
    'post /v1/auth/switch':
      "principal-scoped: only to a login of the caller's own email (test/auth/organisation-switch, ED-59)",
    'post /v1/auth/mobile/switch':
      "principal-scoped: only to a login of the caller's own email (test/auth/organisation-switch, ED-59)",
    'get /v1/auth/me/deletion':
      "principal-scoped: the caller's own login and the caller's own email's logins (test/auth/account-deletion, ED-80)",
    'post /v1/auth/me/deletion':
      "principal-scoped: deletes the caller's own login; other organisations only by a link mailed to the caller's own email (test/auth/account-deletion, ED-80)",
    'post /v1/auth/account-deletion/confirm':
      'pre-tenant: the single-use mailed link is the credential and names one login (test/auth/account-deletion, ED-80)',
    'post /v1/auth/account-deletion/cancel':
      'pre-tenant: the single-use mailed link is the credential and names one login (test/auth/account-deletion, ED-80)',
    'get /v1/auth/new-organisation':
      "principal-scoped: the caller's own email and its open invitations into OTHER organisations (test/signup, ED-78)",
    'post /v1/auth/new-organisation':
      'principal-scoped: creates a NEW organisation for the caller, then a switch of their own email (test/signup, ED-78, ED-59)',
    'post /v1/auth/new-organisation/join':
      "principal-scoped: joins only an invitation of the caller's own email, then a switch (test/signup, ED-78, ED-59)",
  };

  const b = () => B.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    A = await createTenant(app, tenancy, 'replaya');
    B = await createTenant(app, tenancy, 'replayb');
    const a = A.admin;
    const marker = unique('isoA').replace(/-/g, '');
    const category = (
      await a.post('/v1/categories', { name: `${marker} category`, tag_prefix: 'ISA-' })
    ).body;
    const manufacturer = (await a.post('/v1/manufacturers', { name: `${marker} maker` })).body;
    const model = (
      await a.post('/v1/models', {
        category_id: category.id,
        manufacturer_id: manufacturer.id,
        name: `${marker} model`,
      })
    ).body;
    const vendor = (await a.post('/v1/vendors', { name: `${marker} vendor` })).body;
    const label = (
      await a.post('/v1/status-labels', { name: `${marker} label`, state_type: 'pending' })
    ).body;
    const field = (
      await a.post('/v1/custom-fields', {
        category_id: category.id,
        key: 'tier',
        label: 'Tier',
        data_type: 'text',
      })
    ).body;
    const asset = (
      await a.post('/v1/assets', {
        category_id: category.id,
        model_id: model.id,
        vendor_id: vendor.id,
        name: `${marker} asset`,
        serial: `${marker}-serial`,
        custom_data: { tier: 'gold' },
      })
    ).body;
    // M2 wave 1: a location, a person, and a checked-out asset in A; an asset in B
    const locationName = `${marker} hall`;
    const location = (await a.post('/v1/locations', { name: locationName, kind: 'site' })).body;
    const personEmail = `${marker}-person@replay.example`;
    const person = (
      await a.post('/v1/people', {
        display_name: `${marker} person`,
        email: personEmail,
        employee_ref: `E-${marker}`,
        location_id: location.id,
      })
    ).body;
    // [DEPT] BEGIN a department of A, with A's person and A's asset in it; one department of B
    const departmentName = `${marker} dept`;
    const department = (
      await a.post('/v1/departments', {
        name: departmentName,
        code: `${marker}-D`,
        manager_person_id: person.id,
      })
    ).body;
    await a.patch(
      `/v1/people/${person.id}`,
      { department_id: department.id },
      { headers: { 'if-match': String((await a.get(`/v1/people/${person.id}`)).headers.etag) } },
    );
    await a.patch(
      `/v1/assets/${asset.id}`,
      { department_id: department.id },
      { headers: { 'if-match': String((await a.get(`/v1/assets/${asset.id}`)).headers.etag) } },
    );
    const ownDepartment = (await b().post('/v1/departments', { name: unique('B-dept') })).body;
    // [DEPT] END
    const bCategory = (await b().post('/v1/categories', { name: unique('B-cat') })).body;
    const bAsset = (await b().post('/v1/assets', { category_id: bCategory.id })).body;
    // [LOAN] BEGIN A's pool with a device on loan to A's person; a pool, a person and a device of B
    const loanerPoolName = `${marker} pool`;
    const loanerPool = (
      await a.post('/v1/loaner-pools', { name: loanerPoolName, home_location_id: location.id })
    ).body;
    const loanerAsset = (
      await a.post('/v1/assets', {
        category_id: category.id,
        asset_tag: `${marker}-LOAN`,
        serial: `${marker}-loan-sn`,
      })
    ).body;
    await a.post(`/v1/loaner-pools/${loanerPool.id}/members`, { asset_id: loanerAsset.id });
    const loan = (
      await a.post(
        `/v1/loaner-pools/${loanerPool.id}/checkout`,
        { person_id: person.id, asset_id: loanerAsset.id },
        { headers: { 'idempotency-key': `seed-loan-${marker}` } },
      )
    ).body;
    const bPool = (await b().post('/v1/loaner-pools', { name: unique('B-pool') })).body;
    const bPerson = (await b().post('/v1/people', { display_name: unique('B-kid') })).body;
    const bLoanerAsset = (await b().post('/v1/assets', { category_id: bCategory.id })).body;
    await b().post(`/v1/loaner-pools/${bPool.id}/members`, { asset_id: bLoanerAsset.id });
    // [LOAN] END
    await a.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person.id, note: `${marker} note` },
      { headers: { 'idempotency-key': `seed-checkout-${marker}` } },
    );
    // [M2-W2 ACC]: BEGIN an accessory (with units out) and a consumable (with a movement) in A; one of each in B
    const accCategory = (
      await a.post('/v1/categories', { name: `${marker} acc category`, kind: 'accessory' })
    ).body;
    const accessory = (
      await a.post('/v1/accessories', {
        category_id: accCategory.id,
        name: `${marker} charger`,
        qty_total: 5,
        location_id: location.id,
      })
    ).body;
    const accAssignment = (
      await a.post(
        `/v1/accessories/${accessory.id}/checkout`,
        { person_id: person.id, quantity: 2 },
        { headers: { 'idempotency-key': `seed-acc-checkout-${marker}` } },
      )
    ).body;
    const conCategory = (
      await a.post('/v1/categories', { name: `${marker} con category`, kind: 'consumable' })
    ).body;
    const consumable = (
      await a.post('/v1/consumables', {
        category_id: conCategory.id,
        name: `${marker} toner`,
        initial_qty: 4,
        location_id: location.id,
      })
    ).body;
    await a.post(
      `/v1/consumables/${consumable.id}/movements`,
      { qty_delta: -1, reason: 'issue', person_id: person.id },
      { headers: { 'idempotency-key': `seed-con-issue-${marker}` } },
    );
    const bAccCategory = (
      await b().post('/v1/categories', { name: unique('B-acc'), kind: 'accessory' })
    ).body;
    const bConCategory = (
      await b().post('/v1/categories', { name: unique('B-con'), kind: 'consumable' })
    ).body;
    const bAccessory = (
      await b().post('/v1/accessories', {
        category_id: bAccCategory.id,
        name: unique('B-charger'),
        qty_total: 3,
      })
    ).body;
    const bConsumable = (
      await b().post('/v1/consumables', { category_id: bConCategory.id, name: unique('B-toner') })
    ).body;
    // [M2-W2 ACC]: END
    // [M5-LIC]: A's licence with a key and two seats; B's own licence
    const licenseKey = `${marker}-KEY-ABCD-1234`;
    const license = (
      await a.post('/v1/licenses', {
        name: `${marker} office suite`,
        seats: 5,
        key: licenseKey,
        vendor_id: vendor.id,
        manufacturer_id: manufacturer.id,
        expiration_date: '2099-12-31',
      })
    ).body;
    const personSeat = (
      await a.post(
        `/v1/licenses/${license.id}/seats`,
        { person_id: person.id },
        { headers: { 'idempotency-key': `seed-lic-person-${marker}` } },
      )
    ).body;
    const assetSeat = (
      await a.post(
        `/v1/licenses/${license.id}/seats`,
        { asset_id: asset.id },
        { headers: { 'idempotency-key': `seed-lic-asset-${marker}` } },
      )
    ).body;
    const bLicense = (await b().post('/v1/licenses', { name: unique('B-lic'), seats: 3 })).body;
    const attachmentName = `${marker}-secret.png`;
    const attachment = (
      await a.post('/v1/attachments', {
        entity_type: 'asset',
        entity_id: asset.id,
        filename: attachmentName,
        content_type: 'image/png',
        size_bytes: 50,
      })
    ).body.attachment;
    const viewer = await createUser(app, A, 'viewer');
    const invited = (
      await a.post('/v1/users', {
        email: `invited-${marker}@replay.example`,
        display_name: 'Invited',
        role_assignments: [{ role_id: A.roles.viewer! }],
      })
    ).body;
    const sessions = (await viewer.client.get('/v1/auth/sessions')).body.data as Array<{
      id: string;
    }>;
    const key = (await a.post('/v1/api-keys', { name: `${marker}-key`, scopes: ['asset:read'] }))
      .body;
    // [M5-API-02] A's rate limit rows: a counted request with A's key and an organisation limit of A's own
    const aKey = new Client(app);
    aKey.bearer = key.secret;
    expect((await aKey.get('/v1/assets?limit=1')).status).toBe(200);
    await ownerSql(
      `insert into identity.tenant_api_limit (tenant_id, requests_per_minute, updated_by) values ($1, 1000000, 'test')`,
      [A.tenantId],
    );
    // [M6-PLANS] (ED-77, ED-78): A's control-plane plan row (the test plan of createTenant) gets the email of a
    // sign-up, and A has a completed sign-up with its funnel event, as self-service sign-up leaves them
    await ownerSql(`update identity.tenant_plan set signup_email = $2 where tenant_id = $1`, [
      A.tenantId,
      `${marker}@replay.example`.toLowerCase(),
    ]);
    await ownerSql(
      `with r as (
         insert into identity.signup_request
           (id, email, display_name, organisation_name, status, expires_at, completed_at, tenant_id)
         values (gen_random_uuid(), $2, 'A owner', 'A organisation', 'completed', now(), now(), $1)
         returning id)
       insert into identity.signup_funnel (id, event, signup_id, tenant_id)
       select gen_random_uuid(), 'organisation_created', r.id, $1 from r`,
      [A.tenantId, `${marker}@replay.example`.toLowerCase()],
    );
    // [M6-RAZORPAY] (ED-79): A's Razorpay subscription and a webhook event of it (control plane, with A's id)
    const aSubscription = `sub_REPLAYofA${marker.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`;
    await ownerSql(
      `insert into identity.billing_subscription
         (id, provider, subscription_id, tenant_id, plan_key, billing_interval, provider_plan_id, status, created_by)
       values (gen_random_uuid(), 'razorpay', $2, $1, 'starter', 'monthly', 'plan_REPLAYplan01', 'active', 'replay')`,
      [A.tenantId, aSubscription],
    );
    await ownerSql(
      `insert into identity.billing_event (event_id, provider, event, subscription_id, tenant_id, outcome)
       values ($3, 'razorpay', 'subscription.charged', $2, $1, 'unchanged')`,
      [A.tenantId, aSubscription, `evt_${marker.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)}`],
    );
    // ED-85: A's paid subscription of the payments engine, its payment, mandate and GST invoice, its billing details
    {
      const subId = (await ownerSql('select gen_random_uuid()::text as id')).rows[0].id as string;
      billingA.paymentId = (await ownerSql('select gen_random_uuid()::text as id')).rows[0]
        .id as string;
      billingA.invoiceId = (await ownerSql('select gen_random_uuid()::text as id')).rows[0]
        .id as string;
      await ownerSql(
        `insert into identity.plan_subscription
           (id, reference, tenant_id, created_by, plan_key, billing_interval, currency, price, provider_kind, status,
            current_period_start, current_period_end, activated_at)
         values ($1::uuid, 'sub_' || replace($1::text, '-', ''), $2, 'replay', 'starter', 'monthly', 'INR', 349900, 'fake',
                 'active', now(), now() + interval '30 days', now())`,
        [subId, A.tenantId],
      );
      await ownerSql(
        `insert into identity.billing_payment
           (id, subscription_id, tenant_id, provider_kind, kind, currency, amount_taxable, amount_tax, amount_total,
            status, provider_order_id, provider_payment_id, paid_at)
         values ($1, $2, $3, 'fake', 'first', 'INR', 349900, 62982, 412882, 'paid', $4, $5, now())`,
        [
          billingA.paymentId,
          subId,
          A.tenantId,
          `fakeorder_replay${marker.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`,
          `fakepay_replay${marker.replace(/[^A-Za-z0-9]/g, '').slice(0, 20)}`,
        ],
      );
      await ownerSql(
        `insert into identity.billing_invoice
           (id, kind, number, financial_year, sequence, tenant_id, subscription_id, payment_id, issued_on, supplier,
            customer, place_of_supply, supply_type, sac, description, currency, amount_taxable, cgst, sgst, igst,
            amount_total, tax_rate_bp)
         values ($1, 'invoice', 'RPL/' || $4, '1999-00', (select coalesce(max(sequence), 0) + 1 from identity.billing_invoice
                 where kind = 'invoice' and financial_year = '1999-00'), $2, $3, $5, current_date, '{}', '{}', 'West Bengal (19)',
                 'intra_state', '998314', 'replay', 'INR', 349900, 31491, 31491, 0, 412882, 1800)`,
        [
          billingA.invoiceId,
          A.tenantId,
          subId,
          marker.replace(/[^A-Za-z0-9]/g, '').slice(0, 30),
          billingA.paymentId,
        ],
      );
      await ownerSql(
        `insert into identity.billing_profile (tenant_id, legal_name, address_line1, city, state_code, country, updated_by)
         values ($1, 'A Trust', '1 A Street', 'Kolkata', '19', 'IN', 'replay')`,
        [A.tenantId],
      );
      await ownerSql(
        `insert into identity.payment_mandate
           (id, provider_kind, subscription_id, tenant_id, provider_customer_id, provider_token_id, method, max_amount,
            currency, status)
         values (gen_random_uuid(), 'fake', $1, $2, 'fakecust_replay', null, 'card', 412882, 'INR', 'active')`,
        [subId, A.tenantId],
      );
      // a webhook event of A's payment at a (removed) provider account of this file
      const providerId = (await ownerSql('select gen_random_uuid()::text as id')).rows[0]
        .id as string;
      await ownerSql(
        `insert into identity.payment_provider (id, kind, label, mode, status, created_by, updated_by, removed_at)
         values ($1, 'fake', 'Replay provider', 'test', 'disabled', 'replay', 'replay', now())`,
        [providerId],
      );
      await ownerSql(
        `insert into identity.payment_event (provider_id, event_id, event, payment_id, tenant_id, outcome)
         values ($1, $2, 'payment.captured', $3, $4, 'paid')`,
        [
          providerId,
          `evt_replay_${marker.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)}`,
          billingA.paymentId,
          A.tenantId,
        ],
      );
      // 0.7.2: an operator's refund of A's payment
      await ownerSql(
        `insert into identity.billing_refund
           (id, payment_id, tenant_id, provider_kind, currency, amount, reason, status, idempotency_key, requested_by)
         values (gen_random_uuid(), $1, $2, 'fake', 'INR', 1000, 'replay', 'processed', $3, 'replay')`,
        [
          billingA.paymentId,
          A.tenantId,
          `rf-replay-${marker.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60)}`,
        ],
      );
      // AUDIT B.159 (H3): A's notice of a price increase
      await ownerSql(
        `insert into identity.price_notice
           (subscription_id, change_at, tenant_id, plan_key, billing_interval, currency, from_amount, to_amount,
            existing_from)
         values ($1, now(), $2, 'starter', 'monthly', 'INR', 349900, 399900, now() + interval '30 days')`,
        [subId, A.tenantId],
      );
    }
    // [M6-MOBL-02] (ED-80): a cancelled account deletion of A's viewer (control plane, with A's id)
    await ownerSql(
      `insert into identity.account_deletion
         (id, tenant_id, user_id, group_id, status, requested_by, cancelled_at)
       values (gen_random_uuid(), $1, $2, gen_random_uuid(), 'cancelled', 'self', now())`,
      [A.tenantId, viewer.id],
    );
    // [M2-W2 LABELS]
    const aTemplates = (await a.get('/v1/labels/templates')).body.data as Array<{ id: string }>;
    const aBatch = (
      await a.post(
        '/v1/labels/batches',
        { template_key: 'letter-30up-qr', asset_ids: [asset.id] },
        { headers: { 'idempotency-key': `seed-labels-${marker}` } },
      )
    ).body;
    // M2 wave 2: a repair (with A's vendor and status), two saved views (one shared with all of A),
    // a notification of A's administrator, and an export request
    const repairAssetRes = await a.post('/v1/assets', {
      category_id: category.id,
      name: `${marker} repairable`,
    });
    expect(repairAssetRes.status, repairAssetRes.raw).toBe(201);
    const repairAsset = repairAssetRes.body;
    const repair = await a.post('/v1/repairs', {
      asset_id: repairAsset.id,
      title: `${marker} repair`,
      vendor_id: vendor.id,
      set_status_id: label.id,
      cost: { amount_minor: 4200, currency: 'EUR' },
    });
    expect(repair.status, repair.raw).toBe(201);
    const sharedView = await a.post('/v1/saved-views', {
      name: `${marker} shared view`,
      filters: { q: marker },
    });
    await a.put(
      `/v1/saved-views/${sharedView.body.id}/sharing`,
      { shared: true },
      { headers: { 'if-match': String(sharedView.headers.etag) } },
    );
    const privateView = await a.post('/v1/saved-views', {
      name: `${marker} private view`,
      filters: { q: marker },
    });
    const adminId = (await a.get('/v1/auth/me')).body.user.id as string;
    const notificationId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.notification (id, tenant_id, user_id, type, title, dedupe_key)
       values ($1, $2, $3, 'export.completed', $4, $5)`,
      [notificationId, A.tenantId, adminId, `${marker} notification`, `replay-${marker}`],
    );
    const exportJob = await a.post('/v1/exports', { resource: 'assets' });
    expect(exportJob.status, exportJob.raw).toBe(202);
    const dataExport = await a.post('/v1/data-exports', {});
    expect(dataExport.status, dataExport.raw).toBe(202);
    const importJob = await a.post('/v1/imports', { entity_type: 'asset' });
    expect(importJob.status, importJob.raw).toBe(201);
    const importTemplate = await a.post('/v1/import-templates', {
      name: `${marker} template`,
      entity_type: 'asset',
      columns: [{ header: 'Serial', target: 'serial' }],
    });
    expect(importTemplate.status, importTemplate.raw).toBe(201);
    // M2-SEC-01: a row of A in every remaining tenant table, so the catalogue probes below cover every
    // table and every foreign key (rows the worker, the mailer or the login flow write in production are
    // inserted directly, as the owner, inside A's tenant context)
    const transferAsset = (
      await a.post('/v1/assets', { category_id: category.id, name: `${marker} moved` })
    ).body;
    await a.post(
      `/v1/assets/${transferAsset.id}/checkout`,
      { person_id: person.id },
      { headers: { 'idempotency-key': `seed-move-out-${marker}` } },
    );
    const moved = await a.post(
      `/v1/assets/${transferAsset.id}/transfer`,
      { location_id: location.id },
      { headers: { 'idempotency-key': `seed-move-${marker}` } },
    );
    expect(moved.status, moved.raw).toBe(201);
    expect(
      (
        await a.put('/v1/notification-preferences/export.completed', {
          in_app: true,
          email: 'digest',
        })
      ).status,
    ).toBe(200);
    expect(
      (await a.put('/v1/notification-rules/consumable.low_stock', { enabled: true })).status,
    ).toBe(200);
    // an asset checked out to another asset (assignment.target_asset_id)
    const docked = (
      await a.post('/v1/assets', { category_id: category.id, name: `${marker} docked` })
    ).body;
    const dock = await a.post(
      `/v1/assets/${docked.id}/checkout`,
      { target_asset_id: transferAsset.id },
      { headers: { 'idempotency-key': `seed-dock-${marker}` } },
    );
    expect(dock.status, dock.raw).toBe(201);
    // the invited user's role assignments scoped to A's location and to A's company (no API for that yet)
    for (const [scope, column, value] of [
      ['location', 'scope_location_id', location.id],
      ['company', 'scope_company_id', '(select id from app.company where is_default)'],
    ] as const) {
      await ownerTenantSql(
        A.tenantId,
        `insert into app.role_assignment (id, tenant_id, user_id, role_id, scope_type, ${column})
         values ($1, $2, $3, $4, '${scope}', ${scope === 'location' ? '$5::uuid' : value})`,
        [
          randomUUID(),
          A.tenantId,
          invited.id,
          A.roles.technician,
          ...(scope === 'location' ? [value] : []),
        ],
      );
    }
    await ownerTenantSql(
      A.tenantId,
      `insert into app.import_row (tenant_id, job_id, row_no, line_no, raw) values ($1, $2, 1, 2, '["x"]'::jsonb)`,
      [A.tenantId, importJob.body.id],
    );
    // ED-84: the ledger of the daily jobs
    await ownerTenantSql(
      A.tenantId,
      `insert into app.daily_job_run (id, tenant_id, job, local_date) values ($1, $2, 'loan.alerts', current_date)`,
      [randomUUID(), A.tenantId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.loan_alert (id, tenant_id, assignment_id, kind, alert_date, expected_return)
       values ($1, $2, $3, 'due_soon', current_date, current_date + 1)`,
      [randomUUID(), A.tenantId, loan.assignment.id],
    );
    // [M5-LIC] the expiry alert ledger
    await ownerTenantSql(
      A.tenantId,
      `insert into app.expiry_alert (id, tenant_id, subject_type, subject_id, expires_on, lead_days, alert_date)
       values ($1, $2, 'license', $3, current_date + 20, 30, current_date)`,
      [randomUUID(), A.tenantId, license.id],
    );
    // [M5-HOOK] a webhook endpoint of A and a delivery in its log (ED-74)
    const webhookId = randomUUID();
    const webhookDeliveryId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.webhook_endpoint (id, tenant_id, url, events, secret, key_id)
       values ($1, $2, 'https://hooks.a.example/x', array['asset.created'], '\\x00010203'::bytea, 'mk1')`,
      [webhookId, A.tenantId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.webhook_delivery (id, tenant_id, endpoint_id, event_id, event_type, body, status)
       values ($1, $2, $3, $4, 'asset.created', '{}', 'dead')`,
      [webhookDeliveryId, A.tenantId, webhookId, randomUUID()],
    );
    // [V1.1-3] a Slack channel of A, an alert waiting for its summary and a post (ED-108)
    const channelId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.notification_channel (id, tenant_id, name, app, link_secret, link_key_id, link_hint, types)
       values ($1, $2, 'IT team', 'slack', '\\x00010203'::bytea, 'mk1', '…abcd', array['loan.overdue'])`,
      [channelId, A.tenantId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.notification_channel_item (id, tenant_id, channel_id, type, vars, dedupe_key)
       values ($1, $2, $3, 'license.expiring', '{"name":"Office"}', 'item-a')`,
      [randomUUID(), A.tenantId, channelId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.notification_channel_post (id, tenant_id, channel_id, kind, type, body, status)
       values ($1, $2, $3, 'alert', 'loan.overdue', '{}', 'dead')`,
      [randomUUID(), A.tenantId, channelId],
    );
    // [M5-SNIPE] a saved connection, a Snipe-IT run with a staged object, and a crosswalk entry of A (ED-71)
    const snipeConnectionId = randomUUID();
    const snipeRunId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.integration_connection (id, tenant_id, provider, label, base_url, credential_secret, key_id, saved)
       values ($1, $2, 'snipeit', $3, 'https://snipe.a.example', '\\x00010203'::bytea, 'mk1', true)`,
      [snipeConnectionId, A.tenantId, `A snipe ${marker}`],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.snipeit_run (id, tenant_id, connection_id, requested_by, state, base_url, source_key, objects, dry_run_digest)
       values ($1, $2, $3, $4, 'dry_run_done', 'https://snipe.a.example', 'snipe.a.example', array['assets'], $5)`,
      [snipeRunId, A.tenantId, snipeConnectionId, adminId, 'a'.repeat(64)],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.snipeit_record (tenant_id, run_id, object_type, external_id, data) values ($1, $2, 'assets', '1', '{"id": 1}')`,
      [A.tenantId, snipeRunId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.external_ref (id, tenant_id, source, source_key, object_type, external_id, entity_type, entity_id, run_id)
       values ($1, $2, 'snipeit', 'snipe.a.example', 'assets', '1', 'asset', $3, $4)`,
      [randomUUID(), A.tenantId, asset.id, snipeRunId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.mail_outbox (id, tenant_id, template) values ($1, $2, 'auth.mfa-enabled')`,
      [randomUUID(), A.tenantId],
    );
    // 0.8.5 (F-8): an Administrator's request to erase A's person (the scheduler would run it; none runs here)
    await ownerTenantSql(
      A.tenantId,
      `insert into app.person_erasure (id, tenant_id, person_id, requested_by) values ($1, $2, $3, $4)`,
      [randomUUID(), A.tenantId, person.id, adminId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.notification_delivery (id, tenant_id, user_id, type, channel, status)
       values ($1, $2, $3, 'export.completed', 'in_app', 'delivered')`,
      [randomUUID(), A.tenantId, adminId],
    );
    // [M6-MOBL-03] a phone of A registered for push, a push of the notification and an Expo ticket (ED-95)
    const pushDeviceId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.push_device (id, tenant_id, user_id, session_id, platform, token_hash, token_enc, session_expires_at)
       values ($1, $2, $3, $4, 'android', $5, $6, now() + interval '1 day')`,
      [pushDeviceId, A.tenantId, adminId, randomUUID(), randomBytes(32), randomBytes(48)],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.push_message (id, tenant_id, notification_id, user_id) values ($1, $2, $3, $4)`,
      [randomUUID(), A.tenantId, notificationId, adminId],
    );
    await ownerTenantSql(
      A.tenantId,
      `insert into app.push_ticket (id, tenant_id, device_id, ticket_id) values ($1, $2, $3, $4)`,
      [randomUUID(), A.tenantId, pushDeviceId, randomUUID()],
    );
    // identity (non-tenant schema, foreign keys into app): the login and recovery flows' rows
    for (const [sql, params] of [
      [
        `insert into identity.external_identity (tenant_id, user_id, provider, subject) values ($1, $2, 'google', $3)`,
        [A.tenantId, viewer.id, `sub-${marker}`],
      ],
      [
        `insert into identity.mfa_challenge (tenant_id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '5 minutes')`,
        [A.tenantId, viewer.id, Buffer.from(randomUUID())],
      ],
      [
        `insert into identity.mfa_factor (id, tenant_id, user_id, type, secret_encrypted) values ($1, $2, $3, 'totp', $4)`,
        [randomUUID(), A.tenantId, viewer.id, Buffer.from('not-a-real-secret')],
      ],
      [
        `insert into identity.mfa_recovery_code (id, tenant_id, user_id, code_hash) values ($1, $2, $3, $4)`,
        [randomUUID(), A.tenantId, viewer.id, Buffer.from(randomUUID())],
      ],
      [
        `insert into identity.password_reset_token (tenant_id, user_id, token_hash, expires_at) values ($1, $2, $3, now() + interval '1 hour')`,
        [A.tenantId, viewer.id, Buffer.from(randomUUID())],
      ],
      // V1.1-6 (ED-109): the link of a hand-over's confirmation
      [
        `insert into identity.receipt_token (token_hash, tenant_id, assignment_id, expires_at) values ($1, $2, $3, now() + interval '14 days')`,
        [Buffer.from(randomUUID()), A.tenantId, loan.assignment.id],
      ],
      [
        `insert into identity.security_event (id, tenant_id, event_type) values ($1, $2, 'other')`,
        [randomUUID(), A.tenantId],
      ],
    ] as const) {
      await ownerSql(sql, [...params]);
    }
    // [M2-REG-04] a receipt of A (one unit of A's model at A's location)
    const aReceipt = await a.post(
      '/v1/asset-receipts',
      { model_id: model.id, serials: [`RR-${marker}`], location_id: location.id },
      { headers: { 'idempotency-key': `rr-${randomUUID()}` } },
    );
    expect(aReceipt.status, aReceipt.raw).toBe(201);
    // the low-stock latch of A's model (written by the outbox relay in production)
    await ownerTenantSql(
      A.tenantId,
      `insert into app.asset_model_stock_alert (tenant_id, model_id) values ($1, $2)`,
      [A.tenantId, model.id],
    );
    // [STK] A's stocktake of its location (category and shared view too, so every foreign key of the
    // stocktake tables has a row): the receipt's unit counted, flagged, resolved Ignore, completed; a second
    // one cancelled; a third left open with its expected item
    const stkKey = () => ({ headers: { 'idempotency-key': `stk-${randomUUID()}` } });
    const stk = await a.post('/v1/stocktakes', {
      name: `${marker} count`,
      location_id: location.id,
      category_id: category.id,
      saved_view_id: sharedView.body.id,
    });
    expect(stk.status, stk.raw).toBe(201);
    const counted = await a.post(
      `/v1/stocktakes/${stk.body.id}/scans`,
      { code: aReceipt.body.assets[0].asset_tag },
      stkKey(),
    );
    expect(counted.status, counted.raw).toBe(200);
    // flagged for review (ED-54), so the item's flagged_by key has a fixture row too
    const flagged = await a.post(
      `/v1/stocktakes/${stk.body.id}/items/${counted.body.item.id}/flag`,
      { flagged: true },
    );
    expect(flagged.status, flagged.raw).toBe(200);
    const done = await a.post(
      `/v1/stocktakes/${stk.body.id}/complete`,
      { resolutions: [{ item_id: counted.body.item.id, action: 'ignore' }] },
      stkKey(),
    );
    expect(done.status, done.raw).toBe(200);
    const cancelled = await a.post('/v1/stocktakes', { location_id: location.id });
    expect(
      (await a.post(`/v1/stocktakes/${cancelled.body.id}/cancel`, { note: marker })).status,
    ).toBe(200);
    const openStk = await a.post('/v1/stocktakes', { location_id: location.id });
    const openItems = await a.get(`/v1/stocktakes/${openStk.body.id}/items`);
    expect(openItems.body.data.length).toBeGreaterThan(0);
    // ED-82: A grants support access; a support session of it (the organisation's half, as the console records it)
    const supportGrant = await a.post('/v1/settings/support-access', {
      duration: '1h',
      note: marker,
    });
    expect(supportGrant.status, supportGrant.raw).toBe(201);
    const supportSessionId = randomUUID();
    await ownerTenantSql(
      A.tenantId,
      `insert into app.support_session (id, tenant_id, grant_id, operator_name, level, reason, expires_at)
       values ($1, $2, $3, 'Replay operator', 'read_only', $4, now() + interval '30 minutes')`,
      [supportSessionId, A.tenantId, supportGrant.body.id, marker],
    );
    // ED-83: a Contact support message of A (its row is A's; B's replay sends its own)
    const supportRequest = await a.post('/v1/support/requests', {
      category: 'question',
      message: `Replay question ${marker}`,
    });
    expect(supportRequest.status, supportRequest.raw).toBe(201);
    // ...and its control-plane half (the console's operator, the cookie's hash), so the catalogue probe covers it
    const supportOperatorId = randomUUID();
    await ownerSql(
      `insert into identity.operator_account (id, email, display_name, password_hash, totp_secret_encrypted)
       values ($1, $2, 'Replay operator', 'x', '\\x00'::bytea)`,
      [supportOperatorId, `replay-${supportOperatorId}@operators.example`],
    );
    await ownerSql(
      `insert into identity.support_session_lookup
         (id, tenant_id, grant_id, operator_id, operator_name, operator_email, level, reason, token_hash, expires_at)
       values ($1, $2, $3, $4, 'Replay operator', $5, 'read_only', 'replay', $6::bytea, now() + interval '30 minutes')`,
      [
        supportSessionId,
        A.tenantId,
        supportGrant.body.id,
        supportOperatorId,
        `replay-${supportOperatorId}@operators.example`,
        Buffer.from(randomUUID()),
      ],
    );
    fx = {
      supportSessionId,
      stocktakeId: stk.body.id,
      openStocktakeId: openStk.body.id,
      stocktakeItemId: openItems.body.data[0].id,
      receiptId: aReceipt.body.id,
      repairId: repair.body.id,
      repairAssetId: repairAsset.id,
      notificationId,
      sharedViewId: sharedView.body.id,
      privateViewId: privateView.body.id,
      exportId: exportJob.body.id,
      dataExportId: dataExport.body.id,
      importId: importJob.body.id,
      importTemplateId: importTemplate.body.id,
      categoryId: category.id,
      manufacturerId: manufacturer.id,
      modelId: model.id,
      vendorId: vendor.id,
      statusLabelId: label.id,
      customFieldId: field.id,
      assetId: asset.id,
      assetTag: asset.asset_tag,
      serial: asset.serial,
      labelCode: asset.label_code,
      attachmentId: attachment.id,
      attachmentName,
      userId: viewer.id,
      invitedUserId: invited.id,
      sessionId: sessions[0]!.id,
      apiKeyId: key.id,
      roleId: A.roles.viewer!,
      locationId: location.id,
      locationName,
      personId: person.id,
      personEmail,
      departmentId: department.id,
      departmentName,
      ownDepartmentId: ownDepartment.id,
      ownAssetId: bAsset.id,
      loanerPoolId: loanerPool.id,
      loanerPoolName,
      loanerAssetId: loanerAsset.id,
      loanId: loan.assignment.id,
      ownPoolId: bPool.id,
      ownPersonId: bPerson.id,
      ownLoanerAssetId: bLoanerAsset.id,
      // [M2-W2 ACC]
      accessoryId: accessory.id,
      accessoryName: accessory.name,
      accessoryLabel: accessory.label_code,
      accessoryCategoryId: accCategory.id,
      accessoryAssignmentId: accAssignment.id,
      consumableId: consumable.id,
      consumableName: consumable.name,
      consumableLabel: consumable.label_code,
      consumableCategoryId: conCategory.id,
      ownAccessoryId: bAccessory.id,
      ownConsumableId: bConsumable.id,
      licenseId: license.id,
      licenseKey,
      licensePersonSeatId: personSeat.id,
      licenseAssetSeatId: assetSeat.id,
      ownLicenseId: bLicense.id,
      snipeConnectionId,
      snipeRunId,
      webhookId,
      webhookDeliveryId,
      channelId,
      labelTemplateId: aTemplates[0]!.id,
      labelBatchId: aBatch.id,
      markers: [
        channelId,
        webhookId,
        webhookDeliveryId,
        snipeConnectionId,
        snipeRunId,
        stk.body.id,
        cancelled.body.id,
        openStk.body.id,
        counted.body.item.id,
        openItems.body.data[0].id,
        aReceipt.body.id,
        aReceipt.body.assets[0].id,
        aReceipt.body.assets[0].asset_tag,
        aTemplates[0]!.id,
        aBatch.id,
        marker,
        accessory.id,
        accessory.label_code,
        accAssignment.id,
        accCategory.id,
        consumable.id,
        consumable.label_code,
        conCategory.id,
        location.id,
        person.id,
        category.id,
        manufacturer.id,
        model.id,
        vendor.id,
        label.id,
        field.id,
        asset.id,
        asset.asset_tag,
        asset.serial,
        asset.label_code,
        attachment.id,
        attachmentName,
        viewer.id,
        invited.id,
        key.id,
        viewer.email,
        A.adminEmail,
        repair.body.id,
        repairAsset.id,
        notificationId,
        sharedView.body.id,
        privateView.body.id,
        department.id,
        exportJob.body.id,
        importJob.body.id,
        importTemplate.body.id,
        loanerPool.id,
        loanerPoolName,
        loanerAsset.id,
        loanerAsset.asset_tag,
        loanerAsset.label_code,
        loan.assignment.id,
        license.id,
        licenseKey,
        personSeat.id,
        assetSeat.id,
      ],
    };
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
  });

  /** Snapshot of A's mutable state: id -> ETag, from A's own admin. */
  async function snapshotA(): Promise<Record<string, string>> {
    const etag = async (url: string) => String((await A.admin.get(url)).headers.etag ?? 'none');
    return {
      category: await etag(`/v1/categories/${fx.categoryId}`),
      manufacturer: await etag(`/v1/manufacturers/${fx.manufacturerId}`),
      model: await etag(`/v1/models/${fx.modelId}`),
      vendor: await etag(`/v1/vendors/${fx.vendorId}`),
      label: await etag(`/v1/status-labels/${fx.statusLabelId}`),
      field: await etag(`/v1/custom-fields/${fx.customFieldId}`),
      asset: await etag(`/v1/assets/${fx.assetId}`),
      user: await etag(`/v1/users/${fx.userId}`),
      location: await etag(`/v1/locations/${fx.locationId}`),
      person: await etag(`/v1/people/${fx.personId}`),
      department: await etag(`/v1/departments/${fx.departmentId}`),
      departments: String((await A.admin.get('/v1/departments?limit=200')).body.data.length),
      // [LOAN] A's pool, its members and its loan are untouched
      loanerPool: await etag(`/v1/loaner-pools/${fx.loanerPoolId}`),
      // [STK] A's open stocktake: status, version and counts untouched by B's scans, marks and closes
      stocktake: await etag(`/v1/stocktakes/${fx.openStocktakeId}`),
      stocktakeCounts: JSON.stringify(
        (await A.admin.get(`/v1/stocktakes/${fx.openStocktakeId}`)).body.counts,
      ),
      loanerPools: String((await A.admin.get('/v1/loaner-pools?limit=200')).body.data.length),
      loanerMembers: JSON.stringify(
        (await A.admin.get(`/v1/loaner-pools/${fx.loanerPoolId}/members`)).body.data.map(
          (m: { asset_id: string; available: boolean }) => [m.asset_id, m.available],
        ),
      ),
      loans: JSON.stringify(
        (await A.admin.get('/v1/loans?state=on_loan,due_today,overdue,returned')).body.data.map(
          (l: { id: string; expected_return: string; state: string }) => [
            l.id,
            l.expected_return,
            l.state,
          ],
        ),
      ),
      custodySettings: await etag('/v1/settings/custody'),
      // [M5-LIC] A's licence, its seats and its alert settings are exactly as they were
      license: await etag(`/v1/licenses/${fx.licenseId}`),
      licenseSeats: JSON.stringify(
        (await A.admin.get(`/v1/licenses/${fx.licenseId}/seats?state=all`)).body.data.map(
          (x: { id: string; active: boolean }) => [x.id, x.active],
        ),
      ),
      expirySettings: await etag('/v1/settings/expiry-alerts'),
      organisation: await etag('/v1/settings/organisation'),
      // [M5-AUD] A's audit retention is untouched by B's change
      auditLogSettings: await etag('/v1/settings/audit-log'),
      onboarding: JSON.stringify((await A.admin.get('/v1/onboarding')).body),
      // custody of A's asset is untouched: the same open assignment and the same history
      assignments: JSON.stringify(
        (await A.admin.get(`/v1/assets/${fx.assetId}/assignments`)).body.data.map(
          (s: { id: string; checked_in_at: unknown }) => [s.id, s.checked_in_at],
        ),
      ),
      history: String(
        (await A.admin.get(`/v1/assets/${fx.assetId}/history?limit=200`)).body.data.length,
      ),
      locations: String((await A.admin.get('/v1/locations?limit=200')).body.data.length),
      people: String((await A.admin.get('/v1/people?limit=200')).body.data.length),
      // [M2-W2 ACC] A's stock is exactly as it was: same versions, same units out, same ledger
      accessory: await etag(`/v1/accessories/${fx.accessoryId}`),
      accessoryAssignments: JSON.stringify(
        (
          await A.admin.get(`/v1/accessories/${fx.accessoryId}/assignments?state=all`)
        ).body.data.map((s: { id: string; quantity: number; quantity_returned: number }) => [
          s.id,
          s.quantity,
          s.quantity_returned,
        ]),
      ),
      accessories: String((await A.admin.get('/v1/accessories?limit=200')).body.data.length),
      consumable: await etag(`/v1/consumables/${fx.consumableId}`),
      consumableLedger: JSON.stringify(
        (await A.admin.get(`/v1/consumables/${fx.consumableId}/movements?limit=200`)).body.data.map(
          (m: { id: string; balance_after: number }) => [m.id, m.balance_after],
        ),
      ),
      consumables: String((await A.admin.get('/v1/consumables?limit=200')).body.data.length),
      template: await etag('/v1/settings/asset-tag-template'),
      labelTemplate: await etag(`/v1/labels/templates/${fx.labelTemplateId}`),
      labelBatch: JSON.stringify(
        (
          (await A.admin.get('/v1/labels/batches?limit=200')).body.data as Array<{
            id: string;
            status: string;
          }>
        ).map((x) => [x.id, x.status]),
      ),
      files: await etag('/v1/settings/files'),
      attachments: JSON.stringify(
        (
          await A.admin.get(`/v1/attachments?entity_type=asset&entity_id=${fx.assetId}`)
        ).body.data.map((x: { id: string; scan_status: string }) => [x.id, x.scan_status]),
      ),
      keys: JSON.stringify(
        (await A.admin.get('/v1/api-keys')).body.data.map(
          (k: { id: string; revoked_at: unknown }) => [k.id, k.revoked_at],
        ),
      ),
      assets: String(
        (await A.admin.get('/v1/assets?include_total=true&limit=1&archived=include')).body.page
          .total,
      ),
      users: String((await A.admin.get('/v1/users?limit=200')).body.data.length),
      // M2 wave 2: A's repair, views, inbox, preferences, rules and exports are untouched
      repair: await etag(`/v1/repairs/${fx.repairId}`),
      repairs: String(
        (await A.admin.get('/v1/repairs?limit=200&archived=include')).body.data.length,
      ),
      repairedAsset: await etag(`/v1/assets/${fx.repairAssetId}`),
      views: JSON.stringify(
        (await A.admin.get('/v1/saved-views?limit=200')).body.data.map(
          (v: { id: string; name: string; is_shared: boolean }) => [v.id, v.name, v.is_shared],
        ),
      ),
      unread: JSON.stringify((await A.admin.get('/v1/notifications/unread-count')).body),
      preferences: JSON.stringify(
        (await A.admin.get('/v1/notification-preferences')).body.data.map(
          (p: { type: string; in_app: boolean; email: string }) => [p.type, p.in_app, p.email],
        ),
      ),
      rules: JSON.stringify(
        (await A.admin.get('/v1/notification-rules')).body.data.map(
          (r: { type: string; enabled: boolean }) => [r.type, r.enabled],
        ),
      ),
      // M2 wave 3: A's import and template are untouched
      import: await etag(`/v1/imports/${fx.importId}`),
      imports: String((await A.admin.get('/v1/imports?limit=200')).body.data.length),
      importTemplate: await etag(`/v1/import-templates/${fx.importTemplateId}`),
      importTemplates: String(
        (await A.admin.get('/v1/import-templates?limit=200')).body.data.length,
      ),
      exports: JSON.stringify(
        (await A.admin.get('/v1/exports?limit=200')).body.data.map(
          (e: { id: string; status: string }) => [e.id, e.status],
        ),
      ),
      dataExports: JSON.stringify(
        (await A.admin.get('/v1/data-exports?limit=100')).body.data.map(
          (e: { id: string; status: string }) => [e.id, e.status],
        ),
      ),
    };
  }

  it('every route of the application is registered with the replay (or exempt, with a reason)', () => {
    const routes = discoverRoutes(app.get(ModulesContainer, { strict: false }));
    const known = { ...cases() };
    const keys = routes.map((r) => `${r.method} ${r.path}`);
    const missing = keys.filter((k) => !(k in known) && !(k in EXEMPT));
    expect(missing, 'routes without a replay case: add one in route-replay.e2e.test.ts').toEqual(
      [],
    );
    // no stale registrations either
    const stale = [...Object.keys(known), ...Object.keys(EXEMPT)].filter((k) => !keys.includes(k));
    expect(stale, 'replay cases for routes that no longer exist').toEqual([]);
    // the registry is what this harness exists for: it must be covered, not exempted
    for (const r of routes.filter((r) =>
      /^\/v1\/(assets|attachments|categories|manufacturers|models|status-labels|vendors|custom-fields|scan|search|settings|users|locations|people|labels)/.test(
        r.path,
      ),
    )) {
      expect(`${r.method} ${r.path}` in EXEMPT, `${r.method} ${r.path} must not be exempt`).toBe(
        false,
      );
    }
  });

  // M3-AUTH-01: A's administrator signed in on a phone too (rows in identity.mobile_auth_code, mobile_token)
  beforeAll(async () => {
    await mobileSignIn(app, A.adminEmail, A.adminPassword);
  });

  it("replays every route as tenant B: 404 / refused / empty, never A's data, never a cross-tenant write", async () => {
    await replayAs(b());
    // hundreds of sequential requests: more than vitest's 30 s default on a heavily loaded machine
  }, 120_000);

  // M3-AUTH-01 (ED-44): the same replay with the mobile app's bearer access token of B's administrator
  // (no cookie, no CSRF header): the bearer token goes through the same tenant context and the same
  // permission and scope checks, so every answer is the same isolation outcome.
  it("replays every route as tenant B with a MOBILE BEARER token: the same outcomes, never A's data", async () => {
    const phone = await mobileSignIn(app, B.adminEmail, B.adminPassword);
    expect((await phone.client.get('/v1/auth/me')).body.auth.method).toBe('mobile');
    await replayAs(phone.client);
  }, 120_000);

  // M5-API-06 (ED-75): the same replay with an API KEY of tenant B holding every permission a key may hold
  // (everything but apikey:manage). The key is B's: every one of A's ids answers as for B's cookie. A key also gets
  // 403 where a person would not (the self-service routes, creating keys), which is never a leak; most replays must
  // still answer exactly as for the cookie, so the pass cannot hide behind blanket refusals.
  it("replays every route as tenant B with an API KEY: never A's data, never a cross-tenant write", async () => {
    const made = await b().post('/v1/api-keys', {
      name: 'B replay key',
      scopes: PERMISSIONS.filter((p) => p !== 'apikey:manage'),
    });
    expect(made.status).toBe(201);
    const key = new Client(app);
    key.bearer = made.body.secret;
    expect((await key.get('/v1/auth/me')).body.auth.method).toBe('api_key');
    await replayAs(key, { apiKey: true });
  }, 120_000);

  async function replayAs(client: Client, opts: { apiKey?: boolean } = {}): Promise<void> {
    const before = await snapshotA();
    const results: string[] = [];
    let asExpected = 0;
    for (const [route, replays] of Object.entries(cases())) {
      for (const r of replays) {
        const headers: Record<string, string> = { ...(r.headers ?? {}) };
        if (
          r.method === 'PATCH' ||
          r.method === 'DELETE' ||
          (r.method === 'POST' && /\/(restore|complete)$/.test(r.url)) ||
          r.method === 'PUT'
        ) {
          headers['if-match'] = '*';
        }
        const res = await client.request(r.method, r.url, { body: r.body, headers });
        const where = `${route} <- ${r.method} ${r.url}`;
        const allowed = opts.apiKey ? [...r.expect, 403] : r.expect;
        expect(allowed, `${where}: got ${res.status} ${res.raw.slice(0, 200)}`).toContain(
          res.status,
        );
        if (r.expect.includes(res.status)) asExpected++;
        // the problem document echoes the request path as `instance` (B sent it); nothing else may carry A's data
        const answer =
          res.body && typeof res.body === 'object'
            ? { ...res.body, instance: undefined }
            : res.body;
        const text = JSON.stringify(answer ?? res.raw);
        for (const m of fx.markers) {
          expect(text.includes(m), `${where}: the response leaks ${m}`).toBe(false);
        }
        results.push(`${res.status} ${r.method} ${r.url.split('?')[0]}`);
      }
    }
    expect(results.length).toBeGreaterThanOrEqual(60);
    // an API key answers like the cookie for all but a few self-service and key routes
    expect(asExpected / results.length).toBeGreaterThan(opts.apiKey ? 0.9 : 0.999);

    // A is exactly as it was: no version moved, nothing archived, nothing created, nothing revoked
    expect(await snapshotA()).toEqual({ ...before });
  }

  it("the answers for B's own data are B's: B sees only its own asset after creating one with A's tag", async () => {
    const own = await b().post('/v1/categories', { name: unique('B-cat'), tag_prefix: 'ISA-' });
    const created = await b().post('/v1/assets', {
      category_id: own.body.id,
      asset_tag: fx.assetTag,
      serial: fx.serial,
    });
    expect(created.status, created.raw).toBe(201);
    // same tag and serial as A's asset, different tenant: each tenant resolves its own
    const mine = await b().get(`/v1/assets?tag=${fx.assetTag}`);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].id).toBe(created.body.id);
    expect(mine.body.data[0].id).not.toBe(fx.assetId);
    const theirs = await A.admin.get(`/v1/assets?tag=${fx.assetTag}`);
    expect(theirs.body.data.map((x: { id: string }) => x.id)).toEqual([fx.assetId]);
    const scanB = await b().get(`/v1/scan/resolve?code=${fx.assetTag}`);
    expect(scanB.body.asset.id).toBe(created.body.id);
    expect((await b().get(`/v1/scan/resolve?code=${fx.labelCode}`)).status).toBe(404);
  });

  // ---- M2-SEC-01: probes driven by the database catalogue (every table, every foreign key)

  /**
   * Tenant tables in which these fixtures give A no row, with the reason. The probe FAILS for a table
   * that has no row of A and is not listed here (a new table must get a fixture row, so it is probed),
   * and for a listed table that does have rows (a stale entry).
   */
  const NO_ROWS_OF_A: Record<string, string> = {
    // ED-58: control-plane rows about an organisation exist only once an operator acted on it (test/operator)
    'identity.operator_audit':
      'operator console audit log: no operator acts on the tenants of this file',
    'identity.tenant_overview':
      'operator console snapshot: taken only when an operator lists organisations',
    // M6-TOPS-03 (ED-96): usage counts are written only where recording is on (test/operator/usage)
    'identity.tenant_usage_hourly': 'usage counts: recording is off in these apps',
    'identity.tenant_usage_daily': 'usage counts: rolled up from hourly rows only',
    'identity.tenant_usage_summary': 'usage summary: computed from hourly rows only',
    // M6-TOPS-02 (ED-94): only once an operator cancels the organisation or puts it on legal hold, and the
    // tombstone only after its purge (test/operator/organisation-lifecycle)
    'identity.tenant_lifecycle':
      'cancellation and legal hold: no operator acts on the tenants of this file',
    'identity.tenant_tombstone': 'purge tombstone: written only when an organisation is purged',
  };
  /**
   * Listed above, but another file may give A a row meanwhile: listing organisations (in parallel test
   * files sharing the database) counts every organisation not counted yet, these fixtures' included.
   */
  const MAY_GAIN_ROWS_OF_A = new Set([
    'identity.tenant_overview',
    // a summary or rollup run by another file covers every organisation with counts
    'identity.tenant_usage_hourly',
    'identity.tenant_usage_daily',
    'identity.tenant_usage_summary',
  ]);

  // the probe reads each table's truth as the owner (ADMIN_DATABASE_URL); without it the test is skipped
  it.skipIf(!env.adminUrl)(
    'every tenant table: B sees none of A’s rows, A sees all of them (auto-discovered, both modes)',
    async () => {
      const r = await visibilityProbe(A.tenantId, B.tenantId);
      expect(r.leaks, 'tables in which tenant B reads rows of tenant A').toEqual([]);
      expect(r.ownMismatch, 'tables in which tenant A does not see its own rows').toEqual([]);
      expect(
        r.empty.filter((t) => !(t in NO_ROWS_OF_A)),
        'tenant tables without a fixture row of A: give them one in this file',
      ).toEqual([]);
      expect(
        Object.keys(NO_ROWS_OF_A).filter((t) => !r.empty.includes(t) && !MAY_GAIN_ROWS_OF_A.has(t)),
        'stale NO_ROWS_OF_A entries',
      ).toEqual([]);
      expect(r.checked.length).toBeGreaterThanOrEqual(40);
    },
  );

  it.skipIf(!env.adminUrl)(
    'every foreign key between tenant tables refuses a reference into another tenant (auto-discovered)',
    async () => {
      const r = await foreignKeyProbe([A.tenantId, B.tenantId]);
      expect(r.failures, 'foreign keys that do not keep the reference inside the tenant').toEqual(
        [],
      );
      expect(r.unprobed, 'foreign keys without a referencing fixture row of A or B').toEqual([]);
      expect(r.probed.length).toBeGreaterThanOrEqual(80);
      // the control: a composite key that is not enforced is reported (the probe can see a leak)
      const control = await foreignKeyProbeControl(A.tenantId);
      expect(control.failures).toEqual([expect.stringMatching(/^zz_probe_fk .*ACCEPTED/)]);
    },
    120_000,
  );

  it('a request without a credential never reaches tenant data', async () => {
    const anon = b().clone();
    anon.cookie = undefined;
    for (const url of [
      `/v1/assets/${fx.assetId}`,
      '/v1/assets',
      `/v1/scan/resolve?code=${fx.assetTag}`,
      '/v1/search?q=x',
      `/v1/categories/${fx.categoryId}`,
    ]) {
      const res = await (anon as Client).get(url, { cookie: false });
      expect(res.status, url).toBe(401);
    }
  });
});
