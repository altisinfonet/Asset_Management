import { Inject, Injectable } from '@nestjs/common';
import { dayInZone } from '@assettracker/schemas';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { generateToken, hashToken, IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  type AuditWriter,
  OUTBOX_PUBLISHER,
  type OutboxPublisher,
} from '../ports/index.js';
import {
  assertOwnerLoginUntouched,
  isSalesDemoOwner,
  SalesDemoPolicy,
} from '../sales-demo/policy.js';
import { asBytes, TenancyService, tenantTimeZone, type Tx } from '../tenancy/index.js';
import { loadGrants, lowerEmail } from './access-data.js';
import type { AuthContext, ClientInfo } from './auth-context.js';
import { TOKEN_ENDPOINT_MAX_PER_IP } from './auth.service.js';
import { AuthMailer } from './auth-mailer.service.js';
import type {
  AccountDeletionCancelBody,
  AccountDeletionConfirmBody,
  AccountDeletionRequestBody,
} from './auth.schemas.js';
import { LoginThrottle } from './login-throttle.service.js';
import { MfaService } from './mfa.service.js';
import { OrganisationSwitchService } from './organisation-switch.service.js';
import { PasswordService } from './password.service.js';
import { PolicyService } from './policy.service.js';
import { authProblem } from './problems.js';
import { SecurityLogService } from './security-log.service.js';
import { SessionService } from './session.service.js';
import { ThrottleService, type ThrottleTicket } from './throttle.service.js';

const DAY_MS = 86_400_000;

/** `AccountDeletionPreview` of the contract. */
export interface AccountDeletionPreviewDto {
  last_administrator: boolean;
  mfa_required: boolean;
  items_checked_out: number;
  grace_days: number;
  other_organisations: Array<{ slug: string; name: string; last_administrator: boolean }>;
}

/** `AccountDeletionResult` of the contract. */
export interface AccountDeletionResultDto {
  status: 'scheduled';
  erase_after: string;
  items_checked_out: number;
  other_organisations: Array<{
    slug: string;
    name: string;
    outcome: 'confirmation_sent' | 'last_administrator';
  }>;
}

/** `AccountDeletionStatus` of the contract (an Administrator's view of one login). */
export interface AccountDeletionStatusDto {
  status: 'scheduled';
  requested_by: 'self' | 'administrator';
  requested_at: string;
  erase_after: string;
  items_checked_out: number;
}

export const lastAdministrator = (detail?: string) =>
  new ApiProblem({
    code: 'last-administrator',
    detail:
      detail ??
      'You are the only active Administrator of this organisation. Make someone else Administrator first, or ask support to delete the organisation.',
  });

/** True when `userId` is the organisation's only active Administrator (an organisation-wide `*` grant). */
async function isLastAdministrator(trx: Tx, userId: string): Promise<boolean> {
  const [row] = await trx.$queryRaw<Array<{ me: boolean; others: number }>>`
    with admins as (
      select distinct u.id
        from app.user_account u
        join app.role_assignment ra on ra.user_id = u.id and ra.scope_type = 'tenant'
        join app.role r on r.id = ra.role_id
       where u.status = 'active' and u.archived_at is null and '*' = any (r.permissions))
    select exists (select 1 from admins where id = ${userId}::uuid) as me,
           (select count(*) from admins where id <> ${userId}::uuid)::int as others`;
  return Boolean(row?.me) && Number(row?.others) === 0;
}

