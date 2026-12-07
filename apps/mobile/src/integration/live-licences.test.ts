/**
 * Licences on the phone against a real API (0.5.1, founder decision 2026-12-07), with the app's own code:
 * `resolveCode` (the scan), `heldLicences` / `searchLicenses` (the card's section and the Add licence
 * sheet), `assignDraft` / `freeDraft` through the real `Outbox` (`sendAction`), and `undoSeat`. Chaos as
 * in B.50 / B.60: the chaos proxy between the "phone" and the API is down (airplane mode) or drops the
 * answer after the API committed the seat; the queue sends it again with the same key: exactly one seat.
 * Both fetch variants (Node's, and one whose responses are not instances of `Response`, as Expo's).
 *
 *   MOBILE_IT_SERVER=http://<host>:<api port> pnpm --filter @assettracker/mobile test:live
 */
import { ApiError, type TypedClient } from '@assettracker/api-client';
import {
  assignDraft,
  freeDraft,
  heldLicences,
  type License,
  pickable,
  searchLicenses,
  undoSeat,
} from '../lib/licenses';
import { resolveCode } from '../lib/scan';
import { FETCH_VARIANTS } from './live-helpers';
import { ChaosProxy, queueFor, signIn } from './live-kit';

const SERVER = process.env.MOBILE_IT_SERVER;
const live = SERVER ? describe : describe.skip;
/** The chaos proxy of this file (the 40000-40999 range of the test stack; the others use +0 to +7). */
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180) + 9;

jest.setTimeout(240_000);

const run = Date.now().toString(36);

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data } = await (
    api.POST as unknown as (
      p: string,
      i: { body: unknown; params: { header: Record<string, string> } },
    ) => Promise<{ data: T }>
  )(path, { body, params: { header: { 'Idempotency-Key': crypto.randomUUID() } } });
  return data;
}

type Made = { id: string; asset_tag: string; label_code: string };

