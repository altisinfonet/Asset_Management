import { MOBILE_FEDERATED_RETURN_URL } from '@assettracker/schemas';
import { i18n } from '@/i18n';
import { type AppVersionGate, versionedFetch } from './app-version';
import type { PkcePair } from './pkce';
import type { StoredTokens, TokenStore } from './storage';

/**
 * The app's side of the mobile sign-in (M3-AUTH-01, M3-MOB-04; ED-44): authorization code with PKCE,
 * tokens only in the token store, an automatic refresh (one at a time: a refresh token is single use and
 * a second, parallel refresh would look like a replay and sign the phone out), and a local sign-out
 * whenever the server says the sign-in has ended. Plain TypeScript so it is unit tested without a phone.
 */

export interface Device {
  id: string;
  name?: string;
  platform: 'ios' | 'android' | 'other';
}

export interface AuthServer {
  url: string;
  clientId: string;
  redirectUri: string;
}

export type AuthorizeResult =
  | { status: 'signed-in' }
  | { status: 'mfa'; challengeId: string }
  | {
      status: 'choose-organisation';
      organisations: Array<{ slug: string; name: string }>;
      /** A sign-in with Google or Microsoft (ED-105): the choice goes to {@link AuthClient.continueWithProvider}. */
      ticket?: string;
    }
  /** The person closed the provider's window (or said no at the provider): back to the form, no message. */
  | { status: 'cancelled' };

/** A sign-in provider the server offers (`GET /v1/auth/federated/providers`, ED-98). */
export interface SignInProvider {
  id: string;
  name: string;
}

/**
 * What the system's browser window for sign-ins answered (expo-web-browser `openAuthSessionAsync`): `success` with the
 * address it closed on, or the person closed it.
 */
export type AuthSessionResult = { type: 'success'; url: string } | { type: string };

/** Opens `url` in the system's browser window for sign-ins and waits until it reaches `returnUrl` or is closed. */
export type OpenAuthSession = (url: string, returnUrl: string) => Promise<AuthSessionResult>;

export type SignOutReason = 'user' | 'revoked' | 'expired' | 'reused';

/** A problem the server answered with (`code` from the problem document). */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** Thrown when there was no answer at all (offline, wrong network, server down). */
export class NetworkError extends Error {
  constructor(message = i18n().t('auth.errors.noConnection')) {
    super(message);
    this.name = 'NetworkError';
  }
}

/**
 * The server no longer serves this app version (`426 app-update-required`, ED-56). Nothing was done on
 * the server; to the retry queue it is "no answer": the action is kept and sent after the update. The
 * app shows Update required meanwhile.
 */
export class UpdateRequiredError extends NetworkError {
  readonly code = 'app-update-required';
  constructor(message = i18n().t('auth.errors.updateRequired')) {
    super(message);
    this.name = 'UpdateRequiredError';
  }
}

/**
 * A request bound to one sign-in found the phone signed in to another one (Switch organisation, ED-59):
 * it was not sent. To the retry queue it is "no answer" (the action stays queued); it is never sent with
 * the other organisation's token.
 */
export class SessionChangedError extends NetworkError {
  readonly code = 'session-changed';
  constructor(message = i18n().t('auth.errors.sessionChanged')) {
    super(message);
    this.name = 'SessionChangedError';
  }
}

/** An organisation of the signed-in email (`GET /v1/auth/organisations`, ED-59). */
export interface Organisation {
  slug: string;
  name: string;
  current: boolean;
  /** Switching there asks for that sign-in's own code. */
  mfa_required: boolean;
}

/** What deleting the account would do (`GET /v1/auth/me/deletion`, ED-80). */
export interface DeletionPreview {
  last_administrator: boolean;
  mfa_required: boolean;
  items_checked_out: number;
  grace_days: number;
  other_organisations: Array<{ slug: string; name: string; last_administrator: boolean }>;
}

/** The answer of `POST /v1/auth/me/deletion` (ED-80). */
export interface DeletionResult {
  status: 'scheduled';
  erase_after: string;
  items_checked_out: number;
  other_organisations: Array<{
    slug: string;
    name: string;
    outcome: 'confirmation_sent' | 'last_administrator';
  }>;
}

export type SwitchResult =
  { status: 'switched'; organisation: { slug: string; name: string } } | { status: 'mfa' };

