import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { TenancyService } from '../tenancy/index.js';
import { IdentityDb } from './identity-db.js';
import { IdentityLookupService } from './identity-lookup.service.js';

/**
 * The `identity` schema's pool (M4-DB-01, ED-61): role `app_identity` through PgBouncer (`IDENTITY_DATABASE_URL`).
 * The api connects it, and since 0.8.8 (ED-61 amendment, AUDIT B.139) the scheduler: its billing jobs (renewals, the
 * refund of unfinished sign-ups) keep their rows in this schema. The env schema requires the URL in both. The worker
 * gets a disabled {@link IdentityDb} and never touches these tables.
 */
const IDENTITY_ROLES: ReadonlyArray<AppConfig['APP_ROLE']> = ['api', 'scheduler'];
/** The scheduler runs its jobs one at a time: a few connections are plenty. */
const SCHEDULER_POOL_MAX = 3;

@Global()
@Module({
  providers: [
    {
      provide: IdentityDb,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new IdentityDb(
          IDENTITY_ROLES.includes(config.APP_ROLE) && config.IDENTITY_DATABASE_URL
            ? new TenancyService({
                connectionString: config.IDENTITY_DATABASE_URL,
                poolMax:
                  config.APP_ROLE === 'scheduler'
                    ? Math.min(SCHEDULER_POOL_MAX, config.DB_POOL_MAX)
                    : config.DB_POOL_MAX,
                applicationName: 'assettracker-identity',
              })
            : null,
        ),
    },
    IdentityLookupService,
  ],
  exports: [IdentityDb, IdentityLookupService],
})
export class IdentityModule implements OnModuleDestroy {
  constructor(@Inject(IdentityDb) private readonly db: IdentityDb) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.close();
  }
}
