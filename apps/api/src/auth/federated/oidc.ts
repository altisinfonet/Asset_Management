import { createHash, createPublicKey, type KeyObject, randomBytes, verify } from 'node:crypto';

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98): the OpenID Connect pieces that need no database. The
 * authorization code flow with PKCE (RFC 7636, S256), `state` and `nonce`; the ID token checked here, on the server,
 * against the provider's published keys (JWKS), its issuer, audience, times and nonce (OpenID Connect Core 1.0
 * section 3.1.3.7). Only RS256 is accepted: both providers sign with it, and a token naming `none`, an HMAC or any
 * other algorithm is refused before a key is looked at. No package: `node:crypto` reads a JWK and verifies RSA.
 */

export const FEDERATED_PROVIDERS = ['google', 'microsoft'] as const;
export type FederatedProvider = (typeof FEDERATED_PROVIDERS)[number];

export const isFederatedProvider = (v: string): v is FederatedProvider =>
  (FEDERATED_PROVIDERS as readonly string[]).includes(v);

/** The personal Microsoft accounts' tenant (outlook.com, hotmail.com, live.com). */
export const MICROSOFT_CONSUMER_TENANT = '9188040d-6c67-4c5b-b112-36a304b66dad';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Seconds of clock difference allowed between the provider and us (`exp`, `iat`, `nbf`). */
export const CLOCK_SKEW_SECONDS = 120;

export interface ProviderEndpoints {
  authorize: string;
  token: string;
  jwks: string;
}

export interface ProviderSettings {
  provider: FederatedProvider;
  clientId: string;
  clientSecret: string;
  /** Microsoft only: `common` (work, school and personal accounts), `organizations`, `consumers` or a tenant id. */
  microsoftTenant?: string;
  /** Tests and the fake provider only: `<base>/authorize`, `<base>/token`, `<base>/jwks`. */
  endpointBase?: string;
}

/** The provider's endpoints (the published ones, or the fake provider's in tests). */
export function endpointsOf(s: ProviderSettings): ProviderEndpoints {
  if (s.endpointBase) {
    const base = s.endpointBase.replace(/\/+$/, '');
    return { authorize: `${base}/authorize`, token: `${base}/token`, jwks: `${base}/jwks` };
  }
  if (s.provider === 'google') {
    return {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      jwks: 'https://www.googleapis.com/oauth2/v3/certs',
    };
  }
  const tenant = encodeURIComponent(s.microsoftTenant ?? 'common');
  return {
    authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    jwks: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
  };
}

// ------------------------------------------------------------------------------------- PKCE, state, nonce

const b64url = (buf: Buffer) => buf.toString('base64url');

/** A random value of 32 bytes (43 characters): the PKCE verifier, the state, the nonce. */
export const randomValue = (): string => b64url(randomBytes(32));

/** RFC 7636 S256: BASE64URL(SHA-256(verifier)). */
export const pkceChallenge = (verifier: string): string =>
  b64url(createHash('sha256').update(verifier, 'ascii').digest());

/** The URL the browser is sent to. */
export function authorizationUrl(
  s: ProviderSettings,
  input: { redirectUri: string; state: string; nonce: string; codeVerifier: string },
): string {
  const url = new URL(endpointsOf(s).authorize);
  url.searchParams.set('client_id', s.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', input.state);
  url.searchParams.set('nonce', input.nonce);
  url.searchParams.set('code_challenge', pkceChallenge(input.codeVerifier));
  url.searchParams.set('code_challenge_method', 'S256');
  // the person picks the account every time (a shared computer signed in to another account)
  url.searchParams.set('prompt', 'select_account');
  if (s.provider === 'microsoft') url.searchParams.set('response_mode', 'query');
  return url.toString();
}

// ------------------------------------------------------------------------------------------ the ID token

export class IdTokenError extends Error {
  constructor(readonly reason: string) {
    super(`ID token refused: ${reason}`);
    this.name = 'IdTokenError';
  }
}

type Claims = Record<string, unknown>;

interface Jwk {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
}

function decodePart(part: string, what: string): Claims {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    return value as Claims;
  } catch {
    throw new IdTokenError(`malformed-${what}`);
  }
}

