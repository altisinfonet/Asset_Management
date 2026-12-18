/**
 * The 0.3.4 phone checklist (docs/acceptance/m3-checklist.md, "0.3.4 checklist: loans, repairs,
 * quick-create") walked through the real app (the expo-router routes of src/app rendered with React
 * Native Testing Library), its requests going to a live API through the chaos proxy of live-kit (which
 * is the phone's "airplane mode" in step 8). Every step is taken as a person takes it on the phone,
 * with the demo pool **Chromebook cart** of the demo seed; the camera is the jest stand-in (a code
 * "shown" to it), a picture "chosen from the gallery" is a real JPEG uploaded to the storage.
 *
 *   MOBILE_IT_SERVER=http://<host>:47000 MAILPIT_API_URL=http://<host>:47825 \
 *     MOBILE_IT_PROXY_PORT=47180 pnpm --filter @assettracker/mobile test:live
 *
 * Run once per fetch variant (Node's fetch, and a fetch whose responses are not instances of the
 * global `Response`, as Expo's on a phone). Skipped without MOBILE_IT_SERVER; step 16 (the
 * location-limited user) needs Mailpit for the invitation. Needs a fresh demo seed (two overdue loans
 * in the demo pool, one returned per variant in step 7).
 */
import type { TypedClient } from '@assettracker/api-client';
import * as SecureStore from 'expo-secure-store';
import { fireEvent, screen, within } from 'expo-router/testing-library';
import { Platform } from 'react-native';
import { formatDay } from '../lib/asset-card';
import { readAsset } from '../lib/custody-api';
import { FETCH_VARIANTS, fetchFor } from './live-helpers';
import { ChaosProxy, signIn } from './live-kit';
import {
  closeApp,
  galleryHasPicture,
  handoff,
  note,
  openApp,
  qr,
  realUploads,
  showToCamera,
  signInHere,
  signOutHere,
  sleep,
  tab,
  tap,
  type,
  until,
} from './live-walk';

const SERVER = process.env.MOBILE_IT_SERVER?.replace(/\/$/, '');
const MAILPIT = process.env.MAILPIT_API_URL;
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180) + 4;
const nodeFetch = (globalThis as unknown as { __nodeFetch: typeof fetch }).__nodeFetch;
const secureStore = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const run = Date.now().toString(36);

void Platform.OS;

type Made = { id: string; asset_tag: string; label_code: string };
type Member = { asset_id: string; available: boolean; asset?: Made & { status_id?: string } };

const fx: {
  admin?: { api: TypedClient };
  pool?: { id: string; name: string; home_location_id: string | null };
  inRepair?: string;
  ready?: string;
  broken?: Made;
  stranger?: Made;
  category?: string;
  scoped?: { email: string; password: string };
  scopedPool?: { id: string; name: string; device: Made };
  scopedPerson?: string;
  site?: string;
} = {};

async function post<T>(api: TypedClient, path: string, body: unknown): Promise<T> {
  const { data, error } = await (
    api.POST as unknown as (
      p: string,
      i: { body: unknown },
    ) => Promise<{ data: T; error?: unknown }>
  )(path, { body });
  if (error) throw new Error(`POST ${path}: ${JSON.stringify(error)}`);
  return data;
}

async function get<T>(path: string): Promise<T> {
  const { data, error } = await (
    fx.admin!.api.GET as unknown as (p: string, i: object) => Promise<{ data: T; error?: unknown }>
  )(path, {});
  if (error) throw new Error(`GET ${path}: ${JSON.stringify(error)}`);
  return data;
}

async function setStatus(id: string, statusId: string) {
  const { etag } = await readAsset(fx.admin!.api, id);
  await fx.admin!.api.PATCH('/v1/assets/{id}', {
    params: { path: { id }, header: { 'If-Match': etag! } } as never,
    body: { status_id: statusId } as never,
  });
}

async function members(): Promise<Member[]> {
  return (await get<{ data: Member[] }>(`/v1/loaner-pools/${fx.pool!.id}/members?limit=100`)).data;
}

async function pool() {
  return get<{
    available_count: number;
    checked_out_count: number;
    overdue_count: number;
  }>(`/v1/loaner-pools/${fx.pool!.id}`);
}

async function assetOf(id: string) {
  return get<{
    id: string;
    asset_tag: string;
    location_id: string | null;
    status_id: string;
    category_id: string;
    model_id: string | null;
    serial: string | null;
    image_attachment_id?: string | null;
    current_assignment: { target_id?: string | null; target_type?: string } | null;
  }>(`/v1/assets/${id}`);
}

