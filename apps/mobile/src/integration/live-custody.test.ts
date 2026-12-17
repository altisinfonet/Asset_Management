/**
 * Check-out, check-in, transfer, photos and the retry queue against a real API (0.3.3: M3-FLOW-01,
 * M3-FLOW-02, M3-FLOW-03; ED-47), with the app's own code (`sendCustody`, `undoCustody`, `uploadPhoto`,
 * the `Outbox`, the `AuthClient`) and chaos in between: a proxy between the "phone" and the API that
 * forwards a request and then kills the connection before the answer reaches the phone, or holds the
 * answer while the "app" is killed. Every case runs with Node's fetch and with a fetch whose responses
 * are not instances of the global `Response`, as Expo's fetch answers on a phone (AUDIT B.41).
 *
 *   MOBILE_IT_SERVER=http://<host>:40000 MAILPIT_API_URL=http://<host>:40825 \
 *     pnpm --filter @assettracker/mobile test:live
 *
 * Skipped without MOBILE_IT_SERVER; the location-scoped case needs Mailpit (its invitation).
 *
 * The presigned PUT: on the phone the photo's bytes are streamed from the local file by
 * expo-file-system's native upload (`File.upload`, BINARY_CONTENT, the API's headers). Here the same
 * request is made with Node's fetch: method PUT, exactly the headers the API listed, the file's bytes
 * as the body (so the signed `content-type` and `content-length` match). What cannot be run off a phone
 * is the native transfer itself (NSURLSession / OkHttp, background sessions): the founder's checklist.
 */
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, type TypedClient } from '@assettracker/api-client';
import type { AuthClient } from '../lib/auth-client';
import { type CustodyKind } from '../lib/custody';
import { readAsset, scanStatus, sendCustody, undoCustody } from '../lib/custody-api';
import type { DraftAction } from '../lib/outbox';
import { FETCH_VARIANTS, PASSWORD, webSignIn } from './live-helpers';
import { ChaosProxy, queueFile, queueFor, signIn, tinyPng } from './live-kit';

const SERVER = process.env.MOBILE_IT_SERVER;
const MAILPIT = process.env.MAILPIT_API_URL;
const live = SERVER ? describe : describe.skip;
/** The chaos proxy listens here (the 40000-40999 range of the test stack). */
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180);

jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);

// ------------------------------------------------------------------------------- fixture

const fixture: {
  admin?: { api: TypedClient; auth: AuthClient };
  room?: { id: string; name: string };
  other?: { id: string };
  category?: string;
  people?: Array<{ id: string; name: string }>;
  scoped?: { email: string; password: string };
} = {};

type Made = { id: string; asset_tag: string; label_code: string };

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data } = await (
    api.POST as unknown as (p: string, i: { body: unknown }) => Promise<{ data: T }>
  )(path, { body });
  return data;
}

/** A new asset in stock (deployable) in the fixture's room. */
async function newAsset(label: string, location = fixture.room!.id): Promise<Made> {
  return post<Made>(fixture.admin!.api, '/v1/assets', {
    category_id: fixture.category!,
    name: `Custody ${label} ${run}`,
    location_id: location,
  });
}

/** What the server has for the asset: its custody periods and its check-out events. */
async function serverView(id: string) {
  const api = fixture.admin!.api;
  const periods = (
    await api.GET('/v1/assets/{id}/assignments', { params: { path: { id }, query: { limit: 50 } } })
  ).data!.data;
  const history = (
    await api.GET('/v1/assets/{id}/history', { params: { path: { id }, query: { limit: 50 } } })
  ).data!.data as Array<{ event_type: string }>;
  const count = (type: string) => history.filter((h) => h.event_type === type).length;
  return {
    periods,
    open: periods.filter((p) => !p.checked_in_at).length,
    checkedOut: count('checked_out'),
    checkedIn: count('checked_in'),
    transferred: count('transferred'),
    undone: count('custody_undone'),
  };
}