/**
 * `403 tenant-inactive` (ED-58, B.60): the organisation is suspended. The tokens are kept (a reactivation lets
 * them in again); the app says "This workspace is not active" instead of a network error.
 */
export const TENANT_INACTIVE = 'tenant-inactive';

/** Codes after which the stored tokens are worthless: wipe and sign in again. */
const ENDED = new Set([
  'device-signed-out',
  'refresh-token-reused',
  'invalid-grant',
  'session-expired',
]);

/** Refresh this long before the access token runs out, so a request never starts with a dying token. */
const REFRESH_MARGIN_MS = 30_000;

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  session_id: string;
  tenant?: { id: string; slug: string; name: string };
}

export interface AuthClientDeps {
  server: AuthServer;
  tokens: TokenStore;
  device: Device;
  createPkce: () => Promise<PkcePair>;
  fetch?: typeof fetch;
  now?: () => number;
  /** Sends the app version and hears the server's minimum (ED-56): the app passes its one gate (`app-update.ts`). */
  versionGate?: AppVersionGate;
}

export class AuthClient {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  /** The sign-in under way: its PKCE pair (the verifier redeems the one-time code at the end). */
  private pending: { pkce: PkcePair } | null = null;
  private refreshing: Promise<StoredTokens> | null = null;
  private readonly listeners = new Set<(reason: SignOutReason) => void>();
  private readonly inactiveListeners = new Set<() => void>();

  constructor(private readonly deps: AuthClientDeps) {
    const base = deps.fetch ?? ((input, init) => fetch(input, init));
    this.fetchFn = deps.versionGate ? versionedFetch(base, deps.versionGate) : base;
    this.now = deps.now ?? Date.now;
  }

