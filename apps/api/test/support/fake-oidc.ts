import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in OpenID Connect provider for the "Sign in with Google / Microsoft" tests (ED-98), the way the payment
 * providers have fakes (ED-89). It plays both providers under `/google` and `/microsoft`:
 *
 *  - `POST /<p>/token`: the authorization code grant. It checks what Google and Microsoft check: the code (known, not
 *    used, of this provider), `client_id` and `client_secret`, the `redirect_uri` of the authorization request and the
 *    PKCE `code_verifier` against the S256 `code_challenge`; then it answers `{ access_token, id_token, ... }` with an
 *    RS256 ID token carrying the nonce of the authorization request.
 *  - `GET /<p>/jwks`: its public keys (`{ keys: [...] }`, RSA, `use: sig`, `alg: RS256`, with `kid`).
 *
 * There is no login page: {@link FakeOidc.authorize} plays the person at the provider (it reads the authorization URL
 * the API built and hands back the code and the state the provider would send to the redirect URI). The claims are
 * the test's; `tamper` makes a token the API must refuse (another key, another algorithm). Keys are generated at run
 * time (2048-bit RSA): nothing secret-looking is in the repository. Never calls Google or Microsoft.
 */

type Claims = Record<string, unknown>;
export type FakeProvider = 'google' | 'microsoft';

interface Key {
  kid: string;
  privateKey: KeyObject;
  publicJwk: Record<string, unknown>;
}

interface PendingCode {
  provider: FakeProvider;
  clientId: string;
  redirectUri: string;
  challenge: string;
  method: string;
  nonce: string;
  claims: Claims;
  tamper?: Tamper;
  used: boolean;
}

/** How to spoil a token: signed by a key not in the JWKS (same kid), or with another algorithm header. */
export type Tamper = 'foreign-key' | 'alg-hs256' | 'alg-none';

const newKey = (): Key => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = randomBytes(8).toString('hex');
  return {
    kid,
    privateKey,
    publicJwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' },
  };
};

const b64 = (v: object | Buffer) =>
  (Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v))).toString('base64url');

export class FakeOidc {
  /** The signing key and the keys published (the current one first). */
  private keys: Key[] = [newKey()];
  private readonly codes = new Map<string, PendingCode>();
  /** The client each provider knows: set from the test's configuration. */
  readonly clients = new Map<FakeProvider, { id: string; secret: string }>();
  /** Every token request (the form), for assertions. */
  readonly tokenRequests: Array<{ provider: FakeProvider; form: Record<string, string> }> = [];
  /** JWKS downloads per provider. */
  jwksHits = 0;
  /** The next N token requests answer this status (5xx: the provider is down). */
  failNext: { status: number; count: number } | null = null;
  private server: Server | null = null;
  port = 0;

  constructor() {
    for (const p of ['google', 'microsoft'] as const) {
      this.clients.set(p, {
        id: `client-${p}-${randomBytes(6).toString('hex')}`,
        secret: randomBytes(24).toString('base64url'),
      });
    }
  }

  /** The API's `*_OIDC_ENDPOINT_BASE` for a provider. */
  baseUrl(p: FakeProvider): string {
    return `http://127.0.0.1:${this.port}/${p}`;
  }

  /** The environment that points the API at this fake (client ids and secrets of both providers). */
  env(): Record<string, string> {
    const g = this.clients.get('google')!;
    const m = this.clients.get('microsoft')!;
    return {
      GOOGLE_OIDC_CLIENT_ID: g.id,
      GOOGLE_OIDC_CLIENT_SECRET: g.secret,
      GOOGLE_OIDC_ENDPOINT_BASE: this.baseUrl('google'),
      MICROSOFT_OIDC_CLIENT_ID: m.id,
      MICROSOFT_OIDC_CLIENT_SECRET: m.secret,
      MICROSOFT_OIDC_ENDPOINT_BASE: this.baseUrl('microsoft'),
    };
  }

