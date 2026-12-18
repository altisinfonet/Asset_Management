/**
 * Loans, repairs and quick-create against a real API (0.3.4: M3-FLOW-04, -05, -06; ED-49, ED-50), with
 * the app's own code (`resolveCode`, `findBorrower`, the drafts, `sendAction`, the `Outbox`,
 * `uploadPhoto`, `setNewAssetPhoto`, `custodyPhotos`, `listAssetRepairs`) and the chaos proxy of 0.3.3
 * in between. Every case runs with Node's fetch and with a fetch whose responses are not instances of
 * the global `Response`, as Expo's fetch answers on a phone (AUDIT B.41).
 *
 *   MOBILE_IT_SERVER=http://<host>:42000 MAILPIT_API_URL=http://<host>:42825 \
 *     MOBILE_IT_PROXY_PORT=42180 pnpm --filter @assettracker/mobile test:live
 *
 * Skipped without MOBILE_IT_SERVER; the location-scoped case needs Mailpit (its invitation).
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApiError, TypedClient } from '@assettracker/api-client';
import { isOtherDone } from '../lib/actions';
import { custodyPhotos } from '../lib/asset-card';
import type { AuthClient } from '../lib/auth-client';
import { createDraft, setNewAssetPhoto } from '../lib/create-api';
import { readAsset, scanStatus, sendCustody, uploadPhoto } from '../lib/custody-api';
import {
  lateDays,
  loanBadge,
  loanRefusalText,
  notLendableStatus,
  returnedText,
} from '../lib/loans';
import {
  findBorrower,
  itemOf,
  listOpenLoans,
  loanDraft,
  nextDraft,
  returnDraft,
} from '../lib/loans-api';
import { createBody, explainCreateFailure } from '../lib/quick-create';
import { explainRepairFailure, logBody } from '../lib/repairs';
import { closeDraft, listAssetRepairs, readRepair, repairDraft } from '../lib/repairs-api';
import { resolveCode } from '../lib/scan';
import { FETCH_VARIANTS } from './live-helpers';
import { ChaosProxy, nodeUploader, queueFor, signIn, tinyPng } from './live-kit';

const SERVER = process.env.MOBILE_IT_SERVER;
const MAILPIT = process.env.MAILPIT_API_URL;
const live = SERVER ? describe : describe.skip;
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180);

jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = Date.now().toString(36);
type Phone = { api: TypedClient; auth: AuthClient };
type Made = { id: string; asset_tag: string; label_code: string };

const fx: {
  admin?: Phone;
  site?: { id: string };
  room?: { id: string };
  other?: { id: string };
  category?: string;
  inRepair?: string;
  ready?: string;
  borrower?: { id: string; name: string; badge: string };
  scoped?: { email: string; password: string };
} = {};

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data } = await (
    api.POST as unknown as (p: string, i: { body: unknown }) => Promise<{ data: T }>
  )(path, { body });
  return data;
}

async function newAsset(label: string, location = fx.room!.id): Promise<Made> {
  return post<Made>(fx.admin!.api, '/v1/assets', {
    category_id: fx.category!,
    name: `Loan ${label} ${run}`,
    location_id: location,
  });
}

/** A pool in the fixture's room with `members` new devices (+ an In repair one, + one outside). */
async function newPool(label: string, opts: { maxPerPerson?: number; location?: string } = {}) {
  const api = fx.admin!.api;
  const pool = await post<{ id: string; name: string }>(api, '/v1/loaner-pools', {
    name: `Pool ${label} ${run}`,
    home_location_id: opts.location ?? fx.room!.id,
    default_loan_days: 3,
    max_loan_days: 14,
    max_loans_per_person: opts.maxPerPerson ?? 3,
  });
  const devices: Made[] = [];
  for (let i = 0; i < 4; i++) {
    const d = await newAsset(`${label} ${i}`, opts.location);
    await post(api, `/v1/loaner-pools/${pool.id}/members`, { asset_id: d.id });
    devices.push(d);
  }
  const broken = await newAsset(`${label} broken`, opts.location);
  await post(api, `/v1/loaner-pools/${pool.id}/members`, { asset_id: broken.id });
  const { etag } = await readAsset(api, broken.id);
  await api.PATCH('/v1/assets/{id}', {
    params: { path: { id: broken.id }, header: { 'If-Match': etag! } } as never,
    body: { status_id: fx.inRepair! } as never,
  });
  const stranger = await newAsset(`${label} not member`, opts.location);
  return { pool, devices, broken, stranger };
}

