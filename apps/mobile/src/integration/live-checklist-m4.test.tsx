/**
 * The phone steps of the 0.4.0 checklists (docs/acceptance/m4-checklist.md) walked through the real app
 * (the expo-router routes of src/app rendered with React Native Testing Library), its requests going to
 * a live API through the chaos proxy of live-kit (the phone's "airplane mode"):
 *
 * - "Switch organisation", steps 14-24: sign in, scan a label, the Organisation row, a check-in made in
 *   airplane mode blocks the switch until the queue is empty, the switch to Globex with the Globex
 *   login's own code (a wrong one first), a scan of an Acme label in Globex, back to Acme without a
 *   code, the phone listed once on the web, the app closed and opened again.
 * - "Database roles and retention", steps 8-11: sign in, switch both ways, the phone in the web's
 *   Signed-in devices, signed out from there, the next touch on the phone.
 *
 * It needs the checklist's own set-up: `technician@acme.example` invited to Globex and signed up there
 * with two-step verification ("Before you start", steps A-E); the Globex login's setup key is passed in
 * M4_GLOBEX_TOTP.
 *
 *   MOBILE_IT_SERVER=http://<host>:<api> M4_GLOBEX_TOTP=<setup key> [CHECKLIST_HANDOFF_DIR=<dir>] \
 *     pnpm --filter @assettracker/mobile test:live -- live-checklist-m4
 *
 * With CHECKLIST_HANDOFF_DIR the web steps (23, and 10-11 of the database section) are handed to a
 * browser run (Playwright) that reads the Security page and signs the phone out there; without it they
 * are made with the web's own session API (the requests the Security page sends). Skipped without
 * MOBILE_IT_SERVER or M4_GLOBEX_TOTP.
 */
import type { TypedClient } from '@assettracker/api-client';
import * as SecureStore from 'expo-secure-store';
import { fireEvent, screen } from 'expo-router/testing-library';
import { FETCH_VARIANTS, fetchFor, totp, webSignIn } from './live-helpers';
import { ChaosProxy, signIn } from './live-kit';
import {
  closeApp,
  connectAndSignIn,
  handoff,
  note,
  openApp,
  qr,
  showToCamera,
  sleep,
  tab,
  tap,
  type,
  until,
} from './live-walk';

const SERVER = process.env.MOBILE_IT_SERVER?.replace(/\/$/, '');
const GLOBEX_TOTP = process.env.M4_GLOBEX_TOTP;
const PROXY_PORT = Number(process.env.MOBILE_IT_PROXY_PORT ?? 40180) + 7;
const TECH = 'technician@acme.example';
const nodeFetch = (globalThis as unknown as { __nodeFetch: typeof fetch }).__nodeFetch;
const secureStore = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const network = (
  jest.requireMock('expo-network') as {
    __network: { emit: (s: { isConnected: boolean; isInternetReachable: boolean }) => void };
  }
).__network;
const live = SERVER && GLOBEX_TOTP ? describe : describe.skip;

type Asset = {
  id: string;
  asset_tag: string;
  label_code: string;
  current_assignment?: { target_type?: string } | null;
};

const fx: { acme: Asset[]; globexTags: Set<string>; checkedOut: Asset[] } = {
  acme: [],
  globexTags: new Set(),
  checkedOut: [],
};

async function get<T>(api: TypedClient, path: string): Promise<T> {
  const { data, error } = await (
    api.GET as unknown as (p: string, i: object) => Promise<{ data: T; error?: unknown }>
  )(path, {});
  if (error) throw new Error(`GET ${path}: ${JSON.stringify(error)}`);
  return data;
}

/** The Globex login's code; a code is accepted once, so each use waits for a window not used yet. */
let lastWindow = 0;
async function globexCode(): Promise<string> {
  for (;;) {
    const w = Math.floor(Date.now() / 30_000);
    const left = 30_000 - (Date.now() % 30_000);
    if (w !== lastWindow && left > 5000) {
      lastWindow = w;
      return totp(GLOBEX_TOTP!);
    }
    await sleep(left + 300);
  }
}

