import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  DEFAULT_LANGUAGE,
  DEFAULT_LOCALE,
  LANGUAGE_CODES,
  regionalDefaults,
} from '@assettracker/schemas';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { organisationRegional, type Regional } from '../languages/index.js';
import { type MailTransport, renderTemplate } from '../mail/index.js';
import { MAIL_TRANSPORT } from '../platform/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { TenancyService } from '../tenancy/index.js';

export interface ControlPlaneMail {
  title: string;
  body?: string;
  items?: string[];
  url?: string;
  ctaLabel?: string;
  /** ED-87: the language of the mail's frame (greeting, footer): the one its texts were written in. */
  language?: string;
}

/**
 * Mails of the control plane (ED-78): a sign-up's verification link, an approved second Free organisation, the
 * operators' contract reminders, the payer's billing mails. They belong to no organisation, so they cannot go through
 * `MailSender` (one queued `mail.send` per organisation, ADR 0004); they are rendered with the generic
 * `notification.message` template and handed to the mail transport straight away, AFTER the change that causes them
 * committed. A failed delivery is logged and reported as `false`; nothing depends on it (the person can send the link
 * again; the reminder job runs the next day).
 *
 * ED-87: the texts come from the mail catalogue (`mail/i18n.ts`, `mailText(language)`) in the recipient's language:
 * the organisation's for a billing mail ({@link regionalFor}), the browser's for a sign-up ({@link regionalOfBrowser}).
 */
@Injectable()
export class ControlPlaneMailer {
  private readonly logger = new Logger(ControlPlaneMailer.name);

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tenancy: TenancyService,
  ) {}

  /**
   * ED-87: the language and regional format of an organisation's billing mails (the organisation's own; English and
   * en-IN for none, or when it cannot be read: a mail is never lost over its language). Never call it inside an
   * identity transaction (ED-61: an identity callback never opens a tenant one).
   */
  async regionalFor(tenantId: string | null | undefined): Promise<Regional> {
    if (!tenantId) return { language: DEFAULT_LANGUAGE, locale: DEFAULT_LOCALE };
    try {
      return await this.tenancy.withTenantTx({ tenantId }, (trx) => organisationRegional(trx));
    } catch (err) {
      this.logger.warn(`language of organisation ${tenantId} not read: ${String(err)}`);
      return { language: DEFAULT_LANGUAGE, locale: DEFAULT_LOCALE };
    }
  }

  /** ED-87: a sign-up's mails before any organisation exists: the browser's `Accept-Language` (English if none). */
  regionalOfBrowser(acceptLanguage: string | null | undefined): Regional {
    const browser = regionalDefaults(acceptLanguage, LANGUAGE_CODES);
    // only English texts exist until a language is switched on; the catalogue falls back by itself
    return browser;
  }

  async send(to: string, mail: ControlPlaneMail): Promise<boolean> {
    const rendered = renderTemplate('notification.message', mail.language, {
      title: mail.title.slice(0, 300),
      ...(mail.body ? { body: mail.body.slice(0, 2000) } : {}),
      ...(mail.items?.length ? { items: mail.items.slice(0, 50).map((i) => i.slice(0, 300)) } : {}),
      ...(mail.url ? { url: mail.url } : {}),
      ...(mail.ctaLabel ? { ctaLabel: mail.ctaLabel } : {}),
    });
    const reference = uuidv7();
    try {
      await this.transport.deliver({
        from: this.config.MAIL_FROM,
        to,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        reference,
      });
      return true;
    } catch (err) {
      // the address is not logged (PII)
      this.logger.error(`control-plane mail ${reference} not delivered: ${String(err)}`);
      return false;
    }
  }
}
