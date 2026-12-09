import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ControlPlaneService } from './control-plane.service.js';
import { ENTITLEMENT_SOURCE } from './entitlements.js';
import { PlanEnforcement } from './plan-enforcement.js';
import { PlanModuleInterceptor } from './plan-module.js';
import { DbEntitlementSource } from './plan-source.js';

/**
 * The control plane (M1-TEN-07): the tenant registry, and since M6 (ED-77) each organisation's plan: the entitlement
 * source ({@link DbEntitlementSource}, `identity.tenant_plan`), the enforcement of the plan's limits
 * ({@link PlanEnforcement}) and of its modules (the global {@link PlanModuleInterceptor}).
 */
@Global()
@Module({
  providers: [
    ControlPlaneService,
    { provide: ENTITLEMENT_SOURCE, useClass: DbEntitlementSource },
    PlanEnforcement,
    { provide: APP_INTERCEPTOR, useClass: PlanModuleInterceptor },
  ],
  exports: [ControlPlaneService, ENTITLEMENT_SOURCE, PlanEnforcement],
})
export class ControlPlaneModule {}
