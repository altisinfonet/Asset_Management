import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import {
  SECRET_BOX,
  STORAGE_ADAPTER,
  type SecretBox,
  type StorageAdapter,
} from '../ports/index.js';
import { TenancyService } from '../tenancy/index.js';
import { resetReviewTenant, ReviewTenantRefusedError } from './reset.js';

export const APP_REVIEW_RESET_JOB = 'app_review.reset';
/** The hour (UTC) of the nightly reset: the scheduler's hourly tick acts only in it. */
export const APP_REVIEW_RESET_HOUR_UTC = 3;

/**
 * The nightly reset of the App Review demo organisation (M6-MOBL-01, ED-95): a system job of the scheduler role,
 * acting once a day (03:00 UTC) when `APP_REVIEW_NIGHTLY_RESET=true` and `APP_REVIEW_TENANT_SLUG` is set. The wipe
 * runs as the retention role on its own short-lived pool; the reviewer's login is switched on and unlocked only when
 * the scheduler also has `IDENTITY_DATABASE_URL` (else the login is left as it is). The password is never changed.
 */
@Module({})
export class AppReviewModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly tenancy: TenancyService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerSystem(APP_REVIEW_RESET_JOB, async (_payload, ctx) => {
      const slug = this.config.APP_REVIEW_TENANT_SLUG;
      if (!this.config.APP_REVIEW_NIGHTLY_RESET || !slug) return;
      if (new Date().getUTCHours() !== APP_REVIEW_RESET_HOUR_UTC) return;
      const retentionUrl = this.config.RETENTION_DATABASE_URL;
      if (!retentionUrl) {
        ctx.logger.warn('App Review reset skipped: no RETENTION_DATABASE_URL');
        return;
      }
      const retention = new TenancyService({
        connectionString: retentionUrl,
        poolMax: 2,
        applicationName: 'assettracker-scheduler-app-review',
      });
      const identityUrl = this.config.IDENTITY_DATABASE_URL;
      const identity = identityUrl
        ? new IdentityDb(
            new TenancyService({
              connectionString: identityUrl,
              poolMax: 2,
              applicationName: 'assettracker-scheduler-app-review-identity',
            }),
          )
        : null;
      try {
        const result = await resetReviewTenant(
          {
            tenancy: this.tenancy,
            retention,
            identity,
            storage: this.storage,
            secretBox: this.secretBox,
          },
          { slug },
        );
        ctx.logger.info(
          { slug, assets: result.assets, login_restored: result.loginRestored },
          'App Review organisation reset',
        );
      } catch (err) {
        if (err instanceof ReviewTenantRefusedError) {
          ctx.logger.warn({ slug, reason: err.message }, 'App Review reset refused');
          return;
        }
        throw err;
      } finally {
        await retention.onModuleDestroy();
        await identity?.close();
      }
    });
  }
}
