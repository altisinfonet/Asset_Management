import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource } from '../control-plane/index.js';
import { recipientRegional } from '../languages/index.js';
import { type OutboxDelivery, OutboxSubscribers } from '../outbox/index.js';
import { MAIL_SENDER, type MailSender } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import type { Tx } from '../tenancy/index.js';
import { getVersionInfo } from '../version.js';
import { supportRoles } from './support-person.js';
import { SUPPORT_REQUEST_CREATED } from './support-requests.service.js';

interface RequestRow {
  id: string;
  reference: string;
  category: string;
  message: string;
  app_version: string | null;
  user_agent: string | null;
  created_at: Date;
  user_id: string;
  user_email: string;
  user_name: string;
  tenant_name: string;
}

/**
 * Sends the two emails of a Contact support message (M6-TOPS-06, ED-83) when the outbox relay delivers
 * `support_request.created`, inside the relay's tenant transaction (the MAIL_SENDER port stores each message
 * encrypted and queues `mail.send` in it, so a redelivered event never mails twice):
 *
 *  - to the support team (`SUPPORT_EMAIL`): the reference, the organisation (name, slug, id), the person (name,
 *    email, roles), the plan, the app version, the user agent, the category and the message. Nothing secret: no
 *    session, token, IP address or key, and the message is the person's own text;
 *  - to the person: "We received your message SR-...; we reply by email".
 *
 * The details are read under the organisation's row-level security from the ids of the event; the slug from the
 * directory (`identity.tenant_directory`, which the runtime role reads: the relay runs in the WORKER, which has no
 * sign-in pool), the plan from the entitlements.
 */
@Injectable()
export class SupportRequestMailer implements OnModuleInit {
  constructor(
    private readonly subscribers: OutboxSubscribers,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(ENTITLEMENT_SOURCE) private readonly plans: EntitlementSource,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    // constructed by hand (tests): the server's own address
    @Inject(ServiceSettings)
    private readonly settings: Pick<ServiceSettings, 'supportEmail'> = {
      supportEmail: config.SUPPORT_EMAIL,
    },
  ) {}

  onModuleInit(): void {
    this.subscribers.subscribe(SUPPORT_REQUEST_CREATED, (event, { tx }) => this.send(event, tx));
  }

  async send(event: OutboxDelivery, tx: Tx): Promise<void> {
    const id =
      typeof event.payload.supportRequestId === 'string'
        ? event.payload.supportRequestId
        : event.aggregateId;
    const [r] = await tx.$queryRaw<RequestRow[]>`
      select s.id::text as id, s.reference, s.category, s.message, s.app_version, s.user_agent, s.created_at,
             u.id::text as user_id, u.email as user_email,
             coalesce(nullif(u.display_name, ''), u.email) as user_name,
             t.name as tenant_name
        from app.support_request s
        join app.user_account u on u.id = s.user_id
        join app.tenant t on t.id = s.tenant_id
       where s.id = ${id}::uuid`;
    if (!r) return; // erased with its organisation before the relay got to it
    const roleText = (await supportRoles(tx, r.user_id)) || 'none';
    const [directory] = await tx.$queryRaw<Array<{ slug: string }>>`
      select slug from identity.tenant_directory where tenant_id = ${event.tenantId}::uuid`;
    const plan = await this.plans.entitlementsFor(event.tenantId, tx);
    const planText = [
      plan.plan.name,
      plan.payment !== 'none' ? `(${plan.payment})` : null,
      plan.lapsed ? '- contract lapsed' : plan.inGrace ? '- in grace' : null,
    ]
      .filter(Boolean)
      .join(' ');

    await this.mail.send({
      to: this.settings.supportEmail,
      template: 'support.request',
      data: {
        reference: r.reference,
        category: r.category,
        message: r.message,
        organisationName: r.tenant_name,
        organisationSlug: directory?.slug ?? 'unknown',
        organisationId: event.tenantId,
        userName: r.user_name,
        userEmail: r.user_email,
        userRoles: roleText.slice(0, 300),
        plan: planText.slice(0, 120),
        appVersion: r.app_version ?? 'not given',
        serverVersion: (() => {
          const v = getVersionInfo(this.config);
          return `${v.version} (${v.commit})`.slice(0, 60);
        })(),
        userAgent: r.user_agent ?? 'not given',
        sentAt: r.created_at.toISOString(),
      },
    });
    // ED-87: the support team reads English (above); the person their own language (else the organisation's)
    const regional = await recipientRegional(tx, { userId: r.user_id });
    await this.mail.send({
      to: r.user_email,
      template: 'support.request-received',
      locale: regional.language,
      data: {
        userName: r.user_name,
        reference: r.reference,
        message: r.message,
      },
    });
  }
}