  async start(): Promise<this> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.port = (this.server!.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  /** The provider rotates its signing key: the new one signs from now on; `keepOld` keeps the old one published. */
  rotate(keepOld = false): void {
    this.keys = keepOld ? [newKey(), ...this.keys] : [newKey()];
  }

  /** What `/jwks` answers. */
  publishedKeys(): { keys: Array<Record<string, unknown>> } {
    return { keys: this.keys.map((k) => k.publicJwk) };
  }

  /** The id of the key that signs now. */
  get currentKid(): string {
    return this.keys[0]!.kid;
  }

  /** Google's ID token claims for a person (the API adds nothing: aud, iss, times and nonce are set at issue). */
  static google(over: Claims = {}): Claims {
    const id = randomBytes(6).toString('hex');
    return {
      sub: `1${BigInt(`0x${randomBytes(8).toString('hex')}`)
        .toString()
        .slice(0, 20)}`,
      email: `g-${id}@gmail.example`,
      email_verified: true,
      name: `Google Person ${id}`,
      ...over,
    };
  }

  /** Microsoft's (v2.0) ID token claims: tid, oid; `email` only with `xms_edov` when the test says so. */
  static microsoft(over: Claims = {}): Claims {
    const id = randomBytes(6).toString('hex');
    return {
      tid: randomUUID(),
      oid: randomUUID(),
      sub: randomBytes(16).toString('base64url'),
      email: `m-${id}@contoso.example`,
      preferred_username: `m-${id}@contoso.example`,
      name: `Microsoft Person ${id}`,
      ver: '2.0',
      ...over,
    };
  }

  /**
   * The person signs in at the provider: from the API's authorization URL, the code the provider sends back and the
   * state it echoes. `claims` are the person's; `standard` claims (iss, aud, iat, exp, nonce) are added at issue
   * unless `claims` overrides them.
   */
  authorize(
    authorizationUrl: string,
    claims: Claims,
    opts: { tamper?: Tamper } = {},
  ): { code: string; state: string; provider: FakeProvider } {
    const url = new URL(authorizationUrl);
    const provider = url.pathname.split('/')[1] as FakeProvider;
    const q = url.searchParams;
    if (url.pathname !== `/${provider}/authorize`) throw new Error(`not our URL: ${url}`);
    for (const k of [
      'client_id',
      'redirect_uri',
      'state',
      'nonce',
      'code_challenge',
      'code_challenge_method',
    ]) {
      if (!q.get(k)) throw new Error(`authorization request without ${k}`);
    }
    if (q.get('response_type') !== 'code') throw new Error('response_type must be code');
    if (!q.get('scope')?.split(' ').includes('openid')) throw new Error('scope without openid');
    const code = randomBytes(24).toString('base64url');
    this.codes.set(code, {
      provider,
      clientId: q.get('client_id')!,
      redirectUri: q.get('redirect_uri')!,
      challenge: q.get('code_challenge')!,
      method: q.get('code_challenge_method')!,
      nonce: q.get('nonce')!,
      claims,
      ...(opts.tamper ? { tamper: opts.tamper } : {}),
      used: false,
    });
    return { code, state: q.get('state')!, provider };
  }

  /** An ID token signed by this provider (also for unit tests). */
  issue(provider: FakeProvider, claims: Claims, tamper?: Tamper): string {
    const now = Math.floor(Date.now() / 1000);
    const clientId = this.clients.get(provider)!.id;
    const standard: Claims =
      provider === 'google'
        ? { iss: 'https://accounts.google.com', aud: clientId, azp: clientId }
        : {
            iss: `https://login.microsoftonline.com/${String(claims.tid)}/v2.0`,
            aud: clientId,
          };
    const payload = { ...standard, iat: now, exp: now + 3600, ...claims };
    const key = this.keys[0]!;
    const alg = tamper === 'alg-hs256' ? 'HS256' : tamper === 'alg-none' ? 'none' : 'RS256';
    const head = b64({ alg, kid: key.kid, typ: 'JWT' });
    const body = b64(payload);
    const signer = tamper === 'foreign-key' ? newKey().privateKey : key.privateKey;
    const signature =
      tamper === 'alg-none'
        ? ''
        : sign('sha256', Buffer.from(`${head}.${body}`), signer).toString('base64url');
    return `${head}.${body}.${signature}`;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = new URL(req.url ?? '/', 'http://fake');
    const [, provider, what] = url.pathname.split('/') as [string, FakeProvider, string];
    if (!this.clients.has(provider)) return send(404, { error: 'not_found' });
    if (req.method === 'GET' && what === 'jwks') {
      this.jwksHits++;
      return send(200, this.publishedKeys());
    }
    if (req.method !== 'POST' || what !== 'token') return send(404, { error: 'not_found' });

    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
    this.tokenRequests.push({ provider, form });
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--;
      return send(this.failNext.status, { error: 'temporarily_unavailable' });
    }
    const client = this.clients.get(provider)!;
    if (form.client_id !== client.id || form.client_secret !== client.secret) {
      return send(401, { error: 'invalid_client' });
    }
    if (form.grant_type !== 'authorization_code') {
      return send(400, { error: 'unsupported_grant_type' });
    }
    const pending = form.code ? this.codes.get(form.code) : undefined;
    if (!pending || pending.used || pending.provider !== provider) {
      return send(400, { error: 'invalid_grant' });
    }
    pending.used = true;
    if (pending.clientId !== form.client_id || pending.redirectUri !== form.redirect_uri) {
      return send(400, { error: 'invalid_grant' });
    }
    const challenge = createHash('sha256')
      .update(form.code_verifier ?? '', 'ascii')
      .digest('base64url');
    if (pending.method !== 'S256' || challenge !== pending.challenge) {
      return send(400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
    }
    return send(200, {
      access_token: randomBytes(24).toString('base64url'),
      token_type: 'Bearer',
      expires_in: 3599,
      scope: 'openid email profile',
      id_token: this.issue(provider, { nonce: pending.nonce, ...pending.claims }, pending.tamper),
    });
  }
}
