import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, planReminderDays } from '../config/env.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { TenancyService } from '../tenancy/index.js';
import { BillingController } from './billing.controller.js';
import { CONTRACT_CHECK_JOB, runContractCheck } from './contract-check.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { createPaymentProvider, PAYMENT_PROVIDER } from './payment-provider.js';
import { PlanService } from './plan.service.js';

/**
 * Plans and billing (M6-BILL-01/02/04/05, ED-77): the organisation's plan page, the payment provider seam (the fake
 * provider in development and tests, none in production until F-17), the control-plane mailer, and the daily contract
 * job of the scheduler (`billing.contract-check`, on the operator role's pool: `OPERATOR_DATABASE_URL`; skipped and
 * logged without it). Needs (global) TenancyService, IdentityDb, the entitlement source and the mail transport; the
 * RateLimitService of the auth module.
 */
@Module({
  imports: [AuthModule],
  controllers: [BillingController],
  providers: [
    PlanService,
    ControlPlaneMailer,
    {
      provide: PAYMENT_PROVIDER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createPaymentProvider(config),
    },
  ],
  exports: [PlanService, PAYMENT_PROVIDER, ControlPlaneMailer],
})
export class BillingModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingModule.name);
  private operatorDb: TenancyService | null = null;

  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly mailer: ControlPlaneMailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.registry.registerSystem(CONTRACT_CHECK_JOB, async () => {
      const url = this.config.OPERATOR_DATABASE_URL;
      if (!url) {
        this.logger.warn('contract check skipped: no OPERATOR_DATABASE_URL');
        return;
      }
      this.operatorDb ??= new TenancyService({
        connectionString: url,
        poolMax: 1,
        applicationName: 'assettracker-contract-check',
      });
      const result = await runContractCheck({
        db: this.operatorDb,
        mail: (to, mail) => this.mailer.send(to, mail),
        reminderDays: planReminderDays(this.config),
        defaultGraceDays: this.config.PLAN_GRACE_DAYS,
        consoleUrl: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/operator`,
      });
      this.logger.log(`contract check done: ${result.reminded} reminded, ${result.lapsed} lapsed`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.operatorDb?.onModuleDestroy();
  }
}
