/**
 * The stocktake against a real API (0.3.5: M3-STK-02 over M3-STK-01), with the app's own code (the
 * drafts of `stocktake-api.ts`, `sendAction`, the `Outbox`, the words of `stocktake.ts`) and the chaos
 * proxy of 0.3.3 in between. Every case runs with Node's fetch and with a fetch whose responses are not
 * instances of the global `Response`, as Expo's fetch answers on a phone (AUDIT B.41).
 *
 *   MOBILE_IT_SERVER=http://<host>:44000 MAILPIT_API_URL=http://<host>:44825 \
 *     MOBILE_IT_PROXY_PORT=44180 pnpm --filter @assettracker/mobile test:live
 *
 * Skipped without MOBILE_IT_SERVER; the location-scoped case needs Mailpit (its invitation).
 */
import type { ApiError, TypedClient } from '@assettracker/api-client';
import { isOtherDone } from '../lib/actions';
import type { AuthClient } from '../lib/auth-client';
import { readAsset, sendCustody } from '../lib/custody-api';
import type { SubmitOutcome } from '../lib/outbox';
import {
  type CompleteResult,
  completeBody,
  explainStocktakeFailure,
  type ScanResult,
  scanText,
  type MarkResult,
  type Stocktake,
  type StocktakeItem,
  unexpectedQuestion,
} from '../lib/stocktake';
import {
  completeDraft,
  flagDraft,
  getStocktake,
  getVariance,
  listItems,
  listStocktakes,
  markDraft,
  scanDraft,
  startDraft,
} from '../lib/stocktake-api';
import { FETCH_VARIANTS } from './live-helpers';
import { ChaosProxy, queueFor, signIn } from './live-kit';

const SERVER = process.env.MOBILE_IT_SERVER;
const MAILPIT = process.env.MAILPIT_API_URL;
const live = SERVER ? describe : describe.skip;
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180);

jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
type Phone = { api: TypedClient; auth: AuthClient };
type Made = { id: string; asset_tag: string; label_code: string };
type Box = Awaited<ReturnType<typeof queueFor>>['box'];

const fx: {
  admin?: Phone;
  site?: { id: string };
  other?: { id: string };
  category?: string;
  person?: { id: string; name: string };
  scoped?: { email: string; password: string };
  auditor?: { email: string; password: string };
} = {};

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data } = await (
    api.POST as unknown as (p: string, i: { body: unknown }) => Promise<{ data: T }>
  )(path, { body });
  return data;
}

async function newRoom(label: string, parent = fx.site!.id) {
  return post<{ id: string; name: string }>(fx.admin!.api, '/v1/locations', {
    name: `Stk ${label} ${run}`,
    kind: 'room',
    parent_id: parent,
  });
}

async function newAsset(label: string, location: string): Promise<Made> {
  return post<Made>(fx.admin!.api, '/v1/assets', {
    category_id: fx.category!,
    name: `Stk ${label} ${run}`,
    location_id: location,
  });
}

/** A room with `n` assets, and one asset registered in another room of the site (unexpected there). */
async function newRoomFixture(label: string, n = 3) {
  const room = await newRoom(label);
  const elsewhere = await newRoom(`${label} elsewhere`);
  const assets: Made[] = [];
  for (let i = 0; i < n; i++) assets.push(await newAsset(`${label} ${i}`, room.id));
  const stray = await newAsset(`${label} stray`, elsewhere.id);
  return { room, elsewhere, assets, stray };
}

/**
 * An asset registered in `roomId` and checked out to a person (ED-54: the founder's MOB00019, status
 * deployed, location still the room): left out of the snapshot of a stocktake started afterwards.
 */
async function newCheckedOut(label: string, roomId: string, due = '2031-12-10'): Promise<Made> {
  const a = await newAsset(label, roomId);
  await sendCustody(
    fx.admin!.api,
    'checkout',
    a.id,
    { person_id: fx.person!.id, expected_return: due },
    { key: crypto.randomUUID() },
  );
  return a;
}

