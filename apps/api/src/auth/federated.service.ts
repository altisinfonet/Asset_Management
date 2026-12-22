import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { MOBILE_FEDERATED_STATE_PREFIX } from '@assettracker/schemas';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { readSecret } from '../crypto/index.js';
import { IdentityDb } from '../identity/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter, SECRET_BOX, type SecretBox } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import { TenancyService } from '../tenancy/index.js';
import { tenantSlugFromHost } from './access-data.js';
import { AccountSecurityService } from './account-security.service.js';
import type { AuthContext, ClientInfo } from './auth-context.js';
import type { LoginResponseDto } from './auth.dto.js';
import type { ReauthBody } from './auth.schemas.js';
import { type AuthResult, AuthService } from './auth.service.js';
import {
  authorizationUrl,
  exchangeCode,
  type FederatedIdentity,
  type FederatedProvider,
  FEDERATED_PROVIDERS,
  IdTokenError,
  isFederatedProvider,
  JwksCache,
  type ProviderSettings,
  ProviderUnavailable,
  randomValue,
  verifyIdToken,
  endpointsOf,
} from './federated/oidc.js';
import type { MobileAuthRequest } from './mobile-auth.schemas.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { ThrottleService } from './throttle.service.js';

/** ED-105: the used-flow record of a phone's flow (a hash of its state; the throttle table holds no secret). */
const usedFlowBucket = (state: string): string =>
  `federated-flow:${createHash('sha256').update(state).digest('hex').slice(0, 32)}`;

export { type FederatedIdentity, type FederatedProvider, isFederatedProvider };

/** The flow cookie: `__Host-` like the session cookie (Secure, Path=/, no Domain); `at_oidc` over plain HTTP. */
export const FLOW_COOKIE = '__Host-at_oidc';
export const FLOW_COOKIE_INSECURE = 'at_oidc';
/** How long the person has at the provider (the flow cookie's life). */
const FLOW_TTL_MS = 10 * 60_000;
const FLOW_CONTEXT = 'auth:oidc-flow';
/**
 * ED-105: the phone's flow is sealed under its own purpose, so a browser's flow cookie can never finish a phone
 * sign-in and the phone's flow can never be sent as a cookie.
 */
const FLOW_CONTEXT_MOBILE = 'auth:oidc-flow-mobile';
/** The ticket of a verified identity: the organisation choice, or the sign-up form that follows. */
const TICKET_PREFIX = 'fx.';
const TICKET_CONTEXT = 'auth:federated-ticket';
const TICKET_SIGNIN_MS = 10 * 60_000;
const TICKET_SIGNUP_MS = 30 * 60_000;
/** Sign-ins started per address and throttle window (each one is a redirect to the provider). */
const START_MAX_PER_IP = 60;

const NAMES: Record<FederatedProvider, string> = { google: 'Google', microsoft: 'Microsoft' };

export type FederatedIntent = 'sign_in' | 'sign_up' | 'link';

interface Flow {
  v: 1;
  p: FederatedProvider;
  i: FederatedIntent;
  s: string;
  n: string;
  c: string;
  e: number;
  /** sign_in / sign_up: the organisation named (tenant_slug or its hostname) */
  t?: string;
  /** link: the browser session that started it */
  sid?: string;
  /** ED-105, the phone's flow: its authorization request (client, redirect, PKCE challenge, device) */
  m?: MobileAuthRequest;
}

interface Ticket {
  v: 1;
  k: 'signin' | 'signup';
  p: FederatedProvider;
  sub: string;
  em: string | null;
  ev: boolean;
  nm: string | null;
  e: number;
  t?: string;
  /** ED-105: the organisation choice of a phone's sign-in carries the phone's authorization request */
  m?: MobileAuthRequest;
}

interface Candidate {
  tenantId: string;
  userId: string;
  tenantSlug: string;
  tenantStatus: string;
  /** linked: the provider identity is linked to the login; email: the provider-verified email is the login's. */
  via: 'linked' | 'email';
}

