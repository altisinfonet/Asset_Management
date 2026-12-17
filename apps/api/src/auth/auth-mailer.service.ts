import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_LOCALE,
  DEFAULT_TIME_ZONE,
  effectiveTimeZone,
} from '@assettracker/schemas';
import { type AppConfig, siteUrl } from '../config/env.js';
import { recipientRegional } from '../languages/index.js';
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

  /**
   * ED-84, ED-87: the recipient's effective zone, language and regional format: their own (`user_account`), else the
   * organisation's (else Asia/Kolkata, English, en-IN outside a tenant transaction).
   */
  private async recipientOf(
    email: string,
  ): Promise<{ zone: string; language: string; locale: string }> {
    let trx;
    try {
      trx = currentTenantTx();
    } catch {
      return { zone: DEFAULT_TIME_ZONE, language: DEFAULT_LANGUAGE, locale: DEFAULT_LOCALE };
    }
    const organisation = await tenantTimeZone(trx);
    const [own] = await trx.$queryRaw<Array<{ timezone: string | null }>>`
      select timezone from app.user_account
       where lower(email) = lower(${email}) and archived_at is null
       order by created_at limit 1`;
    const regional = await recipientRegional(trx, { email });
    return { zone: effectiveTimeZone(own?.timezone, organisation), ...regional };
  }

  /** The mail in the recipient's language (`locale` of the outbox row = the catalogue's language, ED-87). */
  private send(
    template: string,
    to: string,
    data: Record<string, unknown>,
    language: string,
  ): Promise<void> {
    return this.mail.send({ to, template, data, locale: language });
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
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.invitation',
      input.to,
      {
        tenantName: input.tenantName,
        inviteeName: input.displayName,
        ...(input.invitedBy ? { inviterName: input.invitedBy } : {}),
        acceptUrl: this.link('/invitation', input.token),
        expiresAt: mailTime(input.expiresAt, r.zone, r.locale),
        // 0.8.6 (lawyer brief F-6): the Terms of Service and the Privacy policy accepted with the invitation
        siteUrl: siteUrl(this.config),
      },
      r.language,
    );
  }

  /** `locale` of the callers is no longer used (ED-87: the recipient's own settings are read here). */
  async passwordReset(input: {
    to: string;
    displayName: string;
    tenantName: string;
    token: string;
    expiresAt: Date;
    locale?: string | null;
  }) {
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.password-reset',
      input.to,
      {
        userName: input.displayName,
        resetUrl: this.link('/reset-password', input.token),
        expiresInMinutes: this.config.PASSWORD_RESET_TTL_MINUTES,
      },
      r.language,
    );
  }

  async mfaEnabled(input: {
    to: string;
    displayName: string;
    tenantName: string;
    locale?: string | null;
  }) {
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.mfa-enabled',
      input.to,
      {
        userName: input.displayName,
        method: 'totp',
        occurredAt: mailTime(new Date(), r.zone, r.locale),
        securityUrl: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/account/security`,
      },
      r.language,
    );
  }

  /**
   * ED-93 (0.8.5, lawyer brief F-7): a sign-in from a device not seen for the person in 90 days. The device is the
   * phone's name or the browser and system (never the raw user agent); no IP address and no place (we look none up);
   * the button opens Account > Security (change the password, sign out everywhere).
   */
  async newLogin(input: {
    to: string;
    displayName: string;
    at: Date;
    device: { name?: string | null; browser?: string | null; os?: string | null };
  }) {
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.new-login',
      input.to,
      {
        userName: input.displayName,
        occurredAt: mailTime(input.at, r.zone, r.locale),
        ...(input.device.name ? { deviceName: input.device.name.slice(0, 120) } : {}),
        ...(input.device.browser ? { browser: input.device.browser } : {}),
        ...(input.device.os ? { os: input.device.os } : {}),
        securityUrl: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/account/security`,
      },
      r.language,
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
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.account-deletion-scheduled',
      input.to,
      {
        userName: input.displayName,
        tenantName: input.tenantName,
        eraseOn: mailDay(input.eraseAfter, r.zone, r.locale),
        byAdministrator: input.cancelToken === null,
        ...(input.cancelToken
          ? { cancelUrl: this.link('/account-deletion/cancel', input.cancelToken) }
          : {}),
      },
      r.language,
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
    const r = await this.recipientOf(input.to);
    return this.send(
      'auth.account-deletion-confirm',
      input.to,
      {
        userName: input.displayName,
        tenantName: input.tenantName,
        confirmUrl: this.link('/account-deletion/confirm', input.token),
        expiresAt: mailTime(input.expiresAt, r.zone, r.locale),
      },
      r.language,
    );
  }
}
