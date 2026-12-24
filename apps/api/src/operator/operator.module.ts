import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthModule, PasswordService } from '../auth/index.js';
import { BillingModule } from '../billing/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { TenancyService } from '../tenancy/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import { OperatorAuthService } from './operator-auth.service.js';
import { OPERATOR_DB, type OperatorDb } from './operator-db.js';
import { OperatorDemoResetService } from './operator-demo-reset.service.js';
import { OperatorOrganisationsService } from './operator-organisations.service.js';
import { OperatorPaymentsController } from './operator-payments.controller.js';
import { OperatorLanguagesController } from './operator-languages.controller.js';
import { OperatorLanguagesService } from './operator-languages.service.js';
import { OperatorPaymentsService } from './operator-payments.service.js';
import { OperatorPlansService } from './operator-plans.service.js';
import { OperatorPricesService } from './operator-prices.service.js';
import { SupportAccessModule } from '../support-access/index.js';
import { OperatorSettingsController } from './operator-settings.controller.js';
import { OperatorSettingsService } from './operator-settings.service.js';
import { OperatorStorageSettingsService } from './operator-storage-settings.service.js';
import { OperatorSupportController } from './operator-support.controller.js';
import { OperatorSupportRequestsService } from './operator-support-requests.service.js';
import { OperatorSupportService } from './operator-support.service.js';
import { OperatorUsageService } from './operator-usage.service.js';
import { OperatorController } from './operator.controller.js';
import { OperatorGuard } from './operator.guard.js';
import { PublicSettingsController } from './public-settings.controller.js';

/**
 * Operator console (M4-TOPS-01, ED-58): our own staff manage the organisations of the Cloud beta. Registers the
 * global {@link OperatorGuard} (routes declared `@OperatorOnly()`), and its own connection pool as role
 * `app_operator` (`OPERATOR_DATABASE_URL`, api role only; without it the console answers 404). Needs (global)
 * TenancyService, ControlPlaneService and the ports MAIL_SENDER and SECRET_BOX.
 */
@Module({
  // ED-82: the support console (AuthModule for the support cookie, SupportAccessModule for the organisation's half);
  // 0.7.2: BillingModule for an operator's refund (the payments engine, on the sign-in pool)
  imports: [AuthModule, SupportAccessModule, BillingModule],
  controllers: [
    OperatorController,
    OperatorSupportController,
    OperatorPaymentsController,
    OperatorLanguagesController,
    // ED-101: Settings, and what the apps read of them before anybody is signed in
    OperatorSettingsController,
    PublicSettingsController,
  ],
  providers: [
    {
      provide: OPERATOR_DB,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): OperatorDb =>
        config.APP_ROLE === 'api' && config.OPERATOR_DATABASE_URL
          ? new TenancyService({
              connectionString: config.OPERATOR_DATABASE_URL,
              poolMax: 3,
              applicationName: 'assettracker-operator',
            })
          : null,
    },
    PasswordService,
    OperatorAuditService,
    OperatorAuthService,
    OperatorOrganisationsService,
    OperatorPlansService,
    OperatorPaymentsService,
    OperatorLanguagesService,
    OperatorPricesService,
    OperatorSettingsService,
    OperatorStorageSettingsService,
    OperatorSupportService,
    OperatorSupportRequestsService,
    // M6-TOPS-03 (ED-96): an organisation's Usage page
    OperatorUsageService,
    // ED-110: "Reset demo data" of the sales demo organisation
    OperatorDemoResetService,
    { provide: APP_GUARD, useClass: OperatorGuard },
  ],
})
export class OperatorModule implements OnModuleDestroy {
  constructor(@Inject(OPERATOR_DB) private readonly db: OperatorDb) {}

  async onModuleDestroy(): Promise<void> {
    await this.db?.onModuleDestroy();
  }
}
