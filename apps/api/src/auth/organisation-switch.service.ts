import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ControlPlaneService, TenantInactiveError } from '../control-plane/index.js';
import { IdentityDb, IdentityLookupService, type LoginCandidate } from '../identity/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import { AUDIT_WRITER, type AuditWriter } from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { loadGrants, lowerEmail, tenantSlugFromHost } from './access-data.js';
import type { AuthContext, ClientInfo } from './auth-context.js';
import { type UserDto, userDto } from './auth.dto.js';
import type { AuthResult } from './auth.service.js';
import type { SwitchOrganisationBody } from './auth.schemas.js';
import { MfaService } from './mfa.service.js';
import { type MobileTokenResponse, MobileTokenService } from './mobile-token.service.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService } from './session.service.js';
import { ThrottleService, type ThrottleTicket } from './throttle.service.js';

/** The sign-in challenge's cap (auth.service `MFA_CHALLENGE_MAX_ATTEMPTS`), per source sign-in of a switch. */
const SWITCH_MAX_ATTEMPTS_PER_SIGN_IN = 5;

/** `OrganisationChoice` of the contract. */
export interface OrganisationChoiceDto {
  slug: string;
  name: string;
  current: boolean;
  /** Switching there asks for that login's own second factor (TOTP or a recovery code). */
  mfa_required: boolean;
}

const MFA_METHODS = ['totp', 'recovery_code'] as const;

type MfaStep = { status: 'mfa_required'; mfa: { methods: string[] } };

export type SwitchResponseDto =
  | {
      status: 'authenticated';
      csrf_token: string;
      user: UserDto;
      tenant: { slug: string; name: string };
    }
  | MfaStep;

export type MobileSwitchResponseDto =
  { status: 'authenticated'; tokens: MobileTokenResponse } | MfaStep;

/** A login of the caller's email in another organisation that a switch may reach. */
export interface ReachableLogin {
  tenantId: string;
  userId: string;
  slug: string;
  name: string;
  mfa: boolean;
}

/**
 * Switch organisation (M4-TOPS-02, ED-59). A person whose email has logins in several organisations
 * moves from a live sign-in in one to a NEW sign-in in another (a browser session, or a phone's token
 * pair) without typing the password again; the old sign-in ends.
 *
 * The rules (each has a test in test/auth/organisation-switch.e2e.test.ts):
 *  - only a signed-in person (browser session or phone; never an API key), from a full session (a
 *    session limited by a pending MFA enrolment is refused by the guard), never on a tenant hostname;
 *  - only to a login of the SAME email that is active, whose user is active, whose organisation is
 *    active, that has a password (the person accepted the invitation or reset it from their mailbox:
 *    a login an administrator created but nobody took up is not reachable) and is not locked;
 *    anything else answers `404`, the same as an organisation that does not exist;
 *  - the target login's own second factor when it has one (TOTP or a recovery code of THAT login),
 *    throttled like the sign-in's; the source's MFA proves nothing there;
 *  - the new sign-in never outlives the one it replaces (absolute end carried over), so switching
 *    back and forth cannot keep a person signed in past their sign-in's limit;
 *  - audited in both organisations (`auth.organisation.switched_out` in the source, `..._in` in the
 *    target; neither names the other organisation, the shared `request_id` links them) and once in the
 *    control-plane security log with both tenant ids.
 */