/** The asset's custody periods still open and its check-in events, as the server has them. */
async function custodyOf(id: string) {
  const api = fx.admin!.api;
  const periods = (
    await api.GET('/v1/assets/{id}/assignments', { params: { path: { id }, query: { limit: 50 } } })
  ).data!.data;
  const history = (
    await api.GET('/v1/assets/{id}/history', { params: { path: { id }, query: { limit: 50 } } })
  ).data!.data as Array<{ event_type: string }>;
  return {
    open: periods.filter((p) => !p.checked_in_at).length,
    checkedIn: history.filter((h) => h.event_type === 'checked_in').length,
  };
}

async function itemOf(api: TypedClient, s: Stocktake, id: string): Promise<StocktakeItem> {
  const page = await listItems(api, s.id, 'unexpected', null, 200);
  return page.items.find((i) => i.id === id)!;
}

function data<T>(outcome: SubmitOutcome): T {
  if (outcome.status !== 'done' || !isOtherDone(outcome.done)) {
    throw new Error(`expected done, got ${outcome.status}`);
  }
  return outcome.done.data as T;
}

async function start(box: Box, roomId: string, name: string): Promise<Stocktake> {
  return data<Stocktake>(
    await box.submit(
      startDraft({ name, locationId: roomId, includeSublocations: true }, crypto.randomUUID()),
    ),
  );
}

function scanOf(box: Box, s: Stocktake, code: string) {
  return box.submit(
    scanDraft({ stocktakeId: s.id, stocktakeName: s.name, code, key: crypto.randomUUID() }),
  );
}

async function makeFixture() {
  const admin = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'main', 'stk');
  const site = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Stk Site ${run}`,
    kind: 'site',
  });
  const other = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Stk Elsewhere ${run}`,
    kind: 'site',
  });
  const category = (await admin.api.GET('/v1/models', { params: { query: { limit: 1 } } })).data!
    .data[0]!.category_id;
  const person = (
    await admin.api.GET('/v1/people', {
      params: { query: { limit: 1, status: ['active'] } as never },
    })
  ).data!.data.map((p) => ({ id: p.id, name: p.display_name }))[0]!;
  Object.assign(fx, { admin, site, other, category, person });

  if (MAILPIT) {
    const owner = await signIn('owner@acme.example', 'node', SERVER!, undefined, 'main', 'stk');
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const role = (key: string) => roles.find((r) => r.key === key)!.id;
    const invite = async (label: string, assignment: Record<string, unknown>) => {
      const email = `stk-${label}-${run}@acme.example`;
      await post(owner.api, '/v1/users', {
        email,
        display_name: `Stk ${label} ${run}`,
        role_assignments: [assignment],
      });
      return email;
    };
    const scopedEmail = await invite('scoped', {
      role_id: role('technician'),
      scope_type: 'location',
      location_id: site.id,
    });
    const auditorEmail = await invite('auditor', {
      role_id: role('auditor'),
      scope_type: 'tenant',
    });
    await owner.auth.signOut();
    fx.scoped = await acceptInvitation(scopedEmail, 'scoped');
    fx.auditor = await acceptInvitation(auditorEmail, 'auditor');
  }
}