async function periods(id: string) {
  return (
    await fx.admin!.api.GET('/v1/assets/{id}/assignments', {
      params: { path: { id }, query: { limit: 50 } },
    })
  ).data!.data;
}

async function events(id: string, type: string) {
  const history = (
    await fx.admin!.api.GET('/v1/assets/{id}/history', {
      params: { path: { id }, query: { limit: 50 } },
    })
  ).data!.data as Array<{ event_type: string }>;
  return history.filter((h) => h.event_type === type).length;
}

async function photoFile(): Promise<{ uri: string; size: number }> {
  const dir = await mkdtemp(join(tmpdir(), 'loan-photo-'));
  const uri = join(dir, 'p.png');
  const bytes = tinyPng();
  await writeFile(uri, bytes);
  return { uri, size: bytes.length };
}

async function waitClean(api: TypedClient, id: string) {
  for (let i = 0; i < 90; i++) {
    const s = await scanStatus(api, id);
    if (s === 'clean') return;
    await sleep(1000);
  }
  throw new Error(`attachment ${id} not clean`);
}

async function makeFixture() {
  const admin = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'main', 'loan');
  const site = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Loan Site ${run}`,
    kind: 'site',
  });
  const room = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Loan Room ${run}`,
    kind: 'room',
    parent_id: site.id,
  });
  const other = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Loan Elsewhere ${run}`,
    kind: 'site',
  });
  const category = (await admin.api.GET('/v1/models', { params: { query: { limit: 1 } } })).data!
    .data[0]!.category_id;
  const statuses = (
    await admin.api.GET('/v1/status-labels', { params: { query: { limit: 100 } as never } })
  ).data!.data;
  const inRepair = statuses.find((s) => s.state_type === 'undeployable' && !s.archived_at)!.id;
  const ready = statuses.find((s) => s.state_type === 'deployable' && !s.archived_at)!.id;
  const badge = `B-${run}`;
  const person = await post<{ id: string; display_name: string }>(admin.api, '/v1/people', {
    kind: 'employee',
    display_name: `Borrower ${run}`,
    employee_ref: badge,
    location_id: site.id,
  });
  Object.assign(fx, {
    admin,
    site,
    room,
    other,
    category,
    inRepair,
    ready,
    borrower: { id: person.id, name: person.display_name, badge },
  });

  if (MAILPIT) {
    const owner = await signIn('owner@acme.example', 'node', SERVER!, undefined, 'main', 'loan');
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const technician = roles.find((r) => r.key === 'technician')!;
    const email = `loan-scoped-${run}@acme.example`;
    await post(owner.api, '/v1/users', {
      email,
      display_name: `Loan Scoped ${run}`,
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
    const password = `Loan-${run}-Passw0rd!`;
    const accepted = await fetch(`${SERVER}/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        password,
        display_name: `Loan Scoped ${run}`,
        accept_terms: true,
      }),
    });
    if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
    fx.scoped = { email, password };
  }
}

/** What the loan desk does with one scanned code (LoanDeskScreen.lend), returning the words shown. */
async function lendByScan(
  phone: Phone,
  box: Awaited<ReturnType<typeof queueFor>>['box'],
  poolId: string,
  code: string,
  due: string,
): Promise<{ status: string; text: string }> {
  const outcome = await resolveCode(phone.api, code);
  let tag = code;
  let id: string | null = null;
  let statusName: string | null = null;
  if (outcome.kind === 'asset') {
    const blocked = notLendableStatus(outcome.result.asset);
    if (blocked) {
      return {
        status: 'blocked',
        text: `${outcome.result.asset.asset_tag} is ${blocked} and cannot be lent. Choose another device.`,
      };
    }
    tag = outcome.result.asset.asset_tag;
    id = outcome.result.asset.id;
    statusName = outcome.result.asset.status?.name ?? null;
  } else if (outcome.kind === 'not-found') {
    return { status: 'not-found', text: `No device matches "${code}".` };
  }
  const result = await box.submit(
    loanDraft({
      poolId,
      personId: fx.borrower!.id,
      personName: fx.borrower!.name,
      code: tag,
      device: { id, tag, labelCode: null },
      due,
      key: crypto.randomUUID(),
    }),
  );
  if (result.status === 'refused') {
    return {
      status: 'refused',
      text: loanRefusalText('loan', result.error, tag, fx.borrower!.name, statusName),
    };
  }
  return { status: result.status, text: '' };
}