live('licences on the phone against a live API', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);
  let manager: Awaited<ReturnType<typeof signIn>>;
  let category: string;
  let location: string;

  beforeAll(async () => {
    await proxy.start();
    // The demo Asset manager (license:manage), straight to the API, for the fixture.
    manager = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'fixture', 'lic');
    category = (await manager.api.GET('/v1/models', { params: { query: { limit: 1 } } })).data!
      .data[0]!.category_id!;
    location = (
      await post<{ id: string }>(manager.api, '/v1/locations', {
        name: `Licence Room ${run}`,
        kind: 'site',
      })
    ).id;
  }, 300_000);

  afterAll(async () => {
    await proxy.stop();
    await manager?.auth.signOut();
  });

  beforeEach(() => {
    proxy.mode = 'pass';
    proxy.match = () => true;
    proxy.swallowed = [];
  });

  const newAsset = (label: string) =>
    post<Made>(manager.api, '/v1/assets', {
      category_id: category,
      name: `Licence ${label} ${run}`,
      location_id: location,
    });
  const newLicence = (label: string, seats: number) =>
    post<License>(manager.api, '/v1/licenses', { name: `Licence IT ${label} ${run}`, seats });
  const seatsOf = async (assetId: string) =>
    (
      await manager.api.GET('/v1/assets/{id}/license-seats', {
        params: { path: { id: assetId }, query: { state: 'all' } },
      })
    ).data!.data;

  describe.each(FETCH_VARIANTS)('%s fetch', (variant) => {
    let phone: Awaited<ReturnType<typeof signIn>>;
    beforeAll(async () => {
      proxy.mode = 'pass';
      proxy.match = () => true;
      phone = await signIn('admin@acme.example', variant, proxy.url, undefined, 'phone', 'lic');
    });
    afterAll(async () => {
      proxy.mode = 'pass';
      await phone.auth.signOut();
    });

    it('scan the tag, Add licence (seat given), the card lists it, Free seat, Undo', async () => {
      const a = await newAsset(`flow ${variant}`);
      const licence = await newLicence(`flow ${variant}`, 5);
      // the scan: by its tag, as typed on the scanner
      const scanned = await resolveCode(phone.api, a.asset_tag);
      expect(scanned.kind).toBe('asset');
      const assetId = (scanned as { result: { asset: { id: string } } }).result.asset.id;
      expect(assetId).toBe(a.id);
      const holder = { type: 'asset' as const, id: assetId, label: a.asset_tag };

      // the sheet's search: the licence with its seat counts, pickable
      const found = (await searchLicenses(phone.api, licence.name)).find(
        (l) => l.id === licence.id,
      )!;
      expect(found).toMatchObject({ seats: 5, seats_used: 0 });
      expect(pickable(found)).toEqual({ ok: true });

      const { box } = await queueFor(phone);
      const given = await box.submit(assignDraft(found, holder, crypto.randomUUID()));
      expect(given.status).toBe('done');
      let held = await heldLicences(phone.api, holder);
      expect(held.map((h) => [h.seat.license_name, h.license?.seats_used])).toEqual([
        [licence.name, 1],
      ]);

      const freed = await box.submit(freeDraft(held[0]!.seat, holder, crypto.randomUUID()));
      expect(freed.status).toBe('done');
      expect(await heldLicences(phone.api, holder)).toEqual([]);

      // Undo of the Free seat: the licence back to the asset (a new seat; the history keeps both)
      await undoSeat(phone.api, { kind: 'license-free', seat: held[0]!.seat }, crypto.randomUUID());
      held = await heldLicences(phone.api, holder);
      expect(held).toHaveLength(1);
      expect((await seatsOf(a.id)).length).toBe(2);
      expect(box.snapshot().entries).toEqual([]);
    });

    it('a full licence: refused with no-free-seat and the API detail, never queued', async () => {
      const a = await newAsset(`full ${variant}`);
      const b = await newAsset(`full-b ${variant}`);
      const licence = await newLicence(`full ${variant}`, 1);
      await post(manager.api, `/v1/licenses/${licence.id}/seats`, { asset_id: b.id });
      const read = (await searchLicenses(phone.api, licence.name)).find(
        (l) => l.id === licence.id,
      )!;
      expect(pickable(read)).toEqual({ ok: false, reason: 'Full: every seat is in use' });
      const { box } = await queueFor(phone);
      const outcome = await box.submit(
        assignDraft(licence, { type: 'asset', id: a.id, label: a.asset_tag }, crypto.randomUUID()),
      );
      expect(outcome.status).toBe('refused');
      expect((outcome as { error: ApiError }).error).toMatchObject({
        status: 409,
        code: 'no-free-seat',
      });
      expect(box.snapshot().entries).toEqual([]);
      expect(await seatsOf(a.id)).toEqual([]);
    });

    it('a technician (license:read only) is refused 403, never queued', async () => {
      const tech = await signIn(
        'technician@acme.example',
        variant,
        proxy.url,
        undefined,
        'tech',
        'lic',
      );
      const a = await newAsset(`tech ${variant}`);
      const licence = await newLicence(`tech ${variant}`, 2);
      // the technician reads the asset's licences
      expect(await heldLicences(tech.api, { type: 'asset', id: a.id })).toEqual([]);
      const { box } = await queueFor(tech);
      const outcome = await box.submit(
        assignDraft(licence, { type: 'asset', id: a.id, label: a.asset_tag }, crypto.randomUUID()),
      );
      expect((outcome as { error: ApiError }).error.status).toBe(403);
      expect(box.snapshot().entries).toEqual([]);
      await tech.auth.signOut();
    });

    it('CHAOS airplane mode: Add licence saved on the phone, sent exactly once when back', async () => {
      const a = await newAsset(`offline ${variant}`);
      const licence = await newLicence(`offline ${variant}`, 3);
      const holder = { type: 'asset' as const, id: a.id, label: a.asset_tag };
      const { box, answers } = await queueFor(phone);
      proxy.match = (method, path) => method === 'POST' && path.includes('/v1/licenses/');
      proxy.mode = 'down';
      const first = await box.submit(assignDraft(licence, holder, crypto.randomUUID()));
      expect(first.status).toBe('queued');
      expect(await seatsOf(a.id)).toEqual([]);
      proxy.mode = 'pass';
      expect(await box.drain()).toEqual({ sent: 1, waiting: 0, failed: 0 });
      expect(answers).toHaveLength(1);
      expect(await box.drain()).toEqual({ sent: 0, waiting: 0, failed: 0 });
      expect(await seatsOf(a.id)).toHaveLength(1);
    });

    it('CHAOS the answer is lost after the API gave the seat; the replay answers it: exactly one seat', async () => {
      const a = await newAsset(`drop ${variant}`);
      const licence = await newLicence(`drop ${variant}`, 3);
      const holder = { type: 'asset' as const, id: a.id, label: a.asset_tag };
      const { box, answers } = await queueFor(phone);
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/seats');
      proxy.mode = 'drop';
      const first = await box.submit(assignDraft(licence, holder, crypto.randomUUID()));
      expect(first.status).toBe('queued');
      expect(proxy.swallowed).toEqual([expect.objectContaining({ status: 201, replayed: false })]);
      // the API did it; the phone does not know
      expect(await seatsOf(a.id)).toHaveLength(1);
      proxy.mode = 'pass';
      expect(await box.drain()).toEqual({ sent: 1, waiting: 0, failed: 0 });
      expect(answers[0]!.replayed).toBe(true);
      expect(await seatsOf(a.id)).toHaveLength(1);
      const now = (
        await manager.api.GET('/v1/licenses/{id}', { params: { path: { id: licence.id } } })
      ).data!;
      expect(now.seats_used).toBe(1);
    });
  });
});
