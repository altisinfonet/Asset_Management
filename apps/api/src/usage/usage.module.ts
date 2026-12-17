import {
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { JobHandlerRegistry } from '../jobs/index.js';
import { onScrape, setTopTenantUsage } from '../observability/index.js';
import { usageRecorder } from './usage-recorder.js';
import { dayOf, UsageStore } from './usage-store.js';

export const USAGE_SUMMARY_JOB = 'usage.summary';
export const USAGE_ROLLUP_JOB = 'usage.rollup';
export const USAGE_STORE = Symbol('USAGE_STORE');

/** Failed flushes are logged at most this often (the database may be down for a while). */
const WARN_EVERY_MS = 5 * 60_000;
const TOP_CACHE_MS = 60_000;

/**
 * Per-organisation usage (M6-TOPS-03, ED-96): every process counts its organisations' requests and jobs in memory
 * (`usageRecorder`, fed by the Fastify hooks and the job worker) and adds them to the hourly rows every
 * `USAGE_FLUSH_SECONDS` through its own small pool on the operator role. The scheduler's system jobs keep the
 * 24-hour / 7-day summary (`usage.summary`, 5 minutes) and roll the hours up into days and apply the retention
 * (`usage.rollup`, hourly). Without `OPERATOR_DATABASE_URL` (no console) or with `USAGE_RECORDING=false` nothing is
 * recorded and the jobs do nothing.
 */
@Module({
  providers: [
    {
      provide: USAGE_STORE,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): UsageStore | null =>
        config.USAGE_RECORDING && config.OPERATOR_DATABASE_URL && config.APP_ROLE !== 'migrate'
          ? new UsageStore(config.OPERATOR_DATABASE_URL, `assettracker-${config.APP_ROLE}-usage`)
          : null,
    },
  ],
  exports: [USAGE_STORE],
})
export class UsageModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Usage');
  private timer?: NodeJS.Timeout;
  private flushing: Promise<void> = Promise.resolve();
  private lastWarn = 0;
  private topAt = 0;
  private unscrape?: () => void;

  constructor(
    @Inject(USAGE_STORE) private readonly store: UsageStore | null,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly registry: JobHandlerRegistry,
  ) {}

  onModuleInit(): void {
    usageRecorder.enabled = this.store !== null;
    this.registry.registerSystem(USAGE_SUMMARY_JOB, async (_payload, ctx) => {
      if (!this.store) {
        ctx.logger.info('usage summary skipped: no OPERATOR_DATABASE_URL or USAGE_RECORDING=false');
        return;
      }
      const organisations = await this.store.refreshSummary();
      ctx.logger.debug({ organisations }, 'usage summary done');
    });
    this.registry.registerSystem(USAGE_ROLLUP_JOB, async (_payload, ctx) => {
      if (!this.store) {
        ctx.logger.info('usage roll-up skipped: no OPERATOR_DATABASE_URL or USAGE_RECORDING=false');
        return;
      }
      // the two last complete days: a late flush of yesterday's last minutes is corrected the next hour
      const now = Date.now();
      const rolled: Record<string, number> = {};
      for (const back of [2, 1]) {
        const day = dayOf(now - back * 86_400_000);
        rolled[day] = await this.store.rollupDay(day);
      }
      const deleted = await this.store.applyRetention(now);
      ctx.logger.info({ rolled, deleted }, 'usage roll-up done');
    });
    if (!this.store) return;
    this.timer = setInterval(() => void this.flush(), this.config.USAGE_FLUSH_SECONDS * 1000);
    this.timer.unref();
    const topN = this.config.USAGE_METRICS_TOP_N;
    if (topN > 0 && this.config.APP_ROLE === 'api') {
      const store = this.store;
      this.unscrape = onScrape(async () => {
        if (Date.now() - this.topAt < TOP_CACHE_MS) return;
        this.topAt = Date.now();
        setTopTenantUsage(await store.top(topN));
      });
    }
  }

  /** Adds what this process gathered to the stored hours; on failure the counts are kept for the next try. */
  flush(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      if (!this.store) return;
      const deltas = usageRecorder.drain();
      if (deltas.length === 0) return;
      try {
        await this.store.flush(deltas);
      } catch (err) {
        usageRecorder.restore(deltas);
        if (Date.now() - this.lastWarn > WARN_EVERY_MS) {
          this.lastWarn = Date.now();
          this.logger.warn(`usage flush failed (kept for the next minute): ${String(err)}`);
        }
      }
    });
    return this.flushing;
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.unscrape?.();
    if (!this.store) return;
    // the last minute's counts, bounded: a shutdown never waits long on a slow database
    await Promise.race([this.flush(), new Promise((r) => setTimeout(r, 5_000).unref())]);
    await this.store.close().catch(() => undefined);
  }
}