function textOf(testId: string): string {
  const flat = (n: unknown): string => {
    if (n === null || n === undefined || typeof n === 'boolean') return '';
    if (typeof n === 'string' || typeof n === 'number') return String(n);
    if (Array.isArray(n)) return n.map(flat).join(' ');
    const node = n as { children?: unknown };
    return flat(node.children);
  };
  return flat(screen.getByTestId(testId).toJSON()).replace(/\s+/g, ' ').trim();
}

async function openOrganisation(): Promise<void> {
  await tab('Me');
  await screen.findByTestId('me-screen', {}, { timeout: 8000 });
  // the organisations are read when the tab opens: the row offers Switch once they are there
  await until(() => expect(textOf('me-organisation')).toMatch(/Switch/), 10_000);
  // the row opens and closes the card: open it only when it is closed
  if (!screen.queryByTestId('switch-organisation')) await tap('me-organisation');
  await screen.findByTestId('switch-organisation', {}, { timeout: 8000 });
}

async function switchTo(slug: 'acme' | 'globex', code?: string): Promise<string> {
  await openOrganisation();
  await tap(`switch-to-${slug}`);
  if (code !== undefined) await type('switch-code', code);
  await tap('switch-confirm');
  // the app's own "Switching organisation" screen, then Home
  let sawSwitching = false;
  for (let i = 0; i < 100; i++) {
    if (screen.queryByLabelText('Switching organisation')) sawSwitching = true;
    if (screen.queryByTestId('home-screen')) break;
    await sleep(50);
  }
  await screen.findByTestId('home-screen', {}, { timeout: 20_000 });
  return sawSwitching ? 'seen' : 'not seen (too short to catch)';
}

/**
 * Phone sign-ins of the technician left by earlier runs of this walk (each run is a new "phone"): signed
 * out first, so the web lists only the phone of this run, as on the founder's stack with one phone.
 */
async function forgetOldPhones(): Promise<number> {
  const web = await webSignIn(SERVER!, TECH);
  const old = (await web.sessions()).filter((s) => s.device_name === 'Test Phone');
  for (const s of old) await web.revoke(s.id);
  await web.signOut();
  return old.length;
}

/** The phone's rows in the web's Signed-in devices of the technician's Acme login. */
async function phonesOnWeb(step: string, extra: Record<string, unknown> = {}) {
  const answer = (await handoff(step, { email: TECH, device: 'Test Phone', ...extra })) as {
    phones?: number;
    rows?: string[];
  } | null;
  if (answer) return answer;
  const web = await webSignIn(SERVER!, TECH);
  const sessions = await web.sessions();
  await web.signOut();
  const phones = sessions.filter((s) => s.client === 'mobile' || s.device_platform);
  return {
    phones: phones.length,
    rows: phones.map((p) => `${p.device_name} ${p.device_platform}`),
  };
}

