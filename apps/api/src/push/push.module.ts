import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { readSecret } from '../crypto/index.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { JOB_QUEUE, SECRET_BOX, type JobQueue, type SecretBox } from '../ports/index.js';
import { ExpoPushClient } from './expo-client.js';
import { PushDeviceController } from './push.controller.js';
import { PushDevices } from './push-devices.js';
import { PUSH_RECEIPTS_JOB, PUSH_SEND_JOB, PushSender } from './push-sender.js';

/**
 * Push notifications on the phone (M6-MOBL-03, ED-95; Cloud only, `PUSH_ENABLED`): the phones' push tokens
 * ({@link PushDevices}, also used by the session service to remove the tokens of an ended sign-in), the phone's own
 * endpoints, and the worker's `push.send` / `push.receipts` through Expo's push service. Global so the auth module's
 * session service can reach {@link PushDevices} without importing this module.
 */
@Global()
@Module({
  controllers: [PushDeviceController],
  providers: [
    PushDevices,
    {
      provide: ExpoPushClient,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        const accessToken = readSecret('EXPO_ACCESS_TOKEN', {
          EXPO_ACCESS_TOKEN: config.EXPO_ACCESS_TOKEN,
          EXPO_ACCESS_TOKEN_FILE: config.EXPO_ACCESS_TOKEN_FILE,
        });
        return new ExpoPushClient({
          baseUrl: config.EXPO_PUSH_API_URL,
          ...(accessToken ? { accessToken } : {}),
        });
      },
    },
    {
      provide: PushSender,
      inject: [APP_CONFIG, ExpoPushClient, SECRET_BOX, JOB_QUEUE],
      useFactory: (config: AppConfig, client: ExpoPushClient, secrets: SecretBox, jobs: JobQueue) =>
        new PushSender({
          enabled: config.PUSH_ENABLED,
          client,
          secrets,
          enqueue: (tx, tenantId) => jobs.enqueue(PUSH_SEND_JOB, { tenantId }, { tx }),
        }),
    },
  ],
  exports: [PushDevices, PushSender, ExpoPushClient],
})
export class PushModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly sender: PushSender,
  ) {}

  onModuleInit(): void {
    this.registry.registerTenantSteps(PUSH_SEND_JOB, (_payload, ctx) => this.sender.send(ctx));
    this.registry.registerTenantSteps(PUSH_RECEIPTS_JOB, (_payload, ctx) =>
      this.sender.receipts(ctx),
    );
  }
}
