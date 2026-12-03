/**
 * The real app (expo-router routes of src/app, SessionProvider, the screens, the tabs) rendered with
 * React Native Testing Library, its requests going to a live API:
 * `MOBILE_IT_SERVER=http://<host>:35000 pnpm --filter @assettracker/mobile test:live` (the
 * `live-screens` project of jest.integration.config.js). Skipped without MOBILE_IT_SERVER.
 *
 * It walks docs/acceptance/m3-checklist.md as far as a phone is not needed, twice: with Node's fetch
 * and with a fetch whose responses are not instances of the global `Response`, as Expo's fetch answers
 * on a phone. Expo Go, the camera, the phone's settings (dark mode, text size, screen reader) and the
 * native look stay with the phone. One test walks every step in order (as on a phone, each step starts
 * where the previous one left the app; the router does not render again in a later test of the file).
 */
import * as SecureStore from 'expo-secure-store';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Platform } from 'react-native';
import { FETCH_VARIANTS, fetchFor, OWNER_TOTP, PASSWORD, totp, webSignIn } from './live-helpers';

const SERVER = process.env.MOBILE_IT_SERVER;
const nodeFetch = (globalThis as unknown as { __nodeFetch: typeof fetch }).__nodeFetch;
const secureStore = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const PHONE = 'Test Phone'; // expo-device's name in jest.setup.js; jest-expo runs as iOS

// React Native loads `Platform` lazily; load it now, not from a late callback after the test ended.
void Platform.OS;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let current: { unmount(): Promise<void> } | null = null;

/** The app as Expo Go starts it (or as it starts again after being closed): src/app from `/`. */
async function openApp() {
  await current?.unmount();
  current = await renderRouter('./src/app', { initialUrl: '/' });
  // renderRouter switches to fake timers; a phone has real ones (the server check's timeout, waits).
  jest.useRealTimers();
}

/** Types like a person: what is typed must be in the field (a screen that just opened may still settle). */
async function type(testId: string, text: string) {
  await waitFor(
    async () => {
      await fireEvent.changeText(screen.getByTestId(testId), text);
      expect(screen.getByTestId(testId).props.value).toBe(text);
    },
    { timeout: 5000 },
  );
}

async function signIn(email: string, password = PASSWORD) {
  await screen.findByTestId('email', {}, { timeout: 5000 });
  await type('email', email);
  await type('password', password);
  await fireEvent.press(screen.getByTestId('sign-in'));
}

async function tab(name: 'Home' | 'Assets' | 'Scan' | 'Loaners' | 'Me') {
  await fireEvent.press(screen.getByLabelText(name));
}

// The camera of Expo Go (jest.setup.js stand-in): "show" a code to the scanner on screen.
const camera = (
  jest.requireMock('expo-camera') as { __camera: { scan: (data: string) => boolean } }
).__camera;
async function showToCamera(data: string) {
  await waitFor(() => expect(camera.scan(data)).toBe(true), { timeout: 5000 });
}

/** An Acme asset with its label code and tag, read in the browser session of `email`. */
async function someLabel(email: string) {
  const web = await webSignIn(SERVER!, email);
  const { body } = await web.get<{ data: Array<{ label_code: string; asset_tag: string }> }>(
    '/v1/assets?limit=1',
  );
  await web.signOut();
  return body.data[0]!;
}

/** A new asset in stock (deployable), made by the asset manager in the browser. */
async function newAssetInStock() {
  const web = await webSignIn(SERVER!, 'admin@acme.example');
  const models = await web.get<{ data: Array<{ category_id: string }> }>('/v1/models?limit=1');
  const made = await web.post<{ label_code: string; asset_tag: string }>('/v1/assets', {
    category_id: models.body.data[0]!.category_id,
    name: `Walk check-out ${Date.now().toString(36)}`,
  });
  await web.signOut();
  if (made.status !== 201) throw new Error(`asset create ${made.status}`);
  return made.body;
}

/** A loaner pool with one device in stock, made by the asset manager in the browser (0.3.4). */
async function newPoolWithDevice() {
  const device = await newAssetInStock();
  const web = await webSignIn(SERVER!, 'admin@acme.example');
  const pool = await web.post<{ id: string }>('/v1/loaner-pools', {
    name: `A walk pool ${Date.now().toString(36)}`,
    default_loan_days: 3,
  });
  if (pool.status !== 201) throw new Error(`pool create ${pool.status}`);
  const assets = await web.get<{ data: Array<{ id: string }> }>(
    `/v1/assets?q=${encodeURIComponent(device.asset_tag)}&limit=1`,
  );
  const added = await web.post(`/v1/loaner-pools/${pool.body.id}/members`, {
    asset_id: assets.body.data[0]!.id,
  });
  if (added.status !== 201) throw new Error(`member add ${added.status}`);
  await web.signOut();
  return { id: pool.body.id, device };
}