/**
 * The provider's signing keys (JWKS), kept for an hour. A token signed with a key we do not have yet (the provider
 * rotated its keys) makes one fresh download, at most once a minute per provider: a forged `kid` cannot make us
 * download the keys on every request.
 */
export class JwksCache {
  private keys = new Map<string, KeyObject>();
  private fetchedAt = Number.NEGATIVE_INFINITY;
  private lastForcedAt = Number.NEGATIVE_INFINITY;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetcher: typeof fetch = fetch,
    private readonly ttlMs = 3_600_000,
    private readonly minRefreshMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  async key(kid: string): Promise<KeyObject | null> {
    if (this.now() - this.fetchedAt > this.ttlMs) await this.refresh();
    let found = this.keys.get(kid) ?? null;
    if (!found && this.now() - this.lastForcedAt >= this.minRefreshMs) {
      this.lastForcedAt = this.now();
      await this.refresh();
      found = this.keys.get(kid) ?? null;
    }
    return found;
  }

  private async refresh(): Promise<void> {
    this.inflight ??= this.download().finally(() => {
      this.inflight = null;
    });
    await this.inflight;
  }

  private async download(): Promise<void> {
    const res = await this.fetcher(this.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ProviderUnavailable(`jwks-${res.status}`);
    const body = (await res.json()) as { keys?: Jwk[] };
    const next = new Map<string, KeyObject>();
    for (const jwk of body.keys ?? []) {
      if (jwk.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e) continue;
      if (jwk.use && jwk.use !== 'sig') continue;
      if (jwk.alg && jwk.alg !== 'RS256') continue;
      try {
        next.set(
          jwk.kid,
          createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }),
        );
      } catch {
        // a key we cannot read is skipped; a token signed with it is refused as unknown-key
      }
    }
    this.keys = next;
    this.fetchedAt = this.now();
  }
}

/** The provider could not be reached or answered an error (502 to the caller). */
export class ProviderUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`identity provider unavailable: ${reason}`);
    this.name = 'ProviderUnavailable';
  }
}

/** The verified identity of an ID token, the same shape for both providers. */
export interface FederatedIdentity {
  provider: FederatedProvider;
  /**
   * The stable identity: Google's `sub`; Microsoft's `tid:oid` (the object id inside the directory that issued it;
   * `sub` is pairwise per application and `email` / `preferred_username` can change or be set by a directory's admin).
   */
  subject: string;
  /** Lower-cased; null when the token has none. */
  email: string | null;
  /**
   * Whether the email may be trusted as proven: Google's `email_verified`; Microsoft's `xms_edov` (the email's domain
   * is verified by the directory's owner). Microsoft's `email` alone is NOT verified (Microsoft's own guidance).
   */
  emailVerified: boolean;
  name: string | null;
}

const truthy = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';

/**
 * Checks an ID token (signature from the JWKS, `iss`, `aud`/`azp`, `exp`/`iat`/`nbf`, `nonce`) and returns the
 * identity it proves, or throws {@link IdTokenError} with the reason. `nowSeconds` for tests.
 */
