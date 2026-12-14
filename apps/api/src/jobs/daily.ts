import { claimDailyRun, type DailyRun } from '../tenancy/index.js';
import type { TenantJobContext, TenantJobHandler } from './registry.js';

/**
 * ED-84: the handler of a daily job that sends mails (loan alerts, expiry alerts, the notification digest, the plan
 * limits notices). The scheduler enqueues the job every hour for every organisation; this wrapper runs `work` only
 * once per organisation and LOCAL day, at the first run from 08:00 in the organisation's time zone on
 * (`claimDailyRun`: the ledger row `app.daily_job_run` commits with the work in the job's transaction). Earlier runs
 * of the day, and later runs once the day's work is done, return at once. `clock` lets a test move the time.
 */
export function dailyAtLocalHour<P extends Record<string, unknown> = Record<string, unknown>>(
  job: string,
  work: (
    payload: P & { tenantId: string },
    ctx: TenantJobContext,
    run: DailyRun,
  ) => Promise<unknown>,
  clock: () => Date = () => new Date(),
): TenantJobHandler<P> {
  return async (payload, ctx) => {
    const run = await claimDailyRun(ctx.tx, job, clock());
    if (!run) {
      ctx.logger.debug({ job }, 'daily job: not due in this organisation now');
      return;
    }
    await work(payload, ctx, run);
  };
}