export const federatedProblem = {
  stateInvalid: () =>
    new ApiProblem({
      code: 'federated-state-invalid',
      detail: 'This sign-in was not started here, or it took too long. Start again.',
    }),
  tokenInvalid: () =>
    new ApiProblem({
      code: 'federated-token-invalid',
      detail: 'The sign-in could not be verified. Start again.',
    }),
  notLinked: (provider: FederatedProvider) =>
    new ApiProblem({
      code: 'federated-not-linked',
      detail: `No account here is linked to this ${NAMES[provider]} account. Sign in with your email and password, then link ${NAMES[provider]} in Account > Security.`,
      extensions: { provider },
    }),
  emailUnverified: (provider: FederatedProvider) =>
    new ApiProblem({
      code: 'federated-email-unverified',
      detail: `${NAMES[provider]} did not confirm the email of this account. Sign up with your email instead.`,
      extensions: { provider },
    }),
  alreadyLinked: (detail: string) => new ApiProblem({ code: 'federated-already-linked', detail }),
  providerError: (provider: FederatedProvider) =>
    new ApiProblem({
      code: 'federated-provider-error',
      detail: `${NAMES[provider]} could not be reached. Try again in a moment.`,
    }),
};

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98): the authorization code flow with PKCE, `state` and
 * `nonce`, the ID token checked on the server (`federated/oidc.ts`), and the account rules:
 *
 *  - a provider identity (`identity.external_identity`: provider, stable subject, organisation -> login) signs in to the
 *    login it is linked to; a link is made by the signed-in person (Account > Security, after their password), by a
 *    sign-up with the provider, or at the first sign-in when the provider VERIFIED the email and a login of this
 *    organisation has it (Google `email_verified`; Microsoft only with `xms_edov`: Microsoft's `email` alone is never
 *    trusted);
 *  - the sign-in itself is the password sign-in's (`AuthService.signInLogin`): the organisation choice, an inactive
 *    person or organisation refused, the second factor ASKED when the login has one, the device cookie and the "New
 *    sign-in" email, audited (`auth.federated_signin`);
 *  - no provider token is kept: the access token is dropped, the ID token only read;
 *  - the flow is bound to the browser by an encrypted cookie (`__Host-at_oidc`, 10 minutes) holding the state, nonce
 *    and PKCE verifier; a callback without it, or with another state, is refused.
 */
@Injectable()
export class FederatedService {
  /** The keys of the server's environment, for a provider the operator set nothing for (ED-101). */
  private readonly serverKeys = new Map<
    FederatedProvider,
    { clientId: string; clientSecret: string; tenant?: string }
  >();
  /** The provider's signing keys, by the address they come from (Microsoft's depends on the tenant). */
  private readonly jwks = new Map<string, JwksCache>();
  private readonly secure: boolean;
  /** Tests replace it (the fake provider is reached over HTTP anyway). */
  fetcher: typeof fetch = (...args) => fetch(...args);

  constructor(
    private readonly identityDb: IdentityDb,
    private readonly tenancy: TenancyService,
    private readonly auth: AuthService,
    private readonly account: AccountSecurityService,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    private readonly serviceSettings: ServiceSettings,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.secure = config.SESSION_COOKIE_SECURE;
    const google = {
      id: config.GOOGLE_OIDC_CLIENT_ID,
      secret: readSecret('GOOGLE_OIDC_CLIENT_SECRET', {
        GOOGLE_OIDC_CLIENT_SECRET: config.GOOGLE_OIDC_CLIENT_SECRET,
        GOOGLE_OIDC_CLIENT_SECRET_FILE: config.GOOGLE_OIDC_CLIENT_SECRET_FILE,
      }),
    };
    if (google.id && google.secret) {
      this.serverKeys.set('google', { clientId: google.id, clientSecret: google.secret });
    }
    const microsoft = {
      id: config.MICROSOFT_OIDC_CLIENT_ID,
      secret: readSecret('MICROSOFT_OIDC_CLIENT_SECRET', {
        MICROSOFT_OIDC_CLIENT_SECRET: config.MICROSOFT_OIDC_CLIENT_SECRET,
        MICROSOFT_OIDC_CLIENT_SECRET_FILE: config.MICROSOFT_OIDC_CLIENT_SECRET_FILE,
      }),
    };
    if (microsoft.id && microsoft.secret) {
      this.serverKeys.set('microsoft', {
        clientId: microsoft.id,
        clientSecret: microsoft.secret,
        tenant: config.MICROSOFT_OIDC_TENANT,
      });
    }
  }

  // ------------------------------------------------------------------------------------- settings

  /** The providers this server offers (configured), in a fixed order. */
  providers(): { data: Array<{ id: FederatedProvider; name: string }> } {
    return {
      data: FEDERATED_PROVIDERS.filter((p) => this.settingsOf(p)).map((id) => ({
        id,
        name: NAMES[id],
      })),
    };
  }

