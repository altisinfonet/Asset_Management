/**
 * The 0.3.5 phone checklist (docs/acceptance/m3-checklist.md, "0.3.5 checklist: stocktake") walked
 * through the real app (the expo-router routes of src/app rendered with React Native Testing Library),
 * its requests going to a live API through the chaos proxy of live-kit (the phone's "airplane mode" in
 * step 9). The second phone of step 8 is the app's own stocktake code (stocktake-api, the Outbox)
 * signed in as admin@acme.example on another device. The room of "Before you start" is made here: ten
 * "printed" assets, two never scanned, one registered in another room, one checked out to a person.
 *
 *   MOBILE_IT_SERVER=http://<host>:47000 MAILPIT_API_URL=http://<host>:47825 \
 *     MOBILE_IT_PROXY_PORT=47180 pnpm --filter @assettracker/mobile test:live
 *
 * Run once per fetch variant. Skipped without MOBILE_IT_SERVER; step 12's location-limited user
 * needs Mailpit. With CHECKLIST_HANDOFF_DIR the walk waits at step 7 (and after step 11) for the
 * browser run (Playwright with Chrome on the web's production export) to check the web pages.
 */
import type { TypedClient } from '@assettracker/api-client';
import * as SecureStore from 'expo-secure-store';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { Platform } from 'react-native';
import { isOtherDone } from '../lib/actions';
import { sendCustody } from '../lib/custody-api';
import type { ScanResult, Stocktake, StocktakeItem } from '../lib/stocktake';
import { getStocktake, listItems, listStocktakes, scanDraft } from '../lib/stocktake-api';
import { FETCH_VARIANTS, fetchFor } from './live-helpers';
import { ChaosProxy, queueFor, signIn } from './live-kit';
import {
  closeApp,
  handoff,
  note,
  openApp,
  qr,
  showToCamera,
  signInHere,
  signOutHere,
  sleep,
  tap,
  type,
  until,
} from './live-walk';

const SERVER = process.env.MOBILE_IT_SERVER?.replace(/\/$/, '');
const MAILPIT = process.env.MAILPIT_API_URL;
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180) + 5;
const nodeFetch = (globalThis as unknown as { __nodeFetch: typeof fetch }).__nodeFetch;
const secureStore = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const run = Date.now().toString(36);

void Platform.OS;

type Made = { id: string; asset_tag: string; label_code: string; name?: string };
type Phone = { api: TypedClient; auth: { signOut(): Promise<void> } };