  /** Called once whenever the phone is signed out (by the user, or because the server ended the sign-in). */
  onSignedOut(listener: (reason: SignOutReason) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called whenever the server answers `403 tenant-inactive` to this sign-in (its organisation is suspended). */
  onWorkspaceInactive(listener: () => void): () => void {
    this.inactiveListeners.add(listener);
    return () => this.inactiveListeners.delete(listener);
  }

  private workspaceInactive(): void {
    for (const listener of [...this.inactiveListeners]) listener();
  }

  // ------------------------------------------------------------------------------- sign-in

  /** Email and password (step 1). `organisation` answers a `choose-organisation` result. */
  async signIn(email: string, password: string, organisation?: string): Promise<AuthorizeResult> {
    const pkce = await this.deps.createPkce();
    const body = await this.post('/v1/auth/mobile/authorize', {
      email,
      password,
      ...(organisation ? { tenant_slug: organisation } : {}),
      client_id: this.deps.server.clientId,
      redirect_uri: this.deps.server.redirectUri,
      code_challenge: pkce.challenge,
      code_challenge_method: 'S256',
      device: this.deviceBody(),
    });
    this.pending = { pkce };
    return this.next(body);
  }

  /** The 6-digit TOTP code or a recovery code (step 2). */
  async verifySecondFactor(
    challengeId: string,
    method: 'totp' | 'recovery_code',
    code: string,
  ): Promise<AuthorizeResult> {
    if (!this.pending) throw new AuthError(0, 'no-sign-in', i18n().t('auth.errors.startAgain'));
    const body = await this.post('/v1/auth/mobile/authorize/mfa', {
      challenge_id: challengeId,
      method,
      code: code.replace(/\s+/g, ''),
    });
    return this.next(body);
  }

  private async next(body: Record<string, unknown>): Promise<AuthorizeResult> {
    switch (body.status) {
      case 'authorization_code':
        await this.redeem(String(body.code));
        return { status: 'signed-in' };
      case 'mfa_required':
        return {
          status: 'mfa',
          challengeId: String((body.mfa as { challenge_id: string }).challenge_id),
        };
      case 'tenant_selection_required': {
        const ticket = (body.federated as { ticket?: unknown } | undefined)?.ticket;
        return {
          status: 'choose-organisation',
          organisations: body.tenants as Array<{ slug: string; name: string }>,
          ...(typeof ticket === 'string' ? { ticket } : {}),
        };
      }
      default:
        throw new AuthError(0, 'unexpected', i18n().t('auth.errors.unexpected'));
    }
  }

  private async redeem(code: string): Promise<void> {
    const pending = this.pending;
    this.pending = null;
    if (!pending) throw new AuthError(0, 'no-sign-in', i18n().t('auth.errors.startAgain'));
    const body = (await this.post('/v1/auth/mobile/token', {
      grant_type: 'authorization_code',
      code,
      code_verifier: pending.pkce.verifier,
      client_id: this.deps.server.clientId,
      redirect_uri: this.deps.server.redirectUri,
      device_id: this.deps.device.id,
    })) as unknown as TokenResponse;
    await this.store(body);
  }

  private async store(body: TokenResponse): Promise<StoredTokens> {
    const tokens: StoredTokens = {
      access: body.access_token,
      accessExpiresAt: this.now() + body.expires_in * 1000,
      refresh: body.refresh_token,
      sessionId: body.session_id,
    };
    await this.deps.tokens.save(tokens);
    return tokens;
  }

  // ------------------------------------------------------------------------ Google, Microsoft

  /**
   * The providers the server offers (ED-98). Never fails: an older server, no connection or any other answer is "none"
   * (the sign-in screen then shows no button).
   */
  async signInProviders(): Promise<SignInProvider[]> {
    try {
      const res = await this.fetchFn(`${this.deps.server.url}/v1/auth/federated/providers`, {
        headers: { accept: 'application/json' },
      });
      if (!res.ok) return [];
      const json = await readJson(res);
      const data = Array.isArray(json.data) ? (json.data as unknown[]) : [];
      return data.filter(
        (p): p is SignInProvider =>
          typeof p === 'object' &&
          p !== null &&
          typeof (p as SignInProvider).id === 'string' &&
          typeof (p as SignInProvider).name === 'string',
      );
    } catch {
      return [];
    }
  }

  /**
   * "Sign in with Google / Microsoft" (ED-105, RFC 8252): the server's start (our PKCE challenge, the device), the
   * provider's page in the system's browser window (`open`), the web callback page hands the provider's answer back to
   * `assettracker://auth/federated`, then the server's finish with the sealed flow. The answer continues like the
   * password sign-in's: the one-time code (redeemed here with our verifier), the second factor, or the organisation.
   */
  async signInWithProvider(
    provider: string,
    open: OpenAuthSession,
    organisation?: string,
  ): Promise<AuthorizeResult> {
    const pkce = await this.deps.createPkce();
    const started = await this.post(
      `/v1/auth/mobile/federated/${encodeURIComponent(provider)}/start`,
      {
        ...(organisation ? { tenant_slug: organisation } : {}),
        client_id: this.deps.server.clientId,
        redirect_uri: this.deps.server.redirectUri,
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
        device: this.deviceBody(),
      },
    );
    this.pending = { pkce };
    const result = await open(String(started.authorization_url), MOBILE_FEDERATED_RETURN_URL);
    if (result.type !== 'success' || !('url' in result)) {
      this.pending = null;
      return { status: 'cancelled' };
    }
    const answer = queryOf(result.url);
    if (answer.error) {
      this.pending = null;
      // "Cancel" at the provider is the person's choice, like closing the window
      if (answer.error === 'access_denied') return { status: 'cancelled' };
      throw new AuthError(0, 'federated-provider-error', i18n().t('auth.problems.providerRefused'));
    }
    if (!answer.code || !answer.state) {
      this.pending = null;
      throw new AuthError(0, 'federated-state-invalid', i18n().t('auth.problems.expired'));
    }
    const body = await this.post('/v1/auth/mobile/federated/callback', {
      flow: started.flow,
      code: answer.code,
      state: answer.state,
    });
    return this.next(body);
  }

  /** The organisation chosen after a sign-in with Google or Microsoft (ED-105): the ticket of that answer. */
  async continueWithProvider(ticket: string, organisation: string): Promise<AuthorizeResult> {
    if (!this.pending) throw new AuthError(0, 'no-sign-in', i18n().t('auth.errors.startAgain'));
    const body = await this.post('/v1/auth/mobile/federated/continue', {
      ticket,
      tenant_slug: organisation,
    });
    return this.next(body);
  }

  private deviceBody() {
    return {
      id: this.deps.device.id,
      platform: this.deps.device.platform,
      ...(this.deps.device.name ? { name: this.deps.device.name.slice(0, 100) } : {}),
    };
  }

  // ------------------------------------------------------------------------------- tokens

  async isSignedIn(): Promise<boolean> {
    return (await this.deps.tokens.load()) !== null;
  }

  /**
   * The server's id of this phone's sign-in (the refresh-token family): the same across refreshes, new
   * with every sign-in. The retry queue is bound to it (ED-47). Null when signed out.
   */
  async sessionId(): Promise<string | null> {
    return (await this.deps.tokens.load())?.sessionId ?? null;
  }

  /** A valid access token, refreshed first when it is about to run out. */
  async accessToken(): Promise<string> {
    return (await this.currentAccess()).access;
  }

  /**
   * The access token with the sign-in it belongs to. With `expect` (a request bound to one sign-in), a
   * phone now signed in elsewhere throws {@link SessionChangedError} instead of lending its new token.
   */
  private async currentAccess(expect?: string): Promise<{ access: string; sessionId: string }> {
    const tokens = await this.deps.tokens.load();
    if (!tokens) throw new AuthError(401, 'signed-out', i18n().t('auth.errors.signedOut'));
    if (expect !== undefined && tokens.sessionId !== expect) throw new SessionChangedError();
    if (tokens.accessExpiresAt - REFRESH_MARGIN_MS > this.now()) {
      return { access: tokens.access, sessionId: tokens.sessionId };
    }
    const fresh = await this.refresh();
    if (expect !== undefined && fresh.sessionId !== expect) throw new SessionChangedError();
    return { access: fresh.access, sessionId: fresh.sessionId };
  }

  /** True while the stored tokens are still those of `sessionId` (not signed out, not switched since). */
  private async stillSession(sessionId: string): Promise<boolean> {
    return (await this.deps.tokens.load())?.sessionId === sessionId;
  }

  /** One refresh at a time: concurrent callers share the same request. */
  refresh(): Promise<StoredTokens> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<StoredTokens> {
    const tokens = await this.deps.tokens.load();
    if (!tokens) throw new AuthError(401, 'signed-out', i18n().t('auth.errors.signedOut'));
    try {
      const body = (await this.post('/v1/auth/mobile/token', {
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh,
        client_id: this.deps.server.clientId,
        device_id: this.deps.device.id,
      })) as unknown as TokenResponse;
      // The phone switched organisation while this refresh was on its way: keep the new sign-in.
      if (!(await this.stillSession(tokens.sessionId))) throw new SessionChangedError();
      return await this.store(body);
    } catch (err) {
      if (
        err instanceof AuthError &&
        err.code &&
        ENDED.has(err.code) &&
        (await this.stillSession(tokens.sessionId))
      ) {
        await this.endLocally(err.code === 'refresh-token-reused' ? 'reused' : 'revoked');
      }
      if (
        err instanceof AuthError &&
        err.code === TENANT_INACTIVE &&
        (await this.stillSession(tokens.sessionId))
      ) {
        this.workspaceInactive();
      }
      throw err;
    }
  }

  /**
   * `fetch` for API calls: the bearer token on every request, one refresh and retry after
   * `access-token-expired`, and a local sign-out when the server says the sign-in is over.
   */
  readonly authorizedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    this.fetchAs(input, init);

  /**
   * `fetch` bound to one sign-in (the retry queue's; ED-47, ED-59): once the phone is signed in to
   * another organisation it sends nothing and throws {@link SessionChangedError}, so an action queued
   * in one organisation never goes out with another organisation's token.
   */
  fetchFor(sessionId: string): typeof fetch {
    return ((input: RequestInfo | URL, init?: RequestInit) =>
      this.fetchAs(input, init, sessionId)) as typeof fetch;
  }

  private async fetchAs(
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    expect?: string,
  ): Promise<Response> {
    const attempt = async (token: string) => {
      const headers = new Headers(
        init?.headers ?? (input instanceof Request ? input.headers : undefined),
      );
      headers.set('authorization', `Bearer ${token}`);
      // A Request's body can be read once: each attempt sends its own copy.
      const request = input instanceof Request ? new Request(input.clone(), { headers }) : input;
      try {
        return await this.fetchFn(
          request,
          input instanceof Request ? undefined : { ...init, headers },
        );
      } catch {
        throw new NetworkError();
      }
    };
    const first = await this.currentAccess(expect);
    let res = await attempt(first.access);
    if (res.status === 426) throw new UpdateRequiredError();
    if (res.status === 403) {
      if (
        (await problemCode(res.clone())) === TENANT_INACTIVE &&
        (await this.stillSession(first.sessionId))
      ) {
        this.workspaceInactive();
      }
      return res;
    }
    if (res.status !== 401) return res;
    const code = await problemCode(res.clone());
    if (code === 'access-token-expired') {
      const fresh = await this.refresh();
      if (expect !== undefined && fresh.sessionId !== expect) throw new SessionChangedError();
      res = await attempt(fresh.access);
      if (res.status === 426) throw new UpdateRequiredError();
      if (res.status !== 401) return res;
    }
    const final = code === 'access-token-expired' ? await problemCode(res.clone()) : code;
    // A request that left with the previous sign-in's token (the phone switched organisation meanwhile)
    // must not sign out the new one.
    if (final && ENDED.has(final) && (await this.stillSession(first.sessionId))) {
      await this.endLocally('revoked');
    }
    return res;
  }

  // ------------------------------------------------------------------------- organisations

  /**
   * Switch organisation (M4-TOPS-02, ED-59): the server ends this sign-in and returns a token pair of the
   * same email's sign-in in `slug` (no password; that sign-in's own code when it has one: `mfa`, then
   * call again with `mfa`). The new tokens replace the old ones here; the session wipes what the phone
   * held of the previous organisation.
   */
  async switchOrganisation(
    slug: string,
    mfa?: { method: 'totp' | 'recovery_code'; code: string },
  ): Promise<SwitchResult> {
    // A refresh on its way would store the old sign-in's tokens over the new ones: let it land first.
    if (this.refreshing) await this.refreshing.catch(() => undefined);
    const before = await this.deps.tokens.load();
    if (!before) throw new AuthError(401, 'signed-out', i18n().t('auth.errors.signedOut'));
    const code = mfa
      ? mfa.method === 'totp'
        ? mfa.code.replace(/\s+/g, '')
        : mfa.code.trim()
      : '';
    const res = await this.fetchAs(
      `${this.deps.server.url}/v1/auth/mobile/switch`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ tenant_slug: slug, ...(mfa ? { method: mfa.method, code } : {}) }),
      },
      before.sessionId,
    );
    const json = await readJson(res);
    if (!res.ok) throw problemError(res, json);
    if (json.status === 'mfa_required') return { status: 'mfa' };
    const tokens = json.tokens as TokenResponse | undefined;
    if (json.status !== 'authenticated' || !tokens?.access_token) {
      throw new AuthError(0, 'unexpected', i18n().t('auth.errors.unexpected'));
    }
    this.pending = null;
    await this.store(tokens);
    return {
      status: 'switched',
      organisation: { slug: tokens.tenant?.slug ?? slug, name: tokens.tenant?.name ?? slug },
    };
  }

  // ------------------------------------------------------------------------- delete my account

  /** ED-80: what deleting the account would do (the only Administrator, the code, items, other organisations). */
  async deletionPreview(): Promise<DeletionPreview> {
    const res = await this.fetchAs(`${this.deps.server.url}/v1/auth/me/deletion`, {
      headers: { accept: 'application/json' },
    });
    const json = await readJson(res);
    if (!res.ok) throw problemError(res, json);
    return json as unknown as DeletionPreview;
  }

  /**
   * "Delete my account" (M6-MOBL-02, ED-80): the password, and the code when the sign-in has two-step
   * verification. Never queued: it needs an answer. On success the server has ended every sign-in of the
   * account (this phone's too): the tokens here are dead and the caller signs out locally once the person has
   * read the result.
   */
  async deleteAccount(input: {
    password: string;
    totpCode?: string;
    allOrganisations?: boolean;
  }): Promise<DeletionResult> {
    const before = await this.deps.tokens.load();
    if (!before) throw new AuthError(401, 'signed-out', i18n().t('auth.errors.signedOut'));
    const res = await this.fetchAs(
      `${this.deps.server.url}/v1/auth/me/deletion`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          password: input.password,
          ...(input.totpCode ? { totp_code: input.totpCode.replace(/\s+/g, '') } : {}),
          all_organisations: input.allOrganisations === true,
        }),
      },
      before.sessionId,
    );
    const json = await readJson(res);
    if (!res.ok) throw problemError(res, json);
    return json as unknown as DeletionResult;
  }

  /** ED-80: after a deletion the sign-in is gone on the server: wipe it here without calling the server. */
  async endAfterDeletion(): Promise<void> {
    await this.endLocally('user');
  }

  // ------------------------------------------------------------------------------- sign-out

  /** Sign out on the server (best effort) and wipe everything local. */
  async signOut(): Promise<void> {
    const tokens = await this.deps.tokens.load();
    if (tokens) {
      try {
        const res = await this.fetchFn(`${this.deps.server.url}/v1/auth/mobile/revoke`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ token: tokens.refresh, client_id: this.deps.server.clientId }),
        });
        void res;
      } catch {
        // Offline: the tokens are wiped anyway; the sign-in lapses on the server or can be revoked
        // from the Security page in the web app.
      }
    }
    await this.endLocally('user');
  }

  private async endLocally(reason: SignOutReason): Promise<void> {
    this.pending = null;
    await this.deps.tokens.clear();
    for (const listener of this.listeners) listener(reason);
  }

  // ------------------------------------------------------------------------------- http

  private async post(path: string, body: unknown): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.deps.server.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new NetworkError();
    }
    if (res.status === 426) throw new UpdateRequiredError();
    const json = await readJson(res);
    if (!res.ok) throw problemError(res, json);
    return json;
  }
}

