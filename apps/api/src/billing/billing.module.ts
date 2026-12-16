import { Inject, Logger, Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AuthModule } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, planReminderDays } from '../config/env.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { TenancyService } from '../tenancy/index.js';
import { BillingController } from './billing.controller.js';
import { CONTRACT_CHECK_JOB, runContractCheck } from './contract-check.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import { BillingEngine } from './engine.service.js';
import { InvoiceService } from './invoices.js';
import { PlanService } from './plan.service.js';
import { PriceList } from './prices.js';
import { ProviderRegistry } from './providers.service.js';
import { RefundService } from './refunds.js';
import { IpCountryService } from './ip-country.js';
import { PaymentWebhookController } from './razorpay-webhook.controller.js';
import { PublicPricesController } from './public-prices.controller.js';
import { UNFINISHED_SIGNUPS_JOB, UnfinishedSignupsSweep } from './unfinished-signups.js';

export const RENEWALS_JOB = 'billing.renewals';

/**
 * Plans and billing (M6-BILL-01/02/03/04/05, ED-77, ED-79, ED-85): the organisation's plan page, the payments engine
 * (our subscriptions, renewals, grace, GST invoices; the providers the operator manages in the console only receive
 * payments), the providers' webhooks, the control-plane mailer, and three system jobs of the scheduler: the hourly
 * renewals (`billing.renewals`), the daily sweep of paid but unfinished sign-ups and the daily contract job
 * (`billing.contract-check`, on the operator role's pool: `OPERATOR_DATABASE_URL`; skipped and logged without it).
 */
@Module({
  imports: [AuthModule],
  controllers: [BillingController, PaymentWebhookController, PublicPricesController],
  providers: [
    PlanService,
    PriceList,
    ProviderRegistry,
    InvoiceService,
    RefundService,
    IpCountryService,
    BillingEngine,
    ControlPlaneMailer,
    UnfinishedSignupsSweep,
  ],
  exports: [
    PlanService,
    PriceList,
    ProviderRegistry,
    InvoiceService,
    RefundService,
    IpCountryService,
    BillingEngine,
    ControlPlaneMailer,
    UnfinishedSignupsSweep,
  ],
})
export class BillingModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingModule.name);
  private operatorDb: TenancyService | null = null;

  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly mailer: ControlPlaneMailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly unfinished: UnfinishedSignupsSweep,
    private readonly engine: BillingEngine,
  ) {}

  onModuleInit(): void {
    // ED-85: our renewals, every hour
    this.registry.registerSystem(RENEWALS_JOB, async () => {
      const r = await this.engine.runRenewals();
      if (r.charged + r.approvals + r.polled + r.ended + r.lapsed > 0) {
        this.logger.log(
          `renewals: ${r.charged} charged, ${r.approvals} approvals asked, ${r.polled} polled, ${r.ended} periods ended, ${r.lapsed} lapsed`,
        );
      }
    });
    // ED-81 (ED-79 question 5): paid but unfinished sign-ups, ended and refunded after 7 days
    this.registry.registerSystem(UNFINISHED_SIGNUPS_JOB, async () => {
      await this.unfinished.run();
    });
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
