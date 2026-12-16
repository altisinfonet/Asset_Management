import { Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import type { Tx } from '../tenancy/index.js';
import { type JobRunner, queueDefinition } from './catalogue.js';

/** Common to every handler invocation. */
export interface JobContextBase {
  jobId: string;
  queue: string;
  /** 0 on the first attempt. */
  retryCount: number;
  logger: Logger;
}

/**
 * Context of a TENANT-SCOPED job: the handler runs INSIDE `withTenantTx(payload.tenantId)`; `tx` is
 * that transaction (RLS context set, actor = the job id, request id = `job:<id>`). Everything the
 * handler writes, including audit rows, outbox events and follow-up jobs, commits with the handler's
 * completion or rolls back with its failure.
 */
export interface TenantJobContext extends JobContextBase {
  tenantId: string;
  tx: Tx;
}

/**
 * Context of a tenant-scoped job whose queue is `ownTransactions` (registered with `registerTenantSteps`): no
 * transaction is open while the handler runs; every read and write goes through `withTx`, which runs the callback in
 * its own `withTenantTx(tenantId)` (RLS context set, actor = the job id) and commits it when the callback returns.
 */
export interface TenantStepsJobContext extends JobContextBase {
  tenantId: string;
  withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export type TenantStepsJobHandler<P = Record<string, unknown>> = (
  payload: P & { tenantId: string },
  ctx: TenantStepsJobContext,
) => Promise<void>;

/** Context of a system job (no tenant): no transaction is open; the handler must not touch tenant data. */
export type SystemJobContext = JobContextBase;

export type TenantJobHandler<P = Record<string, unknown>> = (
  payload: P & { tenantId: string },
  ctx: TenantJobContext,
) => Promise<void>;
export type SystemJobHandler<P = Record<string, unknown>> = (
  payload: P,
  ctx: SystemJobContext,
) => Promise<void>;

export interface RegisteredHandler {
  queue: string;
  tenantScoped: boolean;
  /** A tenant handler that opens its own transactions (`TenantStepsJobContext`). */
  ownTransactions?: boolean;
  runsIn: JobRunner;
  handle: TenantJobHandler<never> | SystemJobHandler<never> | TenantStepsJobHandler<never>;
}

export class HandlerRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HandlerRegistrationError';
  }
}

/**
 * Where modules attach their job handlers (usually in `onModuleInit`). The worker and scheduler
 * roles subscribe to whatever is registered here for their runner. Registering is only possible for
 * a queue in the catalogue, and the registration form must match the catalogue entry, so a tenant
 * queue can only ever be handled by a handler that runs inside a tenant transaction.
 */
@Injectable()
export class JobHandlerRegistry {
  private readonly handlers = new Map<string, RegisteredHandler>();

  registerTenant<P = Record<string, unknown>>(queue: string, handle: TenantJobHandler<P>): void {
    const def = this.definition(queue);
    if (!def.tenantScoped) {
      throw new HandlerRegistrationError(`queue ${queue} is not tenant scoped: use registerSystem`);
    }
    if (def.ownTransactions) {
      throw new HandlerRegistrationError(
        `queue ${queue} opens its own transactions: use registerTenantSteps`,
      );
    }
    this.add({
      queue,
      tenantScoped: true,
      runsIn: def.runsIn,
      handle: handle as TenantJobHandler<never>,
    });
  }

  /** A tenant handler of an `ownTransactions` queue: it gets `ctx.withTx` instead of an open transaction. */
  registerTenantSteps<P = Record<string, unknown>>(
    queue: string,
    handle: TenantStepsJobHandler<P>,
  ): void {
    const def = this.definition(queue);
    if (!def.tenantScoped || !def.ownTransactions) {
      throw new HandlerRegistrationError(
        `queue ${queue} does not open its own transactions: use registerTenant or registerSystem`,
      );
    }
    this.add({
      queue,
      tenantScoped: true,
      ownTransactions: true,
      runsIn: def.runsIn,
      handle: handle as TenantStepsJobHandler<never>,
    });
  }

  registerSystem<P = Record<string, unknown>>(queue: string, handle: SystemJobHandler<P>): void {
    const def = this.definition(queue);
    if (def.tenantScoped) {
      throw new HandlerRegistrationError(
        `queue ${queue} is tenant scoped: use registerTenant (the handler must run in a tenant transaction)`,
      );
    }
    this.add({
      queue,
      tenantScoped: false,
      runsIn: def.runsIn,
      handle: handle as SystemJobHandler<never>,
    });
  }

  forRunner(runner: JobRunner): RegisteredHandler[] {
    return [...this.handlers.values()].filter((h) => h.runsIn === runner);
  }

  get(queue: string): RegisteredHandler | undefined {
    return this.handlers.get(queue);
  }

  has(queue: string): boolean {
    return this.handlers.has(queue);
  }

  private definition(queue: string) {
    const def = queueDefinition(queue);
    if (!def)
      throw new HandlerRegistrationError(`unknown job queue "${queue}" (src/jobs/catalogue.ts)`);
    return def;
  }

  private add(handler: RegisteredHandler): void {
    if (this.handlers.has(handler.queue)) {
      throw new HandlerRegistrationError(`a handler for ${handler.queue} is already registered`);
    }
    this.handlers.set(handler.queue, handler);
  }
}