/** The query of the address the browser window closed on (`assettracker://auth/federated?code=..&state=..`). */
function queryOf(url: string): Record<string, string> {
  const query = url.split('#')[0]!.split('?')[1] ?? '';
  const out: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? '' : part.slice(eq + 1);
    try {
      out[decodeURIComponent(key.replace(/\+/g, ' '))] = decodeURIComponent(
        value.replace(/\+/g, ' '),
      );
    } catch {
      // a malformed part is ignored
    }
  }
  return out;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The problem document of a refusal as an {@link AuthError} (code, detail, `Retry-After`). */
function problemError(res: Response, json: Record<string, unknown>): AuthError {
  const retry = Number(res.headers.get('retry-after'));
  return new AuthError(
    res.status,
    typeof json.code === 'string' ? json.code : undefined,
    typeof json.detail === 'string'
      ? json.detail
      : i18n().t('auth.errors.serverAnswered', { status: res.status }),
    Number.isFinite(retry) && retry > 0 ? retry : undefined,
  );
}

async function problemCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/** "Too many attempts. Try again in 3 min." / "... later." (sign-in, Switch organisation, Delete my account). */
export function tooManyAttempts(err: AuthError): string {
  return err.retryAfterSeconds
    ? i18n().t('auth.problems.tooManyAttemptsIn', {
        minutes: Math.ceil(err.retryAfterSeconds / 60),
      })
    : i18n().t('auth.problems.tooManyAttemptsLater');
}

