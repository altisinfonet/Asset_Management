import { Global, Module } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, settingsRefreshSeconds } from '../config/env.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { TenancyService } from '../tenancy/index.js';
import { ServiceSettings } from './service-settings.js';

/**
 * The operator's settings in force (ED-101), for every role and module. Global: the mail transport, sign-in, sign-up,
 * billing and support ask {@link ServiceSettings} instead of the configuration for the values the console can change.
 */
@Global()
@Module({
  providers: [
    {
      provide: ServiceSettings,
      inject: [APP_CONFIG, SECRET_BOX, TenancyService],
      useFactory: (config: AppConfig, box: SecretBox, runtime: TenancyService) =>
        new ServiceSettings(config, box, runtime, settingsReader(config)),
    },
  ],
  exports: [ServiceSettings],
})
export class ServiceSettingsModule {}

/** The connection the settings are read on: the operator role's, one per process; null: none is configured. */
export function settingsReader(config: AppConfig): TenancyService | null {
  return settingsRefreshSeconds(config) > 0 &&
    config.OPERATOR_DATABASE_URL &&
    config.APP_ROLE !== 'migrate'
    ? new TenancyService({
        connectionString: config.OPERATOR_DATABASE_URL,
        poolMax: 1,
        applicationName: `assettracker-${config.APP_ROLE}-settings`,
      })
    : null;
}
