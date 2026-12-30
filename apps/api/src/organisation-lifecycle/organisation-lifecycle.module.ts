import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BillingEngine, BillingModule, ControlPlaneMailer } from '../billing/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { observeOrganisationLifecycle } from '../observability/index.js';
import { STORAGE_ADAPTER, type StorageAdapter } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import { TenancyService } from '../tenancy/index.js';
import { ORGANISATION_LIFECYCLE_JOB, runOrganisationLifecycle } from './lifecycle-job.js';
import { mailLifecycleNotice } from './lifecycle-mail.js';

/**
 * The organisation lifecycle (M6-TOPS-02, ED-94): the scheduler's daily `tenant.lifecycle` job (the last notice
 * before the purge, then the purge of cancelled organisations past their window) on its own short-lived pool of the
 * retention role (`RETENTION_DATABASE_URL`; without it the job logs and does nothing). Cancel organisation, Undo
 * cancel and the legal hold are operator console operations (`OperatorOrganisationsService`).
 */
@Module({ imports: [BillingModule] })
export class OrganisationLifecycleModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrganisationLifecycleModule.name);
  private retention: TenancyService | null = null;

  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly mailer: ControlPlaneMailer,
    private readonly tenancy: TenancyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly settings: ServiceSettings,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    private readonly engine: BillingEngine,
  ) {}

  onModuleInit(): void {
    this.registry.registerSystem(ORGANISATION_LIFECYCLE_JOB, async () => {
      const url = this.config.RETENTION_DATABASE_URL;
      if (!url) {
        this.logger.warn('organisation lifecycle skipped: no RETENTION_DATABASE_URL');
        return;
      }
      this.retention ??= new TenancyService({
        connectionString: url,
        poolMax: 2,
        applicationName: 'assettracker-scheduler-lifecycle',
      });
      const result = await runOrganisationLifecycle({
        retention: this.retention,
        storage: this.storage,
        noticeDays: this.config.ORGANISATION_PURGE_NOTICE_DAYS,
        // AUDIT B.159 (ED-111): nothing a provider could still charge survives the purge
        endBilling: (tenantId) => this.engine.endForPurge(tenantId),
        notify: (tenantId, at) =>
          mailLifecycleNotice(
            {
              tenancy: this.tenancy,
              mailer: this.mailer,
              supportEmail: this.settings.supportEmail,
            },
            tenantId,
            'purge_soon',
            at,
          ),
      });
      observeOrganisationLifecycle('noticed', result.noticed.length);
      observeOrganisationLifecycle('purged', result.purged.length);
      observeOrganisationLifecycle('failed', result.failed.length);
      if (result.noticed.length + result.purged.length + result.failed.length > 0) {
        this.logger.log(
          `organisation lifecycle: ${result.noticed.length} notified, ${result.purged.length} purged, ${result.failed.length} failed`,
        );
      }
      for (const f of result.failed) this.logger.error(`organisation ${f.slug}: ${f.error}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.retention?.onModuleDestroy();
  }
}
