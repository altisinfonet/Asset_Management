import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../../config/config.module.js';
import type { AppConfig } from '../../config/env.js';
import { organisationRegional } from '../../languages/index.js';
import { mailDay } from '../../mail/index.js';
import { MAIL_SENDER, type MailSender } from '../../ports/index.js';
import { currentTenantTx, tenantTimeZone } from '../../tenancy/index.js';

/**
 * The mail of the receiver's confirmation (V1.1-6, ED-109): template `custody.receipt-request`, through the
 * MAIL_SENDER port. MUST be called inside the tenant transaction of the hand-over (ADR 0004): the message is stored
 * encrypted and queued in it, so the mail exists if and only if the hand-over commits. The receiver is a person,
 * often without a login: the mail is in the organisation's language and regional format, the days in its time zone.
 * The link is the only place the raw token ever goes.
 */
@Injectable()
export class ReceiptMailer {
  constructor(
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async receiptRequest(input: {
    to: string;
    tenantName: string;
    handedOverBy: string;
    assetTag: string;
    assetName: string | null;
    handedOverAt: Date;
    token: string;
    expiresAt: Date;
  }): Promise<void> {
    const trx = currentTenantTx();
    const regional = await organisationRegional(trx);
    const zone = await tenantTimeZone(trx);
    const base = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    await this.mail.send({
      to: input.to,
      template: 'custody.receipt-request',
      locale: regional.language,
      data: {
        tenantName: input.tenantName,
        handedOverBy: input.handedOverBy,
        asset: input.assetName?.trim()
          ? `${input.assetTag} (${input.assetName.trim()})`
          : input.assetTag,
        handedOverOn: mailDay(input.handedOverAt, zone, regional.locale),
        confirmUrl: `${base}/confirm-receipt?token=${encodeURIComponent(input.token)}`,
        expiresOn: mailDay(input.expiresAt, zone, regional.locale),
      },
    });
  }
}
