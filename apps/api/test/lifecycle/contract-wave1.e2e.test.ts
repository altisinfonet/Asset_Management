import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, dbEnabled, type Resp, testPorts } from '../auth/support.js';
import { contractViolations } from '../support/contract-observer.js';
import {
  DEPT_TAGS,
  UNIVERSAL_STATUSES,
  WAVE1_TAGS,
  loadContract,
  loadProblemCodes,
} from '../support/contract.js';
import { mode } from '../support/db.js';
import { check } from '../support/schema-check.js';
import {
  type App,
  type TenantFixture,
  basics,
  createTenant,
  ifMatch,
  inDays,
  keyed,
  newAsset,
  newPerson,
  newPhoto,
  newTenancy,
  startRegistryApp,
  unique,
} from './support.js';

/**
 * Live half of the contract test for M2 wave 1 (locations, people, custody): every operation of the
 * tags `Locations`, `People` and `Custody` is called with valid input, and each answer must have a
 * documented status, validate against the response schema, and, for errors, be a problem document
 * with a code of the catalogue. Wave-1 operations of the Assets tag (move, history, ...) are walked
 * in the registry contract test.
 */
describe.skipIf(!dbEnabled)(`wave-1 contract (live, ${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  const { operations } = loadContract();
  const byId = new Map(operations.map((o) => [o.operationId, o]));
  const walked = new Set<string>();
  const problemCodes = loadProblemCodes();

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'w1c');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  async function hit(
    operationId: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    expected: number,
    options: { body?: unknown; headers?: Record<string, string>; client?: Client } = {},
  ): Promise<Resp> {
    const op = byId.get(operationId);
    expect(op, `operation ${operationId} is not in the contract`).toBeDefined();
    const res = await (options.client ?? t.admin).request(method, url, {
      body: options.body,
      headers: options.headers ?? {},
    });
    expect(res.status, `${operationId}: ${method} ${url} -> ${res.raw.slice(0, 300)}`).toBe(
      expected,
    );
    expect(
      op!.statuses.includes(res.status) || UNIVERSAL_STATUSES.includes(res.status),
      `${operationId} answered ${res.status}, the contract documents ${op!.statuses.join(', ')}`,
    ).toBe(true);
    if (res.status < 400) {
      walked.add(operationId);
      const schema = op!.responseSchemas[res.status];
      if (schema) {
        expect(
          check({ $ref: `#/components/schemas/${schema}` }, res.body),
          `${operationId} response body`,
        ).toEqual([]);
      } else if (res.status !== 204) {
        expect(res.raw, `${operationId}: no body documented for ${res.status}`).toBe('');
      }
    } else {
      expect(String(res.headers['content-type'])).toMatch(/^application\/problem\+json/);
      expect(check({ $ref: '#/components/schemas/Problem' }, res.body)).toEqual([]);
      expect(problemCodes[res.body.code], `unknown problem code ${res.body.code}`).toContain(
        res.status,
      );
    }
    return res;
  }

  it('walks every Locations, People and Custody operation: statuses and bodies match the contract', async () => {
    const uuid = () => randomUUID();
    const etag = (r: Resp) => String(r.headers.etag);
    const { categoryId } = await basics(t);

    // ---- locations
    const site = await hit('createLocation', 'POST', '/v1/locations', 201, {
      body: {
        name: unique('Site'),
        kind: 'site',
        address: { city: 'Oslo', country: 'NO' },
        latitude: 59.91,
        longitude: 10.75,
      },
    });
    const room = await hit('createLocation', 'POST', '/v1/locations', 201, {
      body: { name: unique('Room'), kind: 'room', parent_id: site.body.id },
    });
    await hit('createLocation', 'POST', '/v1/locations', 409, {
      body: { name: room.body.name, parent_id: site.body.id },
    });
    await hit('createLocation', 'POST', '/v1/locations', 422, { body: { name: '' } });
    await hit(
      'listLocations',
      'GET',
      `/v1/locations?parent_id=${site.body.id}&include_total=true&sort=-depth`,
      200,
    );
    await hit('listLocations', 'GET', '/v1/locations?kind=bogus', 400);
    await hit('getLocation', 'GET', `/v1/locations/${site.body.id}`, 200);
    await hit('getLocation', 'GET', `/v1/locations/${uuid()}`, 404);
    await hit('updateLocation', 'PATCH', `/v1/locations/${room.body.id}`, 200, {
      body: { notes: 'north wing' },
      headers: { 'if-match': etag(room) },
    });
    await hit('updateLocation', 'PATCH', `/v1/locations/${room.body.id}`, 412, {
      body: { notes: 'x' },
      headers: { 'if-match': etag(room) },
    });
    await hit('updateLocation', 'PATCH', `/v1/locations/${room.body.id}`, 428, {
      body: { notes: 'x' },
    });
    await hit('updateLocation', 'PATCH', `/v1/locations/${site.body.id}`, 422, {
      body: { parent_id: room.body.id },
      headers: { 'if-match': '*' },
    });
    await hit('archiveLocation', 'DELETE', `/v1/locations/${site.body.id}`, 409, {
      headers: { 'if-match': '*' },
    });

    // ---- people
    const person = await hit('createPerson', 'POST', '/v1/people', 201, {
      body: {
        display_name: unique('Pat'),
        email: `${unique('pat')}@w1.example`,
        employee_ref: unique('E'),
        location_id: room.body.id,
      },
    });
    await hit('createPerson', 'POST', '/v1/people', 409, {
      body: { display_name: 'Dup', email: person.body.email },
    });
    await hit('createPerson', 'POST', '/v1/people', 422, {
      body: { display_name: 'x', kind: 'robot' },
    });
    await hit('listPeople', 'GET', '/v1/people?limit=5&include_total=true&sort=display_name', 200);
    await hit('listPeople', 'GET', '/v1/people?has_login=maybe', 400);
    await hit('getPerson', 'GET', `/v1/people/${person.body.id}`, 200);
    await hit('getPerson', 'GET', `/v1/people/${uuid()}`, 404);
    const dept = (await t.admin.post('/v1/departments', { name: unique('Maths') })).body;
    const person2 = await hit('updatePerson', 'PATCH', `/v1/people/${person.body.id}`, 200, {
      body: { department_id: dept.id },
      headers: { 'if-match': etag(person) },
    });
    await hit('updatePerson', 'PATCH', `/v1/people/${person.body.id}`, 412, {
      body: { department_id: dept.id },
      headers: { 'if-match': etag(person) },
    });
    await hit('updatePerson', 'PATCH', `/v1/people/${person.body.id}`, 428, {
      body: { department_id: dept.id },
    });
    await hit('updatePerson', 'PATCH', `/v1/people/${person.body.id}`, 422, {
      body: { status: 'sleeping' },
      headers: { 'if-match': '*' },
    });

    // ---- custody
    const asset = await newAsset(t.admin, categoryId);
    const out = await hit('checkoutAsset', 'POST', `/v1/assets/${asset.id}/checkout`, 201, {
      body: { person_id: person.body.id, expected_return: inDays(7), note: 'n' },
      headers: keyed(asset.etag).headers,
    });
    expect(out.headers.location).toMatch(/^\/v1\/assets\//);
    await hit('checkoutAsset', 'POST', `/v1/assets/${asset.id}/checkout`, 409, {
      body: { person_id: person.body.id },
      headers: keyed().headers,
    });
    await hit('checkoutAsset', 'POST', `/v1/assets/${asset.id}/checkout`, 422, {
      body: {},
      headers: keyed().headers,
    });
    await hit('checkoutAsset', 'POST', `/v1/assets/${asset.id}/checkout`, 400, {
      body: { person_id: person.body.id },
    });
    await hit('checkoutAsset', 'POST', `/v1/assets/${uuid()}/checkout`, 404, {
      body: { person_id: person.body.id },
      headers: keyed().headers,
    });
    await hit('checkoutAsset', 'POST', `/v1/assets/${asset.id}/checkout`, 412, {
      body: { person_id: person.body.id },
      headers: keyed('W/"1"').headers,
    });
    await hit(
      'listPersonAssignments',
      'GET',
      `/v1/people/${person.body.id}/assignments?state=all&limit=5`,
      200,
    );
    await hit('listPersonAssignments', 'GET', `/v1/people/${uuid()}/assignments`, 404);
    await hit(
      'listPersonAssignments',
      'GET',
      `/v1/people/${person.body.id}/assignments?state=nope`,
      400,
    );
    await hit('listPersonHistory', 'GET', `/v1/people/${person.body.id}/history?limit=5`, 200);
    await hit('listPersonHistory', 'GET', `/v1/people/${uuid()}/history`, 404);
    const other = await newPerson(t.admin);
    const room3 = await hit('createLocation', 'POST', '/v1/locations', 201, {
      body: { name: unique('Dock') },
    });
    await hit('transferAsset', 'POST', `/v1/assets/${asset.id}/transfer`, 201, {
      body: { person_id: other.id, reason: 'handover', to_location_id: room3.body.id },
      headers: keyed().headers,
    });
    await hit('transferAsset', 'POST', `/v1/assets/${asset.id}/transfer`, 422, {
      body: { person_id: other.id },
      headers: keyed().headers,
    });
    await hit('transferAsset', 'POST', `/v1/assets/${uuid()}/transfer`, 404, {
      body: { person_id: other.id },
      headers: keyed().headers,
    });
    await hit('transferAsset', 'POST', `/v1/assets/${asset.id}/transfer`, 400, {
      body: { person_id: person.body.id },
    });
    await hit('checkinAsset', 'POST', `/v1/assets/${asset.id}/checkin`, 200, {
      body: { note: 'back', attachment_ids: [await newPhoto(t.admin, asset.id)] },
      headers: keyed().headers,
    });
    await hit('checkinAsset', 'POST', `/v1/assets/${asset.id}/checkin`, 409, {
      body: {},
      headers: keyed().headers,
    });
    await hit('checkinAsset', 'POST', `/v1/assets/${asset.id}/checkin`, 422, {
      body: { status_id: 'x' },
      headers: keyed().headers,
    });
    await hit('checkinAsset', 'POST', `/v1/assets/${uuid()}/checkin`, 404, {
      body: {},
      headers: keyed().headers,
    });
    await hit('checkinAsset', 'POST', `/v1/assets/${asset.id}/checkin`, 400, { body: {} });

    // ---- undo of a custody action (M2-UX-02, ED-23)
    const undoAsset = await newAsset(t.admin, categoryId);
    const undoOut = await hit('checkoutAsset', 'POST', `/v1/assets/${undoAsset.id}/checkout`, 201, {
      body: { person_id: other.id },
      headers: keyed().headers,
    });
    const undoBody = { assignment_id: undoOut.body.assignment.id };
    await hit('undoAssetCustody', 'POST', `/v1/assets/${undoAsset.id}/undo-custody`, 412, {
      body: undoBody,
      headers: keyed('W/"1"').headers,
    });
    await hit('undoAssetCustody', 'POST', `/v1/assets/${undoAsset.id}/undo-custody`, 428, {
      body: undoBody,
      headers: keyed().headers,
    });
    await hit('undoAssetCustody', 'POST', `/v1/assets/${undoAsset.id}/undo-custody`, 422, {
      body: {},
      headers: keyed(etag(undoOut)).headers,
    });
    await hit('undoAssetCustody', 'POST', `/v1/assets/${uuid()}/undo-custody`, 404, {
      body: undoBody,
      headers: keyed('W/"1"').headers,
    });
    await hit('undoAssetCustody', 'POST', `/v1/assets/${undoAsset.id}/undo-custody`, 400, {
      body: undoBody,
      headers: ifMatch(etag(undoOut)).headers,
    });
    const undone = await hit(
      'undoAssetCustody',
      'POST',
      `/v1/assets/${undoAsset.id}/undo-custody`,
      200,
      {
        body: undoBody,
        headers: keyed(etag(undoOut)).headers,
      },
    );
    expect(undone.body.undone).toBe('checkout');
    const again = await hit(
      'undoAssetCustody',
      'POST',
      `/v1/assets/${undoAsset.id}/undo-custody`,
      409,
      {
        body: undoBody,
        headers: keyed(etag(undone)).headers,
      },
    );
    expect(again.body.code).toBe('undo-not-possible');

    // ---- link and unlink a person and a login account (M2-USR-03, ED-22)
    const linkUser = (
      await hit('createUser', 'POST', '/v1/users', 201, {
        body: {
          email: `${unique('link').toLowerCase()}@wave1.example`,
          display_name: unique('Link login'),
          role_assignments: [{ role_id: t.roles.viewer }],
        },
      })
    ).body;
    const linkee = await newPerson(t.admin);
    await hit('linkPersonToUser', 'POST', `/v1/people/${linkee.id}/link-user`, 200, {
      body: { user_id: linkUser.id },
    });
    await hit('linkPersonToUser', 'POST', `/v1/people/${linkee.id}/link-user`, 409, {
      body: { user_id: (await t.admin.get('/v1/auth/me')).body.user.id },
    });
    await hit('linkPersonToUser', 'POST', `/v1/people/${linkee.id}/link-user`, 422, { body: {} });
    await hit('linkPersonToUser', 'POST', `/v1/people/${uuid()}/link-user`, 404, {
      body: { user_id: linkUser.id },
    });
    await hit('linkPersonToUser', 'POST', `/v1/people/${linkee.id}/link-user`, 412, {
      body: { user_id: linkUser.id },
      headers: ifMatch('W/"99"').headers,
    });
    await hit('unlinkPersonFromUser', 'DELETE', `/v1/people/${linkee.id}/link-user`, 200);
    await hit('unlinkPersonFromUser', 'DELETE', `/v1/people/${linkee.id}/link-user`, 409);
    await hit('unlinkPersonFromUser', 'DELETE', `/v1/people/${uuid()}/link-user`, 404);

    // ---- 0.8.5 (F-8): an Administrator asks for the erasure of a person without a login
    const erasee = await newPerson(t.admin);
    await hit('erasePerson', 'POST', `/v1/people/${erasee.id}/erase`, 412, {
      headers: ifMatch('W/"99"').headers,
    });
    await hit('erasePerson', 'POST', `/v1/people/${erasee.id}/erase`, 202);
    await hit('erasePerson', 'POST', `/v1/people/${erasee.id}/erase`, 202);
    const withLogin = (
      (await t.admin.get('/v1/people?limit=200')).body.data as Array<{
        id: string;
        user_id: string | null;
      }>
    ).find((p) => p.user_id)!;
    await hit('erasePerson', 'POST', `/v1/people/${withLogin.id}/erase`, 409);
    await hit('erasePerson', 'POST', `/v1/people/${uuid()}/erase`, 404);

    // ---- clean up what the walk made (archive rules)
    await hit('archiveLocation', 'DELETE', `/v1/locations/${room3.body.id}`, 409, {
      headers: ifMatch('*').headers,
    }); // the asset sits there
    await hit('archiveLocation', 'DELETE', `/v1/locations/${room.body.id}`, 409, {
      headers: { 'if-match': '*' },
    }); // the person lives there
    const free = await hit('createLocation', 'POST', '/v1/locations', 201, {
      body: { name: unique('Free') },
    });
    await hit('archiveLocation', 'DELETE', `/v1/locations/${free.body.id}`, 204, {
      headers: { 'if-match': etag(free) },
    });
    await hit('archiveLocation', 'DELETE', `/v1/locations/${uuid()}`, 404, {
      headers: { 'if-match': '*' },
    });
    await hit('archiveLocation', 'DELETE', `/v1/locations/${free.body.id}`, 428);
    const spare = await newPerson(t.admin);
    await hit('archivePerson', 'DELETE', `/v1/people/${spare.id}`, 204, {
      headers: { 'if-match': '*' },
    });
    await hit('archivePerson', 'DELETE', `/v1/people/${uuid()}`, 404, {
      headers: { 'if-match': '*' },
    });
    // the person of a login account cannot be archived
    const login = (await t.admin.get(`/v1/people?q=${t.adminEmail}&has_login=true`)).body.data[0];
    await hit('archivePerson', 'DELETE', `/v1/people/${login.id}`, 409, {
      headers: { 'if-match': '*' },
    });
    expect(etag(person2)).toBeTruthy();
  });

  it('walks every Departments operation (ED-17): statuses and bodies match the contract', async () => {
    const uuid = () => randomUUID();
    const etag = (r: Resp) => String(r.headers.etag);
    const { categoryId } = await basics(t);
    const created = await hit('createDepartment', 'POST', '/v1/departments', 201, {
      body: { name: unique('Physics'), code: unique('P').toUpperCase(), description: 'Labs' },
    });
    const id = created.body.id as string;
    await hit('createDepartment', 'POST', '/v1/departments', 409, {
      body: { name: created.body.name },
    });
    await hit('createDepartment', 'POST', '/v1/departments', 422, { body: { name: '' } });
    await hit(
      'listDepartments',
      'GET',
      '/v1/departments?limit=5&include_total=true&sort=-name',
      200,
    );
    await hit('listDepartments', 'GET', '/v1/departments?sort=nope', 400);
    await hit('getDepartment', 'GET', `/v1/departments/${id}`, 200);
    await hit('getDepartment', 'GET', `/v1/departments/${uuid()}`, 404);
    const updated = await hit('updateDepartment', 'PATCH', `/v1/departments/${id}`, 200, {
      body: { description: 'Physics and chemistry' },
      headers: { 'if-match': etag(created) },
    });
    await hit('updateDepartment', 'PATCH', `/v1/departments/${id}`, 412, {
      body: { description: 'x' },
      headers: { 'if-match': etag(created) },
    });
    await hit('updateDepartment', 'PATCH', `/v1/departments/${id}`, 428, {
      body: { description: 'x' },
    });
    await hit('updateDepartment', 'PATCH', `/v1/departments/${id}`, 422, {
      body: { manager_person_id: uuid() },
      headers: { 'if-match': etag(updated) },
    });
    // in use: 409 with usage; reassign_to must be a live department (422); then the merge
    const person = await t.admin.post('/v1/people', {
      display_name: unique('P'),
      department_id: id,
    });
    expect(person.status).toBe(201);
    const asset = await t.admin.post('/v1/assets', { category_id: categoryId, department_id: id });
    expect(asset.status).toBe(201);
    await hit('archiveDepartment', 'DELETE', `/v1/departments/${id}`, 409, {
      headers: { 'if-match': etag(updated) },
    });
    await hit('archiveDepartment', 'DELETE', `/v1/departments/${id}?reassign_to=${uuid()}`, 422, {
      headers: { 'if-match': etag(updated) },
    });
    await hit('archiveDepartment', 'DELETE', `/v1/departments/${id}?reassign_to=nope`, 400, {
      headers: { 'if-match': etag(updated) },
    });
    const target = await hit('createDepartment', 'POST', '/v1/departments', 201, {
      body: { name: unique('Target') },
    });
    await hit(
      'archiveDepartment',
      'DELETE',
      `/v1/departments/${id}?reassign_to=${target.body.id}`,
      204,
      {
        headers: { 'if-match': etag(updated) },
      },
    );
    await hit('archiveDepartment', 'DELETE', `/v1/departments/${id}`, 404, {
      headers: { 'if-match': '*' },
    });
  });

  it('walks the custody settings (M2-LIFE-09, tag Custody)', async () => {
    const got = await hit('getCustodySettings', 'GET', '/v1/settings/custody', 200);
    await hit('putCustodySettings', 'PUT', '/v1/settings/custody', 428, {
      body: { loan_reminder_days: 3 },
    });
    await hit('putCustodySettings', 'PUT', '/v1/settings/custody', 412, {
      body: { loan_reminder_days: 3 },
      headers: { 'if-match': 'W/"999"' },
    });
    await hit('putCustodySettings', 'PUT', '/v1/settings/custody', 422, {
      body: { default_expected_return_days: 0 },
      headers: { 'if-match': String(got.headers.etag) },
    });
    await hit('putCustodySettings', 'PUT', '/v1/settings/custody', 200, {
      body: { default_expected_return_days: 14, loan_reminder_days: 3 },
      headers: { 'if-match': String(got.headers.etag) },
    });
  });

  it("walks the receiver's confirmation (ED-109, tag Custody): the staff and the link operations", async () => {
    const uuid = () => randomUUID();
    const { categoryId } = await basics(t);
    const anon = new Client(app);
    const yes = { answer: 'confirmed', typed_name: 'Asha Roy', device: 'web' };

    /** A check-out that asks the receiver; the token is the one of the mail, when there is an address. */
    async function handOver(extra: { email?: string; ask?: boolean } = {}) {
      const asset = await newAsset(t.admin, categoryId);
      const person = await newPerson(t.admin, extra.email ? { email: extra.email } : {});
      const before = testPorts.mail.sent.length;
      const res = await t.admin.post(
        `/v1/assets/${asset.id}/checkout`,
        { person_id: person.id, acceptance_required: extra.ask ?? true },
        keyed(),
      );
      expect(res.status, res.raw).toBe(201);
      const mail = testPorts.mail.sent.slice(before).find((m) => m.to === extra.email);
      const token = mail
        ? new URL(String(mail.data.confirmUrl)).searchParams.get('token')!
        : undefined;
      return { url: `/v1/assignments/${res.body.assignment.id}/receipt`, token };
    }

    const mailed = await handOver({ email: `${unique('rcpt').toLowerCase()}@wave1.example` });
    const silent = await handOver();
    const notAsked = await handOver({ ask: false });

    // ---- staff: read and send the link again
    await hit('getReceiptConfirmation', 'GET', mailed.url, 200);
    await hit('getReceiptConfirmation', 'GET', `/v1/assignments/${uuid()}/receipt`, 404);
    await hit('getReceiptConfirmation', 'GET', notAsked.url, 409);
    const before = testPorts.mail.sent.length;
    await hit('sendReceiptLink', 'POST', `${mailed.url}/send-link`, 200, keyed());
    const token = new URL(String(testPorts.mail.sent[before]!.data.confirmUrl)).searchParams.get(
      'token',
    )!;
    await hit('sendReceiptLink', 'POST', `${silent.url}/send-link`, 409, keyed());
    await hit('sendReceiptLink', 'POST', `${mailed.url}/send-link`, 400);
    await hit(
      'sendReceiptLink',
      'POST',
      `/v1/assignments/${uuid()}/receipt/send-link`,
      404,
      keyed(),
    );

    // ---- the receiver: no login, the token of the mail
    const link = { client: anon };
    await hit('getReceiptLink', 'GET', `/v1/receipt-links/${token}`, 200, link);
    await hit('getReceiptLink', 'GET', `/v1/receipt-links/${'x'.repeat(43)}`, 404, link);
    await hit('answerReceiptLink', 'POST', '/v1/receipt-links/answer', 422, {
      ...link,
      body: { token, answer: 'maybe' },
    });
    await hit('answerReceiptLink', 'POST', '/v1/receipt-links/answer', 404, {
      ...link,
      body: { token: 'x'.repeat(43), answer: 'confirmed' },
    });
    await hit('markReceiptSorted', 'POST', `${mailed.url}/sorted`, 409, keyed());
    await hit('answerReceiptLink', 'POST', '/v1/receipt-links/answer', 200, {
      ...link,
      body: { token, answer: 'not_right', comment: 'No charger' },
    });
    await hit('answerReceiptLink', 'POST', '/v1/receipt-links/answer', 410, {
      ...link,
      body: { token, answer: 'confirmed' },
    });

    // ---- staff: the report sorted; an answer on the screen
    await hit('markReceiptSorted', 'POST', `${mailed.url}/sorted`, 200, keyed());
    await hit('markReceiptSorted', 'POST', `${mailed.url}/sorted`, 400);
    await hit(
      'markReceiptSorted',
      'POST',
      `/v1/assignments/${uuid()}/receipt/sorted`,
      404,
      keyed(),
    );
    const here = `${silent.url}/confirm-here`;
    await hit('answerReceiptOnTheSpot', 'POST', here, 422, { ...keyed(), body: {} });
    await hit('answerReceiptOnTheSpot', 'POST', here, 400, { body: yes });
    await hit(
      'answerReceiptOnTheSpot',
      'POST',
      `/v1/assignments/${uuid()}/receipt/confirm-here`,
      404,
      {
        ...keyed(),
        body: yes,
      },
    );
    await hit('answerReceiptOnTheSpot', 'POST', here, 200, { ...keyed(), body: yes });
    await hit('answerReceiptOnTheSpot', 'POST', here, 409, { ...keyed(), body: yes });
  });

  it('the walk covered every operation of the wave-1 tags and of the Departments tag', () => {
    const required = operations.filter((o) => WAVE1_TAGS.has(o.tag)).map((o) => o.operationId);
    expect(required.length).toBeGreaterThanOrEqual(15);
    expect(required.filter((id) => !walked.has(id))).toEqual([]);
    const departments = operations.filter((o) => DEPT_TAGS.has(o.tag)).map((o) => o.operationId);
    expect(departments).toHaveLength(5);
    expect(departments.filter((id) => !walked.has(id))).toEqual([]);
  });
});