/** A new place with one asset in it, made by the asset manager in the browser (0.3.5 stocktake). */
async function newRoomWithAsset() {
  const web = await webSignIn(SERVER!, 'admin@acme.example');
  const name = `Walk room ${Date.now().toString(36)}`;
  const room = await web.post<{ id: string }>('/v1/locations', { name, kind: 'site' });
  if (room.status !== 201) throw new Error(`location create ${room.status}`);
  const models = await web.get<{ data: Array<{ category_id: string }> }>('/v1/models?limit=1');
  const asset = await web.post<{ label_code: string; asset_tag: string }>('/v1/assets', {
    category_id: models.body.data[0]!.category_id,
    name: `Walk stocktake ${Date.now().toString(36)}`,
    location_id: room.body.id,
  });
  if (asset.status !== 201) throw new Error(`asset create ${asset.status}`);
  await web.signOut();
  return { id: room.body.id, name, asset: asset.body };
}

/** Sign out the phone named PHONE from the user's Security page (the web's session API). */
async function signOutFromSecurityPage(email: string) {
  const web = await webSignIn(SERVER!, email);
  // The newest phone of that name: the one this walk signed in.
  const phone = (await web.sessions())
    .filter((s) => s.client === 'mobile' && s.device_name === PHONE)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  expect(phone).toMatchObject({ device_platform: 'ios' });
  expect(await web.revoke(phone!.id)).toBe(204);
  await web.signOut();
}

