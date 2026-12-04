import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { TenancyService } from '../tenancy/index.js';
import { IdentityDb } from './identity-db.js';
import { IdentityLookupService } from './identity-lookup.service.js';

/**
 * The `identity` schema's pool (M4-DB-01, ED-61): role `app_identity` through PgBouncer (`IDENTITY_DATABASE_URL`).
 * Only the api role connects it (the env schema requires the URL there); worker and scheduler get a disabled
 * {@link IdentityDb} and never touch the sign-in tables.
 */
@Global()
@Module({
  providers: [
    {
      provide: IdentityDb,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new IdentityDb(
          config.APP_ROLE === 'api' && config.IDENTITY_DATABASE_URL
            ? new TenancyService({
                connectionString: config.IDENTITY_DATABASE_URL,
                poolMax: config.DB_POOL_MAX,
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