const fx: {
  admin?: Phone;
  category?: string;
  site?: { id: string };
  scoped?: { email: string; password: string };
  outside?: Made;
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

/** Local calendar day, as the app shows it. */
function day(offset = 0): string {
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
  const password = `Chk5-${run}-Passw0rd!`;
  const accepted = await nodeFetch(`${SERVER}/v1/auth/invitations/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token,
      password,
      display_name: `Chk5 Scoped ${run}`,
      accept_terms: true,
    }),
  });
  if (accepted.status !== 200) throw new Error(`invitation accept ${accepted.status}`);
  return password;
}

async function beforeYouStart() {
  const admin = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'main', 'chk5');
  fx.admin = admin;
  fx.category = (
    await get<{ data: Array<{ category_id: string }> }>('/v1/models?limit=1')
  ).data[0]!.category_id;
  fx.site = await post<{ id: string }>(admin.api, '/v1/locations', {
    name: `Chk5 Site ${run}`,
    kind: 'site',
  });
  // an asset of the demo data, outside the site (step 12)
  fx.outside = (await get<{ data: Made[] }>('/v1/assets?limit=1')).data[0]!;
  if (MAILPIT) {
    const owner = await signIn('owner@acme.example', 'node', SERVER!, undefined, 'main', 'chk5');
    const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
    const technician = roles.find((r) => r.key === 'technician')!;
    const email = `chk5-scoped-${run}@acme.example`;
    await post(owner.api, '/v1/users', {
      email,
      display_name: `Chk5 Scoped ${run}`,
      role_assignments: [
        { role_id: technician.id, scope_type: 'location', location_id: fx.site.id },
      ],
    });
    await owner.auth.signOut();
    fx.scoped = { email, password: await acceptInvitation(email) };
  }
}

/** "Before you start" of the 0.3.5 checklist, for one walk: the room and its labels. */
async function roomFor(variant: string) {
  const api = fx.admin!.api;
  const room = await post<{ id: string; name: string }>(api, '/v1/locations', {
    name: `Chk5 Room ${variant} ${run}`,
    kind: 'room',
    parent_id: fx.site!.id,
  });
  const other = await post<{ id: string; name: string }>(api, '/v1/locations', {
    name: `Chk5 Other room ${variant} ${run}`,
    kind: 'room',
    parent_id: fx.site!.id,
  });
  const asset = (label: string, location: string) =>
    post<Made>(api, '/v1/assets', {
      category_id: fx.category,
      name: `Chk5 ${label} ${variant} ${run}`,
      location_id: location,
    });
  const printed: Made[] = [];
  for (let i = 1; i <= 10; i++) printed.push(await asset(`printed ${i}`, room.id));
  const unscanned = [await asset('not scanned 1', room.id), await asset('not scanned 2', room.id)];
  const stray = await asset('from the other room', other.id);
  // one more asset of the room checked out to a person (step 4a): it stays registered in the room
  const holder = await post<{ id: string; display_name: string }>(api, '/v1/people', {
    kind: 'employee',
    display_name: `Chk5 Holder ${variant} ${run}`,
  });
  const held = await asset('checked out', room.id);
  await sendCustody(
    api,
    'checkout',
    held.id,
    { person_id: holder.id, expected_return: day(14) },
    { key: crypto.randomUUID() },
  );
  return { room, other, printed, unscanned, stray, held, holder };
}

/** The counting screen's "pull down": what a person does to read the counts again. */
async function pull() {
  type Props = { onRefresh?: unknown; refreshControl?: { props?: { onRefresh?: unknown } } };
  type Node = { props?: Props; children?: Array<Node | string> };
  const find = (n: Node): (() => void) | null => {
    if (typeof n.props?.onRefresh === 'function') return n.props.onRefresh as () => void;
    const rc = n.props?.refreshControl?.props?.onRefresh as (() => void) | undefined;
    if (typeof rc === 'function') return rc;
    for (const c of n.children ?? []) {
      if (typeof c === 'string') continue;
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  };
  const onRefresh = find(screen.getByTestId('stocktake-screen') as unknown as Node);
  if (!onRefresh) throw new Error('no pull to refresh on the counting screen');
  await act(async () => {
    onRefresh();
    await sleep(1500);
  });
}

/** Waits until the server says so (what the web shows within seconds). */
async function poll(ok: () => Promise<boolean>, ms = 15_000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > until) throw new Error('the server did not get there in time');
    await sleep(500);
  }
}

async function lastLine(): Promise<string> {
  const el = screen.getByTestId('stocktake-last');
  return String(el.props.accessibilityLabel);
}

async function itemByAsset(
  s: { id: string },
  list: 'unexpected' | 'missing' | 'pending' | 'found',
  assetId: string,
) {
  const page = await listItems(fx.admin!.api, s.id, list, null, 200);
  return page.items.find((i) => i.asset_id === assetId) as StocktakeItem;
}

async function walk(
  variant: (typeof FETCH_VARIANTS)[number],
  proxy: ChaosProxy,
  seen: Record<string, unknown>,
) {
  const r = await roomFor(variant);
  const N = 12; // ten printed, two never scanned; the checked-out one is not expected (ED-54)
  const tags = r.printed.map((a) => a.asset_tag);

  await openApp(proxy.url);
  await signInHere('technician@acme.example');

  // ---- 1. Home: Stocktake "Audit a room by scanning", active; the stocktakes list.
  const entry = screen.getByTestId('action-stocktake');
  // the tile reads its subtitle in its label since 0.3.6; nothing "coming in"
  expect(entry.props.accessibilityLabel).toBe('Stocktake, Audit a room by scanning');
  expect(entry.props.accessibilityState?.disabled).toBe(false);
  await fireEvent.press(entry);
  await screen.findByTestId('stocktakes-screen', {}, { timeout: 8000 });
  expect(await screen.findByText('In progress', {}, { timeout: 8000 })).toBeTruthy();
  // Completed is listed only once there is a completed (or cancelled) stocktake
  seen.step1 = { completedShown: screen.queryByText('Completed') !== null };
  expect(screen.getByTestId('stocktakes-new')).toHaveTextContent('+ New', { exact: false });

  // ---- 2. + New: a place, the room, Include them, no name; Start.
  await tap('stocktakes-new');
  await screen.findByTestId('new-stocktake-screen', {}, { timeout: 5000 });
  expect(screen.getByTestId('new-stocktake-by-place')).toBeSelected();
  await type('new-stocktake-place-search', r.room.name);
  await tap(`new-stocktake-place-option-${r.room.id}`);
  expect(screen.getByTestId('new-stocktake-below-yes')).toBeSelected();
  expect(screen.getByTestId('new-stocktake-name').props.value).toBe('');
  await tap('new-stocktake-start');
  await screen.findByTestId('stocktake-strip', {}, { timeout: 10_000 });
  await until(() =>
    expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(`0%0 of ${N} found`, {
      exact: false,
    }),
  );
  const title = String(screen.getByTestId('stocktake-title').props.children);
  expect(title.startsWith(r.room.name)).toBe(true);
  const counters = () =>
    ['pending', 'found', 'missing', 'unexpected'].map((k) =>
      String(screen.getByTestId(`count-${k}`).props.accessibilityLabel),
    );
  expect(counters()).toEqual([`Expected ${N}`, 'Found 0', 'Missing 0', 'Unexp. 0']);
  expect(screen.getByTestId('stocktake-finish')).toHaveTextContent('Finish…', { exact: false });
  expect(screen.getByText('Expected, not yet scanned')).toBeTruthy();
  const s = (await listStocktakes(fx.admin!.api, 'active')).find(
    (x) => x.location_id === r.room.id,
  ) as Stocktake;
  expect(s.name).toBe(title);
  seen.step2 = { title, counters: counters() };

  // ---- 3. Eight labels one after another without stopping; one of them again.
  // one after another, without waiting for the answers
  for (const a of r.printed.slice(0, 8)) await showToCamera(qr(a.label_code));
  await until(
    () =>
      expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(
        `${Math.floor((8 * 100) / N)}%8 of ${N} found`,
        { exact: false },
      ),
    15_000,
  );
  expect(await lastLine()).toMatch(new RegExp(`^Last: ${tags[7]} Found\\.`));
  await until(() => expect(screen.queryAllByTestId(/^item-.+-found$/).length).toBe(N - 8));
  // the progress as a screen reader reads it (step 16)
  seen.step3progress = screen.getByTestId('stocktake-progress').props.accessibilityLabel;
  await showToCamera(qr(r.printed[2]!.label_code));
  await until(() =>
    expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Already counted', {
      exact: false,
    }),
  );
  expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(`8 of ${N} found`, {
    exact: false,
  });
  seen.step3 = { last: await lastLine(), counters: counters() };

  // ---- 4. The asset from another room: Unexpected, the sheet, Move to <room>.
  await showToCamera(qr(r.stray.label_code));
  const sheet = await screen.findByTestId('unexpected-sheet', {}, { timeout: 10_000 });
  expect(await lastLine()).toMatch(new RegExp(`^Last: ${r.stray.asset_tag} Unexpected\\.`));
  expect(within(sheet).getByText('Unexpected')).toBeTruthy();
  const question4 = String(screen.getByTestId('unexpected-question').props.children);
  expect(question4).toBe(`${r.stray.asset_tag} is registered in ${r.other.name}.`);
  expect(screen.getByTestId('unexpected-move')).toHaveTextContent(`Move to ${r.room.name}`, {
    exact: false,
  });
  for (const id of ['unexpected-ignore', 'unexpected-flag', 'unexpected-open', 'unexpected-close'])
    expect(screen.getByTestId(id)).toBeTruthy();
  seen.step4 = { last: await lastLine(), question: question4 };
  await tap('unexpected-move');
  await until(() => expect(screen.queryByTestId('unexpected-sheet')).toBeNull());

  // ---- 4a. The asset checked out to a person, registered in this room.
  await showToCamera(qr(r.held.label_code));
  await screen.findByTestId('unexpected-sheet', {}, { timeout: 10_000 });
  expect(screen.getByTestId('stocktake-last')).toHaveTextContent(
    `Last: ${r.held.asset_tag}: checked out to ${r.holder.display_name}, found here`,
    { exact: false },
  );
  expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Unexpected', {
    exact: false,
  });
  expect(within(screen.getByTestId('unexpected-sheet')).getByText('Checked out')).toBeTruthy();
  expect(screen.getByTestId('unexpected-question')).toHaveTextContent(
    `${r.held.asset_tag} is checked out to ${r.holder.display_name}, but it was found here.`,
    { exact: false },
  );
  expect(screen.getByTestId('unexpected-due')).toHaveTextContent(`Due ${day(14)}`, {
    exact: false,
  });
  expect(screen.getByTestId('unexpected-checkin')).toHaveTextContent('Check in here', {
    exact: false,
  });
  expect(screen.queryByTestId('unexpected-move')).toBeNull();
  for (const id of ['unexpected-ignore', 'unexpected-flag', 'unexpected-open', 'unexpected-close'])
    expect(screen.getByTestId(id)).toBeTruthy();
  seen.step4a = {
    last: await lastLine(),
    question: String(screen.getByTestId('unexpected-question').props.children),
  };
  await tap('unexpected-flag');
  await until(() => expect(screen.queryByTestId('unexpected-sheet')).toBeNull());
  const heldItem = async () => itemByAsset(s, 'unexpected', r.held.id);
  await poll(async () => (await heldItem())?.flagged === true);

  // ---- 5. A made-up barcode: Unknown; counted under Unexp.; "No asset you can see has this code".
  await showToCamera('NOPE-123');
  await until(() =>
    expect(screen.getByTestId('stocktake-last')).toHaveTextContent('Last: NOPE-123', {
      exact: false,
    }),
  );
  await until(() =>
    expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Unknown', {
      exact: false,
    }),
  );
  expect(String(screen.getByTestId('count-unexpected').props.accessibilityLabel)).toBe('Unexp. 3');
  await tap('count-unexpected');
  await until(() => expect(screen.getByText('No asset you can see has this code')).toBeTruthy());
  seen.step5 = { last: await lastLine(), counters: counters() };
  await tap('count-pending');

  // ---- 6. The ninth label; Missing on one of the two never scanned.
  await showToCamera(qr(r.printed[8]!.label_code));
  await until(() =>
    expect(screen.getByTestId('stocktake-last')).toHaveTextContent(`Last: ${tags[8]}`, {
      exact: false,
    }),
  );
  expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Found', { exact: false });
  const n1 = await itemByAsset(s, 'pending', r.unscanned[0]!.id);
  await tap(`item-${n1.id}-missing`);
  await until(() =>
    expect(String(screen.getByTestId('count-missing').props.accessibilityLabel)).toBe('Missing 1'),
  );
  await tap('count-missing');
  await screen.findByTestId(`item-${n1.id}-found`, {}, { timeout: 8000 });
  expect(screen.getByTestId(`item-${n1.id}-found`)).toHaveTextContent('Found', { exact: false });
  expect(screen.getByTestId(`item-${n1.id}-pending`)).toHaveTextContent('Not counted', {
    exact: false,
  });
  await tap('count-pending');
  seen.step6 = { counters: counters() };

  // ---- 7. The web as admin@acme.example: the same counts within 5 s; Checked out, found here.
  const t7 = Date.now();
  const server7 = await getStocktake(fx.admin!.api, s.id);
  seen.step7 = { counts: server7.counts, readAfterMs: Date.now() - t7 };
  expect(server7.counts).toMatchObject({
    expected: N,
    found: 9,
    missing: 1,
    pending: 2,
    unexpected: 2,
    unknown: 1,
    checked_out: 1,
    flagged: 1,
  });
  if (variant === 'node') {
    seen.step7web = await handoff('035-7', {
      stocktake: { id: s.id, name: s.name },
      room: r.room,
      held: r.held,
      holder: r.holder.display_name,
      stray: r.stray,
    });
  }

  // ---- 8. The second phone (admin@acme.example): the same stocktake; the tenth; one already counted.
  const phone2 = await signIn('admin@acme.example', variant, SERVER!, undefined, 'phone2', 'chk5');
  const { box } = await queueFor(phone2);
  const listed = await listStocktakes(phone2.api, 'active');
  expect(listed.map((x) => x.id)).toContain(s.id);
  const scan2 = async (code: string) => {
    const out = await box.submit(
      scanDraft({ stocktakeId: s.id, stocktakeName: s.name, code, key: crypto.randomUUID() }),
    );
    if (out.status !== 'done' || !isOtherDone(out.done)) throw new Error(`phone 2: ${out.status}`);
    return out.done.data as ScanResult;
  };
  const tenth = await scan2(r.printed[9]!.label_code);
  expect(tenth).toMatchObject({ outcome: 'found', duplicate: false });
  const again = await scan2(r.printed[0]!.asset_tag);
  expect(again).toMatchObject({ outcome: 'found', duplicate: true });
  await phone2.auth.signOut();
  // first phone: pull
  await pull();
  await until(() =>
    expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(`10 of ${N} found`, {
      exact: false,
    }),
  );
  const found = (await listItems(fx.admin!.api, s.id, 'found', null, 200)).items;
  expect(found).toHaveLength(10);
  expect(new Set(found.map((i) => i.asset_id)).size).toBe(10);
  seen.step8 = { phone2: [tenth.outcome, again.duplicate], phone1: counters() };

  // ---- 4a (continued). Open it again from Unexp. and tap Check in here: the flag goes.
  await tap('count-unexpected');
  const heldRow = await heldItem();
  await tap(`item-${heldRow.id}`);
  await screen.findByTestId('unexpected-sheet', {}, { timeout: 5000 });
  const flagWords = screen.getByText(/^(Chosen: Flagged|Flagged for review)$/);
  seen.step4aReopened = String(flagWords.props.children);
  await tap('unexpected-checkin');
  await until(() => expect(screen.queryByTestId('unexpected-sheet')).toBeNull());
  await until(
    () =>
      expect(screen.getByTestId(`item-${heldRow.id}-decision`)).toHaveTextContent('To check in', {
        exact: false,
      }),
    5000,
  );
  const flagAfter = async () => (await heldItem()).flagged;
  let cleared = false;
  for (let i = 0; i < 20 && !cleared; i++) {
    cleared = !(await flagAfter());
    if (!cleared) await sleep(500);
  }
  seen.step4aCheckIn = { flaggedOnServerAfterCheckIn: !cleared };
  await tap('count-pending');

  // ---- 9. Airplane mode: the tenth again on this phone (every printed label is counted): Saved.
  proxy.mode = 'down';
  await showToCamera(qr(r.printed[9]!.label_code));
  await until(
    () =>
      expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Saved', {
        exact: false,
      }),
    30_000,
  );
  // not the label's 32-character code (B.51): this phone never had an answer for the tenth label
  // (the second phone counted it), so it is "the scanned label" until the answer names it
  expect(await lastLine()).toBe(
    'Last: the scanned label Saved. No connection: the scanned label is saved and will be counted when back online.',
  );
  expect(await lastLine()).not.toContain(r.printed[9]!.label_code);
  expect(screen.getByTestId('stocktake-waiting')).toHaveTextContent(
    '1 scan saved on this phone: counted when back online.',
    { exact: false },
  );
  seen.step9offline = { last: await lastLine() };
  proxy.mode = 'pass';
  await tap('outbox-retry');
  await until(() => expect(screen.queryByTestId('stocktake-waiting')).toBeNull(), 30_000);
  await until(() =>
    expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Already counted', {
      exact: false,
    }),
  );
  // the answer names the tag
  expect(await lastLine()).toMatch(new RegExp(`^Last: ${tags[9]} Already counted\\.`));
  expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(`10 of ${N} found`, {
    exact: false,
  });
  const tenthItems = (await listItems(fx.admin!.api, s.id, 'found', null, 200)).items.filter(
    (i) => i.asset_id === r.printed[9]!.id,
  );
  expect(tenthItems).toHaveLength(1);
  seen.step9 = { last: await lastLine(), counters: counters() };

  // ---- 10. Expo Go swiped away and opened again: the stocktake opens by itself, the Move is kept.
  await openApp();
  await screen.findByTestId('stocktake-strip', {}, { timeout: 15_000 });
  await until(() =>
    expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(`10 of ${N} found`, {
      exact: false,
    }),
  );
  await tap('count-unexpected');
  const strayRow = await itemByAsset(s, 'unexpected', r.stray.id);
  await until(() =>
    expect(screen.getByTestId(`item-${strayRow.id}-decision`)).toHaveTextContent('To move', {
      exact: false,
    }),
  );
  expect(screen.getByTestId(`item-${heldRow.id}-decision`)).toHaveTextContent('To check in', {
    exact: false,
  });
  seen.step10 = { counters: counters() };

  // ---- 11. Finish…: the summary; Mark the 2 missing assets as lost; a note; Submit.
  await tap('stocktake-finish');
  await screen.findByTestId('stocktake-finish-screen', {}, { timeout: 8000 });
  await until(() =>
    expect(screen.getByTestId('finish-found')).toHaveTextContent('Found10', { exact: false }),
  );
  const summary = {
    found: screen.getByTestId('finish-found').props.accessibilityLabel,
    missing: screen.getByTestId('finish-missing').props.accessibilityLabel,
    pending: screen.queryByTestId('finish-pending')?.props.accessibilityLabel,
    unexpected: screen.getByTestId('finish-unexpected').props.accessibilityLabel,
    checkedOut: screen.queryByTestId('finish-checked-out')?.props.accessibilityLabel,
    unknown: screen.getByTestId('finish-unknown').props.accessibilityLabel,
    decisions: String(screen.getByTestId('finish-decisions').props.children),
  };
  seen.step11summary = summary;
  expect(summary).toMatchObject({
    found: 'Found: 10',
    missing: 'Missing: 1',
    pending: 'Not counted yet: 1',
    unknown: 'Unknown codes: 1',
  });
  expect(summary.decisions).toBe('1 to move here, 1 to check in here');
  await tap('finish-lost-lost');
  expect(screen.getByTestId('finish-lost-lost')).toHaveTextContent(
    'Mark the 2 missing assets as lost',
    {
      exact: false,
    },
  );
  await type('finish-note', `Checklist run ${variant}`);
  await tap('finish-submit');
  expect(
    await screen.findByTestId('stocktake-done-text', {}, { timeout: 15_000 }),
  ).toHaveTextContent(/Stocktake completed: \d+ changes? applied/);
  seen.step11done = String(
    within(screen.getByTestId('stocktake-done-text')).queryAllByText(/./).at(-1)?.props.children,
  );
  const done = await getStocktake(fx.admin!.api, s.id);
  expect(done.status).toBe('completed');
  const asset = (id: string) =>
    get<{
      location_id: string | null;
      status: { name: string } | null;
      current_assignment: unknown;
    }>(`/v1/assets/${id}`);
  for (const lost of r.unscanned)
    expect((await asset(lost.id)).status?.name).toBe('Lost or stolen');
  expect((await asset(r.stray.id)).location_id).toBe(r.room.id);
  const held = await asset(r.held.id);
  expect(held.current_assignment).toBeNull();
  expect(held.location_id).toBe(r.room.id);
  const historyOf = async (id: string) =>
    (
      await get<{ data: Array<{ event_type: string; summary?: string; payload: unknown }> }>(
        `/v1/assets/${id}/history?limit=50`,
      )
    ).data;
  const heldHistory = await historyOf(r.held.id);
  expect(heldHistory.filter((e) => e.event_type === 'checked_in')).toHaveLength(1);
  for (const id of [r.held.id, r.stray.id, ...r.unscanned.map((a) => a.id)]) {
    expect(JSON.stringify(await historyOf(id))).toContain(s.name);
  }
  seen.step11 = { status: done.status, counts: done.counts };
  await tap('stocktake-done-button');

  // ---- 12. The Viewer: no Stocktake on Home. The location-limited user: a place inside the site only.
  await signOutHere();
  await signInHere('viewer@acme.example');
  expect(screen.queryByTestId('action-stocktake')).toBeNull();
  let limited: Record<string, unknown> = {};
  if (fx.scoped) {
    await signOutHere();
    await signInHere(fx.scoped.email, fx.scoped.password);
    await tap('action-stocktake');
    await tap('stocktakes-new');
    await screen.findByTestId('new-stocktake-screen', {}, { timeout: 5000 });
    // a saved filter alone is not enough for this user: a Place is asked for
    await tap('new-stocktake-by-filter');
    expect(
      await screen.findByText(
        'Place (your role is limited to some locations)',
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy();
    await tap('new-stocktake-by-place');
    // only places inside the site: the demo places are not offered
    const demoPlace = (
      await get<{ data: Array<{ id: string; name: string }> }>('/v1/locations?limit=100&kind=room')
    ).data.find((l) => !l.name.startsWith('Chk'))!;
    await type('new-stocktake-place-search', demoPlace.name);
    await sleep(1500);
    expect(screen.queryByTestId(`new-stocktake-place-option-${demoPlace.id}`)).toBeNull();
    await type('new-stocktake-place-search', r.room.name);
    await tap(`new-stocktake-place-option-${r.room.id}`);
    await type('new-stocktake-name', `Chk5 limited ${variant} ${run}`);
    await tap('new-stocktake-start');
    await screen.findByTestId('stocktake-strip', {}, { timeout: 10_000 });
    await showToCamera(qr(fx.outside!.label_code));
    await until(() =>
      expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Unknown', {
        exact: false,
      }),
    );
    limited = { outsideScan: await lastLine() };
    // cancel it, so the room is left as it was
    await tap('stocktake-finish');
    await tap('finish-cancel');
    await tap('finish-cancel-confirm');
    await screen.findByTestId('stocktakes-screen', {}, { timeout: 10_000 });
  }
  seen.step12 = { viewerHasStocktake: false, ...limited };
  await closeApp();

  if (variant === 'node') {
    seen.step11web = await handoff('035-11', {
      stocktake: { id: s.id, name: s.name },
      room: r.room,
      held: r.held,
      stray: r.stray,
      lost: r.unscanned,
    });
  }
}

(SERVER ? describe : describe.skip)('the 0.3.5 phone checklist, walked through the app', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);
  beforeAll(async () => {
    Object.defineProperty(globalThis, 'fetch', {
      value: nodeFetch,
      writable: true,
      configurable: true,
    });
    await beforeYouStart();
    await proxy.start();
  }, 900_000);
  afterAll(async () => {
    await proxy.stop();
  });

  it.each(FETCH_VARIANTS)(
    `steps 1-13 on a live API (${SERVER ?? 'skipped'}), %s fetch`,
    async (variant) => {
      Object.defineProperty(globalThis, 'fetch', {
        value: fetchFor(variant, nodeFetch),
        writable: true,
        configurable: true,
      });
      secureStore.clear();
      proxy.mode = 'pass';
      const seen: Record<string, unknown> = { variant };
      try {
        await walk(variant, proxy, seen);
      } catch (err) {
        (err as Error).message = `[${variant} fetch] ${(err as Error).message}`;
        note(`035-${variant}`, { ...seen, failed: (err as Error).message });
        throw err;
      } finally {
        proxy.mode = 'pass';
      }
      note(`035-${variant}`, seen);
    },
    900_000,
  );
});