const checkoutDraft = (
  a: Made,
  personId: string,
  over: Partial<DraftAction> = {},
): DraftAction => ({
  kind: 'checkout',
  assetId: a.id,
  assetTag: a.asset_tag,
  labelCode: a.label_code,
  summary: `Check out ${a.asset_tag}`,
  body: { person_id: personId, note: `chaos ${run}` },
  key: crypto.randomUUID(),
  ifMatch: null,
  photos: [],
  ...over,
});

async function makeFixture() {
  const admin = await signIn('admin@acme.example', 'node', SERVER!);
  const site = await post<{ id: string; name: string }>(admin.api, '/v1/locations', {
    name: `Custody Site ${run}`,
    kind: 'site',
  });
  const room = await post<{ id: string; name: string }>(admin.api, '/v1/locations', {
    name: `Custody Room ${run}`,
    kind: 'room',
    parent_id: site.id,
  });
  const other = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Custody Elsewhere ${run}`,
    kind: 'site',
  });
  // an asset category (a model's), as the scan fixture does
  const category = (await admin.api.GET('/v1/models', { params: { query: { limit: 1 } } })).data!
    .data[0]!.category_id;
  const people = (
    await admin.api.GET('/v1/people', {
      params: { query: { limit: 10, status: ['active'] } as never },
    })
  ).data!.data.map((p) => ({ id: p.id, name: p.display_name }));
  Object.assign(fixture, { admin, room, other, category, people });

  if (MAILPIT) {
    const owner = await signIn('owner@acme.example', 'node', SERVER!);
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const technician = roles.find((r) => r.key === 'technician')!;
    const email = `cust-scoped-${run}@acme.example`;
    await post(owner.api, '/v1/users', {
      email,
      display_name: `Custody Scoped ${run}`,
      role_assignments: [{ role_id: technician.id, scope_type: 'location', location_id: site.id }],
    });
    await owner.auth.signOut();
    let token: string | null = null;
    for (let i = 0; i < 60 && !token; i++) {
      const res = await fetch(
        `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
      );
      const found = ((await res.json()) as { messages?: Array<{ ID: string }> }).messages?.[0];
      if (found) {
        const text = (
          (await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()) as { Text: string }
        ).Text;
        token = decodeURIComponent(/token=([^\s&>"')\]]+)/.exec(text)![1]!);
      } else await sleep(500);
    }
    if (!token) throw new Error(`no invitation mail to ${email}`);
    const password = `Cust-${run}-Passw0rd!`;
    const accepted = await fetch(`${SERVER}/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        password,
        display_name: `Custody Scoped ${run}`,
        accept_terms: true,
      }),
    });
    if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
    fixture.scoped = { email, password };
  }
}

// ------------------------------------------------------------------------------- the cases

live('custody and the retry queue against a live API', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);

  beforeAll(async () => {
    await makeFixture();
    await proxy.start();
  }, 420_000);

  afterAll(async () => {
    await proxy.stop();
    await fixture.admin?.auth.signOut();
  });

  beforeEach(() => {
    proxy.mode = 'pass';
    proxy.match = () => true;
    proxy.swallowed = [];
  });

  describe.each(FETCH_VARIANTS)('%s fetch', (variant) => {
    let tech: Awaited<ReturnType<typeof signIn>>;
    beforeAll(async () => {
      // (runs before the beforeEach reset: a failed case of the other variant may have left it down)
      proxy.mode = 'pass';
      proxy.match = () => true;
      tech = await signIn('technician@acme.example', variant, proxy.url);
    });
    afterAll(async () => {
      proxy.mode = 'pass';
      await tech.auth.signOut();
    });

    it('check-out, transfer and check-in as a technician (key and If-Match), then Undo', async () => {
      const [p1, p2] = fixture.people!;
      const a = await newAsset(`flow ${variant}`);
      const read = await readAsset(tech.api, a.id);
      expect(read.etag).toBeTruthy();

      const out = await sendCustody(
        tech.api,
        'checkout',
        a.id,
        { person_id: p1!.id },
        {
          key: crypto.randomUUID(),
          ifMatch: read.etag!,
        },
      );
      expect(out.asset.current_assignment).toMatchObject({ target_id: p1!.id });
      expect(out.etag).toBeTruthy();
      expect(out.etag).not.toBe(read.etag);

      const moved = await sendCustody(
        tech.api,
        'transfer',
        a.id,
        { person_id: p2!.id, reason: `swap ${run}` },
        { key: crypto.randomUUID(), ifMatch: out.etag! },
      );
      expect(moved.asset.current_assignment).toMatchObject({ target_id: p2!.id });

      const back = await sendCustody(
        tech.api,
        'checkin',
        a.id,
        { condition: 'damaged', note: 'cracked', checkin_location_id: fixture.room!.id },
        { key: crypto.randomUUID(), ifMatch: moved.etag! },
      );
      expect(back.asset.current_assignment ?? null).toBeNull();
      expect(back.assignment).toMatchObject({
        checkin_condition: 'damaged',
        checkin_note: 'cracked',
      });

      let view = await serverView(a.id);
      expect(view).toMatchObject({ open: 0, checkedOut: 1, transferred: 1, checkedIn: 1 });
      expect(view.periods).toHaveLength(2);

      // Undo of the check-in (ED-23): custody re-opened for the same holder
      await undoCustody(tech.api, a.id, back.assignment.id, back.etag!, crypto.randomUUID());
      view = await serverView(a.id);
      expect(view).toMatchObject({ open: 1, undone: 1 });
    });

    it('a viewer is refused (403) and nothing is queued', async () => {
      const viewer = await signIn('viewer@acme.example', variant, proxy.url);
      const a = await newAsset(`viewer ${variant}`);
      const { box } = await queueFor(viewer);
      const outcome = await box.submit(checkoutDraft(a, fixture.people![0]!.id));
      expect(outcome.status).toBe('refused');
      expect((outcome as { error: ApiError }).error.status).toBe(403);
      expect(box.snapshot().entries).toEqual([]);
      expect((await serverView(a.id)).checkedOut).toBe(0);
      await viewer.auth.signOut();
    });

    (MAILPIT ? it : it.skip)(
      'a technician limited to one site: outside it "not found" (404), never queued; inside it works',
      async () => {
        const { scoped } = fixture as Required<typeof fixture>;
        const limited = await signIn(scoped.email, variant, proxy.url, scoped.password);
        const outside = await newAsset(`outside ${variant}`, fixture.other!.id);
        const inside = await newAsset(`inside ${variant}`);
        const { box } = await queueFor(limited);
        const refused = await box.submit(checkoutDraft(outside, fixture.people![0]!.id));
        expect(refused.status).toBe('refused');
        expect((refused as { error: ApiError }).error.status).toBe(404);
        expect(box.snapshot().entries).toEqual([]);
        // a person outside the scope cannot be the target either: 422 not-found at /person_id, or
        // the checkout works when the person is inside; to keep it simple check a location target
        const ok = await box.submit(
          checkoutDraft(inside, '', { body: { location_id: fixture.room!.id } }),
        );
        expect(ok.status).toBe('done');
        await limited.auth.signOut();
      },
    );

    it('conflicts: a stale ETag is 412, an asset already out is 409; neither is queued', async () => {
      const a = await newAsset(`conflict ${variant}`);
      const seen = await readAsset(tech.api, a.id);
      // meanwhile, on the web, someone checks it out
      await sendCustody(
        fixture.admin!.api,
        'checkout',
        a.id,
        { person_id: fixture.people![1]!.id },
        {
          key: crypto.randomUUID(),
        },
      );
      const { box } = await queueFor(tech);
      const stale = await box.submit(
        checkoutDraft(a, fixture.people![0]!.id, { ifMatch: seen.etag! }),
      );
      expect(stale.status).toBe('refused');
      expect((stale as { error: ApiError }).error.status).toBe(412);
      const out = await box.submit(checkoutDraft(a, fixture.people![0]!.id));
      expect((out as { error: ApiError }).error).toMatchObject({
        status: 409,
        code: 'asset-already-checked-out',
      });
      expect(box.snapshot().entries).toEqual([]);
      expect((await serverView(a.id)).checkedOut).toBe(1);
    });

    it('CHAOS: the connection drops after the API applied the check-out; the replay answers it again: exactly one', async () => {
      const a = await newAsset(`drop ${variant}`);
      const read = await readAsset(tech.api, a.id);
      const { box, answers } = await queueFor(tech);
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/checkout');
      proxy.mode = 'drop';
      const first = await box.submit(
        checkoutDraft(a, fixture.people![0]!.id, { ifMatch: read.etag! }),
      );
      expect(first.status).toBe('queued');
      expect(proxy.swallowed).toEqual([expect.objectContaining({ status: 201, replayed: false })]);
      // the API did it; the phone does not know
      expect((await serverView(a.id)).checkedOut).toBe(1);
      const key = box.snapshot().entries[0]!.key;

      proxy.mode = 'pass';
      expect(await box.drain()).toEqual({ sent: 1, waiting: 0, failed: 0 });
      // the same key and body: the API replays its stored answer (its If-Match is not looked at again)
      expect(answers).toHaveLength(1);
      expect(answers[0]!.replayed).toBe(true);
      expect(box.snapshot().entries).toEqual([]);
      const view = await serverView(a.id);
      expect(view).toMatchObject({ checkedOut: 1, open: 1 });
      expect(view.periods).toHaveLength(1);
      void key;
    });

    it('CHAOS: the app is killed mid-drain; a new app from the saved queue resumes: exactly one', async () => {
      const a = await newAsset(`kill ${variant}`);
      const file = queueFile();
      const dying = await queueFor(tech, file);
      // offline first: saved, nothing reached the API
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/checkout');
      proxy.mode = 'down';
      expect((await dying.box.submit(checkoutDraft(a, fixture.people![0]!.id))).status).toBe(
        'queued',
      );
      expect((await serverView(a.id)).checkedOut).toBe(0);

      // back online: the drain's request reaches the API, which commits it; the answer is held...
      proxy.mode = 'hold';
      void dying.box.drain();
      for (let i = 0; i < 100 && proxy.swallowed.length === 0; i++) await sleep(100);
      expect(proxy.swallowed).toHaveLength(1);
      // ...and the app is killed before it arrives: nothing more is written by it
      file.kill();
      // what it had saved: the action, not sent as far as the app knows, its key and frozen body
      expect(JSON.parse(file.text()!).entries[0]).toMatchObject({ state: 'waiting', frozen: true });

      // the app starts again from what it had saved
      proxy.mode = 'pass';
      const restarted = await queueFor(tech, queueFile(file.text()));
      expect(restarted.box.snapshot().entries[0]!.state).toBe('waiting');
      const result = await restarted.box.drain();
      expect(result).toEqual({ sent: 1, waiting: 0, failed: 0 });
      expect(restarted.answers[0]!.replayed).toBe(true);
      proxy.release();

      const view = await serverView(a.id);
      expect(view).toMatchObject({ checkedOut: 1, open: 1 });
      expect(view.periods).toHaveLength(1);
    });

    it('CHAOS: the access token runs out while actions wait; the drain refreshes it: exactly one', async () => {
      const a = await newAsset(`expiry ${variant}`);
      const { box } = await queueFor(tech);
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/checkout');
      proxy.mode = 'down';
      expect((await box.submit(checkoutDraft(a, fixture.people![0]!.id))).status).toBe('queued');
      // 15 minutes later: the stored access token has run out
      const before = (await tech.tokens.load())!;
      await tech.tokens.save({ ...before, accessExpiresAt: Date.now() - 1000 });
      proxy.mode = 'pass';
      expect(await box.drain()).toEqual({ sent: 1, waiting: 0, failed: 0 });
      const after = (await tech.tokens.load())!;
      expect(after.refresh).not.toBe(before.refresh); // refreshed (rotated) during the drain
      expect(after.sessionId).toBe(before.sessionId);
      expect((await serverView(a.id)).checkedOut).toBe(1);
    });

    it('CHAOS: the sign-in is ended on the web while actions wait; the queue is wiped with the tokens, nothing sent', async () => {
      const phone = await signIn('technician@acme.example', variant, proxy.url, PASSWORD, 'second');
      const a = await newAsset(`revoked ${variant}`);
      const file = queueFile();
      const { box } = await queueFor(phone, file);
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/checkout');
      proxy.mode = 'down';
      expect((await box.submit(checkoutDraft(a, fixture.people![0]!.id))).status).toBe('queued');
      const web = await webSignIn(SERVER!, 'technician@acme.example');
      const session = (await web.sessions()).find(
        (s) => s.client === 'mobile' && s.device_name === `Test phone cust second ${variant}`,
      );
      expect(await web.revoke(session!.id)).toBe(204);
      await web.signOut();
      proxy.mode = 'pass';
      await box.drain();
      for (let i = 0; i < 50 && file.text() !== null; i++) await sleep(50);
      expect(file.text()).toBeNull();
      expect(box.snapshot().entries).toEqual([]);
      expect(await phone.auth.isSignedIn()).toBe(false);
      expect((await serverView(a.id)).checkedOut).toBe(0);
    });

    it('PHOTO: a check-in with a photo taken offline: uploaded on reconnect (presigned PUT to MinIO), linked, scanned clean', async () => {
      const a = await newAsset(`photo ${variant}`);
      const out = await sendCustody(
        tech.api,
        'checkout',
        a.id,
        { person_id: fixture.people![0]!.id },
        {
          key: crypto.randomUUID(),
        },
      );
      const png = tinyPng();
      const dir = await mkdtemp(join(tmpdir(), 'atcust-'));
      const path = join(dir, 'photo.png');
      await writeFile(path, png);

      const { box } = await queueFor(tech);
      proxy.mode = 'down'; // everything, including the attachment create
      const draft: DraftAction = {
        kind: 'checkin' as CustodyKind,
        assetId: a.id,
        assetTag: a.asset_tag,
        labelCode: a.label_code,
        summary: `Check in ${a.asset_tag}`,
        body: { condition: 'damaged', note: 'screen cracked' },
        key: crypto.randomUUID(),
        ifMatch: out.etag ?? null,
        photos: [
          {
            uri: path,
            size: png.byteLength,
            filename: 'photo.png',
            contentType: 'image/png',
            createKey: crypto.randomUUID(),
          },
        ],
      };
      expect((await box.submit(draft)).status).toBe('queued');
      expect((await serverView(a.id)).checkedIn).toBe(0);

      proxy.mode = 'pass';
      expect(await box.drain()).toEqual({ sent: 1, waiting: 0, failed: 0 });
      const closed = (await serverView(a.id)).periods.find((p) => p.checked_in_at)!;
      expect(closed.checkin_condition).toBe('damaged');
      expect(closed.checkin_attachment_ids).toHaveLength(1);
      const attachmentId = closed.checkin_attachment_ids![0]!;
      let status: string | null = null;
      for (let i = 0; i < 90 && status !== 'clean'; i++) {
        status = await scanStatus(tech.api, attachmentId);
        if (status !== 'clean') await sleep(1000);
      }
      expect(status).toBe('clean');
    });
  });
});