async function loansOf(assetId: string) {
  return (
    await get<{ data: Array<{ checked_in_at: string | null; loaner_pool_id: string | null }> }>(
      `/v1/assets/${assetId}/assignments?limit=50`,
    )
  ).data;
}

/** An active employee with a badge (employee ref) and nothing on loan from the pool: a variant's borrower. */
async function freeBorrower(skip: Set<string>) {
  const people = (
    await get<{
      data: Array<{
        id: string;
        display_name: string;
        employee_ref: string | null;
        kind: string;
        status: string;
      }>;
    }>('/v1/people?limit=100')
  ).data.filter(
    // the demo seed's employees (E-1000, E-1001, ...), not people other tests made
    (p) => /^E-\d+$/.test(p.employee_ref ?? '') && p.status === 'active' && !skip.has(p.id),
  );
  for (const p of people) {
    const held = (
      await get<{ data: Array<{ checked_in_at: string | null; loaner_pool_id?: string | null }> }>(
        `/v1/people/${p.id}/assignments?limit=100`,
      )
    ).data.filter((a) => !a.checked_in_at && a.loaner_pool_id === fx.pool!.id);
    if (held.length === 0) return { id: p.id, name: p.display_name, badge: p.employee_ref! };
  }
  throw new Error('no free borrower with a badge');
}

/** Local calendar days, as the app computes them. */
function day(offset: number): string {
  const d = new Date();
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${local.getFullYear()}-${p(local.getMonth() + 1)}-${p(local.getDate())}`;
}

async function acceptInvitation(email: string): Promise<string> {
  let token: string | null = null;
  for (let i = 0; i < 60 && !token; i++) {
    const res = await nodeFetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const found = ((await res.json()) as { messages?: Array<{ ID: string }> }).messages?.[0];
    if (found) {
      const text = (
        (await (await nodeFetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()) as {
          Text: string;
        }
      ).Text;
      token = decodeURIComponent(/token=([^\s&>"')\]]+)/.exec(text)![1]!);
    } else await sleep(500);
  }
  if (!token) throw new Error(`no invitation mail to ${email}`);
  const password = `Chk4-${run}-Passw0rd!`;
  const accepted = await nodeFetch(`${SERVER}/v1/auth/invitations/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token,
      password,
      display_name: `Chk4 Scoped ${run}`,
      accept_terms: true,
    }),
  });
  if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
  return password;
}

/** "Before you start" of the 0.3.4 checklist, done in the web app by admin@acme.example (and the owner). */
async function beforeYouStart() {
  const admin = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'main', 'chk4');
  fx.admin = admin;
  const pools = (
    await get<{ data: Array<{ id: string; name: string; home_location_id: string | null }> }>(
      '/v1/loaner-pools?limit=100',
    )
  ).data;
  fx.pool = pools.find((p) => p.name === 'Chromebook cart')!;
  if (!fx.pool) throw new Error('the demo pool Chromebook cart is missing');
  const statuses = (
    await get<{ data: Array<{ id: string; name: string; archived_at: string | null }> }>(
      '/v1/status-labels?limit=100',
    )
  ).data;
  fx.inRepair = statuses.find((s) => s.name === 'In repair' && !s.archived_at)!.id;
  fx.ready = statuses.find((s) => s.name === 'Ready to deploy' && !s.archived_at)!.id;
  // one Chromebook In repair (the checklist: "set one Chromebook's status to In repair")
  const all = await members();
  let broken = all.find((m) => m.asset?.status_id === fx.inRepair);
  if (!broken) {
    broken = all.find((m) => m.available)!;
    await setStatus(broken.asset_id, fx.inRepair);
  }
  fx.broken = broken.asset!;
  const models = (await get<{ data: Array<{ category_id: string }> }>('/v1/models?limit=1')).data;
  fx.category = models[0]!.category_id;
  // one other asset that is not in a pool
  fx.stranger = await post<Made>(admin.api, '/v1/assets', {
    category_id: fx.category,
    name: `Checklist not pooled ${run}`,
  });

  if (MAILPIT) {
    // step 16: a technician limited to a site, a pool at that site with a device, a person there
    const site = await post<{ id: string }>(admin.api, '/v1/locations', {
      name: `Chk4 Site ${run}`,
      kind: 'site',
    });
    const scopedPool = await post<{ id: string; name: string }>(admin.api, '/v1/loaner-pools', {
      name: `Chk4 site pool ${run}`,
      home_location_id: site.id,
      default_loan_days: 3,
    });
    const device = await post<Made>(admin.api, '/v1/assets', {
      category_id: fx.category,
      name: `Chk4 site device ${run}`,
      location_id: site.id,
    });
    await post(admin.api, `/v1/loaner-pools/${scopedPool.id}/members`, { asset_id: device.id });
    const person = await post<{ id: string }>(admin.api, '/v1/people', {
      kind: 'employee',
      display_name: `Chk4 Site Borrower ${run}`,
      employee_ref: `CHK4-${run}`,
      location_id: site.id,
    });
    fx.scopedPool = { ...scopedPool, device };
    fx.site = site.id;
    fx.scopedPerson = `Chk4 Site Borrower ${run}`;
    void person;
    const owner = await signIn('owner@acme.example', 'node', SERVER!, undefined, 'main', 'chk4');
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const technician = roles.find((r) => r.key === 'technician')!;
    const email = `chk4-scoped-${run}@acme.example`;
    await post(owner.api, '/v1/users', {
      email,
      display_name: `Chk4 Scoped ${run}`,
      role_assignments: [{ role_id: technician.id, scope_type: 'location', location_id: site.id }],
    });
    await owner.auth.signOut();
    fx.scoped = { email, password: await acceptInvitation(email) };
  }
}

