import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeOidc } from '../../../test/support/fake-oidc.js';
import {
  authorizationUrl,
  exchangeCode,
  IdTokenError,
  JwksCache,
  MICROSOFT_CONSUMER_TENANT,
  pkceChallenge,
  type ProviderSettings,
  ProviderUnavailable,
  verifyIdToken,
} from './oidc.js';

/** ED-98: the ID token checks, without a server: the fake's keys are served through a stub `fetch`. */
const fake = new FakeOidc();
const jwksFetch = (counter?: { n: number }) =>
  (async () => {
    if (counter) counter.n++;
    return new Response(JSON.stringify(fake.publishedKeys()), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;

const google: ProviderSettings = {
  provider: 'google',
  clientId: fake.clients.get('google')!.id,
  clientSecret: 'unused',
};
const microsoft = (tenant = 'common'): ProviderSettings => ({
  provider: 'microsoft',
  clientId: fake.clients.get('microsoft')!.id,
  clientSecret: 'unused',
  microsoftTenant: tenant,
});
const NONCE = 'nonce-value-of-the-flow-0123456789';

async function check(
  s: ProviderSettings,
  claims: Record<string, unknown>,
  tamper?: Parameters<FakeOidc['issue']>[2],
) {
  const token = fake.issue(s.provider, { nonce: NONCE, ...claims }, tamper);
  return verifyIdToken(token, s, new JwksCache('http://jwks.test', jwksFetch()), {
    nonce: NONCE,
  });
}

async function reason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof IdTokenError) return err.reason;
    throw err;
  }
  return 'accepted';
}

describe('OIDC helpers (ED-98)', () => {
  it('computes the PKCE S256 challenge of RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('builds the authorization URL with PKCE, state, nonce and the OpenID scopes', () => {
    const url = new URL(
      authorizationUrl(microsoft(), {
        redirectUri: 'https://app.example/auth/callback/microsoft/',
        state: 's'.repeat(43),
        nonce: 'n'.repeat(43),
        codeVerifier: 'v'.repeat(43),
      }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    );
    const q = Object.fromEntries(url.searchParams);
    expect(q).toMatchObject({
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
      code_challenge: pkceChallenge('v'.repeat(43)),
      state: 's'.repeat(43),
      nonce: 'n'.repeat(43),
      redirect_uri: 'https://app.example/auth/callback/microsoft/',
      response_mode: 'query',
    });
    expect(
      new URL(
        authorizationUrl(google, {
          redirectUri: 'https://app.example/auth/callback/google/',
          state: 'x'.repeat(43),
          nonce: 'y'.repeat(43),
          codeVerifier: 'z'.repeat(43),
        }),
      ).host,
    ).toBe('accounts.google.com');
  });
});

describe('verifyIdToken: Google (ED-98)', () => {
  it('accepts a good token: sub is the identity, email trusted only when verified', async () => {
    const claims = FakeOidc.google();
    const id = await check(google, claims);
    expect(id).toEqual({
      provider: 'google',
      subject: claims.sub,
      email: claims.email,
      emailVerified: true,
      name: claims.name,
    });
    expect((await check(google, { ...claims, email_verified: false })).emailVerified).toBe(false);
    expect((await check(google, { ...claims, email_verified: 'true' })).emailVerified).toBe(true);
    expect((await check(google, { ...claims, email_verified: undefined })).emailVerified).toBe(
      false,
    );
    // Google's documented second form of the issuer
    expect((await check(google, { ...claims, iss: 'accounts.google.com' })).subject).toBe(
      claims.sub,
    );
  });

  it('refuses a wrong signature, algorithm, audience, issuer, nonce or time', async () => {
    const c = FakeOidc.google();
    const now = Math.floor(Date.now() / 1000);
    expect(await reason(check(google, c, 'foreign-key'))).toBe('signature');
    expect(await reason(check(google, c, 'alg-hs256'))).toBe('algorithm');
    expect(await reason(check(google, c, 'alg-none'))).toBe('malformed');
    expect(await reason(check(google, { ...c, aud: 'someone-else' }))).toBe('audience');
    expect(
      await reason(check(google, { ...c, aud: [google.clientId, 'other'], azp: 'other' })),
    ).toBe('azp');
    expect(await reason(check(google, { ...c, azp: 'other' }))).toBe('azp');
    expect(await reason(check(google, { ...c, iss: 'https://evil.example' }))).toBe('issuer');
    expect(await reason(check(google, { ...c, nonce: 'another-nonce' }))).toBe('nonce');
    expect(await reason(check(google, { ...c, exp: now - 600, iat: now - 4000 }))).toBe('expired');
    expect(await reason(check(google, { ...c, iat: now + 3600 }))).toBe('issued-in-future');
    expect(await reason(check(google, { ...c, nbf: now + 3600 }))).toBe('not-yet-valid');
    expect(await reason(check(google, { ...c, sub: '' }))).toBe('subject');
    // within the allowed clock difference
    expect(await reason(check(google, { ...c, exp: now - 30 }))).toBe('accepted');
  });
});

