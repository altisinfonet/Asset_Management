import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type App,
  type Basics,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  historyOf,
  ifMatch,
  key,
  keyed,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from './support.js';

/**
 * V1.1-6 (ED-109): the receiver's confirmation wired into the custody actions: check-out, transfer, quick loans and
 * undo; the dead link after a hand-over ended; the Confirmation filter of the asset list and of asset selections.
 */
describe.skipIf(!dbEnabled)(`receiver's confirmation in the custody actions (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let b: Basics;
  const a = () => t.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'rcust');
    b = await basics(t);
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  const requests = (from: number) =>
    testPorts.mail.sent.slice(from).filter((m) => m.template === 'custody.receipt-request');
  const sentSoFar = () => testPorts.mail.sent.length;
  const tokenOf = (mail: { data: Record<string, unknown> }) =>
    new URL(String(mail.data.confirmUrl)).searchParams.get('token')!;
  const person = () => newPerson(a(), { email: `${unique('receiver')}@example.com` });
  const asset = (categoryId = b.categoryId) => newAsset(a(), categoryId);
  const checkout = async (assetId: string, body: Record<string, unknown>) => {
    const res = await a().post(`/v1/assets/${assetId}/checkout`, body, key());
    expect(res.status, res.raw).toBe(201);
    return res;
  };
  const transfer = async (assetId: string, body: Record<string, unknown>) => {
    const res = await a().post(`/v1/assets/${assetId}/transfer`, body, key());
    expect(res.status, res.raw).toBe(201);
    return res;
  };
  const checkin = async (assetId: string) => {
    const res = await a().post(`/v1/assets/${assetId}/checkin`, {}, key());
    expect(res.status, res.raw).toBe(200);
    return res;
  };
  const undo = async (assetId: string, assignmentId: string, etag: unknown) => {
    const res = await a().post(
      `/v1/assets/${assetId}/undo-custody`,
      { assignment_id: assignmentId },
      keyed(String(etag)),
    );
    expect(res.status, res.raw).toBe(200);
    return res;
  };
  const read = async (assetId: string) => (await a().get(`/v1/assets/${assetId}`)).body;
  const answerHere = async (assignmentId: string, answer: 'confirmed' | 'not_right') => {
    const res = await a().post(
      `/v1/assignments/${assignmentId}/receipt/confirm-here`,
      { answer, typed_name: 'Asha Roy', device: 'web', comment: 'Charger missing' },
      key(),
    );
    expect(res.status, res.raw).toBe(200);
    return res;
  };
  /** A check-out that asked, with its mailed token. */
  const asked = async () => {
    const item = await asset();
    const to = await person();
    const from = sentSoFar();
    const res = await checkout(item.id, { person_id: to.id, acceptance_required: true });
    return {
      item,
      res,
      id: res.body.assignment.id as string,
      token: tokenOf(requests(from)[0]!),
    };
  };
  const expectEnded = async (token: string) => {
    const res = await new Client(app).get(`/v1/receipt-links/${token}`);
    expect(res.status, res.raw).toBe(410);
    expect(res.body).toMatchObject({ code: 'receipt-link-closed', reason: 'ended' });
  };

  it('asks a person on check-out: pending, one mail, on the assignment and the asset', async () => {
    const item = await asset();
    const to = await person();
    const from = sentSoFar();
    const res = await checkout(item.id, { person_id: to.id, acceptance_required: true });
    expect(res.body.assignment.acceptance_state).toBe('pending');
    expect(res.body.assignment.acceptance_link_sent_at).toEqual(expect.any(String));
    expect(res.body.asset.current_assignment.acceptance_state).toBe('pending');
    expect((await read(item.id)).current_assignment.acceptance_state).toBe('pending');
    expect(requests(from)).toHaveLength(1);
  });

  it('asks nobody for a location or an asset, and nothing without the flag', async () => {
    const place = await newLocation(a());
    const parent = await asset();
    const to = await person();
    const from = sentSoFar();
    for (const body of [
      { location_id: place.id, acceptance_required: true },
      { target_asset_id: parent.id, acceptance_required: true },
      { person_id: to.id },
      { person_id: to.id, acceptance_required: false },
    ]) {
      const item = await asset();
      const res = await checkout(item.id, body);
      expect(res.body.assignment.acceptance_state).toBe('not_required');
      expect(res.body.assignment.acceptance_link_sent_at).toBeNull();
      expect(res.body.asset.current_assignment.acceptance_state).toBe('not_required');
    }
    expect(requests(from)).toEqual([]);
  });

  it('asks on a transfer to a person, not on a transfer to a location', async () => {
    const item = await asset();
    const first = await person();
    const second = await person();
    const place = await newLocation(a());
    await checkout(item.id, { person_id: first.id });

    let from = sentSoFar();
    const moved = await transfer(item.id, { person_id: second.id, acceptance_required: true });
    expect(moved.body.assignment.acceptance_state).toBe('pending');
    expect(moved.body.assignment.acceptance_link_sent_at).toEqual(expect.any(String));
    expect(moved.body.asset.current_assignment.acceptance_state).toBe('pending');
    expect(requests(from).map((m) => m.to)).toEqual([second.body.email]);

    from = sentSoFar();
    const stored = await transfer(item.id, { location_id: place.id, acceptance_required: true });
    expect(stored.body.assignment.acceptance_state).toBe('not_required');
    expect(requests(from)).toEqual([]);
  });

  it('asks on a quick loan only with acceptance_from_setting, per category of the device', async () => {
    const chromebooks = (await a().post('/v1/categories', { name: unique('Chromebooks') })).body
      .id as string;
    const url = '/v1/settings/custody';
    const set = await a().put(
      url,
      { receiver_confirmation: { mode: 'categories', category_ids: [chromebooks] } },
      ifMatch((await a().get(url)).headers.etag),
    );
    expect(set.status, set.raw).toBe(200);
    const pool = async () => {
      const res = await a().post('/v1/loaner-pools', { name: unique('Cart') });
      expect(res.status, res.raw).toBe(201);
      return res.body.id as string;
    };
    const member = async (poolId: string, categoryId: string) => {
      const item = await asset(categoryId);
      const res = await a().post(`/v1/loaner-pools/${poolId}/members`, { asset_id: item.id });
      expect(res.status, res.raw).toBe(201);
      return item;
    };
    const lend = async (extra: Record<string, unknown>) => {
      const poolId = await pool();
      const chromebook = await member(poolId, chromebooks);
      const projector = await member(poolId, b.categoryId);
      const to = await person();
      const from = sentSoFar();
      const res = await a().post(
        `/v1/loaner-pools/${poolId}/quick-checkout`,
        {
          person_id: to.id,
          codes: [chromebook.body.asset_tag, projector.body.asset_tag],
          ...extra,
        },
        keyed(),
      );
      expect(res.status, res.raw).toBe(200);
      expect(res.body.summary).toMatchObject({ succeeded: 2 });
      return {
        states: res.body.results.map(
          (r: { data: { assignment: { acceptance_state: string } } }) =>
            r.data.assignment.acceptance_state,
        ),
        mails: requests(from).length,
      };
    };
    expect(await lend({ acceptance_from_setting: true })).toEqual({
      states: ['pending', 'not_required'],
      mails: 1,
    });
    expect(await lend({})).toEqual({ states: ['not_required', 'not_required'], mails: 0 });
    expect(await lend({ acceptance_from_setting: false })).toEqual({
      states: ['not_required', 'not_required'],
      mails: 0,
    });

    // the single loan of a pool takes the same flag
    const poolId = await pool();
    const chromebook = await member(poolId, chromebooks);
    const one = await a().post(
      `/v1/loaner-pools/${poolId}/checkout`,
      {
        person_id: (await person()).id,
        asset_id: chromebook.id,
        acceptance_from_setting: true,
      },
      key(),
    );
    expect(one.status, one.raw).toBe(201);
    expect(one.body.assignment.acceptance_state).toBe('pending');
  });

  it('keeps the answer on the hand-over an undo re-opens, without a new link', async () => {
    const h = await asked();
    await answerHere(h.id, 'confirmed');
    const back = await checkin(h.item.id);
    const from = sentSoFar();
    const res = await undo(h.item.id, back.body.assignment.id, back.headers.etag);
    const reopened = res.body.assignment;
    expect(reopened.id).not.toBe(h.id);
    expect(reopened).toMatchObject({
      acceptance_state: 'accepted',
      acceptance_link_sent_at: null,
    });
    const before = (await a().get(`/v1/assignments/${h.id}/receipt`)).body;
    const after = (await a().get(`/v1/assignments/${reopened.id}/receipt`)).body;
    expect(after).toMatchObject({
      state: 'accepted',
      typed_name: 'Asha Roy',
      via: 'on_the_spot',
      device: 'web',
      answered_at: before.answered_at,
      staff_user: before.staff_user,
      link_sent_at: null,
    });
    expect(requests(from)).toEqual([]);
    const events = await historyOf(a(), h.item.id);
    expect(events.filter((e) => e.event_type === 'receipt_confirmed')).toHaveLength(1);
  });

  it('keeps a sorted report on the hand-over the undo of a transfer re-opens', async () => {
    const h = await asked();
    await answerHere(h.id, 'not_right');
    const sorted = await a().post(`/v1/assignments/${h.id}/receipt/sorted`, {}, key());
    expect(sorted.status, sorted.raw).toBe(200);
    const moved = await transfer(h.item.id, { person_id: (await person()).id });
    const from = sentSoFar();
    const res = await undo(h.item.id, moved.body.assignment.id, moved.headers.etag);
    const after = (await a().get(`/v1/assignments/${res.body.assignment.id}/receipt`)).body;
    expect(after).toMatchObject({
      state: 'declined',
      comment: 'Charger missing',
      sorted_at: sorted.body.sorted_at,
      sorted_by: sorted.body.sorted_by,
      link_sent_at: null,
    });
    expect(requests(from)).toEqual([]);
  });

  it('ends the mailed link with the hand-over: check-in, transfer, undo of the check-out', async () => {
    const returned = await asked();
    await checkin(returned.item.id);
    await expectEnded(returned.token);

    const moved = await asked();
    await transfer(moved.item.id, { person_id: (await person()).id });
    await expectEnded(moved.token);

    const undone = await asked();
    await undo(undone.item.id, undone.id, undone.res.headers.etag);
    await expectEnded(undone.token);
  });

  it('filters the asset list and an asset selection by confirmation', async () => {
    t = await createTenant(app, tenancy, 'rcustf');
    b = await basics(t);
    const waiting = await asked();
    const reported = await asked();
    await answerHere(reported.id, 'not_right');
    const sorted = await asked();
    await answerHere(sorted.id, 'not_right');
    await a().post(`/v1/assignments/${sorted.id}/receipt/sorted`, {}, key());
    const confirmed = await asked();
    await answerHere(confirmed.id, 'confirmed');
    const ended = await asked();
    await checkin(ended.item.id);
    await asset();

    const ids = async (query: string) => {
      const res = await a().get(`/v1/assets?${query}`);
      expect(res.status, res.raw).toBe(200);
      return res.body.data.map((x: { id: string }) => x.id).sort();
    };
    expect(await ids('confirmation=waiting')).toEqual([waiting.item.id]);
    expect(await ids('confirmation=reported')).toEqual([reported.item.id]);
    const both = [waiting.item.id, reported.item.id].sort();
    expect(await ids('confirmation=waiting,reported')).toEqual(both);
    // a malformed query parameter is 400 everywhere in this API; in a selection (a body) it is 422
    expect((await a().get('/v1/assets?confirmation=nope')).status).toBe(400);
    const refused = await a().post(
      '/v1/labels/batches',
      { template_key: 'letter-30up-qr', filter: { confirmation: ['nope'] } },
      key(),
    );
    expect(refused.status, refused.raw).toBe(422);

    const batch = await a().post(
      '/v1/labels/batches',
      { template_key: 'letter-30up-qr', filter: { confirmation: ['waiting'] } },
      key(),
    );
    expect(batch.status, batch.raw).toBe(202);
    const stored = await ownerTenantSql(
      t.tenantId,
      `select asset_ids from app.label_batch where id = $1`,
      [batch.body.id],
    );
    expect(stored.rows[0]!.asset_ids).toEqual([waiting.item.id]);
  });
});
