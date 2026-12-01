/**
 * The app's own JavaScript (server check, PKCE, AuthClient, the generated API client) against a real
 * running API: `MOBILE_IT_SERVER=http://localhost:35000 pnpm --filter @assettracker/mobile test:live`
 * (jest.integration.config.js: plain Node with its real fetch) with the demo data seeded
 * (SEED_DEMO_DATA). Skipped without MOBILE_IT_SERVER; the unit run (`test`) never includes it. It proves the sign-in, the TOTP step, the bearer token on a real route, the refresh, the
 * replay protection and the sign-out end to end without a phone.
 */
import { createTypedClient } from '@assettracker/api-client';
import { createHmac } from 'node:crypto';
import { AuthClient, AuthError } from '../lib/auth-client';
import { createPkcePair } from '../lib/pkce';
import { checkServer } from '../lib/server';
import { type KeyValueStore, TokenStore } from '../lib/storage';

const SERVER = process.env.MOBILE_IT_SERVER;
const PASSWORD = process.env.MOBILE_IT_PASSWORD ?? 'Demo-Passw0rd-2026';
const OWNER_TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
    remove: async (k) => {
      data.delete(k);
    },
  };
}

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) for the demo owner's published test secret. */
function totp(base32: string, offsetSteps = 0): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of base32) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offsetSteps));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

const live = SERVER ? describe : describe.skip;

live(`the app against a live API (${SERVER ?? 'skipped'})`, () => {
  async function client(deviceId: string) {
    const check = await checkServer(SERVER!, { allowHttp: true, appVersion: '0.3.1', fetch });
    if (!check.ok) throw new Error(`server check failed: ${check.reason}`);
    const tokens = new TokenStore(memoryStore());
    const auth = new AuthClient({
      server: {
        url: check.url,
        clientId: check.capabilities.mobile.client_id,
        redirectUri: check.capabilities.mobile.redirect_uris[0]!,
      },
      tokens,
      device: { id: deviceId, name: 'Integration phone', platform: 'android' },
      createPkce: createPkcePair,
      fetch,
    });
    return { auth, tokens, url: check.url };
  }

  it('a technician signs in, reads assets with the bearer token, refreshes and signs out', async () => {
    const { auth, tokens, url } = await client(`it-tech-${Date.now()}`);
    expect(await auth.signIn('technician@acme.example', PASSWORD)).toEqual({ status: 'signed-in' });
    const api = createTypedClient({ baseUrl: url, fetch: auth.authorizedFetch });
    const me = await api.GET('/v1/auth/me');
    expect(me.data?.auth.method).toBe('mobile');
    expect(me.data?.tenant.name).toBeTruthy();
    const assets = await api.GET('/v1/assets', { params: { query: { limit: 5 } } });
    expect(Array.isArray(assets.data?.data)).toBe(true);

    const before = await tokens.load();
    await auth.refresh();
    const after = await tokens.load();
    expect(after!.refresh).not.toBe(before!.refresh);
    expect((await api.GET('/v1/auth/me')).data?.user.email).toBe('technician@acme.example');

    await auth.signOut();
    expect(await tokens.load()).toBeNull();
  });

  it('the owner needs the 6-digit code; a replayed refresh token ends the sign-in', async () => {
    const { auth, tokens } = await client(`it-owner-${Date.now()}`);
    const first = await auth.signIn('owner@acme.example', PASSWORD);
    expect(first.status).toBe('mfa');
    // A code of the next step: the current one may already have been used by an earlier run.
    const done = await auth.verifySecondFactor(
      (first as { challengeId: string }).challengeId,
      'totp',
      totp(OWNER_TOTP, 1),
    );
    expect(done).toEqual({ status: 'signed-in' });
    const stale = await tokens.load();
    await auth.refresh();
    await tokens.save(stale!);
    const err = await auth.refresh().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe('refresh-token-reused');
    expect(await tokens.load()).toBeNull();
  });
});