/** What a result line under "This session" says (the newest first). */
function sessionLines(): string[] {
  return screen.queryAllByTestId(/^desk-result-/).map((el) =>
    within(el)
      .queryAllByText(/./)
      .map((t) => String(t.props.children))
      .join(' '),
  );
}

async function walk(variant: string, proxy: ChaosProxy, seen: Record<string, unknown>) {
  const borrower = await freeBorrower(new Set());
  const free = (await members()).filter((m) => m.available).map((m) => m.asset!);
  if (free.length < 3) throw new Error(`only ${free.length} Chromebooks are in`);
  const [a, b, c] = free as [Made, Made, Made];
  const before = await pool();
  seen.before = before;

  await openApp(proxy.url);
  await signInHere('technician@acme.example');

  // ---- 1. Home > Loaner pool: the pools with their counts.
  await tap('action-loaners');
  const poolButton = await screen.findByTestId(`pool-${fx.pool!.id}`, {}, { timeout: 8000 });
  expect(poolButton).toHaveTextContent(/Chromebook cart/);
  expect(poolButton).toHaveTextContent(new RegExp(`Available ${before.available_count}`));
  expect(poolButton).toHaveTextContent(new RegExp(`On loan ${before.checked_out_count}`));
  expect(poolButton).toHaveTextContent(new RegExp(`Overdue ${before.overdue_count}`));
  expect(poolButton).toHaveTextContent(/Lends for 7 days, 21 at most/);
  expect(screen.getByTestId('loaners-bulk-return')).toHaveTextContent(
    'Bulk check-in: scan returns',
    { exact: false },
  );
  // step 20 (the words a screen reader reads for the pool)
  expect(poolButton.props.accessibilityLabel).toBe(
    `Chromebook cart: ${before.available_count} available, ${before.checked_out_count} on loan, ${before.overdue_count} overdue`,
  );
  seen.step1 = { overdue: before.overdue_count, label: poolButton.props.accessibilityLabel };

  // ---- 2. The pool: counts, Quick check-out selected, the borrower strip, Out now (overdue first).
  await fireEvent.press(poolButton);
  await screen.findByTestId('borrower-strip', {}, { timeout: 8000 });
  expect(screen.getByTestId('desk-mode-lend')).toBeSelected();
  // the step is a number in a circle before the label since 0.3.6, read "1. The borrower"
  expect(screen.getByLabelText('1. The borrower')).toBeTruthy();
  expect(screen.getByTestId('borrower-strip-code')).toBeTruthy();
  expect(screen.getByText('Badge number or email')).toBeTruthy();
  expect(screen.getByText('Or search people')).toBeTruthy();
  await until(() => expect(screen.getAllByTestId(/^loan-.*-badge$/).length).toBeGreaterThan(0));
  const badges = screen.getAllByTestId(/^loan-.*-badge$/);
  expect(badges[0]).toHaveTextContent('Overdue', { exact: false });
  const firstLoan = badges[0]!.props.testID.replace(/^loan-|-badge$/g, '') as string;
  expect(screen.getByTestId(`loan-${firstLoan}`)).toHaveTextContent(/\d+ days? late/);
  seen.step2 = { firstOut: firstLoan, line: String(screen.getByTestId(`loan-${firstLoan}`)) };

  // ---- 3. The badge scanned (Code128 of the employee ref).
  await showToCamera(borrower.badge);
  expect(await screen.findByTestId('desk-borrower', {}, { timeout: 8000 })).toHaveTextContent(
    `Borrower: ${borrower.name}`,
    { exact: false },
  );
  expect(screen.getByTestId('desk-borrower-change')).toHaveTextContent('Change', { exact: false });
  expect(screen.getByTestId('desk-due').props.value).toBe(day(7));
  for (const chip of ['tomorrow', 'in-a-week', 'pool-default']) {
    expect(screen.getByTestId(`desk-due-${chip}`)).toBeTruthy();
  }
  expect(screen.getByLabelText('2. Scan the devices')).toBeTruthy();

  // ---- 4. Three Chromebooks scanned one after another (QR, barcode, QR).
  const lent: string[] = [];
  for (const [device, code] of [
    [a, qr(a.label_code)],
    [b, b.asset_tag],
    [c, qr(c.label_code)],
  ] as const) {
    await showToCamera(code);
    await until(
      () => expect(sessionLines().some((l) => l.startsWith(device.asset_tag))).toBe(true),
      15_000,
    );
    lent.push(sessionLines().find((l) => l.startsWith(device.asset_tag))!);
  }
  seen.step4 = lent;
  expect(lent[0]).toBe(`${a.asset_tag} lent to ${borrower.name}, due ${formatDay(day(7))}.`);
  expect(lent[1]).toBe(`${b.asset_tag} lent to ${borrower.name}, due ${formatDay(day(7))}.`);
  // The demo pool lends at most 2 devices per borrower: the third is refused with the desk's words.
  expect(lent[2]).toBe(
    `${c.asset_tag}: ${borrower.name} already holds the most devices this pool allows.`,
  );
  for (const d of [a, b]) {
    expect((await assetOf(d.id)).current_assignment?.target_id).toBe(borrower.id);
  }
  expect((await assetOf(c.id)).current_assignment).toBeNull();
  if (variant === 'node') {
    await handoff('034-4', { borrower, lent: [a, b], refused: c, pool: fx.pool });
  }

  // ---- 5. Not in a pool, then the In repair Chromebook: refused, nothing lent.
  await showToCamera(qr(fx.stranger!.label_code));
  await until(() =>
    expect(sessionLines()[0]).toBe(
      `${fx.stranger!.asset_tag} is not in this loaner pool. Add it to the pool first.`,
    ),
  );
  await showToCamera(qr(fx.broken!.label_code));
  await until(() =>
    expect(sessionLines()[0]).toBe(
      `${fx.broken!.asset_tag} is In repair and cannot be lent. Choose another device.`,
    ),
  );
  expect((await assetOf(fx.stranger!.id)).current_assignment).toBeNull();
  expect((await assetOf(fx.broken!.id)).current_assignment).toBeNull();
  seen.step5 = sessionLines().slice(0, 2);

  // ---- 6. Bulk check-in: two of the lent ones scanned: returned, back at the pool's home.
  await fireEvent.press(screen.getByTestId('desk-mode-return'));
  await screen.findByTestId('return-strip', {}, { timeout: 5000 });
  for (const d of [a, b]) {
    await showToCamera(qr(d.label_code));
    await until(() => expect(sessionLines()[0]).toBe(`${d.asset_tag} returned.`), 15_000);
    const back = await assetOf(d.id);
    expect(back.current_assignment).toBeNull();
    if (fx.pool!.home_location_id) expect(back.location_id).toBe(fx.pool!.home_location_id);
  }
  seen.step6 = sessionLines().slice(0, 2);

  // ---- 7. Out now: Check in on an Overdue loan: "returned, N days late"; the overdue count goes down.
  const overdueBefore = (await pool()).overdue_count;
  const late = screen
    .getAllByTestId(/^loan-.*-badge$/)
    .find((el) => within(el).queryByText('Overdue') !== null)!;
  const lateTag = late.props.testID.replace(/^loan-|-badge$/g, '') as string;
  expect(late).toHaveTextContent('Overdue', { exact: false });
  await fireEvent.press(screen.getByTestId(`loan-${lateTag}-checkin`));
  await until(
    () =>
      expect(sessionLines()[0]).toMatch(new RegExp(`^${lateTag} returned, \\d+ days? late\\.$`)),
    15_000,
  );
  const after7 = await pool();
  expect(after7.overdue_count).toBe(overdueBefore - 1);
  await until(() => expect(screen.queryByTestId(`loan-${lateTag}`)).toBeNull());
  // the pool's badges at the top of the desk follow the return (B.51; they kept the opening count)
  await until(() => {
    expect(screen.getByText(`Overdue ${after7.overdue_count}`)).toBeTruthy();
    expect(screen.getByText(`On loan ${after7.checked_out_count}`)).toBeTruthy();
    expect(screen.getByText(`Available ${after7.available_count}`)).toBeTruthy();
  }, 10_000);
  const deskOverdue = screen.getAllByText(/^Overdue \d+$/).map((t) => String(t.props.children));
  seen.step7 = {
    line: sessionLines()[0],
    serverOverdue: [overdueBefore, overdueBefore - 1],
    deskBadge: deskOverdue,
  };

  // ---- 8. Airplane mode: Quick check-out, the same borrower, the refused Chromebook of step 4.
  await fireEvent.press(screen.getByTestId('desk-mode-lend'));
  await screen.findByTestId('lend-strip', {}, { timeout: 5000 });
  expect(screen.getByTestId('desk-borrower')).toHaveTextContent(`Borrower: ${borrower.name}`, {
    exact: false,
  });
  proxy.mode = 'down';
  await showToCamera(qr(c.label_code));
  await until(
    () => expect(sessionLines()[0]).toMatch(/^No connection\. Saved, will send: Lend /),
    30_000,
  );
  const offlineLine = sessionLines()[0]!;
  // never the label's 32-character code: the tag the phone learned when it read this label in step 4
  // (B.51; a label it never read online would be "the device of the scanned label")
  expect(offlineLine).toBe(
    `No connection. Saved, will send: Lend ${c.asset_tag} to ${borrower.name}. Nothing is applied twice.`,
  );
  expect(offlineLine).not.toContain(c.label_code);
  const onLoanBefore8 = (await pool()).checked_out_count;
  await until(() =>
    expect(screen.getByTestId('outbox-banner')).toHaveTextContent(/1 action waiting to send/),
  );
  const loansBefore = (await loansOf(c.id)).length;
  expect((await loansOf(c.id)).filter((l) => !l.checked_in_at)).toHaveLength(0);
  proxy.mode = 'pass';
  await tap('outbox-retry');
  await until(() => expect(screen.queryByTestId('desk-pending')).toBeNull(), 20_000);
  const cLoans = await loansOf(c.id);
  // exactly one new loan, open
  expect(cLoans).toHaveLength(loansBefore + 1);
  expect(cLoans.filter((l) => !l.checked_in_at)).toHaveLength(1);
  // sent: the saved line says what the server did, and the badges follow (B.51)
  await until(
    () =>
      expect(sessionLines()[0]).toBe(
        `${c.asset_tag} lent to ${borrower.name}, due ${formatDay(day(7))}.`,
      ),
    15_000,
  );
  await until(() => expect(screen.getByText(`On loan ${onLoanBefore8 + 1}`)).toBeTruthy(), 10_000);
  seen.step8 = {
    line: offlineLine,
    sent: sessionLines()[0],
    loansBefore,
    loansAfter: cLoans.length,
    tag: c.asset_tag,
  };

  // ---- 9. An in-stock asset's card (scanned on the Scan tab): Log a repair.
  const repaired = await post<Made>(fx.admin!.api, '/v1/assets', {
    category_id: fx.category,
    name: `Checklist repair ${variant} ${run}`,
    status_id: fx.ready,
  });
  await tap('desk-back');
  // Loaners is a tab since 0.3.6: back on it
  await screen.findByTestId('loaners-screen', {}, { timeout: 5000 });
  await tab('Scan');
  await screen.findByTestId('scan-screen', {}, { timeout: 5000 });
  await showToCamera(qr(repaired.label_code));
  await screen.findByTestId('asset-card', {}, { timeout: 8000 });
  await tap('card-action-open_repair');
  expect(await screen.findByTestId('repair-title', {}, { timeout: 8000 })).toHaveTextContent(
    `Log repair ${repaired.asset_tag}`,
    { exact: false },
  );
  await until(() => expect(screen.getByTestId('repair-date').props.value).toBe(day(0)));
  expect(screen.getByTestId('repair-date-today')).toBeTruthy();
  expect(screen.getByTestId('repair-date-yesterday')).toBeTruthy();
  expect(screen.getByText('What happened')).toBeTruthy();
  expect(screen.getByText('Quoted cost (optional)')).toBeTruthy();
  expect(screen.getByText(/^In USD\./)).toBeTruthy();
  expect(screen.getByText('Asset status while it is being repaired')).toBeTruthy();
  await until(() => expect(screen.getByTestId(`repair-status-${fx.inRepair}`)).toBeSelected());
  expect(screen.getByTestId('photo-take')).toBeTruthy();
  expect(screen.getByTestId('photo-pick')).toBeTruthy();

  // ---- 10. "Cracked screen", 64.50, a photo, Save: logged; the card: In repair, the repair Open.
  await type('repair-what-field', 'Cracked screen');
  await type('repair-cost', '64.50');
  galleryHasPicture();
  await tap('photo-pick');
  await until(
    () => expect(screen.getByTestId('photo-0-status')).toHaveTextContent(/Ready/),
    60_000,
  );
  await tap('repair-submit');
  expect(await screen.findByTestId('repair-done-title', {}, { timeout: 10_000 })).toHaveTextContent(
    'Repair logged',
    { exact: false },
  );
  await tap('repair-close-done');
  await until(() =>
    expect(screen.getByTestId('card-status')).toHaveTextContent('In repair', { exact: false }),
  );
  const repairs = await get<{
    data: Array<{
      id: string;
      title: string;
      status: string;
      cost: { amount_minor: number; currency: string } | null;
    }>;
  }>(`/v1/repairs?asset_id=${repaired.id}`);
  const repair = repairs.data[0]!;
  expect(repair).toMatchObject({
    title: 'Cracked screen',
    status: 'open',
    cost: { amount_minor: 6450, currency: 'USD' },
  });
  // the photo under the repair (as the web's repair drawer lists it)
  const repairPhotos = (
    await get<{ data: Array<{ id: string; scan_status?: string }> }>(
      `/v1/attachments?entity_type=maintenance_record&entity_id=${repair.id}`,
    )
  ).data;
  expect(repairPhotos).toHaveLength(1);
  const row = await screen.findByTestId(`card-repair-${repair.id}`, {}, { timeout: 8000 });
  expect(row).toHaveTextContent(/Cracked screen/);
  expect(screen.getByTestId(`card-repair-${repair.id}-status`)).toHaveTextContent('Open', {
    exact: false,
  });
  expect(row).toHaveTextContent(new RegExp(`Reported ${formatDay(day(0))} · USD 64\\.50`));
  expect(screen.getByTestId(`card-repair-${repair.id}-close`)).toHaveTextContent('Close repair', {
    exact: false,
  });
  seen.step10 = { repair, card: 'In repair, Open, USD 64.50' };

  // ---- 11. Close repair: "New screen fitted", 80, Ready to deploy.
  await tap(`card-repair-${repair.id}-close`);
  expect(await screen.findByTestId('repair-title', {}, { timeout: 8000 })).toHaveTextContent(
    `Close repair ${repaired.asset_tag}`,
    { exact: false },
  );
  await type('repair-details', 'New screen fitted');
  await type('repair-cost', '80');
  await tap(`repair-status-${fx.ready}`);
  await tap('repair-submit');
  expect(await screen.findByTestId('repair-done-title', {}, { timeout: 10_000 })).toHaveTextContent(
    'Repair closed',
    { exact: false },
  );
  await tap('repair-close-done');
  await until(() =>
    expect(screen.getByTestId('card-status')).toHaveTextContent('Ready to deploy', {
      exact: false,
    }),
  );
  await until(() =>
    expect(screen.getByTestId(`card-repair-${repair.id}-status`)).toHaveTextContent('Done', {
      exact: false,
    }),
  );
  const closed = (
    await get<{
      data: Array<{
        status: string;
        cost: { amount_minor: number } | null;
        resolution_notes?: string;
      }>;
    }>(`/v1/repairs?asset_id=${repaired.id}`)
  ).data[0]!;
  expect(closed.status).toBe('completed');
  expect(closed.cost?.amount_minor).toBe(8000);
  expect(closed.resolution_notes).toBe('New screen fitted');
  seen.step11 = closed;

  // ---- 17 (needs a check-out with a photo first, 0.3.3 step 5): Check out from the card with a photo.
  await tap('card-action-checkout');
  await screen.findByTestId('custody-screen', {}, { timeout: 8000 });
  await type('custody-target-search', borrower.name.slice(0, 4));
  await fireEvent.press(
    (await screen.findAllByTestId(/^custody-target-option-/, {}, { timeout: 8000 }))[0]!,
  );
  galleryHasPicture();
  await tap('photo-pick');
  await until(
    () => expect(screen.getByTestId('photo-0-status')).toHaveTextContent(/Ready/),
    60_000,
  );
  await tap('custody-submit');
  await screen.findByTestId('custody-done', {}, { timeout: 10_000 });
  await tap('custody-close');
  await screen.findByTestId('asset-card', {}, { timeout: 8000 });
  const photosRow = await screen.findByTestId('card-checkout-photos', {}, { timeout: 15_000 });
  expect(photosRow).toHaveTextContent(new RegExp(`^Last check-out, ${formatDay(day(0))} to `));
  expect(screen.getByTestId('card-checkout-photos-0')).toBeTruthy();
  seen.step17 = String(photosRow.props.children ?? '');
  await tap('card-back');

  // ---- 15 (technician): an unknown code: "No asset with that label" without Create asset.
  const unknown = `AT-9${Math.floor(Math.random() * 1e6)
    .toString()
    .padStart(6, '0')}`;
  await screen.findByTestId('scan-screen', {}, { timeout: 5000 });
  await showToCamera(unknown);
  await screen.findByText('No asset with that label', {}, { timeout: 8000 });
  expect(screen.queryByTestId('create-asset')).toBeNull();
  await tap('try-again');

  // ---- 12. admin@acme.example (Asset manager): the new Code128 tag: "No asset with that label" + Create asset.
  await signOutHere();
  await signInHere('admin@acme.example');
  await tab('Scan');
  await screen.findByTestId('scan-screen', {}, { timeout: 5000 });
  await showToCamera(unknown);
  await screen.findByText('No asset with that label', {}, { timeout: 8000 });
  expect(screen.getByTestId('create-asset')).toHaveTextContent('Create asset', { exact: false });

  // ---- 13. Create asset: Asset tag selected; a category, a model, a location, a photo; Create.
  await tap('create-asset');
  await screen.findByTestId('create-screen', {}, { timeout: 8000 });
  expect(screen.getByTestId('create-code')).toHaveTextContent(unknown);
  expect(screen.getByTestId('create-use-tag')).toBeSelected();
  const model = (
    await get<{ data: Array<{ id: string; name: string; category_id: string }> }>(
      '/v1/models?limit=1',
    )
  ).data[0]!;
  const category = await get<{ id: string; name: string }>(`/v1/categories/${model.category_id}`);
  const place = (
    await get<{ data: Array<{ id: string; name: string }> }>('/v1/locations?limit=1&kind=room')
  ).data[0]!;
  await type('create-category-search', category.name.slice(0, 5));
  await tap(`create-category-option-${category.id}`);
  await type('create-model-search', model.name.slice(0, 5));
  await tap(`create-model-option-${model.id}`);
  await type('create-location-search', place.name.slice(0, 5));
  await tap(`create-location-option-${place.id}`);
  galleryHasPicture();
  await tap('photo-pick');
  await until(() => expect(screen.getByTestId('photo-0')).toBeTruthy(), 10_000);
  await tap('create-submit');
  expect(await screen.findByTestId('create-done-title', {}, { timeout: 15_000 })).toHaveTextContent(
    'Asset created',
    { exact: false },
  );
  expect(screen.getByTestId('create-done-tag')).toHaveTextContent(unknown);
  // the photo is uploaded and checked, then the new asset's card opens by itself
  const photoSteps: string[] = [];
  await until(() => {
    const step = screen.queryByTestId('create-photo-step');
    if (step) photoSteps.push(String(step.props.children));
    expect(screen.queryByTestId('asset-card')).not.toBeNull();
  }, 90_000);
  expect(screen.queryByTestId('create-photo-problem')).toBeNull();
  expect(await screen.findByTestId('card-photo', {}, { timeout: 15_000 })).toBeTruthy();
  const created = (
    await get<{ data: Array<{ id: string }> }>(`/v1/assets?q=${encodeURIComponent(unknown)}`)
  ).data[0]!;
  const made = await assetOf(created.id);
  expect(made).toMatchObject({
    asset_tag: unknown,
    category_id: category.id,
    model_id: model.id,
    location_id: place.id,
  });
  expect(made.image_attachment_id).toBeTruthy();
  seen.step13 = { photoSteps: [...new Set(photoSteps)], asset: made };
  await tap('card-back');

  // ---- 14. A serial number barcode: Serial number selected; an Asset Tracker QR that matches nothing.
  const serial = `5CD${run.toUpperCase()}X`;
  await screen.findByTestId('scan-screen', {}, { timeout: 5000 });
  // back from the new asset's card: the camera, not the step-12 answer for its code (B.51)
  await until(() => {
    expect(screen.queryByTestId('try-again')).toBeNull();
    expect(screen.queryByTestId('scan-problem')).toBeNull();
  });
  seen.step13back = 'camera';
  await showToCamera(serial);
  await screen.findByText('No asset with that label', {}, { timeout: 8000 });
  await tap('create-asset');
  await screen.findByTestId('create-screen', {}, { timeout: 8000 });
  expect(screen.getByTestId('create-use-serial')).toBeSelected();
  await tap('create-cancel');
  await screen.findByTestId('scan-screen', {}, { timeout: 8000 });
  // Cancel goes back to the camera, ready for the next label (B.51)
  await until(() => expect(screen.queryByTestId('try-again')).toBeNull());
  seen.step14cancel = 'camera';
  await showToCamera(`http://192.168.1.101:3001/s/${'0f'.repeat(16)}`);
  await screen.findByText('No asset with that label', {}, { timeout: 8000 });
  expect(screen.getByTestId('scan-label-not-creatable')).toHaveTextContent(
    /^This label cannot start a new asset/,
  );
  expect(screen.queryByTestId('create-asset')).toBeNull();
  await tap('try-again');

  // ---- 15 (viewer): no Create asset, no Loaner pool / Repairs on Home, no Log a repair on a card.
  await signOutHere();
  await signInHere('viewer@acme.example');
  expect(screen.queryByTestId('action-loaners')).toBeNull();
  expect(screen.queryByTestId('action-repairs')).toBeNull();
  await tab('Scan');
  await screen.findByTestId('scan-screen', {}, { timeout: 5000 });
  await showToCamera(`NOPE-${run}`);
  await screen.findByText('No asset with that label', {}, { timeout: 8000 });
  expect(screen.queryByTestId('create-asset')).toBeNull();
  await tap('try-again');
  await showToCamera(qr(repaired.label_code));
  await screen.findByTestId('asset-card', {}, { timeout: 8000 });
  await until(() => expect(screen.getByTestId('card-no-actions')).toBeTruthy());
  expect(screen.queryByTestId('card-action-open_repair')).toBeNull();
  await tap('card-back');

  // ---- 16. The location-limited user: only the pool of the site; outside "No device matches"; inside lent.
  if (fx.scoped) {
    // a device of the site's pool for this walk (the admin adds it in the web)
    const inside = await post<Made>(fx.admin!.api, '/v1/assets', {
      category_id: fx.category,
      name: `Chk4 site device ${variant} ${run}`,
      location_id: fx.site!,
    });
    await post(fx.admin!.api, `/v1/loaner-pools/${fx.scopedPool!.id}/members`, {
      asset_id: inside.id,
    });
    await signOutHere();
    await signInHere(fx.scoped.email, fx.scoped.password);
    await tap('action-loaners');
    await screen.findByTestId(`pool-${fx.scopedPool!.id}`, {}, { timeout: 8000 });
    expect(screen.queryByTestId(`pool-${fx.pool!.id}`)).toBeNull();
    await tap(`pool-${fx.scopedPool!.id}`);
    await screen.findByTestId('borrower-strip', {}, { timeout: 8000 });
    await type('borrower-search-search', fx.scopedPerson!.slice(0, 8));
    await fireEvent.press(
      (await screen.findAllByTestId(/^borrower-search-option-/, {}, { timeout: 8000 }))[0]!,
    );
    await screen.findByTestId('desk-borrower', {}, { timeout: 5000 });
    // a Chromebook of the demo pool: outside the user's site
    await showToCamera(fx.broken!.asset_tag);
    await until(() =>
      expect(sessionLines()[0]).toBe(`No device matches "${fx.broken!.asset_tag}".`),
    );
    await showToCamera(qr(inside.label_code));
    await until(
      () =>
        expect(sessionLines()[0]).toMatch(
          new RegExp(`^${inside.asset_tag} lent to ${fx.scopedPerson}, due `),
        ),
      15_000,
    );
    seen.step16 = sessionLines().slice(0, 2);
    await tap('desk-back');
    await screen.findByTestId('loaners-screen', {}, { timeout: 5000 });
  }

  await closeApp();
  seen.repaired = repaired;
  seen.created = made;
  seen.borrower = borrower;
  seen.lent = [a, b];
  seen.offline = c;
  seen.overdueReturned = lateTag;
}

