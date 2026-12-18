/**
 * Switch organisation (M4-TOPS-02, ED-59) with the app's own AuthClient against a live API:
 * `MOBILE_IT_SERVER=http://<host>:<api port> MAILPIT_API_URL=http://<host>:<mailpit ui port> pnpm --filter
 * @assettracker/mobile test:live` on a stack with the demo seed. Skipped without MOBILE_IT_SERVER or
 * MAILPIT_API_URL (the person with logins in two organisations is made through two invitations).
 *
 * The fixture is one new address per run, invited by the Acme owner and by the Globex owner and accepted
 * with a DIFFERENT password in each (the demo users are left alone). Every case runs with Node's fetch
 * and with a fetch whose responses are not instances of the global `Response`, as Expo's fetch answers.
 */
import { createTypedClient } from '@assettracker/api-client';
import { AuthClient, AuthError, SessionChangedError } from '../lib/auth-client';
import { createPkcePair } from '../lib/pkce';
import { checkServer } from '../lib/server';
import { TokenStore } from '../lib/storage';
import {
  FETCH_VARIANTS,
  type FetchVariant,
  fetchFor,
  memoryStore,
  OWNER_TOTP,
  PASSWORD,
  totp,
} from './live-helpers';

const SERVER = process.env.MOBILE_IT_SERVER;
const MAILPIT = process.env.MAILPIT_API_URL;
const live = SERVER && MAILPIT ? describe : describe.skip;

jest.setTimeout(240_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = `${Date.now().toString(36)}`;
const EMAIL = `switch-${run}@example.org`;
const PASSWORDS = { acme: `Acme-${run}-Passw0rd!`, globex: `Globex-${run}-Passw0rd!` };

/** A phone (the app's AuthClient) signed in as `email`; owners take a fresh TOTP step. */
async function phone(
  email: string,
  password: string,
  opts: { variant?: FetchVariant; tenant?: string; totpSecret?: string; device?: string } = {},
) {
  const fetchFn = fetchFor(opts.variant ?? 'node');
  const check = await checkServer(SERVER!, {
    allowHttp: true,
    appVersion: '0.4.0',
    fetch: fetchFn,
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
      id: opts.device ?? `it-switch-${email.replace(/[^A-Za-z0-9.-]/g, '.')}-${run}`,
      name: 'Switch phone',
      platform: 'android',
    },
    createPkce: createPkcePair,
    fetch: fetchFn,
  });
  const reasons: string[] = [];
  auth.onSignedOut((r) => reasons.push(r));
  for (let attempt = 0; attempt < 10 && !(await auth.isSignedIn()); attempt++) {
    const first = await auth.signIn(email, password, opts.tenant);
    if (first.status === 'signed-in') break;
    if (first.status !== 'mfa') throw new Error(`unexpected sign-in step ${first.status}`);
    try {
      await auth.verifySecondFactor(
        first.challengeId,
        'totp',
        totp(opts.totpSecret ?? OWNER_TOTP, 1),
      );
    } catch (err) {
      if (!(err instanceof AuthError) || err.code !== 'mfa-invalid-code') throw err;
      await sleep(31_000 - (Date.now() % 30_000) + Math.floor(Math.random() * 3000));
    }
  }
  if (!(await auth.isSignedIn())) throw new Error(`${email} could not sign in`);
  const api = createTypedClient({ baseUrl: check.url, fetch: auth.authorizedFetch });
  return { auth, api, tokens, reasons, url: check.url };
}

type Loose = (path: string, init: { body: unknown }) => Promise<{ response: Response }>;

/** The owner of `slug` invites EMAIL; the invitation is read from Mailpit and accepted with `password`. */
async function invite(slug: 'acme' | 'globex', password: string) {
  const owner = await phone(`owner@${slug}.example`, PASSWORD, {
    device: `it-switch-owner-${slug}-${run}`,
  });
  const roles = (await owner.api.GET('/v1/roles', {})).data!.data;
  const technician = roles.find((r) => r.key === 'technician')!;
  const before = new Set(await mailIds());
  const created = await (owner.api.POST as unknown as Loose)('/v1/users', {
    body: {
      email: EMAIL,
      display_name: `Switch ${slug}`,
      role_assignments: [{ role_id: technician.id }],
    },
  });
  if (created.response.status !== 201)
    throw new Error(`invite in ${slug}: ${created.response.status}`);
  await owner.auth.signOut();
  let token: string | null = null;
  for (let i = 0; i < 60 && !token; i++) {
    const fresh = (await mailIds()).filter((id) => !before.has(id));
    if (fresh.length > 0) {
      const text = (
        (await (await fetch(`${MAILPIT}/api/v1/message/${fresh[0]}`)).json()) as { Text: string }
      ).Text;
      token = decodeURIComponent(/token=([^\s&>"')\]]+)/.exec(text)![1]!);
    } else await sleep(500);
  }
  if (!token) throw new Error(`no invitation mail to ${EMAIL} from ${slug}`);
  const accepted = await fetch(`${SERVER}/v1/auth/invitations/accept`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, password, display_name: `Switch ${slug}`, accept_terms: true }),
  });
  if (accepted.status !== 200) throw new Error(`invitation accept in ${slug}: ${accepted.status}`);
  const cookie = accepted.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  return { csrf: ((await accepted.json()) as { csrf_token: string }).csrf_token, cookie };
}

