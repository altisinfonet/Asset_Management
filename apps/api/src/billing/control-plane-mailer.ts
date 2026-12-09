import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { type MailTransport, renderTemplate } from '../mail/index.js';
import { MAIL_TRANSPORT } from '../platform/index.js';
import { uuidv7 } from '../ids/uuidv7.js';

export interface ControlPlaneMail {
  title: string;
  body?: string;
  items?: string[];
  url?: string;
  ctaLabel?: string;
}

/**
 * Mails of the control plane (ED-78): a sign-up's verification link, an approved second Free organisation, the
 * operators' contract reminders. They belong to no organisation, so they cannot go through `MailSender` (one queued
 * `mail.send` per organisation, ADR 0004); they are rendered with the generic `notification.message` template and
 * handed to the mail transport straight away, AFTER the change that causes them committed. A failed delivery is
 * logged and reported as `false`; nothing depends on it (the person can send the link again; the reminder job runs
 * the next day).
 */
@Injectable()
export class ControlPlaneMailer {
  private readonly logger = new Logger(ControlPlaneMailer.name);

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async send(to: string, mail: ControlPlaneMail): Promise<boolean> {
    const rendered = renderTemplate('notification.message', undefined, {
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
