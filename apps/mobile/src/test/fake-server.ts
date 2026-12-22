import { createHash } from 'node:crypto';
import { versionAtLeast } from '@assettracker/schemas';

/**
 * A small in-memory stand-in for the mobile sign-in of the API (M3-AUTH-01), close enough to test the
 * app's client logic: PKCE is really checked, refresh tokens rotate and a replay is refused.
 */
export class FakeServer {
  readonly base = 'https://assets.example.test';
  calls: Array<{
    method: string;
    path: string;
    body?: Record<string, unknown>;
    auth?: string;
    appVersion?: string;
  }> = [];
  /** The minimum app version (ED-56): announced on answers to requests with `X-App-Version`, older refused. */
  minAppVersion: string | null = null;
  latestAppVersion: string | null = null;
  private versionHeaders: Record<string, string> = {};
  password = 'correct horse';
  mfa = false;
  organisations: Array<{ slug: string; name: string }> | null = null;
  /** The token the server considers current for each kind. */
  access = new Set<string>();
  expiredAccess = new Set<string>();
  refresh = new Map<string, 'live' | 'spent'>();
  revoked = false;
  /** The organisation is suspended (ED-58): the right password, a refresh and every request answer 403 tenant-inactive. */
  suspended = false;
  /**
   * M4-TOPS-02 (ED-59): the other organisations of the email (Switch organisation). `mfa`: that sign-in
   * asks for its code (`123456`, or `recovery-1`).
   */
  switchTargets: Array<{ slug: string; name: string; mfa: boolean }> = [];
  /** The organisation the current sign-in is in. */
  tenant = { id: 't', slug: 'acme', name: 'Acme' };
  /** Tokens of sign-ins ended by a switch: refused with `device-signed-out`. */
  ended = new Set<string>();
  /** ED-105: the providers offered (`GET /v1/auth/federated/providers`); null answers 404 (an older server). */
  providers: Array<{ id: string; name: string }> | null = [{ id: 'google', name: 'Google' }];
  /** ED-105: the phone's provider flows: flow -> its state, the app's PKCE challenge, used once. */
  flows = new Map<string, { state: string; challenge: string; used: boolean }>();
  private held: { path: string; gate: Promise<void>; arrived: () => void } | null = null;
  private codes = new Map<string, string>();
  private n = 0;
  private session = 1;

  /**
   * The next request to `path` waits (before any check) until `release()`: a request still on its way
   * while the phone switches organisation. `reached` resolves once it arrived.
   */
  private inactive(): Response {
    return this.json(403, {
      code: 'tenant-inactive',
      detail: 'This workspace is not active. Contact your administrator.',
    });
  }

  holdNext(path: string): { reached: Promise<void>; release: () => void } {
    let release!: () => void;
    let arrived!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const reached = new Promise<void>((r) => (arrived = r));
    this.held = { path, gate, arrived };
    return { reached, release };
  }

