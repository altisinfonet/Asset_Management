import { FakeServer } from '../test/fake-server';
import {
  AuthClient,
  AuthError,
  NetworkError,
  SessionChangedError,
  signInMessage,
} from './auth-client';
import { createPkcePair } from './pkce';
import { type KeyValueStore, TokenStore } from './storage';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
}

function setup(now = () => 1_000_000) {
  const server = new FakeServer();
  const store = memoryStore();
  const tokens = new TokenStore(store);
  const client = new AuthClient({
    server: {
      url: server.base,
      clientId: 'assettracker-mobile',
      redirectUri: 'assettracker://auth/callback',
    },
    tokens,
    device: { id: 'app-device-1', name: 'Test Phone', platform: 'android' },
    createPkce: createPkcePair,
    fetch: server.fetch,
    now,
  });
  const reasons: string[] = [];
  client.onSignedOut((r) => reasons.push(r));
  return { server, store, tokens, client, reasons };
}

describe('AuthClient sign-in', () => {
  it('signs in with PKCE and keeps the tokens only in the token store', async () => {
    const { server, client, tokens, store } = setup();
    expect(await client.signIn('tech@example.org', 'correct horse')).toEqual({
      status: 'signed-in',
    });
    const authorize = server.calls.find((c) => c.path === '/v1/auth/mobile/authorize')!;
    expect(authorize.body).toMatchObject({
      client_id: 'assettracker-mobile',
      redirect_uri: 'assettracker://auth/callback',
      code_challenge_method: 'S256',
      device: { id: 'app-device-1', name: 'Test Phone', platform: 'android' },
    });
    expect(authorize.body!.code_verifier).toBeUndefined();
    const token = server.calls.find((c) => c.path === '/v1/auth/mobile/token')!;
    expect(token.body).toMatchObject({
      grant_type: 'authorization_code',
      device_id: 'app-device-1',
    });
    expect(String(token.body!.code_verifier)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await tokens.load()).toMatchObject({ access: 'atm_2', refresh: 'atr_2' });
    expect([...store.data.keys()]).toEqual(['at.tokens.v1']);
  });

  it('wrong password: a readable message, nothing stored', async () => {
    const { client, tokens } = setup();
    const err = await client.signIn('tech@example.org', 'nope').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect(signInMessage(err)).toBe('The email or password is incorrect.');
    expect(await tokens.load()).toBeNull();
  });

  it('organisation choice, then the TOTP step', async () => {
    const { server, client } = setup();
    server.organisations = [
      { slug: 'acme', name: 'Acme' },
      { slug: 'globex', name: 'Globex' },
    ];
    server.mfa = true;
    const first = await client.signIn('tech@example.org', 'correct horse');
    expect(first).toEqual({ status: 'choose-organisation', organisations: server.organisations });
    const second = await client.signIn('tech@example.org', 'correct horse', 'globex');
    expect(second).toEqual({ status: 'mfa', challengeId: 'ch1' });
    const wrong = await client.verifySecondFactor('ch1', 'totp', '000000').catch((e: unknown) => e);
    expect((wrong as AuthError).code).toBe('mfa-invalid-code');
    expect(await client.verifySecondFactor('ch1', 'totp', '123 456')).toEqual({
      status: 'signed-in',
    });
  });

  it('a recovery code completes the second step too', async () => {
    const { server, client } = setup();
    server.mfa = true;
    await client.signIn('tech@example.org', 'correct horse');
    expect(await client.verifySecondFactor('ch1', 'recovery_code', 'recovery-1')).toEqual({
      status: 'signed-in',
    });
  });
});

describe('AuthClient tokens', () => {
  it('refreshes once and retries after access-token-expired', async () => {
    const { server, client, tokens } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    server.expireAccess();
    const res = await client.authorizedFetch(`${server.base}/v1/auth/me`);
    expect(res.status).toBe(200);
    expect(server.calls.filter((c) => c.body?.grant_type === 'refresh_token')).toHaveLength(1);
    expect((await tokens.load())!.refresh).toBe('atr_3');
  });

  it('refreshes before the token runs out, and parallel callers share one refresh', async () => {
    let now = 1_000_000;
    const { server, client } = setup(() => now);
    await client.signIn('tech@example.org', 'correct horse');
    now += 899_000; // 1 s left: inside the 30 s margin
    const [a, b, c] = await Promise.all([
      client.accessToken(),
      client.accessToken(),
      client.accessToken(),
    ]);
    expect(new Set([a, b, c])).toEqual(new Set(['atm_3']));
    expect(server.calls.filter((x) => x.body?.grant_type === 'refresh_token')).toHaveLength(1);
  });

  it('a revoked device: the tokens are wiped and the app is told why', async () => {
    const { server, client, tokens, reasons } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    server.revoked = true;
    const res = await client.authorizedFetch(`${server.base}/v1/assets`);
    expect(res.status).toBe(401);
    expect(await tokens.load()).toBeNull();
    expect(reasons).toEqual(['revoked']);
  });

  it('a replayed refresh token signs the phone out with the reason "reused"', async () => {
    const { server, client, tokens, reasons } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    const stale = (await tokens.load())!;
    await client.refresh();
    await tokens.save(stale); // as if an old copy came back
    const err = await client.refresh().catch((e: unknown) => e);
    expect((err as AuthError).code).toBe('refresh-token-reused');
    expect(server.revoked).toBe(true);
    expect(await tokens.load()).toBeNull();
    expect(reasons).toEqual(['reused']);
  });

  it('sign-out revokes on the server and wipes the tokens', async () => {
    const { server, client, tokens, reasons } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    await client.signOut();
    const revoke = server.calls.find((c) => c.path === '/v1/auth/mobile/revoke')!;
    expect(revoke.body).toEqual({ token: 'atr_2', client_id: 'assettracker-mobile' });
    expect(await tokens.load()).toBeNull();
    expect(reasons).toEqual(['user']);
  });

  it('sign-out offline still wipes everything', async () => {
    const { client, tokens, server } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    const offline = new AuthClient({
      server: {
        url: server.base,
        clientId: 'assettracker-mobile',
        redirectUri: 'assettracker://auth/callback',
      },
      tokens,
      device: { id: 'app-device-1', platform: 'ios' },
      createPkce: createPkcePair,
      fetch: (async () => {
        throw new TypeError('Network request failed');
      }) as typeof fetch,
    });
    await offline.signOut();
    expect(await tokens.load()).toBeNull();
  });
});

