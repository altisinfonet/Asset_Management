import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { accessRuleOf } from '../auth/index.js';
import { OperatorAuthService } from './operator-auth.service.js';

/**
 * Global guard of the operator console (ED-58), next to the tenant AuthGuard. It acts ONLY on routes declared
 * `@OperatorOnly()` (rule kind `operator`, which the tenant guard leaves alone): the operator session comes from
 * the operator cookie and nothing else, and `request.operator` is set. Every other route passes untouched, so an
 * operator session can never be used on a tenant route (the tenant guard reads only the tenant credentials).
 */
@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: OperatorAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const rule = accessRuleOf(this.reflector, [
      context.getHandler() as () => unknown,
      context.getClass() as abstract new (...args: never[]) => unknown,
    ]);
    if (rule?.kind !== 'operator') return true;
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    request.operator = await this.auth.authenticate(request);
    return true;
  }
}