describe('verifyIdToken: Microsoft (ED-98)', () => {
  it('takes tid:oid as the identity and the email as verified only with xms_edov', async () => {
    const claims = FakeOidc.microsoft();
    const id = await check(microsoft(), claims);
    expect(id.subject).toBe(`${String(claims.tid)}:${String(claims.oid)}`);
    expect(id.emailVerified).toBe(false);
    expect((await check(microsoft(), { ...claims, xms_edov: true })).emailVerified).toBe(true);
    expect((await check(microsoft(), { ...claims, xms_edov: false })).emailVerified).toBe(false);
  });

  it('validates the issuer against the token own tenant id', async () => {
    const c = FakeOidc.microsoft();
    expect(
      await reason(
        check(microsoft(), {
          ...c,
          iss: `https://login.microsoftonline.com/${randomUUID()}/v2.0`,
        }),
      ),
    ).toBe('issuer');
    expect(
      await reason(
        check(microsoft(), { ...c, iss: 'https://login.microsoftonline.com/{tenantid}/v2.0' }),
      ),
    ).toBe('issuer');
    expect(await reason(check(microsoft(), { ...c, tid: 'not-a-guid', iss: undefined }))).toBe(
      'tenant',
    );
    expect(await reason(check(microsoft(), { ...c, oid: undefined }))).toBe('subject');
  });

  it('applies the configured tenant: organizations, consumers or one directory', async () => {
    const personal = FakeOidc.microsoft({ tid: MICROSOFT_CONSUMER_TENANT });
    const work = FakeOidc.microsoft();
    expect(await reason(check(microsoft('organizations'), personal))).toBe('tenant');
    expect(await reason(check(microsoft('organizations'), work))).toBe('accepted');
    expect(await reason(check(microsoft('consumers'), work))).toBe('tenant');
    expect(await reason(check(microsoft('consumers'), personal))).toBe('accepted');
    expect(await reason(check(microsoft(String(work.tid)), work))).toBe('accepted');
    expect(await reason(check(microsoft(randomUUID()), work))).toBe('tenant');
  });
});

describe('JwksCache (ED-98)', () => {
  it('downloads the keys once, and again for an unknown key at most once a minute', async () => {
    const counter = { n: 0 };
    let now = 1_000_000;
    const cache = new JwksCache(
      'http://jwks.test',
      jwksFetch(counter),
      3_600_000,
      60_000,
      () => now,
    );
    const kid = fake.currentKid;
    expect(await cache.key(kid)).not.toBeNull();
    expect(await cache.key(kid)).not.toBeNull();
    expect(counter.n).toBe(1);
    // an unknown kid: one fresh download, then none for a minute
    expect(await cache.key('unknown')).toBeNull();
    expect(counter.n).toBe(2);
    expect(await cache.key('unknown')).toBeNull();
    expect(counter.n).toBe(2);
    now += 61_000;
    expect(await cache.key('unknown')).toBeNull();
    expect(counter.n).toBe(3);
    // the hour is over: downloaded again
    now += 3_600_001;
    await cache.key(kid);
    expect(counter.n).toBe(4);
  });

  it('follows a key rotation (the new key is downloaded when a token names it)', async () => {
    const cache = new JwksCache('http://jwks.test', jwksFetch());
    const s = google;
    const first = fake.issue('google', { ...FakeOidc.google(), nonce: NONCE });
    await verifyIdToken(first, s, cache, { nonce: NONCE });
    fake.rotate();
    const second = fake.issue('google', { ...FakeOidc.google(), nonce: NONCE });
    expect((await verifyIdToken(second, s, cache, { nonce: NONCE })).provider).toBe('google');
  });
});

describe('exchangeCode (ED-98)', () => {
  const answer = (status: number, body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
  const input = { code: 'c', redirectUri: 'https://app.example/cb/', codeVerifier: 'v' };

  it('returns the ID token and nothing else', async () => {
    expect(
      await exchangeCode(google, input, answer(200, { id_token: 'a.b.c', access_token: 'x' })),
    ).toBe('a.b.c');
  });

  it('turns invalid_grant into a refused sign-in and a 5xx into an unavailable provider', async () => {
    await expect(
      exchangeCode(google, input, answer(400, { error: 'invalid_grant' })),
    ).rejects.toThrow(IdTokenError);
    await expect(exchangeCode(google, input, answer(503, {}))).rejects.toThrow(ProviderUnavailable);
    await expect(
      exchangeCode(google, input, (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch),
    ).rejects.toThrow(ProviderUnavailable);
  });
});
