import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { from, type Observable, switchMap } from 'rxjs';
import { PlanEnforcement } from './plan-enforcement.js';
import type { ModuleKey } from './plans.js';

export const PLAN_MODULE_KEY = 'plan:module';

/**
 * `@PlanModule('reports')` on a controller (or a route): every route of it belongs to that module of the plans
 * (`x-plan-module` in the contract, ED-77). When the organisation's plan leaves the module out, the route answers
 * `403 plan-feature` before the handler runs. Every plan includes every module today (plan 8.2), so this is the
 * mechanism the parity tests (M6-BILL-04) check, ready for a module that a plan leaves out.
 */
export const PlanModule = (module: ModuleKey) => SetMetadata(PLAN_MODULE_KEY, module);

export function planModuleOf(
  reflector: Reflector,
  targets: [handler: () => unknown, cls: abstract new (...args: never[]) => unknown],
): ModuleKey | undefined {
  return reflector.getAllAndOverride<ModuleKey | undefined>(PLAN_MODULE_KEY, targets);
}

/**
 * Global interceptor (after the guards, so the organisation is known): checks the route's module against the
 * organisation's plan. Routes without a module, and requests without an organisation (public, operator), pass.
 */
@Injectable()
export class PlanModuleInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly plans: PlanEnforcement,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const module = planModuleOf(this.reflector, [
      context.getHandler() as () => unknown,
      context.getClass() as abstract new (...args: never[]) => unknown,
    ]);
    if (!module) return next.handle();
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { auth?: { tenantId?: string } }>();
    const tenantId = request.auth?.tenantId;
    if (!tenantId) return next.handle();
    return from(this.plans.assertModule(tenantId, module)).pipe(switchMap(() => next.handle()));
  }
}
