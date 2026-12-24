import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { JobHandlerRegistry, type SystemJobContext } from '../jobs/index.js';
import {
  SECRET_BOX,
  STORAGE_ADAPTER,
  type SecretBox,
  type StorageAdapter,
} from '../ports/index.js';
import { TenancyService } from '../tenancy/index.js';
import {
  recordDemoReset,
  runSalesDemoReset,
  SALES_DEMO_RESET_JOB,
  type SalesDemoResetPayload,
} from './reset-job.js';

/**
 * The reset of the sales demo organisation asked for in the operator console (ED-110): a system job of the scheduler
 * role. The wipe runs as the retention role and the Owner's login is restored on the sign-in pool, both on their own
 * short-lived pools.
 */
@Module({})
export class SalesDemoModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly tenancy: TenancyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerSystem<SalesDemoResetPayload>(SALES_DEMO_RESET_JOB, (payload, ctx) =>
      this.run(payload, ctx),
    );
  }

  private async run(payload: SalesDemoResetPayload, ctx: SystemJobContext): Promise<void> {
    const pool = (connectionString: string, name: string) =>
      new TenancyService({ connectionString, poolMax: 2, applicationName: name });
    const retentionUrl = this.config.RETENTION_DATABASE_URL;
    const identityUrl = this.config.IDENTITY_DATABASE_URL;
    const retention = retentionUrl ? pool(retentionUrl, 'assettracker-scheduler-sales-demo') : null;
    const identity = identityUrl
      ? new IdentityDb(pool(identityUrl, 'assettracker-scheduler-sales-demo-identity'))
      : null;
    try {
      if (!retention || !identity) {
        const reason = `The scheduler has no ${retention ? 'IDENTITY' : 'RETENTION'}_DATABASE_URL: nothing was reset.`;
        ctx.logger.warn({ reason }, 'sales demo reset skipped');
        // the result is written on whichever of the two connections there is
        if (retention) {
          await retention.withPreTenantTx((trx) =>
            recordDemoReset(trx, payload, 'failed', { reason }),
          );
        } else if (identity) {
          await identity.tx((itx) => recordDemoReset(itx, payload, 'failed', { reason }));
        }
        return;
      }
      const run = await runSalesDemoReset(
        {
          tenancy: this.tenancy,
          retention,
          identity,
          storage: this.storage,
          secretBox: this.secretBox,
          warn: (message) => ctx.logger.warn(message),
        },
        payload,
      );
      ctx.logger.info({ outcome: run.outcome }, 'sales demo reset finished');
    } finally {
      await retention?.onModuleDestroy();
      await identity?.close();
    }
  }
}
