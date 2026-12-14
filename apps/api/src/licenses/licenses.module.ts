import { Module, type OnModuleInit } from '@nestjs/common';
import { JobHandlerRegistry, dailyAtLocalHour } from '../jobs/index.js';
import { RegistryModule } from '../registry/index.js';
import { EXPIRY_ALERTS_JOB, ExpiryAlertSettingsService, ExpiryAlerts } from './expiry-alerts.js';
import {
  AssetLicensesController,
  ExpiryAlertSettingsController,
  LicensesController,
  PersonLicensesController,
} from './licenses.controller.js';
import { LicensesService } from './licenses.service.js';

/**
 * Software licences (M5-LIC-01..04, ED-66): licence records with an envelope-encrypted key (SECRET_BOX), seats held
 * by people or assets (never more than the licence has), the expiry alert settings and the daily `expiry.alerts`
 * job (licence expiry and asset warranty alerts). Organisation-wide: the licence permissions are org-only.
 */
@Module({
  imports: [RegistryModule],
  controllers: [
    LicensesController,
    PersonLicensesController,
    AssetLicensesController,
    ExpiryAlertSettingsController,
  ],
  providers: [LicensesService, ExpiryAlertSettingsService, ExpiryAlerts],
  exports: [LicensesService, ExpiryAlertSettingsService],
})
export class LicensesModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly alerts: ExpiryAlerts,
  ) {}

  onModuleInit(): void {
    // ED-84: once per organisation and local day, from 08:00 its time
    this.registry.registerTenant(
      EXPIRY_ALERTS_JOB,
      dailyAtLocalHour(EXPIRY_ALERTS_JOB, (payload, ctx, run) =>
        this.alerts.run(payload, ctx, run.today),
      ),
    );
  }
}
