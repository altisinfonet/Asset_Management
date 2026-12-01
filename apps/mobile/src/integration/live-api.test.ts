/**
 * The app's own JavaScript (server check, setup link, PKCE, AuthClient, the generated API client, the
 * home's role logic) against a real running API:
 * `MOBILE_IT_SERVER=http://localhost:35000 pnpm --filter @assettracker/mobile test:live`
 * (jest.integration.config.js) with the demo data seeded (SEED_DEMO_DATA). Skipped without
 * MOBILE_IT_SERVER; the unit run (`test`) never includes it. MOBILE_IT_SERVER may also be the web
 * server with its `/v1` proxy (how a phone connects to `http://<host>:3001`).
 *
 * Every case runs twice: with Node's fetch, and with a fetch whose responses are not instances of the
 * global `Response`, as Expo's fetch answers on a phone (plain Node fetch hid the founder's first
 * phone failure). The step numbers are those of docs/acceptance/m3-checklist.md.
 */
import { createTypedClient } from '@assettracker/api-client';
import { buildSetupLink, parseSetupLink } from '@assettracker/schemas';
import { AuthClient, AuthError, signInMessage, type SignOutReason } from '../lib/auth-client';
import { homeActions, roleLabel } from '../lib/home';
import { createPkcePair } from '../lib/pkce';
import { checkServer, SERVER_MESSAGES } from '../lib/server';
import { ServerStore, TokenStore } from '../lib/storage';
import {
  FETCH_VARIANTS,
  fetchFor,
  memoryStore,
  OWNER_TOTP,
  PASSWORD,
  totp,
  webSignIn,
} from './live-helpers';

const SERVER = process.env.MOBILE_IT_SERVER;
const live = SERVER ? describe : describe.skip;

// Owner sign-ins may wait for a fresh TOTP step (30 s each) when other runs used the current ones.
jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

