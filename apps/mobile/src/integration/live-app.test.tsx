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

async function tab(name: 'Home' | 'Scan' | 'Me') {
  await fireEvent.press(screen.getByLabelText(name));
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

  // Step 10: Scan a label, then the Me tab.
  await fireEvent.press(screen.getByTestId('action-scan'));
  expect(await screen.findByText('Coming in 0.3.2')).toBeTruthy();
  await tab('Me');
  expect(await screen.findByTestId('me-screen')).toBeTruthy();
  expect(screen.getByLabelText(/^Demo Technician.*, technician@acme\.example$/)).toBeTruthy();
  expect(screen.getByLabelText(/^Organisation, Acme/)).toBeTruthy();
  expect(screen.getByLabelText(`Server, ${server} (v0.3.1)`)).toBeTruthy();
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
