import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { ENTITLEMENT_SOURCE, type EntitlementSource } from '../control-plane/index.js';
import { JobHandlerRegistry, dailyAtLocalHour } from '../jobs/index.js';
import {
  AUDIT_WRITER,
  JOB_QUEUE,
  NOTIFIER,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type JobQueue,
  type OutboxPublisher,
  type SecretBox,
} from '../ports/index.js';
import { ChannelsController } from './channels/channels.controller.js';
import { ChannelsService } from './channels/channels.service.js';
import { CHANNEL_POST_JOB, CHANNEL_SWEEP_JOB, ChannelDispatcher } from './channels/dispatcher.js';
import { CHANNEL_SUMMARY_JOB, ChannelRouter } from './channels/router.js';
import { DIGEST_JOB, NotificationDigest } from './digest.js';
import { NotificationService } from './notification.service.js';
import { NotificationsApiService } from './notifications-api.service.js';
import {
  NotificationAdminController,
  NotificationsController,
} from './notifications.controller.js';
import { NotificationSubscribers } from './subscribers.js';

/**
 * Notifications (M2-NOT-01, ADR 0009): the NOTIFIER port and its implementation, the outbox
 * subscriptions that turn domain events into notifications (`subscriptions.ts`), the inbox, preference,
 * rule and delivery-log endpoints, the daily digest job, and the posts to Slack and Teams channels (ED-108), whose
 * settings endpoints are here too. Global because the NOTIFIER port is what
 * every other module injects; the module itself depends only on kernel ports (MAIL_SENDER,
 * OutboxSubscribers, the job registry) and the registry facade's shared plumbing.
 */
@Global()
@Module({
  controllers: [NotificationsController, NotificationAdminController, ChannelsController],
  providers: [
    NotificationService,
    { provide: NOTIFIER, useExisting: NotificationService },
    NotificationsApiService,
    NotificationSubscribers,
    NotificationDigest,
    ChannelRouter,
    ChannelsService,
    {
      provide: ChannelDispatcher,
      inject: [
        JOB_QUEUE,
        AUDIT_WRITER,
        OUTBOX_PUBLISHER,
        SECRET_BOX,
        APP_CONFIG,
        ENTITLEMENT_SOURCE,
      ],
      useFactory: (
        jobs: JobQueue,
        audit: AuditWriter,
        outbox: OutboxPublisher,
        secretBox: SecretBox,
        config: AppConfig,
        plans: EntitlementSource,
      ) => new ChannelDispatcher({ jobs, audit, outbox, secretBox, config, plans }),
    },
  ],
  exports: [NOTIFIER, ChannelDispatcher],
})
export class NotificationsModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly digest: NotificationDigest,
    private readonly channels: ChannelDispatcher,
    private readonly router: ChannelRouter,
  ) {}

  onModuleInit(): void {
    // ED-84: once per organisation and local day, from 08:00 its time
    this.registry.registerTenant(
      DIGEST_JOB,
      dailyAtLocalHour(DIGEST_JOB, (payload, ctx) => this.digest.run(payload, ctx)),
    );
    // ED-108: the Slack and Teams posts
    this.registry.registerTenantSteps(CHANNEL_POST_JOB, (payload, ctx) =>
      this.channels.post(payload, ctx).then(() => undefined),
    );
    this.registry.registerTenant(CHANNEL_SWEEP_JOB, (payload, ctx) =>
      this.channels.sweep(payload, ctx).then(() => undefined),
    );
    // the morning summary, at the hour of the e-mail summary
    this.registry.registerTenant(
      CHANNEL_SUMMARY_JOB,
      dailyAtLocalHour(CHANNEL_SUMMARY_JOB, (payload, ctx, run) =>
        this.router.summary(payload, ctx, run.today),
      ),
    );
  }
}