/** M4-TOPS-02 (ED-59): Switch organisation. */
describe('AuthClient switch organisation', () => {
  const GLOBEX = { slug: 'globex', name: 'Globex', mfa: false };
  const INITECH = { slug: 'initech', name: 'Initech', mfa: true };

  it("replaces the tokens with the other organisation's; the old ones are over", async () => {
    const { server, client, tokens, reasons } = setup();
    server.switchTargets = [GLOBEX];
    await client.signIn('tech@example.org', 'correct horse');
    const before = (await tokens.load())!;
    const result = await client.switchOrganisation('globex');
    expect(result).toEqual({
      status: 'switched',
      organisation: { slug: 'globex', name: 'Globex' },
    });
    const after = (await tokens.load())!;
    expect(after.sessionId).not.toBe(before.sessionId);
    expect(after.access).not.toBe(before.access);
    const call = server.calls.find((c) => c.path === '/v1/auth/mobile/switch')!;
    expect(call.auth).toBe(`Bearer ${before.access}`);
    expect(call.body).toEqual({ tenant_slug: 'globex' });
    expect((await client.authorizedFetch(`${server.base}/v1/assets`)).status).toBe(200);
    expect(reasons).toEqual([]);
  });

  it("asks for the other sign-in's code; a wrong code changes nothing", async () => {
    const { server, client, tokens } = setup();
    server.switchTargets = [INITECH];
    await client.signIn('tech@example.org', 'correct horse');
    const before = (await tokens.load())!;
    expect(await client.switchOrganisation('initech')).toEqual({ status: 'mfa' });
    await expect(
      client.switchOrganisation('initech', { method: 'totp', code: '000000' }),
    ).rejects.toMatchObject({ status: 422, code: 'mfa-invalid-code' });
    expect((await tokens.load())!.sessionId).toBe(before.sessionId);
    const done = await client.switchOrganisation('initech', { method: 'totp', code: '123 456' });
    expect(done.status).toBe('switched');
    expect(server.calls.filter((c) => c.path === '/v1/auth/mobile/switch').at(-1)!.body).toEqual({
      tenant_slug: 'initech',
      method: 'totp',
      code: '123456',
    });
  });

  it('an organisation without a sign-in: refused, the phone stays where it was', async () => {
    const { client, tokens, reasons } = setup();
    await client.signIn('tech@example.org', 'correct horse');
    const before = (await tokens.load())!;
    await expect(client.switchOrganisation('umbrella')).rejects.toMatchObject({
      status: 404,
      code: 'not-found',
    });
    expect(await tokens.load()).toEqual(before);
    expect(reasons).toEqual([]);
  });

  it('a fetch bound to the previous sign-in sends nothing after the switch (the retry queue)', async () => {
    const { server, client, tokens } = setup();
    server.switchTargets = [GLOBEX];
    await client.signIn('tech@example.org', 'correct horse');
    const bound = client.fetchFor((await tokens.load())!.sessionId);
    const ok = await bound(`${server.base}/v1/custody/check-out`, { method: 'POST' });
    expect(ok.status).toBe(200);
    await client.switchOrganisation('globex');
    const sent = server.calls.length;
    await expect(
      bound(`${server.base}/v1/custody/check-out`, { method: 'POST' }),
    ).rejects.toBeInstanceOf(SessionChangedError);
    // to the retry queue it is "no answer": the action stays queued, never sent elsewhere
    await expect(bound(`${server.base}/v1/custody/check-out`)).rejects.toBeInstanceOf(NetworkError);
    expect(server.calls.length).toBe(sent);
  });

  it('a request still on its way with the old token does not sign out the new sign-in', async () => {
    const { server, client, tokens, reasons } = setup();
    server.switchTargets = [GLOBEX];
    await client.signIn('tech@example.org', 'correct horse');
    const held = server.holdNext('/v1/assets');
    const late = client.authorizedFetch(`${server.base}/v1/assets`);
    await held.reached;
    await client.switchOrganisation('globex');
    const after = (await tokens.load())!;
    held.release();
    expect((await late).status).toBe(401);
    expect(await tokens.load()).toEqual(after);
    expect(reasons).toEqual([]);
  });

  it("a refresh on its way when the phone switches never stores the old sign-in's tokens", async () => {
    let now = 1_000_000;
    const { server, client, tokens, reasons } = setup(() => now);
    server.switchTargets = [GLOBEX];
    await client.signIn('tech@example.org', 'correct horse');
    now += 899_000;
    const held = server.holdNext('/v1/auth/mobile/token');
    const refreshing = client.refresh();
    await held.reached;
    // the switch waits for the refresh in flight, then switches with the fresh token
    const switching = client.switchOrganisation('globex');
    held.release();
    await refreshing;
    expect((await switching).status).toBe('switched');
    expect((await tokens.load())!.sessionId).toBe('00000000-0000-7000-8000-000000000002');
    expect(reasons).toEqual([]);
  });
});