export async function verifyIdToken(
  token: string,
  s: ProviderSettings,
  jwks: JwksCache,
  expected: { nonce: string },
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<FederatedIdentity> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) {
    throw new IdTokenError('malformed');
  }
  const [h, p, sig] = parts as [string, string, string];
  const header = decodePart(h, 'header');
  if (header.alg !== 'RS256') throw new IdTokenError('algorithm');
  if (typeof header.kid !== 'string' || header.kid.length === 0) throw new IdTokenError('no-kid');
  const key = await jwks.key(header.kid);
  if (!key) throw new IdTokenError('unknown-key');
  const ok = verify(
    'sha256',
    Buffer.from(`${h}.${p}`, 'ascii'),
    key,
    Buffer.from(sig, 'base64url'),
  );
  if (!ok) throw new IdTokenError('signature');
  const claims = decodePart(p, 'payload');

  // audience: our client id; with several audiences, `azp` must be ours too (OIDC Core 3.1.3.7 items 3-5)
  const aud = claims.aud;
  const audiences = typeof aud === 'string' ? [aud] : Array.isArray(aud) ? aud : [];
  if (!audiences.includes(s.clientId)) throw new IdTokenError('audience');
  if (audiences.length > 1 && claims.azp !== s.clientId) throw new IdTokenError('azp');
  if (claims.azp !== undefined && claims.azp !== s.clientId) throw new IdTokenError('azp');

  // times
  const exp = claims.exp;
  const iat = claims.iat;
  if (typeof exp !== 'number' || exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
    throw new IdTokenError('expired');
  }
  if (typeof iat !== 'number' || iat - CLOCK_SKEW_SECONDS > nowSeconds) {
    throw new IdTokenError('issued-in-future');
  }
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_SECONDS > nowSeconds) {
    throw new IdTokenError('not-yet-valid');
  }
  if (typeof claims.nonce !== 'string' || claims.nonce !== expected.nonce) {
    throw new IdTokenError('nonce');
  }

  const email =
    typeof claims.email === 'string' && claims.email.includes('@')
      ? claims.email.trim().toLowerCase()
      : null;
  const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : null;

  if (s.provider === 'google') {
    if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') {
      throw new IdTokenError('issuer');
    }
    if (typeof claims.sub !== 'string' || claims.sub.length === 0 || claims.sub.length > 255) {
      throw new IdTokenError('subject');
    }
    return {
      provider: 'google',
      subject: claims.sub,
      email,
      emailVerified: email !== null && truthy(claims.email_verified),
      name,
    };
  }

  // Microsoft (the multi-tenant endpoint): the issuer names the directory that signed in the person, and must be
  // exactly https://login.microsoftonline.com/{tid}/v2.0 with the token's own `tid`.
  const tid = claims.tid;
  if (typeof tid !== 'string' || !GUID.test(tid)) throw new IdTokenError('tenant');
  if (claims.iss !== `https://login.microsoftonline.com/${tid}/v2.0`) {
    throw new IdTokenError('issuer');
  }
  const configured = (s.microsoftTenant ?? 'common').toLowerCase();
  if (configured === 'organizations' && tid === MICROSOFT_CONSUMER_TENANT) {
    throw new IdTokenError('tenant');
  }
  if (configured === 'consumers' && tid !== MICROSOFT_CONSUMER_TENANT) {
    throw new IdTokenError('tenant');
  }
  if (GUID.test(configured) && tid !== configured) throw new IdTokenError('tenant');
  const oid = claims.oid;
  if (typeof oid !== 'string' || !GUID.test(oid)) throw new IdTokenError('subject');
  return {
    provider: 'microsoft',
    subject: `${tid}:${oid}`,
    email,
    emailVerified: email !== null && truthy(claims.xms_edov),
    name,
  };
}

/**
 * The authorization code exchanged at the token endpoint (with the PKCE verifier and the client secret, from the
 * server only). Only the ID token is read; the access token is dropped at once (nothing is stored).
 */
export async function exchangeCode(
  s: ProviderSettings,
  input: { code: string; redirectUri: string; codeVerifier: string },
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: s.clientId,
    client_secret: s.clientSecret,
    code_verifier: input.codeVerifier,
  });
  let res: Response;
  try {
    res = await fetcher(endpointsOf(s).token, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    throw new ProviderUnavailable(`token-endpoint: ${String(err)}`);
  }
  if (res.status >= 500) throw new ProviderUnavailable(`token-${res.status}`);
  const body = (await res.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown };
  // 4xx: an invalid, used or expired code, a wrong verifier or redirect URI (`invalid_grant`): the sign-in fails
  if (!res.ok || typeof body.id_token !== 'string') {
    throw new IdTokenError(
      `token-endpoint-${typeof body.error === 'string' ? body.error : res.status}`,
    );
  }
  return body.id_token;
}
