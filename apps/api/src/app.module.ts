import { type DynamicModule, Module, type ModuleMetadata } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AuditLogModule } from './audit-log/index.js';
import { BillingModule } from './billing/index.js';
import { SignupModule } from './signup/index.js';
import { AuthModule } from './auth/index.js';
import { ConfigModule } from './config/config.module.js';
import type { AppConfig } from './config/env.js';
import { ControlPlaneModule } from './control-plane/index.js';
import { DataExportModule } from './data-export/index.js';
import { DepartmentsModule } from './departments/index.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './identity/index.js';
import { LicensesModule } from './licenses/index.js';
import { IntegrationsModule } from './integrations/index.js';
import { LifecycleModule } from './lifecycle/index.js';
import { LoanersModule } from './loaners/index.js';
import { LocationsModule } from './locations/index.js';
import { MaintenanceModule } from './maintenance/index.js';
import { NotificationsModule } from './notifications/index.js';
import { ExportsModule } from './exports/index.js';
import { ImportModule } from './importer/index.js';
import { ViewsModule } from './views/index.js';
import { WebhooksModule } from './webhooks/index.js';
import { pinoHttpParams } from './logging/logger.js';
import { OpenApiModule } from './openapi/index.js';
import { OnboardingModule } from './onboarding/index.js';
import { PlanLimitsModule } from './plan-limits/index.js';
import { OperatorModule } from './operator/index.js';
import { PeopleModule } from './people/index.js';
import { PlatformModule } from './platform/index.js';
import { PushModule } from './push/index.js';
import { AppReviewModule } from './app-review/app-review.module.js';
import { SalesDemoModule } from './sales-demo/sales-demo.module.js';
import { ReportsModule } from './reports/index.js';
import { FilesModule } from './files/index.js';
import { RegistryModule } from './registry/index.js';
import { StockModule } from './stock/index.js';
import { StocktakesModule } from './stocktakes/index.js';
import { SupportAccessModule } from './support-access/index.js';
import { SupportModule } from './support/index.js';
import { OrganisationLifecycleModule } from './organisation-lifecycle/index.js';
import { ServiceSettingsModule } from './service-settings/index.js';
import { StorageCleanupModule } from './storage-cleanup/index.js';
import { TaggingModule } from './tagging/index.js';
import { TenancyModule } from './tenancy/index.js';
import { UsageModule } from './usage/index.js';

export interface AppModuleOptions {
  /**
   * Register the auth module (default true). Only e2e fixtures that fake authentication themselves
   * (test/support/demo-module.ts) turn it off; production code never does.
   */
  auth?: boolean;
}

@Module({})
export class AppModule {
  /** `extraImports`: feature modules (and, in e2e tests, fixture controllers) added to the app. */
  static register(
    config: AppConfig,
    extraImports: ModuleMetadata['imports'] = [],
    options: AppModuleOptions = {},
  ): DynamicModule {
    const auth = options.auth !== false;
    return {
      module: AppModule,
      imports: [
        ConfigModule.forRoot(config),
        LoggerModule.forRoot(pinoHttpParams(config)),
        TenancyModule,
        // ED-101: the operator console's settings in force (every role; the environment applies without them)
        ServiceSettingsModule,
        PlatformModule,
        ControlPlaneModule,
        IdentityModule,
        // M6-TOPS-03 (ED-96): per-organisation usage counters (every role; off without OPERATOR_DATABASE_URL)
        UsageModule,
        ...(auth
          ? [
              AuthModule,
              // M6-MOBL-03: push notifications on the phone (ED-95); global, the session service uses it
              PushModule,
              RegistryModule,
              LocationsModule,
              PeopleModule,
              DepartmentsModule,
              LifecycleModule,
              LoanersModule,
              FilesModule,
              StockModule,
              TaggingModule,
              // M2 wave 2
              MaintenanceModule,
              NotificationsModule,
              ViewsModule,
              ExportsModule,
              ReportsModule,
              // M2 wave 3
              ImportModule,
              // M3: stocktake
              StocktakesModule,
              // M4: the operator console (its own sign-in, guard and database role; ED-58)
              OperatorModule,
              // M4: first-run onboarding of an organisation (ED-60)
              OnboardingModule,
              // M4: full data export of an organisation (ED-63)
              DataExportModule,
              // M5: software licences (ED-66)
              LicensesModule,
              IntegrationsModule,
              // M5: the audit log screen and the audit retention (ED-73)
              AuditLogModule,
              // M5: outgoing webhooks (ED-74)
              WebhooksModule,
              // M6: plans and billing (ED-77), self-service sign-up (ED-78)
              BillingModule,
              SignupModule,
              // M6: per-plan storage, audit retention and job quotas (ED-81)
              PlanLimitsModule,
              // M6: the support console, the organisation's side (ED-82)
              SupportAccessModule,
              // M6: Help and support, the Contact support message (ED-83)
              SupportModule,
              // M6: the App Review demo organisation's nightly reset (ED-95)
              AppReviewModule,
              // ED-110: the sales demo organisation's reset, asked for in the operator console
              SalesDemoModule,
              // M6: the organisation lifecycle (cancel, notice, purge) and the storage clean-up (ED-94)
              OrganisationLifecycleModule,
              StorageCleanupModule,
            ]
          : []),
        HealthModule,
        OpenApiModule,
        ...extraImports,
      ],
    };
  }
}