  private json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...this.versionHeaders },
    });
  }

  private issue() {
    const access = `atm_${++this.n}`;
    const refresh = `atr_${this.n}`;
    this.access.add(access);
    this.refresh.set(refresh, 'live');
    return {
      token_type: 'Bearer',
      access_token: access,
      expires_in: 900,
      refresh_token: refresh,
      refresh_expires_in: 2_592_000,
      session_id: `00000000-0000-7000-8000-${String(this.session).padStart(12, '0')}`,
      user: { email: 'tech@example.org' },
      tenant: { ...this.tenant },
    };
  }

  /** Expire every access token issued so far. */
  expireAccess() {
    for (const a of this.access) this.expiredAccess.add(a);
  }

  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url);
    const text = await request.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : undefined;
    const auth = request.headers.get('authorization') ?? undefined;
    const appVersion = request.headers.get('x-app-version') ?? undefined;
    this.calls.push({
      method: request.method,
      path: url.pathname,
      ...(body ? { body } : {}),
      ...(auth ? { auth } : {}),
      ...(appVersion ? { appVersion } : {}),
    });
    this.versionHeaders =
      appVersion && this.minAppVersion
        ? {
            'x-app-min-version': this.minAppVersion,
            ...(this.latestAppVersion ? { 'x-app-latest-version': this.latestAppVersion } : {}),
          }
        : {};
    if (
      appVersion &&
      this.minAppVersion &&
      !versionAtLeast(appVersion, this.minAppVersion) &&
      url.pathname !== '/v1/capabilities'
    ) {
      return this.json(426, { status: 426, code: 'app-update-required' });
    }

    if (this.held?.path === url.pathname) {
      const held = this.held;
      this.held = null;
      held.arrived();
      await held.gate;
    }

    const federatedStart = /^\/v1\/auth\/mobile\/federated\/([a-z]+)\/start$/.exec(url.pathname);
    if (federatedStart) {
      if (!this.providers?.some((p) => p.id === federatedStart[1])) {
        return this.json(404, {
          code: 'not-found',
          detail: 'This sign-in provider is not available.',
        });
      }
      const n = ++this.n;
      const state = `m.state-${n}`;
      this.flows.set(`flow-${n}`, { state, challenge: String(body!.code_challenge), used: false });
      return this.json(200, {
        provider: federatedStart[1],
        authorization_url: `https://accounts.example.test/authorize?state=${state}`,
        flow: `flow-${n}`,
        expires_in: 600,
      });
    }

    switch (url.pathname) {
      case '/v1/auth/federated/providers':
        return this.providers
          ? this.json(200, { data: this.providers })
          : this.json(404, { code: 'not-found' });
      case '/v1/auth/mobile/federated/callback': {
        const flow = this.flows.get(String(body!.flow));
        if (!flow || flow.used || flow.state !== body!.state) {
          return this.json(400, {
            code: 'federated-state-invalid',
            detail: 'This sign-in was not started here, or it took too long. Start again.',
          });
        }
        flow.used = true;
        if (body!.code === 'unlinked') {
          return this.json(401, {
            code: 'federated-not-linked',
            detail: 'No account here is linked to this Google account.',
          });
        }
        if (this.suspended) return this.inactive();
        if (this.organisations) {
          this.codes.set('ticket', flow.challenge);
          return this.json(200, {
            status: 'tenant_selection_required',
            tenants: this.organisations,
            federated: { provider: 'google', ticket: 'fx.ticket-1' },
          });
        }
        if (this.mfa) {
          this.codes.set('challenge', flow.challenge);
          return this.json(200, {
            status: 'mfa_required',
            mfa: { challenge_id: 'ch1', methods: ['totp', 'recovery_code'] },
          });
        }
        const code = `atc_${++this.n}`;
        this.codes.set(code, flow.challenge);
        return this.json(200, { status: 'authorization_code', code, expires_in: 60 });
      }
      case '/v1/auth/mobile/federated/continue': {
        if (body!.ticket !== 'fx.ticket-1' || !this.codes.has('ticket')) {
          return this.json(400, { code: 'federated-state-invalid', detail: 'Start again.' });
        }
        const code = `atc_${++this.n}`;
        this.codes.set(code, this.codes.get('ticket')!);
        return this.json(200, { status: 'authorization_code', code, expires_in: 60 });
      }
      case '/v1/auth/organisations': {
        const token = auth?.replace(/^Bearer /, '') ?? '';
        if (!this.access.has(token) || this.ended.has(token)) {
          return this.json(401, { code: 'device-signed-out' });
        }
        return this.json(200, {
          data: [
            { slug: this.tenant.slug, name: this.tenant.name, current: true, mfa_required: false },
            ...this.switchTargets.map((o) => ({
              slug: o.slug,
              name: o.name,
              current: false,
              mfa_required: o.mfa,
            })),
          ],
        });
      }
      case '/v1/auth/mobile/switch': {
        const token = auth?.replace(/^Bearer /, '') ?? '';
        if (this.revoked || this.ended.has(token) || !this.access.has(token)) {
          return this.json(401, { code: 'device-signed-out' });
        }
        if (body!.tenant_slug === this.tenant.slug) return this.json(409, { code: 'conflict' });
        const target = this.switchTargets.find((o) => o.slug === body!.tenant_slug);
        if (!target) {
          return this.json(404, {
            code: 'not-found',
            detail: 'You have no sign-in in that organisation.',
          });
        }
        if (target.mfa) {
          if (!body!.code) {
            return this.json(200, {
              status: 'mfa_required',
              mfa: { methods: ['totp', 'recovery_code'] },
            });
          }
          if (body!.code !== '123456' && body!.code !== 'recovery-1') {
            return this.json(422, { code: 'mfa-invalid-code', detail: 'wrong' });
          }
        }
        // the current sign-in ends: every token of it
        for (const a of this.access) this.ended.add(a);
        for (const [r, state] of this.refresh) if (state === 'live') this.ended.add(r);
        const previous = { slug: this.tenant.slug, name: this.tenant.name, mfa: false };
        this.switchTargets = [...this.switchTargets.filter((o) => o !== target), previous];
        this.tenant = { id: `t-${target.slug}`, slug: target.slug, name: target.name };
        this.session += 1;
        return this.json(200, { status: 'authenticated', tokens: this.issue() });
      }
      case '/v1/auth/mobile/authorize': {
        if (body!.password !== this.password) {
          return this.json(401, {
            code: 'invalid-credentials',
            detail: 'The email or password is incorrect.',
          });
        }
        if (this.suspended) return this.inactive();
        if (this.organisations && !body!.tenant_slug) {
          return this.json(200, {
            status: 'tenant_selection_required',
            tenants: this.organisations,
          });
        }
        if (this.mfa) {
          this.codes.set('challenge', String(body!.code_challenge));
          return this.json(200, {
            status: 'mfa_required',
            mfa: { challenge_id: 'ch1', methods: ['totp', 'recovery_code'] },
          });
        }
        const code = `atc_${++this.n}`;
        this.codes.set(code, String(body!.code_challenge));
        return this.json(200, { status: 'authorization_code', code, expires_in: 60 });
      }
      case '/v1/auth/mobile/authorize/mfa': {
        if (body!.code !== '123456' && body!.code !== 'recovery-1') {
          return this.json(401, { code: 'mfa-invalid-code', detail: 'wrong' });
        }
        const code = `atc_${++this.n}`;
        this.codes.set(code, this.codes.get('challenge')!);
        return this.json(200, { status: 'authorization_code', code, expires_in: 60 });
      }
      case '/v1/auth/mobile/token': {
        if (body!.grant_type === 'authorization_code') {
          const challenge = this.codes.get(String(body!.code));
          this.codes.delete(String(body!.code));
          const expected = createHash('sha256')
            .update(String(body!.code_verifier))
            .digest('base64url');
          if (!challenge || challenge !== expected)
            return this.json(400, { code: 'invalid-grant' });
          return this.json(200, this.issue());
        }
        if (this.revoked || this.ended.has(String(body!.refresh_token))) {
          return this.json(401, { code: 'device-signed-out' });
        }
        const state = this.refresh.get(String(body!.refresh_token));
        if (state === 'live' && this.suspended) return this.inactive(); // kept, not spent
        if (state === 'spent') {
          this.revoked = true;
          return this.json(401, { code: 'refresh-token-reused' });
        }
        if (!state) return this.json(400, { code: 'invalid-grant' });
        this.refresh.set(String(body!.refresh_token), 'spent');
        return this.json(200, this.issue());
      }
      case '/v1/auth/mobile/revoke':
        this.revoked = true;
        return new Response(null, { status: 204 });
      default: {
        const token = auth?.replace(/^Bearer /, '') ?? '';
        if (this.revoked || this.ended.has(token)) {
          return this.json(401, { code: 'device-signed-out' });
        }
        if (this.expiredAccess.has(token)) return this.json(401, { code: 'access-token-expired' });
        if (!this.access.has(token)) return this.json(401, { code: 'unauthorized' });
        if (this.suspended) return this.inactive();
        return this.json(200, { ok: true, path: url.pathname });
      }
    }
  }) as typeof fetch;
}