live.each(FETCH_VARIANTS)(
  `the app against a live API (${SERVER ?? 'skipped'}), %s fetch`,
  (variant) => {
    const runId = `${variant}-${Date.now()}`;

    async function client(
      deviceId: string,
      opts: { name?: string; platform?: 'ios' | 'android'; now?: () => number } = {},
    ) {
      const calls: string[] = [];
      const base = fetchFor(variant);
      const counting = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        calls.push(new URL(url).pathname);
        return base(input, init);
      }) as typeof fetch;
      const check = await checkServer(SERVER!, {
        allowHttp: true,
        appVersion: '0.3.1',
        fetch: counting,
      });
      if (!check.ok) throw new Error(`server check failed: ${check.reason}`);
      const tokens = new TokenStore(memoryStore());
      const auth = new AuthClient({
        server: {
          url: check.url,
          clientId: check.capabilities.mobile.client_id,
          redirectUri: check.capabilities.mobile.redirect_uris[0]!,
        },
        tokens,
        device: {
          id: deviceId,
          name: opts.name ?? 'Integration phone',
          platform: opts.platform ?? 'android',
        },
        createPkce: createPkcePair,
        fetch: counting,
        ...(opts.now ? { now: opts.now } : {}),
      });
      const signedOut: SignOutReason[] = [];
      auth.onSignedOut((r) => signedOut.push(r));
      const api = createTypedClient({ baseUrl: check.url, fetch: auth.authorizedFetch });
      return { auth, tokens, api, url: check.url, calls, signedOut };
    }

    /** Owner sign-in with a fresh TOTP step (a step is accepted once; wait for the next one if used). */
    async function signInOwner(auth: AuthClient) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const first = await auth.signIn('owner@acme.example', PASSWORD);
        expect(first.status).toBe('mfa');
        const challengeId = (first as { challengeId: string }).challengeId;
        try {
          return await auth.verifySecondFactor(challengeId, 'totp', totp(OWNER_TOTP, 1));
        } catch (err) {
          if (!(err instanceof AuthError) || err.code !== 'mfa-invalid-code') throw err;
          await sleep(31_000 - (Date.now() % 30_000));
        }
      }
      throw new Error('no TOTP step was accepted');
    }

    it('steps 2/3: an address without a scheme is tried as https:// with a readable error; http://host:port is accepted', async () => {
      const host = new URL(SERVER!).hostname;
      const fetchFn = fetchFor(variant);
      const bare = await checkServer(host, {
        allowHttp: true,
        appVersion: '0.3.1',
        fetch: fetchFn,
      });
      expect(bare).toEqual({ ok: false, reason: 'unreachable', url: `https://${host}` });
      expect(SERVER_MESSAGES.unreachable).toMatch(
        /^Could not reach the server\. Check the address/,
      );

      const ok = await checkServer(SERVER!, {
        allowHttp: true,
        appVersion: '0.3.1',
        fetch: fetchFn,
      });
      expect(ok.ok).toBe(true);
      if (ok.ok) {
        expect(ok.url).toBe(SERVER!.replace(/\/$/, ''));
        expect(ok.capabilities.mobile.client_id).toBe('assettracker-mobile');
      }
      // A release build (not Expo Go) refuses plain http:// before any request.
      expect(
        await checkServer(SERVER!, { allowHttp: false, appVersion: '0.3.1', fetch: fetchFn }),
      ).toEqual({
        ok: false,
        reason: 'https-required',
      });
    });

    it('steps 5/6/7: the setup link of the web connects with the organisation; a label or other text is not a setup code', async () => {
      const text =
        process.env.MOBILE_IT_SETUP_LINK ?? buildSetupLink({ server: SERVER!, tenant: 'acme' });
      expect(text).toMatch(/^assettracker:\/\/setup\?server=.+&tenant=acme$/);
      const link = parseSetupLink(text);
      expect(link).toEqual({ server: expect.any(String), tenant: 'acme' });
      const check = await checkServer(link!.server, {
        allowHttp: true,
        appVersion: '0.3.1',
        fetch: fetchFor(variant),
      });
      expect(check.ok).toBe(true);

      for (const other of [
        `${SERVER}/s/AB12CD34`,
        'AT-00001',
        'https://example.org/',
        'random text',
        'assettracker://setup?tenant=acme',
      ]) {
        expect(parseSetupLink(other)).toBeNull();
      }
    });

    it('step 8: a wrong password says so', async () => {
      const { auth, tokens } = await client(`it-wrong-${runId}`);
      const err = await auth
        .signIn('technician@acme.example', 'Not-the-password-1')
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthError);
      expect((err as AuthError).code).toBe('invalid-credentials');
      expect(signInMessage(err)).toBe('The email or password is incorrect.');
      expect(await tokens.load()).toBeNull();
    });

    it('steps 9/14: a technician signs in; the home is built from the permissions; the web lists the phone', async () => {
      const name = `M3 check ${variant}`;
      const { auth, tokens, api } = await client(`it-tech-${runId}`, { name, platform: 'android' });
      expect(await auth.signIn('technician@acme.example', PASSWORD)).toEqual({
        status: 'signed-in',
      });
      const me = (await api.GET('/v1/auth/me')).data!;
      expect(me.auth.method).toBe('mobile');
      expect(me.user.display_name).toBeTruthy();
      expect(me.tenant.name).toMatch(/^Acme/);
      expect(roleLabel(me.permissions)).toBe('Technician');
      const keys = homeActions(me.permissions).map((a) => a.key);
      expect(keys).toEqual([
        'scan',
        'checkout',
        'checkin',
        'transfer',
        'loaners',
        'repairs',
        'stocktake',
      ]);

      // The home's "Recently changed": the exact query HomeScreen sends.
      const recent = await api.GET('/v1/assets', {
        params: { query: { limit: 5, sort: ['-updated_at'] } },
      });
      const rows = recent.data!.data;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(5);
      const times = rows.map((r) => Date.parse(String(r.updated_at)));
      expect([...times].sort((a, b) => b - a)).toEqual(times);

      // Step 14 (API side; the page itself is checked with Playwright): the technician's sessions.
      const web = await webSignIn(SERVER!, 'technician@acme.example');
      const phone = (await web.sessions()).find((s) => s.device_name === name);
      expect(phone).toMatchObject({ client: 'mobile', device_platform: 'android' });
      await web.signOut();

      await auth.signOut();
      expect(await tokens.load()).toBeNull();
    });

    it('step 15: a sign-out from the Security page ends the sign-in at the next request, with the notice', async () => {
      const name = `M3 revoke ${variant}`;
      const { auth, tokens, api, signedOut } = await client(`it-revoke-${runId}`, { name });
      await auth.signIn('technician@acme.example', PASSWORD);
      expect((await api.GET('/v1/auth/me')).data?.auth.method).toBe('mobile');

      const web = await webSignIn(SERVER!, 'technician@acme.example');
      const phone = (await web.sessions()).find((s) => s.device_name === name)!;
      expect(await web.revoke(phone.id)).toBe(204);
      await web.signOut();

      // The access token has not run out, yet the next request is refused at once.
      const err = await api.GET('/v1/auth/me').catch((e: unknown) => e);
      expect((err as { status: number }).status).toBe(401);
      expect((err as { body: { code: string } }).body.code).toBe('device-signed-out');
      expect(signedOut).toEqual(['revoked']);
      expect(await tokens.load()).toBeNull();
    });

    it('steps 16/19: the owner with the 6-digit code is an Administrator with every action; a replayed refresh token ends the sign-in', async () => {
      const { auth, tokens, api, signedOut } = await client(`it-owner-${runId}`);
      expect(await signInOwner(auth)).toEqual({ status: 'signed-in' });
      const me = (await api.GET('/v1/auth/me')).data!;
      expect(me.user.mfa_enabled).toBe(true);
      expect(roleLabel(me.permissions)).toBe('Administrator');
      expect(homeActions(me.permissions).map((a) => a.key)).toEqual([
        'scan',
        'checkout',
        'checkin',
        'transfer',
        'loaners',
        'repairs',
        'stocktake',
      ]);

      const stale = await tokens.load();
      await auth.refresh();
      await tokens.save(stale!);
      const err = await auth.refresh().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AuthError);
      expect((err as AuthError).code).toBe('refresh-token-reused');
      expect(await tokens.load()).toBeNull();
      expect(signedOut).toEqual(['reused']);
    });

    it('step 17: a wrong recovery code says so', async () => {
      const { auth, tokens } = await client(`it-recovery-${runId}`);
      const first = await auth.signIn('owner@acme.example', PASSWORD);
      expect(first.status).toBe('mfa');
      const err = await auth
        .verifySecondFactor(
          (first as { challengeId: string }).challengeId,
          'recovery_code',
          'abcd-efgh-ijkl',
        )
        .catch((e: unknown) => e);
      expect((err as AuthError).code).toBe('mfa-invalid-code');
      expect(signInMessage(err)).toMatch(/^That code is not right, or it was already used\./);
      expect(await tokens.load()).toBeNull();
    });

    it('step 18: a viewer sees only "Scan a label"', async () => {
      const { auth, api } = await client(`it-viewer-${runId}`);
      expect(await auth.signIn('viewer@acme.example', PASSWORD)).toEqual({ status: 'signed-in' });
      const me = (await api.GET('/v1/auth/me')).data!;
      expect(homeActions(me.permissions).map((a) => a.title)).toEqual(['Scan a label']);
      expect(roleLabel(me.permissions)).toBe('Viewer');
      await auth.signOut();
    });

    it('step 19: past the 15-minute access token the next request refreshes once and succeeds', async () => {
      let skew = 0;
      const { auth, tokens, api, calls } = await client(`it-expiry-${runId}`, {
        now: () => Date.now() + skew,
      });
      await auth.signIn('technician@acme.example', PASSWORD);
      const before = (await tokens.load())!;
      expect(before.accessExpiresAt - Date.now()).toBeGreaterThan(14 * 60_000);
      // 20 minutes later on the phone's clock.
      skew = 20 * 60_000;
      calls.length = 0;
      const me = await api.GET('/v1/auth/me');
      expect(me.data?.user.email).toBe('technician@acme.example');
      expect(calls).toEqual(['/v1/auth/mobile/token', '/v1/auth/me']);
      const after = (await tokens.load())!;
      expect(after.refresh).not.toBe(before.refresh);

      await auth.signOut();
    });

    // The real wait (about 15 minutes): MOBILE_IT_REAL_EXPIRY=1. One phone with a correct clock refreshes
    // before the request; one whose clock fell 10 minutes behind after the sign-in (so it believes the
    // token still valid) sends the dead token, is told `access-token-expired` by the server, refreshes
    // once and repeats the request.
    (process.env.MOBILE_IT_REAL_EXPIRY ? it : it.skip)(
      'step 19 (real time): after the access token has really expired both ways of refreshing work',
      async () => {
        let lag = 0;
        const right = await client(`it-wait-right-${runId}`);
        const slow = await client(`it-wait-slow-${runId}`, { now: () => Date.now() - lag });
        await right.auth.signIn('technician@acme.example', PASSWORD);
        await slow.auth.signIn('technician@acme.example', PASSWORD);
        lag = 10 * 60_000;
        const ttl = ((await right.tokens.load())!.accessExpiresAt - Date.now()) / 1000;
        expect(ttl).toBeGreaterThan(890);
        await sleep((ttl + 15) * 1000);
        right.calls.length = 0;
        slow.calls.length = 0;
        expect((await right.api.GET('/v1/auth/me')).data?.auth.method).toBe('mobile');
        expect((await slow.api.GET('/v1/auth/me')).data?.auth.method).toBe('mobile');
        expect(right.calls).toEqual(['/v1/auth/mobile/token', '/v1/auth/me']);
        expect(slow.calls).toEqual(['/v1/auth/me', '/v1/auth/mobile/token', '/v1/auth/me']);
        expect(right.signedOut).toEqual([]);
        expect(slow.signedOut).toEqual([]);
        await right.auth.signOut();
        await slow.auth.signOut();
      },
      20 * 60_000,
    );

    it('step 20: "Use another server" signs out on the server and wipes the phone', async () => {
      const name = `M3 forget ${variant}`;
      const store = memoryStore();
      const servers = new ServerStore(store);
      await servers.save({
        url: SERVER!,
        clientId: 'assettracker-mobile',
        redirectUri: 'assettracker://auth/callback',
      });
      const { auth, tokens } = await client(`it-forget-${runId}`, { name });
      await auth.signIn('technician@acme.example', PASSWORD);
      const web = await webSignIn(SERVER!, 'technician@acme.example');
      expect((await web.sessions()).some((s) => s.device_name === name)).toBe(true);

      // SessionProvider.forgetServer: auth.signOut() then the stored server is cleared.
      await auth.signOut();
      await servers.clear();
      expect(await tokens.load()).toBeNull();
      expect(await servers.load()).toBeNull();
      expect((await web.sessions()).some((s) => s.device_name === name)).toBe(false);
      await web.signOut();
    });
  },
);