@Injectable()
export class OrganisationSwitchService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityLookupService,
    private readonly identityDb: IdentityDb,
    private readonly controlPlane: ControlPlaneService,
    private readonly sessions: SessionService,
    private readonly mobileTokens: MobileTokenService,
    private readonly mfa: MfaService,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------------------------------ list

  /** The caller's organisations: the current one and every one a switch can reach, by name. */
  async list(auth: AuthContext, client: ClientInfo): Promise<{ data: OrganisationChoiceDto[] }> {
    const current: OrganisationChoiceDto = {
      slug: auth.tenantSlug ?? '',
      name: await this.tenantName(auth.tenantId, auth.tenantSlug ?? ''),
      current: true,
      mfa_required: false,
    };
    // On an organisation's own hostname a session of another organisation would not work: no switch.
    if (this.hostSlug(client)) return { data: [current] };
    const others: OrganisationChoiceDto[] = [];
    for (const candidate of await this.candidates(auth)) {
      const target = await this.reachable(candidate);
      if (target) {
        others.push({
          slug: target.slug,
          name: target.name,
          current: false,
          mfa_required: target.mfa,
        });
      }
    }
    others.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
    return { data: [current, ...others] };
  }

  /**
   * ED-80 ("Delete my account", all my logins): the logins of the caller's email in OTHER organisations that a
   * switch could reach (the same rules: active, taken up, not locked, organisation active), by name. None on an
   * organisation's own hostname.
   */
  async reachableLogins(auth: AuthContext, client: ClientInfo): Promise<ReachableLogin[]> {
    if (this.hostSlug(client)) return [];
    const out: ReachableLogin[] = [];
    for (const candidate of await this.candidates(auth)) {
      const target = await this.reachable(candidate);
      if (target) out.push(target);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  }

  // ---------------------------------------------------------------------------------- switch

  async switchBrowser(
    auth: AuthContext,
    body: SwitchOrganisationBody,
    client: ClientInfo,
  ): Promise<AuthResult<SwitchResponseDto>> {
    if (auth.method !== 'session' || !auth.sessionId || !auth.session) {
      throw problem.forbidden('Switching organisation here needs a browser session.');
    }
    const target = await this.resolve(auth, body.tenant_slug, client);
    const absoluteEnd = auth.session.absoluteExpiresAt;
    const outcome = await this.enter(auth, target, body, client, async (_trx, mfaVerified) => {
      const session = await this.identityDb.tx((itx) =>
        this.sessions.create(itx, {
          tenantId: target.tenantId,
          userId: target.userId,
          mfaVerified,
          ip: client.ip,
          userAgent: client.userAgent,
          absoluteExpiresAt: absoluteEnd,
        }),
      );
      return { sessionId: session.id, session };
    });
    if (outcome.kind === 'mfa') return { body: mfaStep() };
    await this.leave(auth, target, 'browser', client);
    return {
      body: {
        status: 'authenticated',
        csrf_token: outcome.created.session.csrfToken,
        user: outcome.user,
        tenant: { slug: target.slug, name: target.name },
      },
      cookie: this.sessions.cookieFor(
        outcome.created.session.token,
        outcome.created.session.absoluteExpiresAt,
      ),
    };
  }

  async switchMobile(
    auth: AuthContext,
    body: SwitchOrganisationBody,
    client: ClientInfo,
  ): Promise<MobileSwitchResponseDto> {
    if (auth.method !== 'mobile' || !auth.sessionId || !auth.session) {
      throw problem.forbidden('Switching organisation here needs the mobile app.');
    }
    const sessionId = auth.sessionId;
    const phone = await this.identityDb.tx((itx) =>
      itx.session.findUnique({
        where: { id: sessionId },
        select: { client_id: true, device_id: true, device_name: true, device_platform: true },
      }),
    );
    if (!phone?.client_id || !phone.device_id) throw authProblem.deviceSignedOut();
    const target = await this.resolve(auth, body.tenant_slug, client);
    const notAfter = auth.session.absoluteExpiresAt;
    const outcome = await this.enter(auth, target, body, client, async (trx, mfaVerified) => {
      const signIn = await this.mobileTokens.signInBySwitch(trx, {
        tenantId: target.tenantId,
        userId: target.userId,
        mfaVerified,
        clientId: phone.client_id!,
        device: {
          id: phone.device_id!,
          name: phone.device_name,
          platform: (phone.device_platform ?? 'other') as 'ios' | 'android' | 'other',
        },
        client,
        notAfter,
      });
      return { ...signIn, device_platform: phone.device_platform };
    });
    if (outcome.kind === 'mfa') return mfaStep();
    await this.leave(auth, target, 'mobile', client);
    const { created } = outcome;
    return {
      status: 'authenticated',
      tokens: this.mobileTokens.tokenResponse(
        created.pair,
        created.sessionId,
        created.idleExpiresAt,
        {
          user: outcome.user,
          tenant: { id: target.tenantId, slug: target.slug, name: target.name },
        },
      ),
    };
  }

  /**
   * ED-78 (2026-12-09): checked BEFORE a signed-in person's new organisation is created or an invitation is joined
   * from the app (both end in `switchBrowser`): a browser session, and not an organisation's own hostname.
   */
  assertBrowserSwitchPossible(auth: AuthContext, client: ClientInfo): void {
    if (auth.method !== 'session' || !auth.sessionId || !auth.session) {
      throw problem.forbidden('Creating or joining an organisation here needs a browser session.');
    }
    if (this.hostSlug(client)) {
      throw problem.forbidden(
        "Creating or joining another organisation is not available on an organisation's own web address. Use the main address.",
      );
    }
  }

  /**
   * 0.8.6 (AUDIT B.129, lawyer brief F-6): the acceptances of the Terms of Service and the Privacy policy kept on the
   * caller's logins: the current one and every login of the same email in another organisation (`login_identity`,
   * whatever the organisation's status: an acceptance is the person's, wherever it was recorded). Each is read in its
   * own organisation's transaction (the app role under RLS, as {@link list} reads the names): nothing is widened.
   */
  async termsAcceptances(auth: AuthContext): Promise<Array<{ acceptedAt: Date; version: string }>> {
    const logins = new Map<string, string>([[auth.tenantId, auth.userId]]);
    for (const c of await this.identity.findLoginCandidates(lowerEmail(auth.user.email))) {
      if (!logins.has(c.tenantId)) logins.set(c.tenantId, c.userId);
    }
    const out: Array<{ acceptedAt: Date; version: string }> = [];
    for (const [tenantId, userId] of logins) {
      const row = await this.tenancy.withTenantTx({ tenantId, locationScope: null }, (trx) =>
        trx.user_account.findUnique({
          where: { id: userId },
          select: { terms_accepted_at: true, terms_version: true },
        }),
      );
      if (row?.terms_accepted_at && row.terms_version) {
        out.push({ acceptedAt: row.terms_accepted_at, version: row.terms_version });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------------- internals

  /**
   * The target of a switch, or `404` (no login there, disabled, never taken up, locked, organisation
   * suspended or unknown: all look the same). `409` for the organisation the caller is already in.
   */
  private async resolve(
    auth: AuthContext,
    slug: string,
    client: ClientInfo,
  ): Promise<ReachableLogin> {
    if (this.hostSlug(client)) {
      throw problem.forbidden(
        "Switching organisation is not available on an organisation's own web address. Use the main address.",
      );
    }
    if (slug === auth.tenantSlug) {
      throw problem.conflict('You are already signed in to this organisation.');
    }
    const candidate = (await this.candidates(auth)).find((c) => c.tenantSlug === slug);
    const target = candidate ? await this.reachable(candidate) : null;
    if (!target) {
      await this.securityLog.record({
        eventType: 'other',
        tenantId: auth.tenantId,
        subject: lowerEmail(auth.user.email),
        client,
        detail: { event: 'organisation_switch_refused', target_slug: slug },
      });
      throw problem.notFound('You have no sign-in in that organisation.');
    }
    return target;
  }

  /** Active logins of the caller's email in OTHER organisations (whatever their tenant status). */
  private async candidates(auth: AuthContext): Promise<LoginCandidate[]> {
    const all = await this.identity.findLoginCandidates(lowerEmail(auth.user.email));
    return all.filter((c) => c.tenantId !== auth.tenantId);
  }

  /** The login, if a switch may reach it (see the class comment), with what the list shows. */
  private async reachable(c: LoginCandidate): Promise<ReachableLogin | null> {
    if (c.tenantStatus !== 'active') return null;
    try {
      await this.controlPlane.assertTenantActive(c.tenantId);
    } catch (err) {
      if (err instanceof TenantInactiveError) return null;
      throw err;
    }
    // Explicit `locationScope: null`: the caller's location scope belongs to the source organisation.
    return this.tenancy.withTenantTx({ tenantId: c.tenantId, locationScope: null }, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id: c.userId } });
      if (!user || user.archived_at || user.status !== 'active') return null;
      const credential = await this.identityDb.tx((itx) =>
        itx.credential.findUnique({
          where: { tenant_id_user_id: { tenant_id: c.tenantId, user_id: c.userId } },
          select: { locked_until: true },
        }),
      );
      if (!credential) return null;
      if (credential.locked_until && credential.locked_until.getTime() > Date.now()) return null;
      const tenant = await trx.tenant.findUnique({
        where: { id: c.tenantId },
        select: { name: true },
      });
      return {
        tenantId: c.tenantId,
        userId: c.userId,
        slug: c.tenantSlug,
        name: tenant?.name ?? c.tenantSlug,
        mfa:
          user.mfa_enabled &&
          (await this.identityDb.tx((itx) => this.mfa.hasActiveFactor(itx, user.id))),
      };
    });
  }

  /**
   * The target's half, in ONE transaction of the target tenant: the login is checked again (it may have
   * changed since the list), the second factor when it has one, then the new sign-in and its audit row. The
   * factor's code and the new sign-in are rows of the sign-in pool (ED-61): the code is spent first, the new
   * session or token pair is written before the audit row and handed out only when both committed.
   */
  private async enter<C extends { sessionId: string }>(
    auth: AuthContext,
    target: ReachableLogin,
    body: SwitchOrganisationBody,
    client: ClientInfo,
    create: (trx: Tx, mfaVerified: boolean) => Promise<C>,
  ): Promise<{ kind: 'mfa' } | { kind: 'ok'; created: C; user: UserDto }> {
    const acctBucket = `mfa:acct:${target.userId}`;
    const ipBucket = `mfa:ip:${client.ip ?? 'unknown'}`;
    // The switch has no challenge row of its own: the source sign-in is the challenge, and it gets the sign-in
    // challenge's cap of attempts, whatever the target (review 2026-12-16, M1).
    const sourceBucket = `mfa:switch:${auth.sessionId ?? 'none'}`;
    // Every code is reserved in the three counters BEFORE it is checked (review 2026-12-16, M1): parallel guesses
    // are counted one by one, so no more than the limit are ever evaluated.
    let reserved: ThrottleTicket | null = null;
    if (body.code !== undefined) {
      const r = await this.throttle.attempt([
        { bucket: acctBucket, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT },
        { bucket: sourceBucket, max: SWITCH_MAX_ATTEMPTS_PER_SIGN_IN },
        { bucket: ipBucket, max: this.config.LOGIN_MAX_FAILURES_PER_IP },
      ]);
      if (!r.ok) {
        if (r.index < 2) throw authProblem.accountLocked(r.wait);
        throw new ApiProblem({
          code: 'too-many-requests',
          detail: 'Too many failed attempts from this address. Try again later.',
          headers: { 'Retry-After': String(r.wait) },
        });
      }
      reserved = r;
    }

    const outcome = await this.tenancy.withTenantTx(
      { tenantId: target.tenantId, actorId: target.userId, locationScope: null },
      async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id: target.userId } });
        if (!user || user.archived_at || user.status !== 'active') return { kind: 'gone' as const };
        const needsMfa =
          user.mfa_enabled &&
          (await this.identityDb.tx((itx) => this.mfa.hasActiveFactor(itx, user.id)));
        let mfaMethod: string | null = null;
        if (needsMfa) {
          if (body.method === undefined || body.code === undefined) return { kind: 'mfa' as const };
          const who = { id: user.id, tenantId: target.tenantId };
          const code = body.code;
          const ok = await this.identityDb.tx((itx) =>
            body.method === 'totp'
              ? this.mfa.verifyTotp(itx, who, code.replace(/\s+/g, ''), 'active')
              : this.mfa.consumeRecoveryCode(itx, who, code.trim()),
          );
          if (!ok) return { kind: 'invalid' as const };
          mfaMethod = body.method;
        }
        const updated = await trx.user_account.update({
          where: { id: user.id },
          data: { last_login_at: new Date() },
        });
        const created = await create(trx, mfaMethod !== null);
        await this.audit.write(trx, {
          action: 'auth.organisation.switched_in',
          entityType: 'user',
          entityId: user.id,
          meta: {
            session_id: created.sessionId,
            client: auth.method === 'mobile' ? 'mobile' : 'browser',
            mfa_verified: mfaMethod !== null,
            ...(mfaMethod ? { mfa_method: mfaMethod } : {}),
          },
        });
        return {
          kind: 'ok' as const,
          created,
          user: userDto(updated, await loadGrants(trx, user.id)),
        };
      },
    );

    // Only a wrong code stays counted; a right one clears the account's counter.
    if (outcome.kind === 'ok' && reserved) {
      await reserved.refund([ipBucket, sourceBucket]);
      await this.throttle.reset(acctBucket);
    } else if (outcome.kind !== 'invalid') {
      await reserved?.refund();
    }
    if (outcome.kind === 'gone')
      throw problem.notFound('You have no sign-in in that organisation.');
    if (outcome.kind === 'invalid') {
      await this.securityLog.record({
        eventType: 'mfa_failed',
        subject: target.userId,
        tenantId: target.tenantId,
        client,
        detail: { via: 'organisation-switch' },
      });
      throw authProblem.mfaInvalidCode(422);
    }
    return outcome;
  }

  /** The source's half: its sign-in ends, its audit log says so (without naming where the person went). */
  private async leave(
    auth: AuthContext,
    target: ReachableLogin,
    kind: 'browser' | 'mobile',
    client: ClientInfo,
  ): Promise<void> {
    await this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.userId },
      async (trx) => {
        await this.identityDb.tx((itx) =>
          this.sessions.revokeOne(itx, auth.tenantId, auth.userId, auth.sessionId!),
        );
        await this.audit.write(trx, {
          action: 'auth.organisation.switched_out',
          entityType: 'user',
          entityId: auth.userId,
          meta: { session_id: auth.sessionId, client: kind },
        });
      },
    );
    // The control plane links the two (an operator never reads either tenant's audit log).
    await this.securityLog.record({
      eventType: 'other',
      tenantId: target.tenantId,
      subject: lowerEmail(auth.user.email),
      client,
      detail: {
        event: 'organisation_switched',
        from_tenant_id: auth.tenantId,
        to_tenant_id: target.tenantId,
        client: kind,
      },
    });
  }

  private hostSlug(client: ClientInfo): string | null {
    return tenantSlugFromHost(client.host ?? undefined, this.config.TENANT_HOST_SUFFIX);
  }

  private async tenantName(tenantId: string, fallback: string): Promise<string> {
    const tenant = await this.tenancy.withTenantTx({ tenantId, locationScope: null }, (trx) =>
      trx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    );
    return tenant?.name ?? fallback;
  }
}

function mfaStep(): MfaStep {
  return { status: 'mfa_required', mfa: { methods: [...MFA_METHODS] } };
}
