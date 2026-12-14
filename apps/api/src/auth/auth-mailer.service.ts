import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import { DEFAULT_TIME_ZONE, effectiveTimeZone } from '@assettracker/schemas';
import type { AppConfig } from '../config/env.js';
import { mailDay, mailTime } from '../mail/index.js';
import { MAIL_SENDER, type MailSender } from '../ports/index.js';
import { currentTenantTx, tenantTimeZone } from '../tenancy/index.js';

/**
 * The mails the auth module sends (templates `auth.invitation`, `auth.password-reset`,
 * `auth.mfa-enabled`, `auth.new-login`, `auth.account-deletion-*`), through the MAIL_SENDER port.
 *
 * Every method MUST be called inside the caller's `withTenantTx` (ADR 0004): the platform sender
 * stores the encrypted message and enqueues the `mail.send` job in that same transaction, so the
 * mail exists if and only if the business change (invitation, reset token, MFA row) commits, and
 * SMTP never runs on the request path. A failure (bad template data) therefore fails the caller's
 * request and rolls the change back. Template data never contains a password; links carry the
 * single-use token. Times are written in the recipient's time zone (ED-84: their own, else the organisation's of the
 * transaction), with the zone named.
 */
@Injectable()
export class AuthMailer {
  constructor(
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private link(path: string, token: string): string {
    return `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}${path}?token=${encodeURIComponent(token)}`;
  }

  /** ED-84: the recipient's effective zone: their own (`user_account.timezone`), else the organisation's. */
  private async zoneOf(email: string): Promise<string> {
    let trx;
    try {
      trx = currentTenantTx();
    } catch {
      return DEFAULT_TIME_ZONE;
    }
    const organisation = await tenantTimeZone(trx);
    const [own] = await trx.$queryRaw<Array<{ timezone: string | null }>>`
      select timezone from app.user_account
       where lower(email) = lower(${email}) and archived_at is null
       order by created_at limit 1`;
    return effectiveTimeZone(own?.timezone, organisation);
  }

  private send(
    template: string,
    to: string,
    data: Record<string, unknown>,
    locale?: string | null,
  ): Promise<void> {
    return this.mail.send({ to, template, data, ...(locale ? { locale } : {}) });
  }

  /** Template data follows the platform schemas in `src/mail/templates.ts` (camelCase, URLs not tokens). */
  async invitation(input: {
    to: string;
    displayName: string;
    tenantName: string;
    roleName: string;
    token: string;
    expiresAt: Date;
    invitedBy?: string;
  }) {
    return this.send('auth.invitation', input.to, {
      tenantName: input.tenantName,
      inviteeName: input.displayName,
      ...(input.invitedBy ? { inviterName: input.invitedBy } : {}),
      acceptUrl: this.link('/invitation', input.token),
      expiresAt: mailTime(input.expiresAt, await this.zoneOf(input.to)),
    });
  }

  passwordReset(input: {
    to: string;
    displayName: string;
    tenantName: string;
    token: string;
    expiresAt: Date;
    locale?: string | null;
  }) {
    return this.send(
      'auth.password-reset',
      input.to,
      {
        userName: input.displayName,
        resetUrl: this.link('/reset-password', input.token),
        expiresInMinutes: this.config.PASSWORD_RESET_TTL_MINUTES,
      },
      input.locale,
    );
  }

  async mfaEnabled(input: {
    to: string;
    displayName: string;
    tenantName: string;
    locale?: string | null;
  }) {
    return this.send(
      'auth.mfa-enabled',
      input.to,
      {
        userName: input.displayName,
        method: 'totp',
        occurredAt: mailTime(new Date(), await this.zoneOf(input.to), input.locale),
        securityUrl: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/account/security`,
      },
      input.locale,
    );
  }

  /** ED-80: the account is switched off and erased on `eraseOn`; the cancel link for a person's own request. */
  async accountDeletionScheduled(input: {
    to: string;
    displayName: string;
    tenantName: string;
    eraseAfter: Date;
    cancelToken: string | null;
    locale?: string | null;
  }) {
    return this.send(
      'auth.account-deletion-scheduled',
      input.to,
      {
        userName: input.displayName,
        tenantName: input.tenantName,
        eraseOn: mailDay(input.eraseAfter, await this.zoneOf(input.to)),
        byAdministrator: input.cancelToken === null,
        ...(input.cancelToken
          ? { cancelUrl: this.link('/account-deletion/cancel', input.cancelToken) }
          : {}),
      },
      input.locale,
    );
  }

  /** ED-80: "all my logins": the link that confirms the deletion of the login in another organisation. */
  async accountDeletionConfirm(input: {
    to: string;
    displayName: string;
    tenantName: string;
    token: string;
    expiresAt: Date;
    locale?: string | null;
  }) {
    return this.send(
      'auth.account-deletion-confirm',
      input.to,
      {
        userName: input.displayName,
        tenantName: input.tenantName,
        confirmUrl: this.link('/account-deletion/confirm', input.token),
        expiresAt: mailTime(input.expiresAt, await this.zoneOf(input.to), input.locale),
      },
      input.locale,
    );
  }
}