/** After these the sign-in cannot go on: the screen goes back to the email and password. */
export function signInRestarts(err: unknown): boolean {
  return (
    err instanceof AuthError &&
    (err.code === 'mfa-challenge-expired' ||
      err.code === 'invalid-grant' ||
      err.code === 'no-sign-in')
  );
}

/** The sentence the sign-in screen shows for a failed step. */
export function signInMessage(err: unknown): string {
  if (err instanceof UpdateRequiredError) return i18n().t('auth.problems.updateRequired');
  if (err instanceof NetworkError) return i18n().t('auth.problems.network');
  if (!(err instanceof AuthError)) return i18n().t('auth.problems.generic');
  switch (err.code) {
    case 'invalid-credentials':
      return i18n().t('auth.problems.invalidCredentials');
    case 'account-locked':
    case 'too-many-requests':
      return tooManyAttempts(err);
    case 'mfa-invalid-code':
      return i18n().t('auth.problems.invalidCode');
    case 'mfa-challenge-expired':
    case 'invalid-grant':
    case 'no-sign-in':
      return i18n().t('auth.problems.expired');
    case 'invalid-client':
      return i18n().t('auth.problems.invalidClient');
    case TENANT_INACTIVE:
      return i18n().t('auth.problems.tenantInactive');
    case 'forbidden':
      return err.message;
    default:
      return err.message || i18n().t('auth.problems.failed');
  }
}
