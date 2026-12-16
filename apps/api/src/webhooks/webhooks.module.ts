import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { OutboxSubscribers } from '../outbox/index.js';
import {
  AUDIT_WRITER,
  JOB_QUEUE,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type JobQueue,
  type OutboxPublisher,
  type SecretBox,
} from '../ports/index.js';
import { StocktakesModule, StocktakesService } from '../stocktakes/index.js';
import { WEBHOOK_DELIVER_JOB, WEBHOOK_SWEEP_JOB, WebhookDispatcher } from './delivery.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

/**
 * Outgoing webhooks (M5-HOOK-01..03, ED-74): endpoints and their encrypted signing secrets (the API), the fan-out
 * from the outbox relay (a subscriber to every event, in the relay's tenant transaction), one `webhook.deliver` job
 * per attempt (the signed POST through the SSRF-safe outbound client) and `webhook.sweep` for lost jobs.
 */
@Module({
  imports: [StocktakesModule],
  controllers: [WebhooksController],
  providers: [
    {
      provide: WebhookDispatcher,
      inject: [
        JOB_QUEUE,
        AUDIT_WRITER,
        OUTBOX_PUBLISHER,
        SECRET_BOX,
        StocktakesService,
        APP_CONFIG,
      ],
      useFactory: (
        jobs: JobQueue,
        audit: AuditWriter,
        outbox: OutboxPublisher,
        secretBox: SecretBox,
        stocktakes: StocktakesService,
        config: AppConfig,
      ) => new WebhookDispatcher({ jobs, audit, outbox, secretBox, stocktakes, config }),
    },
    WebhooksService,
  ],
  exports: [WebhookDispatcher, WebhooksService],
})
export class WebhooksModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly outbox: OutboxSubscribers,
    private readonly dispatcher: WebhookDispatcher,
  ) {}

  onModuleInit(): void {
    this.outbox.subscribe('*', async (event, { tx }) => {
      await this.dispatcher.fanOut(event, tx);
    });
    this.registry.registerTenantSteps(WEBHOOK_DELIVER_JOB, (payload, ctx) =>
      this.dispatcher.deliver(payload, ctx).then(() => undefined),
    );
    this.registry.registerTenant(WEBHOOK_SWEEP_JOB, (payload, ctx) =>
      this.dispatcher.sweep(payload, ctx).then(() => undefined),
    );
  }
}