  /** The provider's keys in force now: the operator console's, else the server's; undefined: not offered. */
  private settingsOf(provider: FederatedProvider): ProviderSettings | undefined {
    const set = this.serviceSettings.oidc(provider);
    const keys = set === 'server' ? this.serverKeys.get(provider) : set;
    if (!keys) return undefined;
    const endpointBase =
      provider === 'google'
        ? this.config.GOOGLE_OIDC_ENDPOINT_BASE
        : this.config.MICROSOFT_OIDC_ENDPOINT_BASE;
    return {
      provider,
      clientId: keys.clientId,
      clientSecret: keys.clientSecret,
      ...(provider === 'microsoft'
        ? { microsoftTenant: keys.tenant ?? this.config.MICROSOFT_OIDC_TENANT }
        : {}),
      ...(endpointBase ? { endpointBase } : {}),
    };
  }

  private jwksOf(s: ProviderSettings): JwksCache {
    const url = endpointsOf(s).jwks;
    let cache = this.jwks.get(url);
    if (!cache) {
      cache = new JwksCache(url, (...a) => this.fetcher(...a));
      this.jwks.set(url, cache);
    }
    return cache;
  }

  private settings(provider: string): ProviderSettings {
    const s = isFederatedProvider(provider) ? this.settingsOf(provider) : undefined;
    if (!s) throw problem.notFound('This sign-in provider is not available.');
    return s;
  }

  /** The redirect URI registered with the provider: a page of the web app that hands the code to the API. */
  redirectUri(provider: FederatedProvider): string {
    return `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/auth/callback/${provider}/`;
  }

  // --------------------------------------------------------------------------------- the flow cookie

  private cookieName(): string {
    return this.secure ? FLOW_COOKIE : FLOW_COOKIE_INSECURE;
  }

  private flowCookie(value: string, maxAgeSeconds: number): string {
    return `${this.cookieName()}=${value}; Path=/; HttpOnly;${this.secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=${maxAgeSeconds}`;
  }

  /** `Set-Cookie` that removes the flow cookie (a callback uses it up, whatever its outcome). */
  clearFlowCookie(): string {
    return this.flowCookie('', 0);
  }