const dueIn = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

live('loans, repairs and quick-create against a live API (0.3.4)', () => {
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
      tech = await signIn('technician@acme.example', variant, proxy.url, undefined, 'main', 'loan');
      manager = await signIn('admin@acme.example', variant, proxy.url, undefined, 'phone', 'loan');
    });
    afterAll(async () => {
      proxy.mode = 'pass';
      await tech.auth.signOut();
      await manager.auth.signOut();
    });

    it('quick loan of three devices to a person found by badge; In repair, not a member and the limit refused', async () => {
      const { pool, devices, broken, stranger } = await newPool(`quick ${variant}`);
      const found = await findBorrower(tech.api, fx.borrower!.badge);
      expect(found.person?.id).toBe(fx.borrower!.id);
      const { box } = await queueFor(tech);
      const due = dueIn(3);
      // scan by the label code, the tag and the QR URL
      const codes = [
        devices[0]!.label_code,
        devices[1]!.asset_tag,
        `${SERVER}/s/${devices[2]!.label_code}`,
      ];
      for (const code of codes) {
        expect((await lendByScan(tech, box, pool.id, code, due)).status).toBe('done');
      }
      const blocked = await lendByScan(tech, box, pool.id, broken.asset_tag, due);
      expect(blocked.text).toMatch(/is In repair and cannot be lent|cannot be lent/);
      expect(blocked.status).toBe('blocked');
      const outside = await lendByScan(tech, box, pool.id, stranger.asset_tag, due);
      expect(outside.text).toBe(
        `${stranger.asset_tag} is not in this loaner pool. Add it to the pool first.`,
      );
      const over = await lendByScan(tech, box, pool.id, devices[3]!.asset_tag, due);
      expect(over.text).toBe(
        `${devices[3]!.asset_tag}: ${fx.borrower!.name} already holds the most devices this pool allows.`,
      );
      const unknown = await lendByScan(tech, box, pool.id, `NOPE-${run}`, due);
      expect(unknown.status).toBe('not-found');
      expect(box.snapshot().entries).toEqual([]);

      const loans = (
        await tech.api.GET('/v1/loans', {
          params: { query: { loaner_pool_id: pool.id, state: ['on_loan'] } as never },
        })
      ).data!.data;
      expect(loans.map((l) => l.asset_tag).sort()).toEqual(
        devices
          .slice(0, 3)
          .map((d) => d.asset_tag)
          .sort(),
      );
      expect(loans.every((l) => l.person_id === fx.borrower!.id && l.expected_return === due)).toBe(
        true,
      );
      // the pool's counts as the Loaners screen shows them
      const counted = (
        await tech.api.GET('/v1/loaner-pools/{id}', { params: { path: { id: pool.id } } })
      ).data!;
      expect(counted).toMatchObject({ checked_out_count: 3, available_count: 1 });
    });

    it('bulk check-in: each scan returns a device to the pool home; one not on loan is refused', async () => {
      const { pool, devices } = await newPool(`return ${variant}`);
      const { box } = await queueFor(tech);
      for (const d of devices.slice(0, 2)) {
        await lendByScan(tech, box, pool.id, d.asset_tag, dueIn(2));
      }
      for (const d of devices.slice(0, 2)) {
        const back = await box.submit(
          returnDraft({
            code: d.label_code,
            device: { id: null, tag: d.label_code, labelCode: null },
            key: crypto.randomUUID(),
          }),
        );
        expect(back.status).toBe('done');
        expect(back.status === 'done' && isOtherDone(back.done)).toBe(true);
        const item = itemOf((back as { done: { data: unknown } }).done.data);
        expect(item?.asset.asset_tag).toBe(d.asset_tag);
        expect(item?.asset.location_id).toBe(fx.room!.id);
      }
      const again = await box.submit(
        returnDraft({
          code: devices[0]!.asset_tag,
          device: { id: null, tag: devices[0]!.asset_tag, labelCode: null },
          key: crypto.randomUUID(),
        }),
      );
      expect(again.status).toBe('refused');
      expect(
        loanRefusalText('return', (again as { error: unknown }).error, devices[0]!.asset_tag),
      ).toBe(`${devices[0]!.asset_tag} is not on loan.`);
      for (const d of devices.slice(0, 2))
        expect((await periods(d.id)).every((p) => p.checked_in_at)).toBe(true);
    });

    it('an overdue loan: listed with its days late and the Overdue badge; its return says how late', async () => {
      const { pool, devices } = await newPool(`overdue ${variant}`);
      const { box } = await queueFor(tech);
      // the server accepts a due date of yesterday (UTC), so the loan is overdue at once
      const lent = await box.submit(
        loanDraft({
          poolId: pool.id,
          personId: fx.borrower!.id,
          personName: fx.borrower!.name,
          code: devices[0]!.asset_tag,
          device: { id: devices[0]!.id, tag: devices[0]!.asset_tag, labelCode: null },
          due: dueIn(-1),
          key: crypto.randomUUID(),
        }),
      );
      expect(lent.status).toBe('done');
      const [loan] = await listOpenLoans(tech.api, pool.id);
      expect(loan).toMatchObject({
        asset_tag: devices[0]!.asset_tag,
        state: 'overdue',
        days_overdue: 1,
      });
      expect(loanBadge(loan!)).toEqual({ label: 'Overdue', tone: 'danger', line: '1 day late' });
      const counted = (
        await tech.api.GET('/v1/loaner-pools/{id}', { params: { path: { id: pool.id } } })
      ).data!;
      expect(counted.overdue_count).toBe(1);
      const back = await box.submit(
        returnDraft({
          code: devices[0]!.asset_tag,
          device: { id: null, tag: devices[0]!.asset_tag, labelCode: null },
          key: crypto.randomUUID(),
        }),
      );
      const item = itemOf(back.status === 'done' && isOtherDone(back.done) ? back.done.data : null);
      expect(returnedText(devices[0]!.asset_tag, lateDays(item?.assignment.expected_return))).toBe(
        `${devices[0]!.asset_tag} returned, 1 day late.`,
      );
    });

    it('lend next available: the pool picks a device and lends it once', async () => {
      const { pool, devices } = await newPool(`next ${variant}`);
      const { box } = await queueFor(tech);
      const done = await box.submit(
        nextDraft({
          poolId: pool.id,
          poolName: pool.name,
          personId: fx.borrower!.id,
          personName: fx.borrower!.name,
          due: dueIn(3),
          key: crypto.randomUUID(),
        }),
      );
      expect(done.status).toBe('done');
      const picked = (done as { done: { data: { asset: { id: string } } } }).done.data.asset.id;
      expect(devices.map((d) => d.id)).toContain(picked);
    });

    it('exactly once: the loan reaches the API, the answer is lost, the queue resends the same key', async () => {
      const { pool, devices } = await newPool(`chaos ${variant}`);
      const d = devices[0]!;
      const { box } = await queueFor(tech);
      proxy.mode = 'drop';
      proxy.match = (method, path) => method === 'POST' && path.endsWith('/quick-checkout');
      const first = await box.submit(
        loanDraft({
          poolId: pool.id,
          personId: fx.borrower!.id,
          personName: fx.borrower!.name,
          code: d.asset_tag,
          device: { id: d.id, tag: d.asset_tag, labelCode: d.label_code },
          due: dueIn(3),
          key: crypto.randomUUID(),
        }),
      );
      expect(first.status).toBe('queued');
      expect(proxy.swallowed).toEqual([expect.objectContaining({ status: 200, replayed: false })]);
      proxy.mode = 'pass';
      const sent = await box.drain();
      expect(sent).toMatchObject({ sent: 1, waiting: 0, failed: 0 });
      const all = await periods(d.id);
      expect(all).toHaveLength(1);
      expect(all.filter((p) => !p.checked_in_at)).toHaveLength(1);
      expect(await events(d.id, 'checked_out')).toBe(1);
    });

    it('a viewer is refused (403) and nothing is queued; a technician cannot create assets (403)', async () => {
      const viewer = await signIn(
        'viewer@acme.example',
        variant,
        proxy.url,
        undefined,
        'main',
        'loan',
      );
      const { pool, devices } = await newPool(`viewer ${variant}`);
      const { box } = await queueFor(viewer);
      const refused = await box.submit(
        loanDraft({
          poolId: pool.id,
          personId: fx.borrower!.id,
          personName: fx.borrower!.name,
          code: devices[0]!.asset_tag,
          device: { id: devices[0]!.id, tag: devices[0]!.asset_tag, labelCode: null },
          due: dueIn(3),
          key: crypto.randomUUID(),
        }),
      );
      expect((refused as { error: ApiError }).error.status).toBe(403);
      const repair = await box.submit(
        repairDraft({
          asset: { id: devices[1]!.id, tag: devices[1]!.asset_tag, labelCode: null },
          body: { asset_id: devices[1]!.id, title: 'x', kind: 'repair' },
          key: crypto.randomUUID(),
          photos: [],
        }),
      );
      expect((repair as { error: ApiError }).error.status).toBe(403);
      expect(box.snapshot().entries).toEqual([]);
      await viewer.auth.signOut();

      const tq = await queueFor(tech);
      const create = await tq.box.submit(
        createDraft({
          body: createBody({
            code: `TECH-${run}`,
            use: 'tag',
            name: '',
            categoryId: fx.category!,
            modelId: '',
            locationId: '',
          }),
          code: `TECH-${run}`,
          key: crypto.randomUUID(),
        }),
      );
      expect((create as { error: ApiError }).error.status).toBe(403);
      expect(explainCreateFailure((create as { error: unknown }).error).title).toBe('Not allowed');
      expect(tq.box.snapshot().entries).toEqual([]);
    });

    (MAILPIT ? it : it.skip)(
      'a technician limited to one site: a device outside it is "No device matches", never queued; inside it is lent',
      async () => {
        const limited = await signIn(
          fx.scoped!.email,
          variant,
          proxy.url,
          fx.scoped!.password,
          'main',
          'loan',
        );
        const inside = await newPool(`scope in ${variant}`, { location: fx.room!.id });
        const outside = await newPool(`scope out ${variant}`, { location: fx.other!.id });
        const { box } = await queueFor(limited);
        // the pool outside the scope does not exist for this user
        const pools = (
          await limited.api.GET('/v1/loaner-pools', { params: { query: { limit: 200 } as never } })
        ).data!.data.map((p) => p.id);
        expect(pools).toContain(inside.pool.id);
        expect(pools).not.toContain(outside.pool.id);
        const miss = await lendByScan(
          limited,
          box,
          inside.pool.id,
          outside.devices[0]!.asset_tag,
          dueIn(2),
        );
        expect(miss).toEqual({
          status: 'not-found',
          text: `No device matches "${outside.devices[0]!.asset_tag}".`,
        });
        const ok = await lendByScan(
          limited,
          box,
          inside.pool.id,
          inside.devices[0]!.asset_tag,
          dueIn(2),
        );
        expect(ok.status).toBe('done');
        expect(box.snapshot().entries).toEqual([]);
        await limited.auth.signOut();
      },
    );

    it('log a repair with a photo and a cost (In repair), then close it with its ETag (back to ready)', async () => {
      const a = await newAsset(`repair ${variant}`);
      const { box } = await queueFor(tech);
      const file = await photoFile();
      const body = logBody(
        a.id,
        {
          date: dueIn(0),
          what: `Cracked screen ${variant}`,
          details: '',
          cost: '64.50',
          statusId: fx.inRepair!,
        },
        'USD',
      );
      const logged = await box.submit(
        repairDraft({
          asset: { id: a.id, tag: a.asset_tag, labelCode: a.label_code },
          body,
          key: crypto.randomUUID(),
          photos: [
            {
              uri: file.uri,
              size: file.size,
              filename: 'repair.png',
              contentType: 'image/png',
              createKey: crypto.randomUUID(),
            },
          ],
        }),
      );
      expect(logged.status).toBe('done');
      const repair = (logged as { done: { data: { id: string; cost: unknown; status: string } } })
        .done.data;
      expect(repair).toMatchObject({
        cost: { amount_minor: 6450, currency: 'USD' },
        status: 'open',
      });
      const files = (
        await tech.api.GET('/v1/attachments', {
          params: { query: { entity_type: 'maintenance_record', entity_id: repair.id } as never },
        })
      ).data!.data;
      expect(files).toHaveLength(1);
      expect((await readAsset(tech.api, a.id)).asset.status?.state_type).toBe('undeployable');
      const listed = await listAssetRepairs(tech.api, a.id);
      expect(listed.map((r) => r.id)).toContain(repair.id);

      const read = await readRepair(tech.api, repair.id);
      expect(read.etag).toBeTruthy();
      const closed = await box.submit(
        closeDraft({
          asset: { id: a.id, tag: a.asset_tag, labelCode: a.label_code },
          repair: { id: repair.id, title: read.repair.title },
          etag: read.etag,
          body: {
            completed_at: new Date().toISOString(),
            resolution_notes: 'new screen',
            restore_status_id: fx.ready!,
          },
          key: crypto.randomUUID(),
          photos: [],
        }),
      );
      expect(closed.status).toBe('done');
      expect((await readAsset(tech.api, a.id)).asset.status?.id).toBe(fx.ready);
      // a stale ETag (the close above changed the repair) is refused, never queued
      const stale = await box.submit(
        closeDraft({
          asset: { id: a.id, tag: a.asset_tag, labelCode: a.label_code },
          repair: { id: repair.id, title: read.repair.title },
          etag: read.etag,
          body: {},
          key: crypto.randomUUID(),
          photos: [],
        }),
      );
      expect(stale.status).toBe('refused');
      expect([409, 412]).toContain((stale as { error: ApiError }).error.status);
      expect(box.snapshot().entries).toEqual([]);
    });

    it('a checked-out asset cannot open a repair (409): explained as "check it in first"', async () => {
      const a = await newAsset(`repair out ${variant}`);
      await sendCustody(
        fx.admin!.api,
        'checkout',
        a.id,
        { person_id: fx.borrower!.id },
        { key: crypto.randomUUID() },
      );
      const { box } = await queueFor(tech);
      const out = await box.submit(
        repairDraft({
          asset: { id: a.id, tag: a.asset_tag, labelCode: null },
          body: logBody(
            a.id,
            { date: dueIn(0), what: 'x', details: '', cost: '', statusId: '' },
            'USD',
          ),
          key: crypto.randomUUID(),
          photos: [],
        }),
      );
      expect(out.status).toBe('refused');
      expect(explainRepairFailure((out as { error: unknown }).error)).toMatchObject({
        title: 'Checked out',
      });
    });

    it('quick-create from an unknown Code128 tag as an asset manager, the photo set after (ED-46); a taken tag explained', async () => {
      const tag = `QC-${run}-${variant === 'node' ? 'N' : 'E'}`;
      expect((await resolveCode(manager.api, tag)).kind).toBe('not-found');
      const { box } = await queueFor(manager);
      const made = await box.submit(
        createDraft({
          body: createBody({
            code: tag,
            use: 'tag',
            name: `Quick ${variant}`,
            categoryId: fx.category!,
            modelId: '',
            locationId: fx.room!.id,
          }),
          code: tag,
          key: crypto.randomUUID(),
        }),
      );
      expect(made.status).toBe('done');
      const asset = (made as { done: { data: Made } }).done.data;
      expect(asset.asset_tag).toBe(tag);
      const file = await photoFile();
      const steps: string[] = [];
      const ok = await setNewAssetPhoto(
        manager.api,
        nodeUploader,
        asset.id,
        {
          uri: file.uri,
          size: file.size,
          filename: 'new.png',
          contentType: 'image/png',
          createKey: crypto.randomUUID(),
        },
        (s) => steps.push(s.state),
      );
      expect(ok).toBe(true);
      expect(steps.at(-1)).toBe('set');
      const now = (await readAsset(manager.api, asset.id)).asset;
      expect(now.image_attachment_id).toBeTruthy();
      expect((await resolveCode(manager.api, tag)).kind).toBe('asset');

      const twice = await box.submit(
        createDraft({
          body: createBody({
            code: tag,
            use: 'tag',
            name: '',
            categoryId: fx.category!,
            modelId: '',
            locationId: '',
          }),
          code: tag,
          key: crypto.randomUUID(),
        }),
      );
      expect(twice.status).toBe('refused');
      expect(explainCreateFailure((twice as { error: unknown }).error).title).toBe(
        'This tag is taken',
      );
    });

    it('the card shows the last check-out photo once it is clean', async () => {
      const a = await newAsset(`photo card ${variant}`);
      const file = await photoFile();
      const att = await uploadPhoto(tech.api, nodeUploader, a.id, {
        uri: file.uri,
        size: file.size,
        filename: 'out.png',
        contentType: 'image/png',
        createKey: crypto.randomUUID(),
      });
      await sendCustody(
        tech.api,
        'checkout',
        a.id,
        { person_id: fx.borrower!.id, attachment_ids: [att.id] } as never,
        { key: crypto.randomUUID() },
      );
      await waitClean(tech.api, att.id);
      const shown = await custodyPhotos(tech.api, a.id);
      expect(shown.checkout?.urls).toHaveLength(1);
      expect(shown.checkout?.who).toBe(fx.borrower!.name);
      expect(shown.checkin).toBeNull();
    });
  });
});