/** The invitation mail of `email` (Mailpit), accepted with a new password. */
async function acceptInvitation(email: string, label: string) {
  let token: string | null = null;
  for (let i = 0; i < 60 && !token; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const found = ((await res.json()) as { messages?: Array<{ ID: string }> }).messages?.[0];
    if (found) {
      const text = (
        (await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()) as { Text: string }
      ).Text;
      token = decodeURIComponent(/token=([^\s&>"')\]]+)/.exec(text)![1]!);
    } else await sleep(500);
  }
  if (!token) throw new Error(`no invitation mail to ${email}`);
  const password = `Stk-${label}-${run}-Passw0rd!`;
  const accepted = await fetch(`${SERVER}/v1/auth/invitations/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token,
      password,
      display_name: `Stk ${label} ${run}`,
      accept_terms: true,
    }),
  });
  if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
  return { email, password };
}

live('the stocktake against a live API (0.3.5)', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);

  beforeAll(async () => {
    await makeFixture();
    await proxy.start();
  }, 420_000);

  afterAll(async () => {
    await proxy.stop();
    await fx.admin?.auth.signOut();
  });

  beforeEach(() => {
    proxy.mode = 'pass';
    proxy.match = () => true;
    proxy.swallowed = [];
  });

  describe.each(FETCH_VARIANTS)('%s fetch', (variant) => {
    let tech: Phone;
    let manager: Phone;
    beforeAll(async () => {
      proxy.mode = 'pass';
      proxy.match = () => true;
      tech = await signIn('technician@acme.example', variant, proxy.url, undefined, 'main', 'stk');
      manager = await signIn('admin@acme.example', variant, proxy.url, undefined, 'phone', 'stk');
    });
    afterAll(async () => {
      proxy.mode = 'pass';
      await tech.auth.signOut();
      await manager.auth.signOut();
    });

    it('a room: start, scan found / again / unexpected / unknown, marks, complete with mark lost and move', async () => {
      const { room, elsewhere, assets, stray } = await newRoomFixture(`walk ${variant}`, 4);
      const { box } = await queueFor(tech);
      const s = await start(box, room.id, `Walk ${variant} ${run}`);
      expect(s).toMatchObject({ status: 'open', location_id: room.id, include_sublocations: true });
      expect(s.counts).toMatchObject({ expected: 4, pending: 4, found: 0 });
      expect((await listStocktakes(tech.api, 'active')).map((x) => x.id)).toContain(s.id);

      // found by the label code, then the same asset again by its tag: a duplicate, nothing changes
      const found = data<ScanResult>(await scanOf(box, s, assets[0]!.label_code));
      expect(found).toMatchObject({ outcome: 'found', duplicate: false });
      expect(found.counts).toMatchObject({ found: 1, pending: 3 });
      expect(scanText(found)).toBe(`${assets[0]!.asset_tag} found.`);
      const again = data<ScanResult>(await scanOf(box, s, assets[0]!.asset_tag));
      expect(again).toMatchObject({ outcome: 'found', duplicate: true });
      expect(again.counts.found).toBe(1);

      // an asset of another room: unexpected, registered there
      const unexpected = data<ScanResult>(await scanOf(box, s, `${SERVER}/s/${stray.label_code}`));
      expect(unexpected).toMatchObject({ outcome: 'unexpected', duplicate: false });
      expect(unexpected.item.expected_location_id).toBe(elsewhere.id);
      expect(scanText(unexpected)).toBe(
        `${stray.asset_tag} is not expected here: it is registered in ${elsewhere.name}.`,
      );

      // a code of no asset: unknown
      const unknown = data<ScanResult>(await scanOf(box, s, `NOPE-${run}-${variant}`));
      expect(unknown).toMatchObject({ outcome: 'unknown', duplicate: false });
      expect(unknown.counts).toMatchObject({ unexpected: 1, unknown: 1 });

      // the expected list, as the screen pages it
      const pending = await listItems(tech.api, s.id, 'pending');
      expect(pending.items.map((i) => i.asset_tag).sort()).toEqual(
        assets
          .slice(1)
          .map((a) => a.asset_tag)
          .sort(),
      );
      // Found and Missing by hand; a mark of an unexpected item is refused (422), never queued
      const byId = new Map(pending.items.map((i) => [i.asset_id, i]));
      const one = byId.get(assets[1]!.id)!;
      const two = byId.get(assets[2]!.id)!;
      for (const [item, result] of [
        [one, 'found'],
        [two, 'missing'],
      ] as const) {
        const marked = await box.submit(
          markDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            item,
            result,
            key: crypto.randomUUID(),
          }),
        );
        expect(marked.status).toBe('done');
      }
      const wrong = await box.submit(
        markDraft({
          stocktakeId: s.id,
          stocktakeName: s.name,
          item: unexpected.item,
          result: 'found',
          key: crypto.randomUUID(),
        }),
      );
      expect(wrong.status).toBe('refused');
      expect(explainStocktakeFailure((wrong as { error: unknown }).error).title).toBe(
        'Not expected here',
      );
      expect(box.snapshot().entries).toEqual([]);
      expect((await getVariance(tech.api, s.id)).counts).toMatchObject({
        expected: 4,
        found: 2,
        missing: 1,
        pending: 1,
        unexpected: 1,
        unknown: 1,
      });

      // Submit: the missing (and the one never counted) marked lost, the unexpected one moved here
      const body = completeBody(
        {
          markLost: true,
          decisions: { [unexpected.item.id]: { action: 'move', tag: stray.asset_tag } },
        },
        ['*'],
        s,
      );
      const done = data<CompleteResult>(
        await box.submit(
          completeDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            body,
            key: crypto.randomUUID(),
          }),
        ),
      );
      expect(done.stocktake.status).toBe('completed');
      expect(done.summary).toMatchObject({ failed: 0 });
      expect(done.summary.applied).toBeGreaterThanOrEqual(3);
      expect((await readAsset(tech.api, stray.id)).asset.location_id).toBe(room.id);
      for (const lost of [assets[2]!, assets[3]!]) {
        expect((await readAsset(tech.api, lost.id)).asset.status?.state_type).toBe('lost');
      }
      expect((await readAsset(tech.api, assets[0]!.id)).asset.status?.state_type).not.toBe('lost');
      // closed: a later scan is refused (409 stocktake-closed), never queued
      const late = await scanOf(box, s, assets[1]!.asset_tag);
      expect(late.status).toBe('refused');
      expect((late as { error: ApiError }).error.status).toBe(409);
      expect(explainStocktakeFailure((late as { error: unknown }).error).title).toBe(
        'Stocktake closed',
      );
      expect(box.snapshot().entries).toEqual([]);
      expect((await getStocktake(tech.api, s.id)).status).toBe('completed');
    });

    it('exactly once: the scan reaches the API, the answer is lost, the queue resends the same key; counts not doubled', async () => {
      const { room, assets } = await newRoomFixture(`chaos ${variant}`, 2);
      const { box, answers } = await queueFor(tech);
      const s = await start(box, room.id, `Chaos ${variant} ${run}`);
      proxy.mode = 'drop';
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/scans');
      const first = await scanOf(box, s, assets[0]!.asset_tag);
      expect(first.status).toBe('queued');
      expect(proxy.swallowed).toEqual([expect.objectContaining({ status: 200, replayed: false })]);
      // the API applied it already
      expect((await getVariance(manager.api, s.id)).counts.found).toBe(1);
      // the next scan queues behind it (never overtakes)
      proxy.mode = 'pass';
      const second = await scanOf(box, s, assets[1]!.asset_tag);
      expect(second.status).toBe('queued');
      const key = box.snapshot().entries[0]!.key;
      answers.length = 0;
      const sent = await box.drain();
      expect(sent).toMatchObject({ sent: 2, waiting: 0, failed: 0 });
      // the first answer is the stored one (replayed), the counts are not doubled
      expect(answers.map((a) => isOtherDone(a) && a.replayed)).toEqual([true, false]);
      const replayed = (answers[0] as { data: ScanResult }).data;
      expect(replayed).toMatchObject({ outcome: 'found', duplicate: false });
      expect(key).toBeTruthy();
      const v = await getVariance(manager.api, s.id);
      expect(v.counts).toMatchObject({ expected: 2, found: 2, pending: 0 });
      const found = await listItems(manager.api, s.id, 'found');
      expect(found.items).toHaveLength(2);
    });

    it('a checked-out asset found here (ED-54): checked_out with the holder; Flag and its clearing through the queue; Check in here completes once, a resent completion key checks in nothing more', async () => {
      const { room, assets, stray } = await newRoomFixture(`out ${variant}`, 1);
      const held = await newCheckedOut(`out held ${variant}`, room.id);
      const { box, answers } = await queueFor(tech);
      const s = await start(box, room.id, `Out ${variant} ${run}`);
      // checked out: not in the snapshot
      expect(s.counts).toMatchObject({ expected: 1 });

      const found = data<ScanResult>(await scanOf(box, s, held.asset_tag));
      expect(found).toMatchObject({ outcome: 'unexpected', duplicate: false });
      expect(found.item.unexpected_reason).toBe('checked_out');
      expect(found.item.checked_out).toMatchObject({
        holder_type: 'person',
        holder_id: fx.person!.id,
        holder_name: fx.person!.name,
        due_on: '2031-12-10',
        overdue: false,
      });
      expect(found.counts).toMatchObject({ unexpected: 1, checked_out: 1 });
      expect(unexpectedQuestion(found.item)).toBe(
        `${held.asset_tag} is checked out to ${fx.person!.name}, but it was found here.`,
      );
      // one registered elsewhere still reads elsewhere (Move offered)
      const odd = data<ScanResult>(await scanOf(box, s, stray.asset_tag));
      expect(odd.item.unexpected_reason).toBe('elsewhere');
      expect(data<ScanResult>(await scanOf(box, s, assets[0]!.asset_tag)).outcome).toBe('found');

      // Flag for review through the queue: flagged on the server; another choice clears it
      const flagged = data<MarkResult>(
        await box.submit(
          flagDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            item: found.item,
            flagged: true,
            key: crypto.randomUUID(),
          }),
        ),
      );
      expect(flagged.item.flagged).toBe(true);
      expect(flagged.counts.flagged).toBe(1);
      expect(await itemOf(manager.api, s, found.item.id)).toMatchObject({
        flagged: true,
        unexpected_reason: 'checked_out',
      });
      const cleared = data<MarkResult>(
        await box.submit(
          flagDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            item: found.item,
            flagged: false,
            key: crypto.randomUUID(),
          }),
        ),
      );
      expect(cleared.item.flagged).toBe(false);
      expect((await itemOf(manager.api, s, found.item.id)).flagged).toBe(false);
      expect((await getVariance(tech.api, s.id)).counts.flagged).toBe(0);

      // Submit with Check in here; the answer is lost on the way, the queue resends the same key
      const body = completeBody(
        {
          markLost: false,
          decisions: {
            [found.item.id]: { action: 'check_in', tag: held.asset_tag, reason: 'checked_out' },
            [odd.item.id]: { action: 'ignore', tag: stray.asset_tag, reason: 'elsewhere' },
          },
        },
        ['asset:update', 'asset:checkin', 'stocktake:manage'],
        s,
      );
      expect(body.resolutions).toEqual(
        expect.arrayContaining([{ item_id: found.item.id, action: 'check_in' }]),
      );
      proxy.mode = 'drop';
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/complete');
      const first = await box.submit(
        completeDraft({ stocktakeId: s.id, stocktakeName: s.name, body, key: crypto.randomUUID() }),
      );
      expect(first.status).toBe('queued');
      expect(proxy.swallowed).toEqual([expect.objectContaining({ status: 200, replayed: false })]);
      proxy.mode = 'pass';
      answers.length = 0;
      expect(await box.drain()).toMatchObject({ sent: 1, waiting: 0, failed: 0 });
      expect(answers.map((a) => isOtherDone(a) && a.replayed)).toEqual([true]);
      const done = (answers[0] as { data: CompleteResult }).data;
      expect(done.stocktake.status).toBe('completed');
      expect(done.summary.failed).toBe(0);

      // checked in once, at the room
      const after = await readAsset(tech.api, held.id);
      expect(after.asset.location_id).toBe(room.id);
      expect(await custodyOf(held.id)).toEqual({ open: 0, checkedIn: 1 });
      const item = (
        await tech.api.GET('/v1/stocktakes/{id}/items', {
          params: { path: { id: s.id }, query: { limit: 200 } as never },
        })
      ).data!.data.find((i) => i.id === found.item.id)!;
      expect(item).toMatchObject({ resolution: 'check_in', resolution_status: 'applied' });
      // the stranger was ignored: still where it is registered
      expect((await readAsset(tech.api, stray.id)).asset.location_id).not.toBe(room.id);
    });

    it('an asset registered inside the counted place reads in_place; a Move is never sent for it', async () => {
      const { room } = await newRoomFixture(`inplace ${variant}`, 1);
      const { box } = await queueFor(tech);
      const s = await start(box, room.id, `In place ${variant} ${run}`);
      // added after the start, registered in the room: not in the snapshot
      const late = await newAsset(`inplace late ${variant}`, room.id);
      const got = data<ScanResult>(await scanOf(box, s, late.asset_tag));
      expect(got.outcome).toBe('unexpected');
      expect(got.item.unexpected_reason).toBe('in_place');
      const body = completeBody(
        {
          markLost: false,
          decisions: { [got.item.id]: { action: 'move', tag: late.asset_tag } },
        },
        ['*'],
        s,
        { [got.item.id]: got.item.unexpected_reason },
      );
      expect(body.resolutions).toEqual([]);
      const done = data<CompleteResult>(
        await box.submit(
          completeDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            body,
            key: crypto.randomUUID(),
          }),
        ),
      );
      expect(done.stocktake.status).toBe('completed');
    });

    it('two phones scan the same session at once: nothing is counted twice', async () => {
      const { room, assets } = await newRoomFixture(`two ${variant}`, 5);
      const a = await queueFor(tech);
      const b = await queueFor(manager);
      const s = await start(a.box, room.id, `Two ${variant} ${run}`);
      const codes = assets.map((x) => x.asset_tag);
      const results = await Promise.all([
        ...codes.map((c) => scanOf(a.box, s, c)),
        ...codes.map((c) => scanOf(b.box, s, c)),
      ]);
      const answers = results.map((r) => data<ScanResult>(r));
      expect(answers.every((r) => r.outcome === 'found')).toBe(true);
      // each asset counted exactly once: one first scan, one duplicate
      expect(answers.filter((r) => !r.duplicate)).toHaveLength(5);
      expect(answers.filter((r) => r.duplicate)).toHaveLength(5);
      const v = await getVariance(manager.api, s.id);
      expect(v.counts).toMatchObject({ expected: 5, found: 5, pending: 0, unexpected: 0 });
      expect(v.progress_percent).toBe(100);
    });

    (MAILPIT ? it : it.skip)(
      'an Auditor counts and completes, but mark lost / move are refused (403) and never queued; ignore completes',
      async () => {
        const auditor = await signIn(
          fx.auditor!.email,
          variant,
          proxy.url,
          fx.auditor!.password,
          'main',
          'stk',
        );
        const { room, assets, stray } = await newRoomFixture(`auditor ${variant}`, 2);
        const { box } = await queueFor(auditor);
        const s = await start(box, room.id, `Auditor ${variant} ${run}`);
        expect(data<ScanResult>(await scanOf(box, s, assets[0]!.asset_tag)).outcome).toBe('found');
        const odd = data<ScanResult>(await scanOf(box, s, stray.asset_tag));
        expect(odd.outcome).toBe('unexpected');
        // what a phone would send if it offered mark lost and move to an Auditor: refused
        const refused = await box.submit(
          completeDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            body: {
              missing_action: 'mark_lost',
              unexpected_action: 'ignore',
              resolutions: [{ item_id: odd.item.id, action: 'move' }],
            },
            key: crypto.randomUUID(),
          }),
        );
        expect((refused as { error: ApiError }).error.status).toBe(403);
        expect(box.snapshot().entries).toEqual([]);
        // the app's body for an Auditor: ignore only
        const permissions = ['asset:read', 'audit:read', 'stocktake:read', 'stocktake:manage'];
        const body = completeBody(
          {
            markLost: true,
            decisions: { [odd.item.id]: { action: 'move', tag: stray.asset_tag } },
          },
          permissions,
          s,
        );
        expect(body).toEqual({
          missing_action: 'ignore',
          unexpected_action: 'ignore',
          resolutions: [],
        });
        const done = data<CompleteResult>(
          await box.submit(
            completeDraft({
              stocktakeId: s.id,
              stocktakeName: s.name,
              body,
              key: crypto.randomUUID(),
            }),
          ),
        );
        expect(done.stocktake.status).toBe('completed');
        expect(done.summary.applied).toBe(0);
        expect((await readAsset(fx.admin!.api, assets[1]!.id)).asset.status?.state_type).not.toBe(
          'lost',
        );
        await auditor.auth.signOut();
      },
    );

    (MAILPIT ? it : it.skip)(
      "an Auditor's completion with Check in here is refused (403) and never queued; the app's body leaves it out",
      async () => {
        const auditor = await signIn(
          fx.auditor!.email,
          variant,
          proxy.url,
          fx.auditor!.password,
          'main',
          'stk',
        );
        const { room } = await newRoomFixture(`auditor out ${variant}`, 1);
        const held = await newCheckedOut(`auditor held ${variant}`, room.id);
        const { box } = await queueFor(auditor);
        const s = await start(box, room.id, `Auditor out ${variant} ${run}`);
        const odd = data<ScanResult>(await scanOf(box, s, held.asset_tag));
        expect(odd.item.unexpected_reason).toBe('checked_out');
        const refused = await box.submit(
          completeDraft({
            stocktakeId: s.id,
            stocktakeName: s.name,
            body: {
              missing_action: 'ignore',
              unexpected_action: 'ignore',
              resolutions: [{ item_id: odd.item.id, action: 'check_in' }],
            },
            key: crypto.randomUUID(),
          }),
        );
        expect(refused.status).toBe('refused');
        expect((refused as { error: ApiError }).error.status).toBe(403);
        expect(explainStocktakeFailure((refused as { error: unknown }).error).title).toBe(
          'Not allowed',
        );
        expect(box.snapshot().entries).toEqual([]);
        expect(await custodyOf(held.id)).toEqual({ open: 1, checkedIn: 0 });
        // the app's body for an Auditor: no check_in
        const body = completeBody(
          {
            markLost: false,
            decisions: {
              [odd.item.id]: { action: 'check_in', tag: held.asset_tag, reason: 'checked_out' },
            },
          },
          ['asset:read', 'audit:read', 'stocktake:read', 'stocktake:manage'],
          s,
        );
        expect(body.resolutions).toEqual([]);
        expect(
          data<CompleteResult>(
            await box.submit(
              completeDraft({
                stocktakeId: s.id,
                stocktakeName: s.name,
                body,
                key: crypto.randomUUID(),
              }),
            ),
          ).stocktake.status,
        ).toBe('completed');
        expect(await custodyOf(held.id)).toEqual({ open: 1, checkedIn: 0 });
        await auditor.auth.signOut();
      },
    );

    it('a viewer is refused (403) and nothing is queued', async () => {
      const viewer = await signIn(
        'viewer@acme.example',
        variant,
        proxy.url,
        undefined,
        'main',
        'stk',
      );
      const { room } = await newRoomFixture(`viewer ${variant}`, 1);
      const { box: techBox } = await queueFor(tech);
      const s = await start(techBox, room.id, `Viewer ${variant} ${run}`);
      const { box } = await queueFor(viewer);
      const started = await box.submit(startDraft({ locationId: room.id }, crypto.randomUUID()));
      expect((started as { error: ApiError }).error.status).toBe(403);
      const scanned = await scanOf(box, s, 'ANY');
      expect((scanned as { error: ApiError }).error.status).toBe(403);
      expect(explainStocktakeFailure((scanned as { error: unknown }).error).title).toBe(
        'Not allowed',
      );
      expect(box.snapshot().entries).toEqual([]);
      await expect(listStocktakes(viewer.api, 'active')).rejects.toMatchObject({ status: 403 });
      await viewer.auth.signOut();
    });

    (MAILPIT ? it : it.skip)(
      'a technician limited to one site: an asset outside it reads unknown; inside it is found',
      async () => {
        const limited = await signIn(
          fx.scoped!.email,
          variant,
          proxy.url,
          fx.scoped!.password,
          'main',
          'stk',
        );
        const { room, assets } = await newRoomFixture(`scope ${variant}`, 1);
        const outside = await newAsset(`scope out ${variant}`, fx.other!.id);
        const { box } = await queueFor(limited);
        // a saved filter alone is refused for a location-limited user (a place is required)
        const noPlace = await box.submit(startDraft({ name: 'x' }, crypto.randomUUID()));
        expect(noPlace.status).toBe('refused');
        const s = await start(box, room.id, `Scope ${variant} ${run}`);
        const out = data<ScanResult>(await scanOf(box, s, outside.asset_tag));
        expect(out.outcome).toBe('unknown');
        expect(out.item.asset_id).toBeNull();
        const inside = data<ScanResult>(await scanOf(box, s, assets[0]!.asset_tag));
        expect(inside).toMatchObject({ outcome: 'found', duplicate: false });
        expect(box.snapshot().entries).toEqual([]);
        await limited.auth.signOut();
      },
    );
  });
});