live('0.4.0 phone steps against a live API', () => {
  const proxy = new ChaosProxy(SERVER ?? 'http://127.0.0.1:1', PROXY_PORT);

  beforeAll(async () => {
    Object.defineProperty(globalThis, 'fetch', {
      value: nodeFetch,
      writable: true,
      configurable: true,
    });
    const admin = await signIn('admin@acme.example', 'node', SERVER!, undefined, 'admin', 'm4');
    fx.acme = (await get<{ data: Asset[] }>(admin.api, '/v1/assets?limit=200')).data;
    // checked out to a person, not a loan of the demo loaner pool (a loan is returned on the loan desk)
    fx.checkedOut = fx.acme.filter(
      (a) => a.current_assignment?.target_type === 'person' && !a.asset_tag.startsWith('CHR'),
    );
    await admin.auth.signOut();
    const globex = await signIn('owner@globex.example', 'node', SERVER!, undefined, 'g', 'm4');
    fx.globexTags = new Set(
      (await get<{ data: Asset[] }>(globex.api, '/v1/assets?limit=200')).data.map(
        (a) => a.asset_tag,
      ),
    );
    await globex.auth.signOut();
    if (fx.checkedOut.length < 2) throw new Error('no checked-out Acme assets to check in');
    await proxy.start();
  }, 300_000);
  afterAll(async () => {
    await proxy.stop();
    await closeApp();
  });

  it.each(FETCH_VARIANTS)(
    'Switch organisation, steps 14-24 (%s fetch)',
    async (variant) => {
      Object.defineProperty(globalThis, 'fetch', {
        value: fetchFor(variant, nodeFetch),
        writable: true,
        configurable: true,
      });
      secureStore.clear();
      proxy.mode = 'pass';
      const seen: Record<string, unknown> = {
        variant,
        oldPhonesSignedOut: await forgetOldPhones(),
      };
      const vi = variant === 'node' ? 0 : 1;
      try {
        // ---- 14. Sign in as the technician (demo password), scan one label: Acme's Home, a scan time.
        await openApp();
        await connectAndSignIn(proxy.url, TECH);
        const label = fx.acme[10 + vi]!;
        await tab('Scan');
        await screen.findByTestId('scan-screen', {}, { timeout: 8000 });
        await showToCamera(qr(label.label_code));
        await screen.findByTestId('asset-card', {}, { timeout: 15_000 });
        await tap('card-back');
        await tab('Me');
        await screen.findByTestId('me-screen', {}, { timeout: 8000 });
        seen.s14 = { scanned: label.asset_tag, timings: textOf('scan-timings') };
        expect(textOf('scan-timings')).not.toContain('No scans yet');

        // ---- 15. Me, the Organisation row: "Acme" with Switch.
        await until(() => expect(textOf('me-organisation')).toMatch(/Switch/), 10_000);
        seen.s15 = textOf('me-organisation');
        expect(textOf('me-organisation')).toMatch(/Acme/);

        // ---- 16. Airplane mode on; check an asset in (it waits in the queue); airplane mode off,
        // the queue not opened yet; Me, Organisation.
        // another asset than the one scanned in step 14 (the scanner ignores the same code for 2 s)
        const back = fx.checkedOut.filter((a) => a.id !== label.id)[vi]!;
        await tab('Scan');
        await screen.findByTestId('scan-screen', {}, { timeout: 8000 });
        await showToCamera(qr(back.label_code));
        await screen.findByTestId('asset-card', {}, { timeout: 15_000 });
        await tap('card-action-checkin');
        await screen.findByTestId('custody-submit', {}, { timeout: 10_000 });
        proxy.mode = 'down';
        network.emit({ isConnected: false, isInternetReachable: false });
        await tap('custody-submit');
        await screen.findByTestId('custody-queued', {}, { timeout: 30_000 });
        seen.s16queued = textOf('custody-queued');
        await tap('custody-close');
        // back on the asset card: back to the tabs
        await screen.findByTestId('asset-card', {}, { timeout: 8000 });
        await tap('card-back');
        // still in airplane mode: Me, Organisation
        await openOrganisation();
        const offline = {
          blocked: screen.queryByTestId('switch-blocked') ? textOf('switch-blocked') : null,
          openQueue: !!screen.queryByTestId('switch-open-queue'),
          choices: !!screen.queryByTestId('switch-to-globex'),
        };
        seen.s16offline = offline;
        await tap('switch-cancel');
        // airplane mode off (the phone's network comes back), the queue not opened
        proxy.mode = 'pass';
        network.emit({ isConnected: true, isInternetReachable: true });
        await sleep(3000);
        await openOrganisation();
        seen.s16 = {
          offline,
          afterAirplaneOff: {
            blocked: screen.queryByTestId('switch-blocked') ? textOf('switch-blocked') : null,
            openQueue: !!screen.queryByTestId('switch-open-queue'),
            choices: !!screen.queryByTestId('switch-to-globex'),
          },
        };
        expect(offline.blocked).toMatch(/1 action is waiting to be sent/);
        expect(offline.openQueue).toBe(true);
        expect(offline.choices).toBe(false);

        // ---- 17. Open the queue, Retry now until it is empty; Me, Organisation: Globex to pick.
        if (screen.queryByTestId('switch-open-queue')) {
          await tap('switch-open-queue');
          await screen.findByTestId('queue-screen', {}, { timeout: 8000 });
          for (let i = 0; i < 10 && !screen.queryByTestId('queue-empty'); i++) {
            if (screen.queryByTestId('queue-retry')) await tap('queue-retry');
            await sleep(1500);
          }
          await screen.findByTestId('queue-empty', {}, { timeout: 15_000 });
          await tap('queue-back');
          seen.s17queue = 'emptied with Retry now';
        } else {
          seen.s17queue = 'already empty: the app sent it by itself when the connection came back';
        }
        await openOrganisation();
        await until(() => expect(screen.getByTestId('switch-to-globex')).toBeTruthy(), 10_000);
        seen.s17 = textOf('switch-to-globex');
        expect(textOf('switch-to-globex')).toMatch(/Globex/);
        expect(textOf('switch-to-globex')).toMatch(/Asks for your authenticator code/);
        // the check-in really reached the server once
        const tech = await signIn(TECH, 'node', SERVER!, undefined, `chk${vi}`, 'm4');
        const after = await get<Asset>(tech.api, `/v1/assets/${back.id}`);
        seen.s17checkedIn = after.current_assignment === null;
        await tech.auth.signOut();
        expect(after.current_assignment).toBeNull();

        // ---- 18. Tap Globex: what is cleared, Verify for Globex with, the code field, Switch to Globex.
        await tap('switch-to-globex');
        await screen.findByTestId('switch-code', {}, { timeout: 5000 });
        seen.s18 = {
          note: screen.getByText(/What it shows and keeps of Acme/).props.children,
          segmented: !!screen.queryByText('Verify for Globex with'),
          methods: [
            screen.queryAllByText(/Authenticator code/).length > 0,
            screen.queryAllByText(/Recovery code/).length > 0,
          ],
          confirm: textOf('switch-confirm'),
        };
        expect(screen.getByText('Verify for Globex with')).toBeTruthy();
        expect(textOf('switch-confirm')).toMatch(/Switch to Globex$/); // after the button's icon glyph

        // ---- 19. 000000: refused, still Acme.
        await type('switch-code', '000000');
        await tap('switch-confirm');
        await screen.findByText(
          /That code is not right, or it was already used/,
          {},
          { timeout: 10_000 },
        );
        seen.s19 = 'That code is not right, or it was already used. Enter the current code.';
        expect(textOf('me-organisation')).toMatch(/Acme/);

        // ---- 20. The current Globex code: Switching organisation, then Globex's Home; Me says Globex, no scans.
        await tap('switch-cancel');
        const switching = await switchTo('globex', await globexCode());
        await tab('Me');
        await screen.findByTestId('me-screen', {}, { timeout: 8000 });
        await until(() => expect(textOf('me-organisation')).toMatch(/Globex/), 10_000);
        seen.s20 = { switching, org: textOf('me-organisation'), timings: textOf('scan-timings') };
        expect(textOf('scan-timings')).toContain('No scans yet');

        // ---- 21. Assets: Globex's only; an Acme label: "No asset with that label".
        await tab('Assets');
        await screen.findByTestId('assets-screen', {}, { timeout: 8000 });
        await until(
          () => expect(screen.getAllByTestId(/^asset-row-/).length).toBeGreaterThan(0),
          15_000,
        );
        const tags = screen
          .getAllByTestId(/^asset-row-/)
          .map((r) => String(r.props.testID).slice(10));
        const foreign = tags.filter((t) => !fx.globexTags.has(t));
        await tab('Scan');
        await screen.findByTestId('scan-screen', {}, { timeout: 8000 });
        await showToCamera(qr(fx.acme[20 + vi]!.label_code));
        await screen.findByText('No asset with that label', {}, { timeout: 10_000 });
        seen.s21 = { rows: tags.length, notGlobex: foreign, acmeLabel: 'No asset with that label' };
        expect(foreign).toEqual([]);
        await tap('try-again');

        // ---- 22. Me, Organisation, Acme, Switch to Acme: Acme's Home, no code asked.
        await openOrganisation();
        await tap('switch-to-acme');
        const codeAsked = !!screen.queryByTestId('switch-code');
        await tap('switch-confirm');
        await screen.findByTestId('home-screen', {}, { timeout: 20_000 });
        await tab('Me');
        await until(() => expect(textOf('me-organisation')).toMatch(/Acme/), 10_000);
        seen.s22 = { codeAsked, org: textOf('me-organisation') };
        expect(codeAsked).toBe(false);

        // ---- 23. The web, the technician in Acme: Security, Signed-in devices: the phone once.
        seen.s23 = await phonesOnWeb(`sw23-${variant}`, { variant });

        // ---- 24. Close Expo Go completely and open it again: still signed in to Acme.
        await closeApp();
        await openApp();
        await screen.findByTestId('home-screen', {}, { timeout: 15_000 });
        await tab('Me');
        await until(() => expect(textOf('me-organisation')).toMatch(/Acme/), 10_000);
        seen.s24 = textOf('me-organisation');

        // leave this phone signed out, so the next variant's step 23 sees only its own phone
        await tap('sign-out');
        await screen.findByTestId('sign-in-screen', {}, { timeout: 8000 });
      } catch (err) {
        (err as Error).message = `[${variant} fetch] ${(err as Error).message}`;
        note(`m4-switch-${variant}`, { ...seen, failed: (err as Error).message });
        throw err;
      } finally {
        proxy.mode = 'pass';
      }
      note(`m4-switch-${variant}`, seen);
    },
    900_000,
  );

  it('Database roles and retention, steps 8-11 (node fetch)', async () => {
    Object.defineProperty(globalThis, 'fetch', {
      value: fetchFor('node', nodeFetch),
      writable: true,
      configurable: true,
    });
    await closeApp();
    secureStore.clear();
    proxy.mode = 'pass';
    const seen: Record<string, unknown> = { oldPhonesSignedOut: await forgetOldPhones() };
    try {
      // ---- 8. Sign in as the technician: Home.
      await openApp();
      await connectAndSignIn(proxy.url, TECH);
      seen.s8 = 'Home';
      // ---- 9. Switch to Globex, then back.
      const there = await switchTo('globex', await globexCode());
      await tab('Me');
      await until(() => expect(textOf('me-organisation')).toMatch(/Globex/), 10_000);
      const toGlobex = textOf('me-organisation');
      await switchTo('acme');
      await tab('Me');
      await until(() => expect(textOf('me-organisation')).toMatch(/Acme/), 10_000);
      seen.s9 = { there, toGlobex, back: textOf('me-organisation') };
      // ---- 10. The web, the technician: the phone under the sessions.
      seen.s10 = await phonesOnWeb('db10');
      // ---- 11. Sign out the phone from that list, then touch anything on the phone.
      const answer = (await handoff('db11', { email: TECH, device: 'Test Phone' })) as {
        revoked?: string;
      } | null;
      if (!answer) {
        const web = await webSignIn(SERVER!, TECH);
        const phone = (await web.sessions()).find((s) => s.device_name === 'Test Phone');
        seen.s11revoke = phone ? await web.revoke(phone.id) : 'no phone session';
        await web.signOut();
      } else seen.s11revoke = answer;
      // touch anything: the Home tab, then the Assets tab (each reads from the server)
      seen.s11onScreen = screen.queryByTestId('sign-in-screen')
        ? 'already the sign-in screen'
        : 'still the app';
      for (const t of ['Home', 'Assets'] as const) {
        if (screen.queryByTestId('sign-in-screen')) break;
        if (screen.queryByLabelText(t)) await tab(t);
        await sleep(1500);
      }
      await screen.findByTestId('sign-in-screen', {}, { timeout: 20_000 });
      seen.s11 = 'the sign-in screen';
    } catch (err) {
      note('m4-db', { ...seen, failed: (err as Error).message });
      throw err;
    }
    note('m4-db', seen);
  }, 600_000);

  // keep the fireEvent import used by the helpers' typing in this file
  void fireEvent;
});