  private flowFrom(header: string | undefined): string | null {
    if (!header) return null;
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === this.cookieName()) {
        const value = part.slice(eq + 1).trim();
        return /^[A-Za-z0-9_-]{20,4000}$/.test(value) ? value : null;
      }
    }
    return null;
  }

  private async seal(value: object, context: string): Promise<string> {
    const box = await this.secrets.encrypt(
      new TextEncoder().encode(JSON.stringify(value)),
      context,
    );
    return Buffer.from(box).toString('base64url');
  }

  private async unseal<T>(value: string, context: string): Promise<T | null> {
    try {
      const plain = await this.secrets.decrypt(
        new Uint8Array(Buffer.from(value, 'base64url')),
        context,
      );
      return JSON.parse(new TextDecoder().decode(plain)) as T;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------------------------- tickets

  private async ticketFor(
    kind: Ticket['k'],
    id: FederatedIdentity,
    tenantSlug?: string,
    mobile?: MobileAuthRequest,
  ): Promise<{ ticket: string; expiresAt: Date }> {
    const expiresAt = new Date(
      Date.now() + (kind === 'signup' ? TICKET_SIGNUP_MS : TICKET_SIGNIN_MS),
    );
    const t: Ticket = {
      v: 1,
      k: kind,
      p: id.provider,
      sub: id.subject,
      em: id.email,
      ev: id.emailVerified,
      nm: id.name,
      e: expiresAt.getTime(),
      ...(tenantSlug ? { t: tenantSlug } : {}),
      ...(mobile ? { m: mobile } : {}),
    };
    return { ticket: `${TICKET_PREFIX}${await this.seal(t, TICKET_CONTEXT)}`, expiresAt };
  }

  private async openTicket(ticket: string, kind: Ticket['k']): Promise<Ticket> {
    const t = ticket.startsWith(TICKET_PREFIX)
      ? await this.unseal<Ticket>(ticket.slice(TICKET_PREFIX.length), TICKET_CONTEXT)
      : null;
    if (!t || t.v !== 1 || t.k !== kind || !isFederatedProvider(t.p) || t.e <= Date.now()) {
      throw federatedProblem.stateInvalid();
    }
    return t;
  }

  /**
   * The verified identity of a sign-up ticket (`POST /v1/signup/federated`): only one whose email the provider
   * verified (a ticket is only made for one).
   */
  async signupIdentity(ticket: string): Promise<FederatedIdentity & { email: string }> {
    const t = await this.openTicket(ticket, 'signup');
    if (!t.ev || !t.em) throw federatedProblem.emailUnverified(t.p);
    return { provider: t.p, subject: t.sub, email: t.em, emailVerified: true, name: t.nm };
  }

  // ------------------------------------------------------------------------------------- start

  /**
   * The first step: a new state, nonce and PKCE verifier, sealed into the flow cookie, and the provider's URL the
   * browser goes to. `link` needs the browser session it is bound to (and the password again, see {@link startLink}).
   */
  async start(
    providerInput: string,
    intent: FederatedIntent,
    client: ClientInfo,
    opts: { tenantSlug?: string; sessionId?: string } = {},
  ): Promise<{ body: { authorization_url: string; provider: FederatedProvider }; cookie: string }> {
    const { flow, url } = await this.begin(providerInput, intent, client, opts);
    return {
      body: { authorization_url: url, provider: flow.p },
      cookie: this.flowCookie(await this.seal(flow, FLOW_CONTEXT), FLOW_TTL_MS / 1000),
    };
  }

  /**
   * ED-105, the phone: the same start, with the phone's authorization request sealed into the flow. No cookie: the
   * sealed flow is in the answer, and the app sends it back with the provider's code
   * (`POST /v1/auth/mobile/federated/callback`). The `state` starts with `MOBILE_FEDERATED_STATE_PREFIX` (`m.`, shared with the web page and the app), so the web
   * callback page hands the provider's answer to the app.
   */
  async startMobile(
    providerInput: string,
    mobile: MobileAuthRequest,
    client: ClientInfo,
    opts: { tenantSlug?: string } = {},
  ): Promise<{
    authorization_url: string;
    provider: FederatedProvider;
    flow: string;
    expires_in: number;
  }> {
    const { flow, url } = await this.begin(providerInput, 'sign_in', client, { ...opts, mobile });
    return {
      authorization_url: url,
      provider: flow.p,
      flow: await this.seal(flow, FLOW_CONTEXT_MOBILE),
      expires_in: FLOW_TTL_MS / 1000,
    };
  }

  /** A new flow (state, nonce, PKCE verifier) and the provider's URL, after the throttle and the hostname check. */
  private async begin(
    providerInput: string,
    intent: FederatedIntent,
    client: ClientInfo,
    opts: { tenantSlug?: string; sessionId?: string; mobile?: MobileAuthRequest },
  ): Promise<{ flow: Flow; url: string }> {
    const s = this.settings(providerInput);
    const bucket = `federated-start:ip:${client.ip ?? 'unknown'}`;
    const wait = await this.throttle.blockedFor(bucket, START_MAX_PER_IP);
    if (wait > 0) {
      await this.securityLog.record({
        eventType: 'throttled',
        client,
        detail: { reason: 'federated_start', provider: s.provider },
      });
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many sign-ins from this address. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    await this.throttle.hit(bucket);
    const hostSlug = tenantSlugFromHost(client.host ?? undefined, this.config.TENANT_HOST_SUFFIX);
    if (hostSlug && opts.tenantSlug && opts.tenantSlug !== hostSlug) {
      throw problem.forbidden('The hostname does not match the requested workspace.');
    }
    const slug = opts.tenantSlug ?? hostSlug ?? undefined;
    const flow: Flow = {
      v: 1,
      p: s.provider,
      i: intent,
      s: `${opts.mobile ? MOBILE_FEDERATED_STATE_PREFIX : ''}${randomValue()}`,
      n: randomValue(),
      c: randomValue(),
      e: Date.now() + FLOW_TTL_MS,
      ...(slug && intent !== 'link' ? { t: slug } : {}),
      ...(intent === 'link' && opts.sessionId ? { sid: opts.sessionId } : {}),
      ...(opts.mobile ? { m: opts.mobile } : {}),
    };
    const url = authorizationUrl(s, {
      redirectUri: this.redirectUri(s.provider),
      state: flow.s,
      nonce: flow.n,
      codeVerifier: flow.c,
    });
    return { flow, url };
  }

  /** Account > Security: link a provider to the signed-in login, after the password (or a TOTP code) again. */
  async startLink(
    auth: AuthContext,
    providerInput: string,
    reauth: ReauthBody,
    client: ClientInfo,
  ): Promise<{ body: { authorization_url: string; provider: FederatedProvider }; cookie: string }> {
    this.assertBrowserSession(auth);
    this.settings(providerInput);
    await this.account.reauthenticate(auth, reauth, client);
    return this.start(providerInput, 'link', client, { sessionId: auth.sessionId! });
  }

  private assertBrowserSession(auth: AuthContext): void {
    if (auth.method !== 'session' || !auth.sessionId) {
      throw problem.forbidden('Link a sign-in provider from the web app.');
    }
  }

  // ---------------------------------------------------------------------------------- the callback

  /**
   * Checks the callback against the sealed flow (the browser's flow cookie, or the phone's `flow`, ED-105) and the
   * provider (code exchange, ID token), counting failures per address like failed sign-ins. Returns the verified
   * identity and the flow. A phone's flow names its provider itself (`provider` null) and is used once: a second
   * callback with it is refused before anything reaches the provider (the browser's cookie is cleared instead).
   */
  private async verifyCallback(
    body: { provider: string | null; code: string; state: string },
    sealed: { raw: string | null; mobile: boolean },
    client: ClientInfo,
    intents: readonly FederatedIntent[],
  ): Promise<{ identity: FederatedIdentity; flow: Flow; refund: () => Promise<void> }> {
    const flow = sealed.raw
      ? await this.unseal<Flow>(sealed.raw, sealed.mobile ? FLOW_CONTEXT_MOBILE : FLOW_CONTEXT)
      : null;
    const named = body.provider ?? (flow && isFederatedProvider(flow.p) ? flow.p : null);
    const s = named ? this.settings(named) : null;
    const ipBucket = `federated:ip:${client.ip ?? 'unknown'}`;
    const reserved = await this.throttle.attempt([
      { bucket: ipBucket, max: this.config.LOGIN_MAX_FAILURES_PER_IP },
    ]);
    if (!reserved.ok) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many failed sign-ins from this address. Try again later.',
        headers: { 'Retry-After': String(reserved.wait) },
      });
    }
    const fail = async (reason: string, email?: string | null) => {
      await this.securityLog.record({
        eventType: 'login_failed',
        ...(email ? { subject: email } : {}),
        client,
        detail: { method: s?.provider ?? 'unknown', reason },
      });
    };
    const stateOk =
      flow !== null &&
      s !== null &&
      flow.v === 1 &&
      flow.p === s.provider &&
      Boolean(flow.m) === sealed.mobile &&
      intents.includes(flow.i) &&
      flow.e > Date.now() &&
      typeof flow.s === 'string' &&
      flow.s.length === body.state.length &&
      timingSafeEqual(Buffer.from(flow.s), Buffer.from(body.state));
    if (!stateOk || !flow || !s) {
      await fail(!flow ? 'no-flow' : 'state');
      throw federatedProblem.stateInvalid();
    }
    // ED-105: the phone's flow works once (a record that lives as long as the flow could)
    if (
      sealed.mobile &&
      !(await this.throttle.lease(usedFlowBucket(flow.s), FLOW_TTL_MS + 60_000))
    ) {
      await fail('replay');
      throw federatedProblem.stateInvalid();
    }
    let identity: FederatedIdentity;
    try {
      const idToken = await exchangeCode(
        s,
        { code: body.code, redirectUri: this.redirectUri(s.provider), codeVerifier: flow.c },
        (...a) => this.fetcher(...a),
      );
      identity = await verifyIdToken(idToken, s, this.jwksOf(s), { nonce: flow.n });
    } catch (err) {
      if (err instanceof ProviderUnavailable) {
        await reserved.refund();
        await fail(`provider-unavailable: ${err.reason}`);
        throw federatedProblem.providerError(s.provider);
      }
      if (err instanceof IdTokenError) {
        await fail(err.reason);
        throw federatedProblem.tokenInvalid();
      }
      throw err;
    }
    return { identity, flow, refund: () => reserved.refund() };
  }

  /**
   * The provider sent the person back (`POST /v1/auth/federated/callback`): sign in (or the organisation choice, or
   * the second factor), or the sign-up form for a verified email with no account. The flow cookie is used up.
   */
  async callback(
    body: { provider: string; code: string; state: string },
    cookieHeader: string | undefined,
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const { identity, flow, refund } = await this.verifyCallback(
      body,
      { raw: this.flowFrom(cookieHeader), mobile: false },
      client,
      ['sign_in', 'sign_up'],
    );
    return this.signInIdentity(identity, client, flow.t, refund, { intent: flow.i });
  }

  /**
   * ED-105, the phone (`POST /v1/auth/mobile/federated/callback`): the sealed flow of {@link startMobile} with the
   * provider's `code` and `state`, which the web callback page handed to the app. The same checks as the browser's
   * callback; the flow works once. The answers are those of `POST /v1/auth/mobile/authorize`: the phone's one-time
   * code, `mfa_required` (then `POST /v1/auth/mobile/authorize/mfa`) or the organisation choice (then
   * `POST /v1/auth/mobile/federated/continue`). No sign-up on the phone.
   */
  async callbackMobile(
    body: { flow: string; code: string; state: string },
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const { identity, flow, refund } = await this.verifyCallback(
      { provider: null, code: body.code, state: body.state },
      { raw: body.flow, mobile: true },
      client,
      ['sign_in'],
    );
    return this.signInIdentity(identity, client, flow.t, refund, { mobile: flow.m! });
  }

  /** `tenant_selection_required` answered with a ticket: the organisation chosen (`POST /v1/auth/federated/continue`). */
  async continueWithTicket(
    body: { ticket: string; tenant_slug: string },
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const t = await this.openTicket(body.ticket, 'signin');
    // ED-105: a phone's ticket only finishes on the phone (`continueMobile`), and the other way round
    if (t.m) throw federatedProblem.stateInvalid();
    return this.continueTicket(t, body.tenant_slug, client);
  }

  /** ED-105: the organisation choice of a phone's sign-in (`POST /v1/auth/mobile/federated/continue`). */
  async continueMobile(
    body: { ticket: string; tenant_slug: string },
    client: ClientInfo,
  ): Promise<AuthResult<LoginResponseDto>> {
    const t = await this.openTicket(body.ticket, 'signin');
    if (!t.m) throw federatedProblem.stateInvalid();
    return this.continueTicket(t, body.tenant_slug, client, t.m);
  }

  private async continueTicket(
    t: Ticket,
    tenantSlug: string,
    client: ClientInfo,
    mobile?: MobileAuthRequest,
  ): Promise<AuthResult<LoginResponseDto>> {
    if (t.t && t.t !== tenantSlug) {
      throw problem.forbidden('The hostname does not match the requested workspace.');
    }
    const identity: FederatedIdentity = {
      provider: t.p,
      subject: t.sub,
      email: t.em,
      emailVerified: t.ev,
      name: t.nm,
    };
    return this.signInIdentity(identity, client, tenantSlug, async () => undefined, {
      chosen: true,
      ...(mobile ? { mobile } : {}),
    });
  }

  private async signInIdentity(
    identity: FederatedIdentity,
    client: ClientInfo,
    tenantSlug: string | undefined,
    succeeded: () => Promise<void>,
    opts: { chosen?: boolean; intent?: FederatedIntent; mobile?: MobileAuthRequest } = {},
  ): Promise<AuthResult<LoginResponseDto>> {
    const { chosen = false, intent = 'sign_in', mobile } = opts;
    let candidates = await this.candidates(identity);
    if (tenantSlug) candidates = candidates.filter((c) => c.tenantSlug === tenantSlug);

    if (candidates.length === 0) {
      await this.securityLog.record({
        eventType: 'login_failed',
        ...(identity.email ? { subject: identity.email } : {}),
        client,
        detail: {
          method: identity.provider,
          reason: identity.emailVerified ? 'no-account' : 'not-linked',
        },
      });
      // the right identity, but nothing to sign in to: not a guess, so not counted
      await succeeded();
      // no sign-up on the phone (ED-105): it is offered on the website only
      if (
        identity.emailVerified &&
        identity.email &&
        !tenantSlug &&
        !mobile &&
        this.serviceSettings.signupEnabled
      ) {
        const { ticket, expiresAt } = await this.ticketFor('signup', identity);
        return {
          body: {
            status: 'signup_details_required',
            federated: {
              provider: identity.provider,
              ticket,
              ticket_expires_at: expiresAt.toISOString(),
              email: identity.email,
              display_name: identity.name,
            },
          },
        };
      }
      // the sign-up page: an email the provider did not verify is never taken (sign up with the email instead)
      if (intent === 'sign_up' && !tenantSlug)
        throw federatedProblem.emailUnverified(identity.provider);
      throw federatedProblem.notLinked(identity.provider);
    }
    await succeeded();

    const usable = candidates.filter((c) => c.tenantStatus === 'active');
    if (usable.length === 0) {
      await this.securityLog.record({
        eventType: 'tenant_inactive',
        tenantId: candidates[0]!.tenantId,
        ...(identity.email ? { subject: identity.email } : {}),
        client,
      });
      throw authProblem.tenantInactive();
    }
    if (usable.length > 1 && !chosen) {
      const tenants = await Promise.all(
        usable.map(async (c) => ({
          slug: c.tenantSlug,
          name:
            (
              await this.tenancy.withTenantTx({ tenantId: c.tenantId }, (trx) =>
                trx.tenant.findUnique({ where: { id: c.tenantId }, select: { name: true } }),
              )
            )?.name ?? c.tenantSlug,
        })),
      );
      const { ticket, expiresAt } = await this.ticketFor('signin', identity, tenantSlug, mobile);
      return {
        body: {
          status: 'tenant_selection_required',
          tenants,
          federated: {
            provider: identity.provider,
            ticket,
            ticket_expires_at: expiresAt.toISOString(),
            email: identity.email,
            display_name: identity.name,
          },
        },
      };
    }
    if (usable.length > 1) throw federatedProblem.stateInvalid();
    const login = usable[0]!;
    if (login.via === 'email') await this.linkVerifiedEmail(login, identity);
    const signedIn = await this.auth.signInLogin(login, client, identity.provider, mobile);
    if (signedIn === 'inactive') throw federatedProblem.notLinked(identity.provider);
    return signedIn;
  }

  /**
   * The logins this identity may sign in to: those it is linked to, and (provider-verified email only) the active
   * logins with a password of that email in organisations where this provider identity is not linked yet and the
   * login has no other account of the provider linked. A login without a password is an open invitation, never
   * signed in to here.
   */
  private async candidates(identity: FederatedIdentity): Promise<Candidate[]> {
    const linked = await this.identityDb.tx(
      (itx) =>
        itx.$queryRaw<Array<{ tenant_id: string; user_id: string; slug: string; status: string }>>`
        select ei.tenant_id::text as tenant_id, ei.user_id::text as user_id, td.slug, td.status
          from identity.external_identity ei
          join identity.tenant_directory td on td.tenant_id = ei.tenant_id
          join identity.login_identity li on li.tenant_id = ei.tenant_id and li.user_id = ei.user_id
                                         and li.status = 'active'
          join identity.credential c on c.tenant_id = ei.tenant_id and c.user_id = ei.user_id
         where ei.provider = ${identity.provider} and ei.subject = ${identity.subject}
         order by td.created_at`,
    );
    const found: Candidate[] = linked.map((r) => ({
      tenantId: r.tenant_id,
      userId: r.user_id,
      tenantSlug: r.slug,
      tenantStatus: r.status,
      via: 'linked',
    }));
    if (!identity.emailVerified || !identity.email) return found;
    const byEmail = await this.identityDb.tx(
      (itx) =>
        itx.$queryRaw<Array<{ tenant_id: string; user_id: string; slug: string; status: string }>>`
        select li.tenant_id::text as tenant_id, li.user_id::text as user_id, td.slug, td.status
          from identity.login_identity li
          join identity.tenant_directory td on td.tenant_id = li.tenant_id
          join identity.credential c on c.tenant_id = li.tenant_id and c.user_id = li.user_id
         where li.email_lower = ${identity.email} and li.status = 'active'
           and not exists (select 1 from identity.external_identity ei
                            where ei.tenant_id = li.tenant_id and ei.provider = ${identity.provider}
                              and (ei.subject = ${identity.subject} or ei.user_id = li.user_id))
         order by td.created_at`,
    );
    for (const r of byEmail) {
      found.push({
        tenantId: r.tenant_id,
        userId: r.user_id,
        tenantSlug: r.slug,
        tenantStatus: r.status,
        via: 'email',
      });
    }
    return found;
  }

  /** The first sign-in with a provider-verified email: the login of that email is linked (and audited). */
  private async linkVerifiedEmail(login: Candidate, identity: FederatedIdentity): Promise<void> {
    await this.tenancy.withTenantTx(
      { tenantId: login.tenantId, actorId: login.userId },
      async (trx) => {
        await this.audit.write(trx, {
          action: 'auth.federated_identity.linked',
          entityType: 'user',
          entityId: login.userId,
          meta: { provider: identity.provider, linked_via: 'verified_email' },
        });
        await this.identityDb.tx(
          (itx) =>
            itx.$executeRaw`
            insert into identity.external_identity
                   (provider, subject, tenant_id, user_id, email, linked_via)
            values (${identity.provider}, ${identity.subject}, ${login.tenantId}::uuid, ${login.userId}::uuid,
                    ${identity.email}, 'verified_email')
            on conflict do nothing`,
        );
      },
    );
  }

  // ------------------------------------------------------------------------- Account > Security

  /** The signed-in login's linked providers, and the providers this server offers. */
  async list(auth: AuthContext) {
    const rows = await this.identityDb.tx((itx) =>
      itx.external_identity.findMany({
        where: { tenant_id: auth.tenantId, user_id: auth.userId },
        orderBy: { created_at: 'asc' },
        select: { provider: true, email: true, linked_via: true, created_at: true },
      }),
    );
    return {
      data: rows
        .filter((r) => isFederatedProvider(r.provider))
        .map((r) => ({
          provider: r.provider as FederatedProvider,
          email: r.email,
          linked_via: (r.linked_via ?? 'account') as 'account' | 'verified_email' | 'signup',
          linked_at: r.created_at.toISOString(),
        })),
      providers: this.providers().data,
    };
  }

  /** The provider sent the person back from Account > Security: the identity is linked to the signed-in login. */
  async completeLink(
    auth: AuthContext,
    body: { provider: string; code: string; state: string },
    cookieHeader: string | undefined,
    client: ClientInfo,
  ) {
    this.assertBrowserSession(auth);
    const { identity, flow, refund } = await this.verifyCallback(
      body,
      { raw: this.flowFrom(cookieHeader), mobile: false },
      client,
      ['link'],
    );
    if (flow.sid !== auth.sessionId) {
      throw federatedProblem.stateInvalid();
    }
    await refund();
    const existing = await this.identityDb.tx((itx) =>
      itx.external_identity.findMany({
        where: {
          tenant_id: auth.tenantId,
          provider: identity.provider,
          OR: [{ subject: identity.subject }, { user_id: auth.userId }],
        },
        select: { subject: true, user_id: true },
      }),
    );
    if (existing.some((e) => e.subject === identity.subject && e.user_id === auth.userId)) {
      return this.list(auth);
    }
    if (existing.some((e) => e.subject === identity.subject)) {
      throw federatedProblem.alreadyLinked(
        `This ${NAMES[identity.provider]} account is already linked to another account of this organisation.`,
      );
    }
    if (existing.length > 0) {
      throw federatedProblem.alreadyLinked(
        `Another ${NAMES[identity.provider]} account is linked to your account. Unlink it first.`,
      );
    }
    await this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.userId },
      async (trx) => {
        await this.audit.write(trx, {
          action: 'auth.federated_identity.linked',
          entityType: 'user',
          entityId: auth.userId,
          meta: { provider: identity.provider, linked_via: 'account' },
        });
        await this.identityDb.tx((itx) =>
          itx.external_identity.create({
            data: {
              provider: identity.provider,
              subject: identity.subject,
              tenant_id: auth.tenantId,
              user_id: auth.userId,
              email: identity.email,
              linked_via: 'account',
            },
          }),
        );
      },
    );
    return this.list(auth);
  }

  /**
   * Unlinks a provider from the signed-in login. Allowed while another way to sign in remains: every login keeps
   * its password (ED-98), so the password always does; a login without one (an administrator changed its email,
   * ED-65) is refused.
   */
  async unlink(auth: AuthContext, providerInput: string): Promise<void> {
    if (!isFederatedProvider(providerInput)) throw problem.notFound('Not linked.');
    const provider = providerInput;
    await this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.userId },
      async (trx) => {
        const hasPassword = await this.identityDb.tx((itx) =>
          itx.credential.count({ where: { tenant_id: auth.tenantId, user_id: auth.userId } }),
        );
        if (hasPassword === 0) {
          throw problem.conflict(
            'This is your only way to sign in. Set a password first (Forgot password), then unlink.',
          );
        }
        const linked = await this.identityDb.tx((itx) =>
          itx.external_identity.count({
            where: { tenant_id: auth.tenantId, user_id: auth.userId, provider },
          }),
        );
        if (linked === 0) throw problem.notFound('Not linked.');
        await this.audit.write(trx, {
          action: 'auth.federated_identity.unlinked',
          entityType: 'user',
          entityId: auth.userId,
          meta: { provider },
        });
        await this.identityDb.tx((itx) =>
          itx.external_identity.deleteMany({
            where: { tenant_id: auth.tenantId, user_id: auth.userId, provider },
          }),
        );
      },
    );
  }
}