async function walk() {
  const server = SERVER!.replace(/\/$/, '');
  const host = new URL(server).hostname;

  // Step 1: the first screen.
  await openApp();
  expect(await screen.findByText('Asset Tracker')).toBeTruthy();
  expect(screen.getByText("Connect to your organisation's server.")).toBeTruthy();

  // Step 2: no scheme: tried as https://<host>, which answers nothing; the app gives up after 8 s.
  await type('server-url', host);
  await fireEvent.press(screen.getByTestId('connect'));
  expect(
    await screen.findByText(/^Could not reach the server\./, {}, { timeout: 12_000 }),
  ).toBeTruthy();

  // Step 3: http://host:port.
  await type('server-url', server);
  await fireEvent.press(screen.getByTestId('connect'));
  expect(await screen.findByText(`to ${server}`, {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Sign in' })).toBeTruthy();

  // Step 4: closed and opened again: straight to Sign in.
  await openApp();
  expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
  expect(screen.queryByTestId('connect-screen')).toBeNull();

  // Step 8: wrong password.
  await signIn('technician@acme.example', 'Not-the-password-1');
  expect(await screen.findByText('The email or password is incorrect.')).toBeTruthy();

  // Step 9: the technician's home.
  await type('password', PASSWORD);
  await fireEvent.press(screen.getByTestId('sign-in'));
  expect(await screen.findByText(/^Hello, /, {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByText(/^Acme.* · Technician$/)).toBeTruthy();
  expect(screen.getByText('What you can do')).toBeTruthy();
  for (const key of ['scan', 'checkout', 'checkin']) {
    expect(screen.getByTestId(`action-${key}`)).toBeTruthy();
  }
  expect(screen.getByText('Recently changed')).toBeTruthy();
  await waitFor(() => expect(screen.queryAllByTestId(/^recent-/).length).toBeGreaterThan(0));
  expect(screen.queryAllByTestId(/^recent-/).length).toBeLessThanOrEqual(5);
  // 0.3.6 (ED-55): the counts of GET /v1/assets/summary on the highlight card, and the Assets tab.
  await waitFor(
    () => expect(screen.getByTestId('home-total-count')).toHaveTextContent(/^[\d,]+$/),
    { timeout: 8000 },
  );
  expect(screen.getByLabelText(/^Available: [\d,]+$/)).toBeTruthy();
  await tab('Assets');
  await waitFor(() => expect(screen.queryAllByTestId(/^asset-row-/).length).toBeGreaterThan(0), {
    timeout: 8000,
  });
  await tab('Home');

  // Step 10: Scan a label opens the scanner (0.3.2), then the Me tab.
  await fireEvent.press(screen.getByTestId('action-scan'));
  expect(await screen.findByTestId('scan-screen')).toBeTruthy();
  expect(screen.getByRole('switch', { name: 'Torch' })).toBeTruthy();

  // 0.3.2: a label's QR (any host) opens the card from the live API; Back returns to the scanner,
  // which reads the next label; an unknown code is "No asset with that label".
  const label = await someLabel('technician@acme.example');
  await showToCamera(`http://192.168.1.101:3001/s/${label.label_code}`);
  expect(await screen.findByTestId('asset-card', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByTestId('card-tag')).toHaveTextContent(label.asset_tag);
  expect(
    await screen.findByLabelText(/^Category, (?!Loading)/, {}, { timeout: 5000 }),
  ).toBeTruthy();
  expect(screen.getByText('Actions')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('card-back'));
  expect(await screen.findByTestId('scan-screen', {}, { timeout: 5000 })).toBeTruthy();
  await showToCamera('NOT-A-LABEL-0000');
  expect(await screen.findByText('No asset with that label', {}, { timeout: 5000 })).toBeTruthy();
  // 0.3.4: a technician has no asset:create, so no Create asset
  expect(screen.queryByTestId('create-asset')).toBeNull();
  await fireEvent.press(screen.getByTestId('try-again'));

  // 0.3.3: Home's Check out opens the scanner; the scanned asset's card opens the check-out sheet;
  // a person found by search; Check out; the done screen; Undo; Done returns to the card, read again.
  const fresh = await newAssetInStock();
  await tab('Home');
  await fireEvent.press(await screen.findByTestId('action-checkout', {}, { timeout: 5000 }));
  expect(
    await screen.findByText('Scan the asset to check out', {}, { timeout: 5000 }),
  ).toBeTruthy();
  await showToCamera(`http://192.168.1.101:3001/s/${fresh.label_code}`);
  expect(await screen.findByTestId('custody-screen', {}, { timeout: 8000 })).toBeTruthy();
  expect(
    await screen.findByText(`Check out ${fresh.asset_tag}`, {}, { timeout: 5000 }),
  ).toBeTruthy();
  await type('custody-target-search', 'a');
  const options = await screen.findAllByTestId(/^custody-target-option-/, {}, { timeout: 8000 });
  await fireEvent.press(options[0]!);
  await fireEvent.press(screen.getByTestId('custody-submit'));
  expect(await screen.findByTestId('custody-done', {}, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByTestId('custody-done-title')).toHaveTextContent('Checked out');
  await fireEvent.press(screen.getByTestId('custody-undo'));
  expect(
    await screen.findByText(`${fresh.asset_tag} is back as it was.`, {}, { timeout: 8000 }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('custody-close'));
  expect(await screen.findByTestId('asset-card', {}, { timeout: 5000 })).toBeTruthy();
  expect(await screen.findByTestId('card-action-checkout', {}, { timeout: 8000 })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('card-back'));

  // 0.3.4: Home's Loaner pool > the pool > a borrower found by search > a device scanned: lent;
  // Bulk check-in > the same device scanned: returned. Then Home's Repairs > scan > Log a repair.
  const pool = await newPoolWithDevice();
  await tab('Home');
  await fireEvent.press(await screen.findByTestId('action-loaners', {}, { timeout: 5000 }));
  await fireEvent.press(await screen.findByTestId(`pool-${pool.id}`, {}, { timeout: 8000 }));
  expect(await screen.findByTestId('borrower-strip', {}, { timeout: 8000 })).toBeTruthy();
  await type('borrower-search-search', 'a');
  const people = await screen.findAllByTestId(/^borrower-search-option-/, {}, { timeout: 8000 });
  await fireEvent.press(people[0]!);
  expect(await screen.findByTestId('desk-borrower', {}, { timeout: 5000 })).toBeTruthy();
  await showToCamera(pool.device.asset_tag);
  expect(
    await screen.findByText(
      new RegExp(`^${pool.device.asset_tag} lent to `),
      {},
      { timeout: 10_000 },
    ),
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('desk-mode-return'));
  await showToCamera(`http://192.168.1.101:3001/s/${pool.device.label_code}`);
  expect(
    await screen.findByText(`${pool.device.asset_tag} returned.`, {}, { timeout: 10_000 }),
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('desk-back'));
  // Loaners is a tab since 0.3.6: back on it, then Home.
  expect(await screen.findByTestId('loaners-screen', {}, { timeout: 5000 })).toBeTruthy();
  await tab('Home');
  await fireEvent.press(await screen.findByTestId('action-repairs', {}, { timeout: 5000 }));
  expect(
    await screen.findByText('Scan the asset to log a repair', {}, { timeout: 5000 }),
  ).toBeTruthy();
  await showToCamera(`http://192.168.1.101:3001/s/${pool.device.label_code}`);
  expect(await screen.findByTestId('repair-what-field', {}, { timeout: 10_000 })).toBeTruthy();
  await type('repair-what-field', 'Walk: cracked screen');
  await type('repair-cost', '12.50');
  await fireEvent.press(screen.getByTestId('repair-submit'));
  expect(await screen.findByTestId('repair-done', {}, { timeout: 10_000 })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('repair-close-done'));
  expect(await screen.findByText('Walk: cracked screen', {}, { timeout: 10_000 })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('card-back'));

  // 0.3.5: Home's Stocktake > + New > a room > Start > its asset scanned (Found) > Finish > Submit.
  const room = await newRoomWithAsset();
  await tab('Home');
  await fireEvent.press(await screen.findByTestId('action-stocktake', {}, { timeout: 5000 }));
  expect(await screen.findByTestId('stocktakes-screen', {}, { timeout: 5000 })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('stocktakes-new'));
  await type('new-stocktake-place-search', room.name);
  await fireEvent.press(
    await screen.findByTestId(`new-stocktake-place-option-${room.id}`, {}, { timeout: 8000 }),
  );
  await type('new-stocktake-name', `Walk ${room.name}`);
  await fireEvent.press(screen.getByTestId('new-stocktake-start'));
  expect(await screen.findByTestId('stocktake-strip', {}, { timeout: 10_000 })).toBeTruthy();
  await waitFor(
    () => expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/0 of 1 found/),
    { timeout: 5000 },
  );
  await showToCamera(`http://192.168.1.101:3001/s/${room.asset.label_code}`);
  await waitFor(
    () =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(
        new RegExp(`Last: ${room.asset.asset_tag}\\s*Found`),
      ),
    { timeout: 10_000 },
  );
  expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/100%\s*1 of 1 found/);
  // Expo Go killed in the middle of the stocktake: the app starts again in it, counts from the server.
  await openApp();
  expect(await screen.findByTestId('stocktake-strip', {}, { timeout: 10_000 })).toBeTruthy();
  await waitFor(
    () => expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/100%\s*1 of 1 found/),
    { timeout: 5000 },
  );
  await fireEvent.press(screen.getByTestId('stocktake-finish'));
  expect(await screen.findByTestId('finish-found', {}, { timeout: 5000 })).toHaveTextContent(
    /Found\s*1/,
  );
  await fireEvent.press(screen.getByTestId('finish-submit'));
  expect(
    await screen.findByTestId('stocktake-done-text', {}, { timeout: 10_000 }),
  ).toHaveTextContent(/Stocktake completed/);
  // reopened from Home at the start, so Done goes back to Home, which no longer offers Continue
  await fireEvent.press(screen.getByTestId('stocktake-done-button'));
  expect(await screen.findByTestId('home-screen', {}, { timeout: 5000 })).toBeTruthy();
  await waitFor(() => expect(screen.queryByTestId('home-resume-stocktake')).toBeNull());
  await fireEvent.press(screen.getByTestId('action-stocktake'));
  expect(await screen.findByTestId('stocktakes-screen', {}, { timeout: 5000 })).toBeTruthy();
  // listed under Completed, Done
  await waitFor(() => expect(screen.getByText(`Walk ${room.name}`)).toBeTruthy(), {
    timeout: 5000,
  });
  await fireEvent.press(screen.getByTestId('stocktakes-back'));

  await tab('Me');
  expect(await screen.findByTestId('me-screen')).toBeTruthy();
  // the scanner's lookups so far: two labels, an unknown code, more cards (0.3.3, 0.3.4)
  expect(screen.getByLabelText(/^Scan timings, Last \d+: \d+(, \d+)+ ms/)).toBeTruthy();
  expect(screen.getByLabelText(/^Demo Technician.*, technician@acme\.example$/)).toBeTruthy();
  expect(screen.getByLabelText(/^Organisation, Acme/)).toBeTruthy();
  expect(screen.getByLabelText(/^Server, .+ \(v\d+\.\d+\.\d+\)$/)).toBeTruthy();
  expect(
    screen.getByLabelText(new RegExp(`^Server, ${server.replace(/[.]/g, '\\.')} `)),
  ).toBeTruthy();
  expect(screen.getByLabelText('Two-step sign-in, Off (turn it on in the web app)')).toBeTruthy();

  // Step 15 (switch tabs): signed out from the Security page while the app is open.
  await signOutFromSecurityPage('technician@acme.example');
  await tab('Home');
  expect(await screen.findByTestId('sign-in-screen', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByText(/^You were signed out on this phone/)).toBeTruthy();

  // Step 15 (reopen the app): signed in again, signed out from the web, the app started again.
  await signIn('technician@acme.example');
  expect(await screen.findByTestId('home-screen', {}, { timeout: 5000 })).toBeTruthy();
  await signOutFromSecurityPage('technician@acme.example');
  await openApp();
  expect(await screen.findByTestId('sign-in-screen', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByText(/^You were signed out on this phone/)).toBeTruthy();

  // Step 16: the owner; the code is sent by itself after the sixth digit.
  await signIn('owner@acme.example');
  let done = false;
  for (let attempt = 0; attempt < 5 && !done; attempt++) {
    const field = await screen.findByTestId('totp', {}, { timeout: 5000 });
    await fireEvent.changeText(field, totp(OWNER_TOTP, 1));
    done = await waitFor(() => screen.getByTestId('home-screen'), { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    // A TOTP step is accepted once: an earlier run may have used this one.
    if (!done) await sleep(31_000 - (Date.now() % 30_000));
  }
  expect(done).toBe(true);
  expect(screen.getByText(/^Acme.* · Administrator$/)).toBeTruthy();
  for (const key of ['scan', 'checkout', 'checkin', 'loaners', 'repairs', 'stocktake']) {
    expect(screen.getByTestId(`action-${key}`)).toBeTruthy();
  }

  // Step 17: Me, Sign out; the owner again with a wrong recovery code.
  await tab('Me');
  expect(screen.getByLabelText('Two-step sign-in, On')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('sign-out'));
  expect(await screen.findByTestId('sign-in-screen', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByText(/^You were signed out on this phone/)).toBeNull();
  await signIn('owner@acme.example');
  await fireEvent.press(await screen.findByTestId('toggle-recovery', {}, { timeout: 5000 }));
  await type('recovery-code', 'abcd-efgh-ijkl');
  await fireEvent.press(screen.getByTestId('verify-recovery'));
  expect(
    await screen.findByText(
      /^That code is not right, or it was already used\./,
      {},
      { timeout: 5000 },
    ),
  ).toBeTruthy();

  // Step 18: the viewer (a fresh sign-in screen, as after closing the app).
  const web = await webSignIn(SERVER!, 'viewer@acme.example');
  const phoneIds = async () =>
    new Set((await web.sessions()).filter((s) => s.device_name === PHONE).map((s) => s.id));
  const earlier = await phoneIds();
  await openApp();
  await signIn('viewer@acme.example');
  expect(await screen.findByTestId('home-screen', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByText(/ · Viewer$/)).toBeTruthy();
  expect(screen.getByTestId('action-scan')).toBeTruthy();
  expect(screen.queryAllByTestId(/^action-/)).toHaveLength(1);
  // 0.3.2: the viewer's card lists no actions.
  await tab('Scan');
  expect(await screen.findByTestId('scan-screen', {}, { timeout: 5000 })).toBeTruthy();
  await showToCamera(label.asset_tag);
  expect(await screen.findByTestId('card-no-actions', {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.getByTestId('card-tag')).toHaveTextContent(label.asset_tag);
  await fireEvent.press(screen.getByTestId('card-back'));
  expect(await screen.findByTestId('scan-screen', {}, { timeout: 5000 })).toBeTruthy();

  // Step 20: Me, Use another server: the connect screen; the web no longer lists the phone.
  const ours = [...(await phoneIds())].filter((id) => !earlier.has(id));
  expect(ours).toHaveLength(1);
  await tab('Me');
  await fireEvent.press(screen.getByTestId('change-server'));
  expect(await screen.findByTestId('connect-screen', {}, { timeout: 5000 })).toBeTruthy();
  expect(secureStore.has('at.server.v1')).toBe(false);
  expect(secureStore.has('at.tokens.v1')).toBe(false);
  expect((await phoneIds()).has(ours[0]!)).toBe(false);
  await web.signOut();
}

(SERVER ? it : it.skip)(
  `walks the phone checklist on a live API (${SERVER ?? 'skipped'}), Node's fetch and an Expo-like fetch`,
  async () => {
    for (const variant of FETCH_VARIANTS) {
      Object.defineProperty(globalThis, 'fetch', {
        value: fetchFor(variant, nodeFetch),
        writable: true,
        configurable: true,
      });
      secureStore.clear();
      try {
        await walk();
      } catch (err) {
        (err as Error).message = `[${variant} fetch] ${(err as Error).message}`;
        throw err;
      }
    }
    await current?.unmount();
  },
  600_000,
);