async function mailIds(): Promise<string[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${EMAIL}`)}`);
  return (((await res.json()) as { messages?: Array<{ ID: string }> }).messages ?? []).map(
    (m) => m.ID,
  );
}

let globexSecret = '';

live('switch organisation against a live API', () => {
  beforeAll(async () => {
    await invite('acme', PASSWORDS.acme);
    const globex = await invite('globex', PASSWORDS.globex);
    // The Globex login turns two-step verification on (in its browser session from the acceptance).
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json',
      cookie: globex.cookie,
      'x-csrf-token': globex.csrf,
    };
    const enrol = await fetch(`${SERVER}/v1/auth/mfa/enrol`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    globexSecret = ((await enrol.json()) as { secret: string }).secret;
    const confirm = await fetch(`${SERVER}/v1/auth/mfa/enrol/confirm`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: totp(globexSecret) }),
    });
    if (confirm.status !== 200) throw new Error(`MFA enrolment: ${confirm.status}`);
  });

  describe.each(FETCH_VARIANTS)('%s fetch', (variant) => {
    it("lists only the person's organisations, asks for the Globex sign-in's code, switches and back", async () => {
      const p = await phone(EMAIL, PASSWORDS.acme, {
        variant,
        device: `it-switch-${variant}-${run}`,
      });
      const me = (await p.api.GET('/v1/auth/me', {})).data!;
      expect(me.tenant.slug).toBe('acme');
      const list = (await p.api.GET('/v1/auth/organisations', {})).data!.data;
      expect(list.map((o) => [o.slug, o.current, o.mfa_required])).toEqual([
        ['acme', true, false],
        ['globex', false, true],
      ]);

      const before = (await p.tokens.load())!;
      const bound = p.auth.fetchFor(before.sessionId);
      expect(await p.auth.switchOrganisation('globex')).toEqual({ status: 'mfa' });
      await expect(
        p.auth.switchOrganisation('globex', { method: 'totp', code: '000000' }),
      ).rejects.toMatchObject({ status: 422, code: 'mfa-invalid-code' });
      expect((await p.tokens.load())!.sessionId).toBe(before.sessionId);

      // the code of the Globex sign-in (never Acme's password: no password is asked)
      let switched = false;
      for (let attempt = 0; attempt < 4 && !switched; attempt++) {
        try {
          const done = await p.auth.switchOrganisation('globex', {
            method: 'totp',
            code: totp(globexSecret, 1),
          });
          expect(done).toEqual({
            status: 'switched',
            organisation: { slug: 'globex', name: 'Globex' },
          });
          switched = true;
        } catch (err) {
          if (!(err instanceof AuthError) || err.code !== 'mfa-invalid-code') throw err;
          await sleep(31_000 - (Date.now() % 30_000));
        }
      }
      expect(switched).toBe(true);
      const after = (await p.tokens.load())!;
      expect(after.sessionId).not.toBe(before.sessionId);
      const inGlobex = (await p.api.GET('/v1/auth/me', {})).data!;
      expect(inGlobex.tenant.slug).toBe('globex');
      expect(inGlobex.user.email).toBe(EMAIL);
      expect(inGlobex.auth.mfa_verified).toBe(true);

      // the old sign-in is over: its token is refused, and the queue's bound fetch sends nothing
      const old = await fetch(`${p.url}/v1/auth/me`, {
        headers: { authorization: `Bearer ${before.access}`, accept: 'application/json' },
      });
      expect(old.status).toBe(401);
      expect(((await old.json()) as { code: string }).code).toBe('device-signed-out');
      await expect(bound(`${p.url}/v1/auth/me`)).rejects.toBeInstanceOf(SessionChangedError);
      const listed = (await p.api.GET('/v1/auth/organisations', {})).data!.data;
      expect(listed.find((o) => o.current)!.slug).toBe('globex');

      // back to Acme: no code there
      expect((await p.auth.switchOrganisation('acme')).status).toBe('switched');
      expect((await p.api.GET('/v1/auth/me', {})).data!.tenant.slug).toBe('acme');
      // an organisation without a sign-in of this email
      await expect(p.auth.switchOrganisation('nowhere-org')).rejects.toMatchObject({
        status: 404,
        code: 'not-found',
      });
      expect(p.reasons).toEqual([]);
      await p.auth.signOut();
    });
  });
});
