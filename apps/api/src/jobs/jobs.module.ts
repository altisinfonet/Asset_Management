import { Global, Inject, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { STORAGE_ADAPTER, type StorageAdapter } from '../ports/index.js';
import { eraseDueAccounts, eraseRequestedPeople } from '../retention/index.js';
import { TenancyService } from '../tenancy/index.js';
import { registerBuiltinJobs } from './builtin.js';
import { JobsRuntime } from './jobs-runtime.js';
import { JobHandlerRegistry } from './registry.js';
import { recordRetentionOf } from '../retention/record-retention-config.js';

/**
 * pg-boss behind the adapter. Global: any module can inject {@link JobHandlerRegistry} to register
 * handlers, and the JOB_QUEUE port (bound in PortsModule) enqueues through {@link JobsRuntime}.
 */
@Global()
@Module({
  providers: [JobsRuntime, JobHandlerRegistry],
  exports: [JobsRuntime, JobHandlerRegistry],
})
export class JobsModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
  ) {}

  onModuleInit(): void {
    const retentionUrl = this.config.RETENTION_DATABASE_URL;
    registerBuiltinJobs(this.registry, {
      // ED-80: the scheduler's erasure of deleted accounts, on its own short-lived retention pool
      ...(retentionUrl
        ? {
            eraseDueAccounts: async () => {
              const retention = new TenancyService({
                connectionString: retentionUrl,
                poolMax: 2,
                applicationName: 'assettracker-scheduler-account-erasure',
              });
              try {
                return await eraseDueAccounts(
                  { retention, storage: this.storage },
                  { subject: 'scheduler' },
                );
              } finally {
                await retention.onModuleDestroy();
              }
            },
            // 0.8.5 (lawyer brief F-8): the erasures Administrators asked for in the web app
            eraseRequestedPeople: async (tenantId?: string) => {
              const retention = new TenancyService({
                connectionString: retentionUrl,
                poolMax: 2,
                applicationName: 'assettracker-scheduler-person-erasure',
              });
              try {
                return await eraseRequestedPeople(
                  { retention, storage: this.storage },
                  { subject: 'scheduler' },
                  tenantId,
                );
              } finally {
                await retention.onModuleDestroy();
              }
            },
          }
        : {}),
      ownerDatabaseUrl: this.config.MAINTENANCE_DATABASE_URL ?? this.config.MIGRATOR_DATABASE_URL,
      retentionDatabaseUrl: this.config.RETENTION_DATABASE_URL,
      planGraceDays: this.config.PLAN_GRACE_DAYS,
      retention: {
        auditLogMonths: this.config.AUDIT_LOG_RETENTION_MONTHS,
        assetHistoryMonths: this.config.ASSET_HISTORY_RETENTION_MONTHS,
        webhookDeliveryMonths: this.config.WEBHOOK_DELIVERY_RETENTION_MONTHS,
      },
      records: recordRetentionOf(this.config),
      storage: this.storage,
    });
  }
}