(SERVER ? describe : describe.skip)('the 0.3.4 phone checklist, walked through the app', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);
  beforeAll(async () => {
    // the web admin's setup uses Node's fetch (jest-expo's global fetch is a stand-in)
    Object.defineProperty(globalThis, 'fetch', {
      value: nodeFetch,
      writable: true,
      configurable: true,
    });
    await beforeYouStart();
    await proxy.start();
  }, 300_000);
  afterAll(async () => {
    await proxy.stop();
  });

  it.each(FETCH_VARIANTS)(
    `steps 1-17 on a live API (${SERVER ?? 'skipped'}), %s fetch`,
    async (variant) => {
      Object.defineProperty(globalThis, 'fetch', {
        value: fetchFor(variant, nodeFetch),
        writable: true,
        configurable: true,
      });
      secureStore.clear();
      proxy.mode = 'pass';
      const uploads = realUploads(nodeFetch);
      const seen: Record<string, unknown> = { variant };
      try {
        await walk(variant, proxy, seen);
      } catch (err) {
        (err as Error).message = `[${variant} fetch] ${(err as Error).message}`;
        note(`034-${variant}`, { ...seen, failed: (err as Error).message });
        throw err;
      } finally {
        proxy.mode = 'pass';
      }
      expect(uploads.every((u) => u.status === 200)).toBe(true);
      seen.uploads = uploads.length;
      note(`034-${variant}`, seen);
    },
    900_000,
  );
});
