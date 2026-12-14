import { Module, type OnModuleInit } from '@nestjs/common';
import { JobHandlerRegistry, dailyAtLocalHour } from '../jobs/index.js';
import { PLAN_LIMITS_CHECK_JOB, PlanLimitsCheck } from './limits-check.js';

/**
 * The plan limits of ED-81 (M6-TOPS-03, M6-BILL-03) that need a job: the daily per-tenant `plan.limits-check` (the
 * stored-files recount and the plan's audit retention with its notice). The storage check of an upload, the import
 * and export quotas and the screens read the plan through the control plane (`PlanEnforcement`, entitlements).
 */
@Module({
  providers: [PlanLimitsCheck],
  exports: [PlanLimitsCheck],
})
export class PlanLimitsModule implements OnModuleInit {
  constructor(
    private readonly registry: JobHandlerRegistry,
    private readonly check: PlanLimitsCheck,
  ) {}

  onModuleInit(): void {
    // ED-84: once per organisation and local day, from 08:00 its time (its notices are mails)
    this.registry.registerTenant(
      PLAN_LIMITS_CHECK_JOB,
      dailyAtLocalHour(PLAN_LIMITS_CHECK_JOB, (_payload, ctx) => this.check.run(ctx)),
    );
  }
}
