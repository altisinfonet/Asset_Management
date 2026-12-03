import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { problem } from '../platform/index.js';

/** The signed-in operator of an operator-console request (set by the OperatorGuard only). */
export interface OperatorContext {
  operatorId: string;
  email: string;
  displayName: string;
  lastLoginAt: Date | null;
  sessionId: string;
  csrfToken: string;
  session: { idleExpiresAt: Date; absoluteExpiresAt: Date };
}

declare module 'fastify' {
  interface FastifyRequest {
    operator?: OperatorContext;
  }
}

/** `@CurrentOperator() op: OperatorContext` (401 when the route was reached without an operator session). */
export const CurrentOperator = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const operator = ctx.switchToHttp().getRequest<FastifyRequest>().operator;
  if (!operator) throw problem.unauthorized();
  return operator;
});

/** `OperatorSession` of the contract (sign-in and `GET /v1/operator/auth/me`). */
export function operatorSessionDto(op: OperatorContext) {
  return {
    operator: {
      id: op.operatorId,
      email: op.email,
      display_name: op.displayName,
      last_login_at: op.lastLoginAt?.toISOString() ?? null,
    },
    csrf_token: op.csrfToken,
    session: {
      idle_expires_at: op.session.idleExpiresAt.toISOString(),
      absolute_expires_at: op.session.absoluteExpiresAt.toISOString(),
    },
  };
}