/** Items (assets, accessories) still checked out to the person linked to the login. */
async function itemsCheckedOut(trx: Tx, userId: string): Promise<number> {
  const [row] = await trx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n
      from app.assignment a
      join app.person p on p.id = a.person_id
     where p.user_id = ${userId}::uuid and a.checked_in_at is null`;
  return Number(row?.n ?? 0);
}

/**
 * "Delete my account" and an Administrator's deletion of an account (M6-MOBL-02, ED-80).
 *
 * A login is one person's account in ONE organisation. Deleting it, in one tenant transaction of that organisation:
 *  - the login is switched off at once: the user `disabled`, its email lookup `disabled`, every browser session and
 *    phone sign-in revoked, every API key it created revoked (and its lookup row deleted);
 *  - the erasure of the person's personal data (ED-62's person erasure, as the retention role) is scheduled
 *    `ACCOUNT_DELETION_GRACE_DAYS` (7) later: `identity.account_deletion`, which the scheduler's
 *    `account.deletion-erase` job reads;
 *  - audited in the organisation (`user.deletion_requested`: ids and counts, never a name or address) and in the
 *    control-plane security log (`other` / `account_deletion_requested`); the person gets a mail (with a cancel link
 *    when they asked themselves); the Administrators are notified (`user.account_deleted`) when the person asked.
 *
 * Refused for the organisation's only active Administrator (`409 last-administrator`). The person's own request
 * needs the password and, when the login has MFA, a current TOTP code (`403 reauth-failed`, throttled like the
 * sign-in). "All my logins" sends, for each other login of the same email a switch could reach, a confirmation link to
 * that address; nothing changes in those organisations until the link is used (and that login's own second factor
 * given), and no organisation learns about another.
 */
@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly passwords: PasswordService,
    private readonly loginThrottle: LoginThrottle,
    private readonly throttle: ThrottleService,
    private readonly securityLog: SecurityLogService,
    private readonly switcher: OrganisationSwitchService,
    private readonly policy: PolicyService,
    private readonly mailer: AuthMailer,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get graceDays(): number {
    return this.config.ACCOUNT_DELETION_GRACE_DAYS;
  }

  private ownTx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.userId, locationScope: null },
      fn,
    );
  }

  private assertPerson(auth: AuthContext): void {
    if ((auth.method !== 'session' && auth.method !== 'mobile') || !auth.sessionId) {
      throw problem.forbidden('Deleting your account needs a signed-in person (web or phone).');
    }
  }

  // ------------------------------------------------------------------------------- the person

  /** `GET /v1/auth/me/deletion`: what a deletion would do, before the person confirms. */
  async preview(auth: AuthContext, client: ClientInfo): Promise<AccountDeletionPreviewDto> {
    this.assertPerson(auth);
    const own = await this.ownTx(auth, async (trx) => ({
      last: await isLastAdministrator(trx, auth.userId),
      items: await itemsCheckedOut(trx, auth.userId),
    }));
    const mfaRequired = await this.identity.tx((itx) => this.mfa.hasActiveFactor(itx, auth.userId));
    const others = [];
    for (const login of await this.switcher.reachableLogins(auth, client)) {
      const last = await this.tenancy.withTenantTx(
        { tenantId: login.tenantId, locationScope: null },
        (trx) => isLastAdministrator(trx, login.userId),
      );
      others.push({ slug: login.slug, name: login.name, last_administrator: last });
    }
    return {
      last_administrator: own.last,
      mfa_required: mfaRequired,
      items_checked_out: own.items,
      grace_days: this.graceDays,
      other_organisations: others,
    };
  }

  /** `POST /v1/auth/me/deletion`: the signed-in person deletes their own account (and asks for the others). */
  async request(
    auth: AuthContext,
    body: AccountDeletionRequestBody,
    client: ClientInfo,
  ): Promise<{ body: AccountDeletionResultDto; cookie?: string }> {
    this.assertPerson(auth);
    // ED-110: never in the sales demo organisation, before anything is counted or written
    await new SalesDemoPolicy(this.tenancy).assertAllowed(auth, 'account-deletion');
    // checked first: a refusal costs no password attempt (the person sees it on the screen anyway)
    if (await this.ownTx(auth, (trx) => isLastAdministrator(trx, auth.userId))) {
      throw lastAdministrator();
    }
    await this.reauthenticate(auth, body, client);
    const others = body.all_organisations ? await this.switcher.reachableLogins(auth, client) : [];
    const groupId = uuidv7();
    const eraseAfter = new Date(Date.now() + this.graceDays * DAY_MS);
    const cancelToken = generateToken();

    const done = await this.ownTx(auth, async (trx) => {
      // again inside the transaction: another Administrator may have left meanwhile
      if (await isLastAdministrator(trx, auth.userId)) throw lastAdministrator();
      return this.switchOff(trx, {
        tenantId: auth.tenantId,
        userId: auth.userId,
        requestedBy: 'self',
        requestedByUserId: auth.userId,
        groupId,
        eraseAfter,
        cancelToken,
        meta: { all_organisations: body.all_organisations === true, client: auth.method },
      });
    });

    const outcomes: AccountDeletionResultDto['other_organisations'] = [];
    for (const login of others) {
      const outcome = await this.tenancy.withTenantTx(
        { tenantId: login.tenantId, locationScope: null },
        async (trx) => {
          if (await isLastAdministrator(trx, login.userId)) return 'last_administrator' as const;
          // ED-110: the sales demo Owner's login is left alone: no link, not listed in the answer
          if (await isSalesDemoOwner(trx, login.userId)) return null;
          const user = await trx.user_account.findUnique({ where: { id: login.userId } });
          if (!user || user.archived_at || user.status !== 'active') return null;
          const token = generateToken();
          const expiresAt = new Date(
            Date.now() + this.config.ACCOUNT_DELETION_CONFIRM_HOURS * 3_600_000,
          );
          await this.mailer.accountDeletionConfirm({
            to: user.email,
            displayName: user.display_name,
            tenantName: login.name,
            token,
            expiresAt,
            locale: user.locale,
          });
          // ED-61: the identity row last; an older confirmation of the same login is replaced
          await this.identity.tx(async (itx) => {
            await itx.account_deletion.deleteMany({
              where: {
                tenant_id: login.tenantId,
                user_id: login.userId,
                status: 'awaiting_confirmation',
              },
            });
            await itx.account_deletion.create({
              data: {
                id: uuidv7(),
                tenant_id: login.tenantId,
                user_id: login.userId,
                group_id: groupId,
                status: 'awaiting_confirmation',
                requested_by: 'self',
                requested_by_user_id: login.userId,
                token_hash: asBytes(hashToken(token)),
                token_expires_at: expiresAt,
              },
            });
          });
          return 'confirmation_sent' as const;
        },
      );
      if (outcome) outcomes.push({ slug: login.slug, name: login.name, outcome });
    }

    // The control plane links the logins of one request (an operator never reads a tenant's audit log).
    await this.securityLog.record({
      eventType: 'other',
      tenantId: auth.tenantId,
      subject: auth.userId,
      client,
      detail: {
        event: 'account_deletion_requested',
        requested_by: 'self',
        group_id: groupId,
        confirmation_sent_to_tenant_ids: others
          .filter((o) =>
            outcomes.some((x) => x.slug === o.slug && x.outcome === 'confirmation_sent'),
          )
          .map((o) => o.tenantId),
      },
    });
    return {
      body: {
        status: 'scheduled',
        erase_after: eraseAfter.toISOString(),
        items_checked_out: done.items,
        other_organisations: outcomes,
      },
      ...(auth.method === 'session' ? { cookie: this.sessions.clearCookie() } : {}),
    };
  }

  /** The password, and the TOTP code when the login has MFA; `403 reauth-failed`, counted like failed sign-ins. */
  private async reauthenticate(
    auth: AuthContext,
    body: AccountDeletionRequestBody,
    client: ClientInfo,
  ): Promise<void> {
    const email = lowerEmail(auth.user.email);
    const attempt = await this.loginThrottle.begin(email, client);
    const who = { id: auth.userId, tenantId: auth.tenantId };
    const credential = await this.identity.tx((itx) =>
      itx.credential.findUnique({
        where: { tenant_id_user_id: { tenant_id: auth.tenantId, user_id: auth.userId } },
      }),
    );
    let ok = credential
      ? await this.passwords.verify(credential.password_hash, body.password)
      : await this.passwords.verifyDummy(body.password);
    if (ok && (await this.identity.tx((itx) => this.mfa.hasActiveFactor(itx, auth.userId)))) {
      if (body.totp_code === undefined) {
        throw problem.validation(
          [
            {
              pointer: '/totp_code',
              message: 'Enter the 6-digit code from your authenticator app.',
              code: 'required',
            },
          ],
          'This account has two-factor authentication: send a current TOTP code too.',
        );
      }
      const code = body.totp_code.replace(/\s+/g, '');
      ok = await this.identity.tx((itx) => this.mfa.verifyTotp(itx, who, code, 'active'));
    }
    if (!ok) {
      await attempt.failed({ tenantId: auth.tenantId, logFailure: false });
      throw authProblem.reauthFailed();
    }
    await attempt.succeeded();
  }

  // ------------------------------------------------------------------------ the mailed links

  /**
   * The open row of a link, or `404 token-invalid` / `410 token-expired`. Failed lookups are counted per address and
   * logged, like every other mailed link (AUDIT B.160).
   */
  private async rowOfToken(
    token: string,
    status: 'awaiting_confirmation' | 'scheduled',
    client: ClientInfo,
  ) {
    const ipBucket = `deletion:ip:${client.ip ?? 'unknown'}`;
    const wait = await this.throttle.blockedFor(ipBucket, TOKEN_ENDPOINT_MAX_PER_IP);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many attempts. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    const failed = async (tenantId?: string) => {
      await this.throttle.hit(ipBucket);
      await this.securityLog.record({
        eventType: 'other',
        tenantId,
        client,
        detail: { event: 'account_deletion_token_invalid' },
      });
    };
    const row = await this.identity.tx((itx) =>
      itx.account_deletion.findUnique({ where: { token_hash: asBytes(hashToken(token)) } }),
    );
    if (!row || row.status !== status) {
      await failed(row?.tenant_id);
      throw authProblem.tokenInvalid();
    }
    if (!row.token_expires_at || row.token_expires_at.getTime() <= Date.now()) {
      await failed(row.tenant_id);
      throw authProblem.tokenExpired();
    }
    return row;
  }

  private async tenantName(trx: Tx, tenantId: string): Promise<string> {
    const tenant = await trx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    return tenant?.name ?? '';
  }

  /**
   * `POST /v1/auth/account-deletion/confirm` (public): the link mailed for a login in another organisation. The login
   * must still be active; its own second factor is asked when it has one (TOTP or a recovery code, throttled like
   * the sign-in); the organisation's only Administrator is refused. Then exactly what the person's own request does.
   */
  async confirm(
    body: AccountDeletionConfirmBody,
    client: ClientInfo,
  ): Promise<
    | { status: 'scheduled'; erase_after: string; organisation: { name: string } }
    | { status: 'mfa_required'; mfa: { methods: string[] } }
  > {
    const row = await this.rowOfToken(body.token, 'awaiting_confirmation', client);
    const acctBucket = `mfa:acct:${row.user_id}`;
    const ipBucket = `mfa:ip:${client.ip ?? 'unknown'}`;
    // Reserved before the code is checked (review 2026-12-16, M1): parallel guesses are counted one by one.
    let reserved: ThrottleTicket | null = null;
    if (body.code !== undefined) {
      const r = await this.throttle.attempt([
        { bucket: acctBucket, max: this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT },
        { bucket: ipBucket, max: this.config.LOGIN_MAX_FAILURES_PER_IP },
      ]);
      if (!r.ok) {
        if (r.index === 0) throw authProblem.accountLocked(r.wait);
        throw new ApiProblem({
          code: 'too-many-requests',
          detail: 'Too many failed attempts from this address. Try again later.',
          headers: { 'Retry-After': String(r.wait) },
        });
      }
      reserved = r;
    }
    const eraseAfter = new Date(Date.now() + this.graceDays * DAY_MS);
    const cancelToken = generateToken();
    const outcome = await this.tenancy.withTenantTx(
      { tenantId: row.tenant_id, actorId: row.user_id, locationScope: null },
      async (trx) => {
        const user = await trx.user_account.findUnique({ where: { id: row.user_id } });
        if (!user || user.archived_at || user.status !== 'active') return { kind: 'gone' as const };
        if (await isLastAdministrator(trx, row.user_id)) return { kind: 'last' as const };
        const who = { id: row.user_id, tenantId: row.tenant_id };
        if (await this.identity.tx((itx) => this.mfa.hasActiveFactor(itx, row.user_id))) {
          if (body.method === undefined || body.code === undefined) return { kind: 'mfa' as const };
          const code = body.code;
          const ok = await this.identity.tx((itx) =>
            body.method === 'totp'
              ? this.mfa.verifyTotp(itx, who, code.replace(/\s+/g, ''), 'active')
              : this.mfa.consumeRecoveryCode(itx, who, code.trim()),
          );
          if (!ok) return { kind: 'invalid' as const };
        }
        await this.switchOff(trx, {
          tenantId: row.tenant_id,
          userId: row.user_id,
          requestedBy: 'self',
          requestedByUserId: row.user_id,
          groupId: row.group_id,
          eraseAfter,
          cancelToken,
          replaceRowId: row.id,
          meta: { via: 'confirmation_link' },
        });
        return { kind: 'ok' as const, name: await this.tenantName(trx, row.tenant_id) };
      },
    );
    // Not a guess (nothing was checked): the reserved attempt is handed back.
    if (outcome.kind === 'gone' || outcome.kind === 'last' || outcome.kind === 'mfa') {
      await reserved?.refund();
    }
    switch (outcome.kind) {
      case 'gone':
        throw authProblem.tokenInvalid();
      case 'last':
        throw lastAdministrator(
          'You are the only active Administrator of this organisation. Make someone else Administrator first, or ask support to delete the organisation.',
        );
      case 'mfa':
        return { status: 'mfa_required', mfa: { methods: ['totp', 'recovery_code'] } };
      case 'invalid':
        await this.securityLog.record({
          eventType: 'mfa_failed',
          subject: row.user_id,
          tenantId: row.tenant_id,
          client,
          detail: { via: 'account-deletion' },
        });
        throw authProblem.mfaInvalidCode(422);
      case 'ok':
        break;
    }
    if (reserved) {
      await reserved.refund([ipBucket]);
      await this.throttle.reset(acctBucket);
    }
    await this.securityLog.record({
      eventType: 'other',
      tenantId: row.tenant_id,
      subject: row.user_id,
      client,
      detail: {
        event: 'account_deletion_requested',
        requested_by: 'self',
        group_id: row.group_id,
        via: 'confirmation_link',
      },
    });
    return {
      status: 'scheduled',
      erase_after: eraseAfter.toISOString(),
      organisation: { name: outcome.name },
    };
  }

  /**
   * `POST /v1/auth/account-deletion/cancel` (public): the link in the mail of a person's own deletion, before the
   * erasure. The login is switched on again (the sessions, phone sign-ins and API keys revoked stay revoked).
   */
  async cancel(
    body: AccountDeletionCancelBody,
    client: ClientInfo,
  ): Promise<{ status: 'cancelled'; organisation: { name: string } }> {
    const row = await this.rowOfToken(body.token, 'scheduled', client);
    const name = await this.tenancy.withTenantTx(
      { tenantId: row.tenant_id, actorId: row.user_id, locationScope: null },
      async (trx) => {
        const status = await this.switchOn(trx, row, 'self');
        // Review 2026-12-16 (M2): the Administrators are told, as they were told of the deletion.
        await this.outbox.publish(trx, {
          type: 'user.account_deletion_cancelled',
          aggregateType: 'user',
          aggregateId: row.user_id,
          payload: { status },
        });
        return this.tenantName(trx, row.tenant_id);
      },
    );
    await this.securityLog.record({
      eventType: 'other',
      tenantId: row.tenant_id,
      subject: row.user_id,
      client,
      detail: { event: 'account_deletion_cancelled', by: 'self', group_id: row.group_id },
    });
    return { status: 'cancelled', organisation: { name } };
  }

  // --------------------------------------------------------------------------- Administrators

  private adminTx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  private async scheduledRow(tenantId: string, userId: string) {
    return this.identity.tx((itx) =>
      itx.account_deletion.findFirst({
        where: { tenant_id: tenantId, user_id: userId, status: 'scheduled' },
      }),
    );
  }

  /** `GET /v1/users/{id}/deletion`: the login's scheduled deletion, or `404`. */
  async status(auth: AuthContext, userId: string): Promise<AccountDeletionStatusDto> {
    await this.adminTx(auth, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id: userId } });
      if (!user || user.archived_at) throw problem.notFound('User not found.');
    });
    const row = await this.scheduledRow(auth.tenantId, userId);
    if (!row?.erase_after) throw problem.notFound('No deletion is scheduled for this account.');
    return {
      status: 'scheduled',
      requested_by: row.requested_by as 'self' | 'administrator',
      requested_at: (row.confirmed_at ?? row.created_at).toISOString(),
      erase_after: row.erase_after.toISOString(),
      items_checked_out: row.items_checked_out,
    };
  }

  /**
   * `POST /v1/users/{id}/deletion` (`user:manage`): an Administrator deletes another person's account. The same
   * switch-off and erasure as the person's own request; no cancel link for the person (an Administrator cancels).
   */
  async deleteByAdministrator(
    auth: AuthContext,
    userId: string,
    client: ClientInfo,
  ): Promise<AccountDeletionStatusDto> {
    if (userId === auth.userId) {
      throw problem.conflict(
        'To delete your own account use Delete my account (POST /v1/auth/me/deletion).',
      );
    }
    const eraseAfter = new Date(Date.now() + this.graceDays * DAY_MS);
    const groupId = uuidv7();
    const done = await this.adminTx(auth, async (trx) => {
      const user = await trx.user_account.findUnique({ where: { id: userId } });
      if (!user || user.archived_at) throw problem.notFound('User not found.');
      await assertOwnerLoginUntouched(trx, auth, user.id);
      const grants = await loadGrants(trx, userId);
      const targetPerms = [...new Set(grants.flatMap((g) => g.permissions))];
      if (
        !this.policy.canManageUserWith(
          { grants: auth.grants, keyScopes: auth.apiKeyScopes },
          targetPerms,
        )
      ) {
        throw problem.forbidden('You cannot manage a user who has more privileges than you.');
      }
      if (await isLastAdministrator(trx, userId)) {
        throw lastAdministrator(
          'This person is the only active Administrator of the organisation. Make someone else Administrator first.',
        );
      }
      if (await this.scheduledRow(auth.tenantId, userId)) {
        throw problem.conflict('This account is already being deleted.');
      }
      return this.switchOff(trx, {
        tenantId: auth.tenantId,
        userId,
        requestedBy: 'administrator',
        requestedByUserId: auth.userId,
        groupId,
        eraseAfter,
        cancelToken: null,
        meta: {},
      });
    });
    await this.securityLog.record({
      eventType: 'other',
      tenantId: auth.tenantId,
      subject: userId,
      client,
      detail: {
        event: 'account_deletion_requested',
        requested_by: 'administrator',
        administrator_id: auth.userId,
        group_id: groupId,
      },
    });
    return {
      status: 'scheduled',
      requested_by: 'administrator',
      requested_at: new Date().toISOString(),
      erase_after: eraseAfter.toISOString(),
      items_checked_out: done.items,
    };
  }

  /** `DELETE /v1/users/{id}/deletion` (`user:manage`): cancels an Administrator's deletion before the erasure. */
  async cancelByAdministrator(
    auth: AuthContext,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    const row = await this.scheduledRow(auth.tenantId, userId);
    if (!row) throw problem.notFound('No deletion is scheduled for this account.');
    if (row.requested_by === 'self') {
      throw problem.conflict(
        'The person asked for this deletion themselves; only they can cancel it, with the link in their mail.',
      );
    }
    await this.adminTx(auth, async (trx) => {
      const grants = await loadGrants(trx, userId);
      const targetPerms = [...new Set(grants.flatMap((g) => g.permissions))];
      if (
        !this.policy.canManageUserWith(
          { grants: auth.grants, keyScopes: auth.apiKeyScopes },
          targetPerms,
        )
      ) {
        throw problem.forbidden('You cannot manage a user who has more privileges than you.');
      }
      await this.switchOn(trx, row, 'administrator');
    });
    await this.securityLog.record({
      eventType: 'other',
      tenantId: auth.tenantId,
      subject: userId,
      client,
      detail: { event: 'account_deletion_cancelled', by: 'administrator', group_id: row.group_id },
    });
  }

  // -------------------------------------------------------------------------------- internals

  /**
   * Switches the login off and schedules its erasure, inside the organisation's transaction `trx` (its audit row,
   * outbox event and mail commit with it). ED-61: the sign-in rows change last, in one identity transaction.
   */
  private async switchOff(
    trx: Tx,
    input: {
      tenantId: string;
      userId: string;
      requestedBy: 'self' | 'administrator';
      requestedByUserId: string;
      groupId: string;
      eraseAfter: Date;
      /** The person's own request: the cancel link mailed to them. Null for an Administrator's deletion. */
      cancelToken: string | null;
      /** A confirmation link's row, which becomes the scheduled one. */
      replaceRowId?: string;
      meta: Record<string, unknown>;
    },
  ): Promise<{ items: number }> {
    const { tenantId, userId } = input;
    const before = await trx.user_account.findUniqueOrThrow({ where: { id: userId } });
    if (before.status !== 'active' && before.status !== 'disabled') {
      throw problem.conflict(
        'This account was never taken up: revoke the invitation instead (DELETE /v1/users/{id}/invitation).',
      );
    }
    const user = await trx.user_account.update({
      where: { id: userId },
      data: { status: 'disabled', updated_by: input.requestedByUserId },
    });
    await trx.invitation.updateMany({
      where: { user_id: userId, status: 'pending' },
      data: { status: 'revoked' },
    });
    const keys = await trx.api_key.findMany({
      where: { created_by: userId, revoked_at: null },
      select: { id: true },
    });
    if (keys.length > 0) {
      await trx.api_key.updateMany({
        where: { id: { in: keys.map((k) => k.id) } },
        data: { revoked_at: new Date() },
      });
    }
    const items = await itemsCheckedOut(trx, userId);
    const tenantName = await this.tenantName(trx, tenantId);
    await this.mailer.accountDeletionScheduled({
      to: user.email,
      displayName: user.display_name,
      tenantName,
      eraseAfter: input.eraseAfter,
      cancelToken: input.cancelToken,
      locale: user.locale,
    });
    if (input.requestedBy === 'self') {
      await this.outbox.publish(trx, {
        type: 'user.account_deleted',
        aggregateType: 'user',
        aggregateId: userId,
        // ED-84: the organisation's day (the notification goes to its Administrators)
        payload: { items, eraseAfter: dayInZone(await tenantTimeZone(trx), input.eraseAfter) },
      });
    }
    const revoked = await this.identity.tx(async (itx) => {
      await itx.login_identity.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { status: 'disabled' },
      });
      await itx.password_reset_token.deleteMany({ where: { user_id: userId } });
      if (keys.length > 0) {
        await itx.api_key_lookup.deleteMany({
          where: { api_key_id: { in: keys.map((k) => k.id) } },
        });
      }
      const sessions = await this.sessions.revokeAll(itx, tenantId, userId);
      const data = {
        status: 'scheduled',
        previous_status: before.status,
        requested_by: input.requestedBy,
        requested_by_user_id: input.requestedByUserId,
        group_id: input.groupId,
        token_hash: input.cancelToken ? asBytes(hashToken(input.cancelToken)) : null,
        token_expires_at: input.cancelToken ? input.eraseAfter : null,
        items_checked_out: items,
        confirmed_at: new Date(),
        erase_after: input.eraseAfter,
      };
      if (input.replaceRowId) {
        await itx.account_deletion.update({ where: { id: input.replaceRowId }, data });
      } else {
        await itx.account_deletion.deleteMany({
          where: { tenant_id: tenantId, user_id: userId, status: 'awaiting_confirmation' },
        });
        await itx.account_deletion.create({
          data: { id: uuidv7(), tenant_id: tenantId, user_id: userId, ...data },
        });
      }
      return sessions;
    });
    await this.audit.write(trx, {
      action: 'user.deletion_requested',
      entityType: 'user',
      entityId: userId,
      before: { status: before.status },
      after: { status: 'disabled' },
      meta: {
        requested_by: input.requestedBy,
        erase_after: input.eraseAfter.toISOString(),
        sessions_revoked: revoked,
        api_keys_revoked: keys.length,
        items_checked_out: items,
        ...input.meta,
      },
    });
    return { items };
  }

  /** Cancels a scheduled deletion inside `trx`: the login is switched on again; audited. */
  private async switchOn(
    trx: Tx,
    row: { id: string; tenant_id: string; user_id: string; previous_status: string | null },
    by: 'self' | 'administrator',
  ): Promise<'active' | 'disabled'> {
    const { tenant_id: tenantId, user_id: userId } = row;
    const status = row.previous_status === 'disabled' ? 'disabled' : 'active';
    const user = await trx.user_account.findUnique({ where: { id: userId } });
    if (!user || user.archived_at) throw authProblem.tokenInvalid();
    await trx.user_account.update({ where: { id: userId }, data: { status } });
    await this.identity.tx(async (itx) => {
      await itx.login_identity.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { status },
      });
      await itx.account_deletion.update({
        where: { id: row.id },
        data: {
          status: 'cancelled',
          cancelled_at: new Date(),
          token_hash: null,
          token_expires_at: null,
        },
      });
    });
    await this.audit.write(trx, {
      action: 'user.deletion_cancelled',
      entityType: 'user',
      entityId: userId,
      before: { status: 'disabled' },
      after: { status },
      meta: { by },
    });
    return status;
  }
}
