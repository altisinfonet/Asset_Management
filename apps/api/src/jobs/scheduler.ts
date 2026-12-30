import type { Logger } from 'pino';
import type { ControlPlaneService } from '../control-plane/index.js';
import { queueDefinition } from './catalogue.js';
import type { PgBossJobQueue } from './job-queue.js';

/**
 * A cron-like producer: every `everySeconds` it enqueues a job, one per ACTIVE TENANT (enumerated
 * from the control plane: ids and status only; a queue marked `runsWhileSuspended` also gets the
 * suspended ones) or one global job.
 *
 * SINGLETON KEYS make two schedulers safe: each job is enqueued with
 * `singletonKey = <producer>[:<tenantId>]` and `singletonSeconds = everySeconds`, which pg-boss
 * turns into a unique index on (queue, time slot, key). Whichever scheduler inserts first wins; the
 * other gets `null` back (the adapter returns ''). A restart or a second replica cannot duplicate a
 * run inside the same slot, and nothing needs a lock.
 */
export interface Producer {
  name: string;
  queue: string;
  everySeconds: number;
  perTenant: boolean;
}

export const PRODUCERS: readonly Producer[] = [
  { name: 'tenant-heartbeat', queue: 'tenant.heartbeat', everySeconds: 60, perTenant: true },
  // Daily: rolls the partition window forward (a monthly rotation would leave no margin for a missed run).
  {
    name: 'partition-rotate',
    queue: 'maintenance.partition-rotate',
    everySeconds: 24 * 3600,
    perTenant: false,
  },
  // M2-FILE-02: orphan sweep (abandoned uploads, lost scan jobs), every 5 minutes per tenant.
  { name: 'attachment-sweep', queue: 'attachment.sweep', everySeconds: 300, perTenant: true },
  // [M2-W2 LABELS] expired label files and lost render jobs, every 10 minutes per tenant.
  { name: 'label-sweep', queue: 'label.sweep', everySeconds: 600, perTenant: true },
  // M2-NOT-01: the daily notification digest (one email per user), M2-REG-02: expired export files.
  // ED-84: the daily jobs that send mails are enqueued EVERY HOUR; each run works only once per organisation and
  // local day, from 08:00 in the organisation's time zone (`claimDailyRun`, ledger `app.daily_job_run`).
  {
    name: 'notification-digest',
    queue: 'notification.digest',
    everySeconds: 3600,
    perTenant: true,
  },
  { name: 'export-sweep', queue: 'export.sweep', everySeconds: 3600, perTenant: true },
  // M4-SHA-02: full data-export archives past their retention, and runs whose worker was lost.
  { name: 'data-export-sweep', queue: 'data_export.sweep', everySeconds: 3600, perTenant: true },
  // M2-IMP-01: imports whose worker job was lost are picked up again.
  { name: 'import-sweep', queue: 'import.sweep', everySeconds: 300, perTenant: true },
  // M2-LOAN-03: overdue and due-soon alerts of loaner loans, once a day per tenant at 08:00 its time (ED-84).
  { name: 'loan-alerts', queue: 'loan.alerts', everySeconds: 3600, perTenant: true },
  // M5-LIC-03: licence expiry and asset warranty alerts, once a day per tenant at 08:00 its time (ED-84).
  { name: 'expiry-alerts', queue: 'expiry.alerts', everySeconds: 3600, perTenant: true },
  // M5-SNIPE (ED-71): Snipe-IT runs whose job was lost are woken; abandoned runs lose their one-off connection.
  { name: 'snipeit-sweep', queue: 'snipeit.sweep', everySeconds: 300, perTenant: true },
  // M5-HOOK-02 (ED-74): webhook deliveries whose job was lost are queued again.
  { name: 'webhook-sweep', queue: 'webhook.sweep', everySeconds: 300, perTenant: true },
  // V1.1-3 (ED-108): lost Slack / Teams posts are queued again and old ones removed; the morning summary.
  {
    name: 'channel-sweep',
    queue: 'notification_channel.sweep',
    everySeconds: 300,
    perTenant: true,
  },
  {
    name: 'channel-summary',
    queue: 'notification_channel.summary',
    everySeconds: 3600,
    perTenant: true,
  },
  // M6-BILL-05 (ED-77): contract reminders to the operators and the record of a lapsed contract, once a day.
  {
    name: 'contract-check',
    queue: 'billing.contract-check',
    everySeconds: 86_400,
    perTenant: false,
  },
  // M6-TOPS-04 (ED-82): expired support grants and sessions are recorded, every 5 minutes per tenant.
  { name: 'support-expiry', queue: 'support.expiry', everySeconds: 300, perTenant: true },
  // M6-MOBL-02 (ED-80): deleted accounts whose grace has passed are erased, every hour.
  {
    name: 'account-deletion-erase',
    queue: 'account.deletion-erase',
    everySeconds: 3600,
    perTenant: false,
  },
  // M6-TOPS-03 (ED-81): the stored-files recount and the audit retention of the plan, once a day per tenant at 08:00
  // its time (ED-84: its notices are mails to the Administrators).
  { name: 'plan-limits-check', queue: 'plan.limits-check', everySeconds: 3600, perTenant: true },
  // M6-BILL-03 (ED-81): paid but unfinished sign-ups are cancelled and refunded after 7 days, once a day.
  {
    name: 'unfinished-signups',
    queue: 'billing.unfinished-signups',
    everySeconds: 86_400,
    perTenant: false,
  },
  // M6-BILL-03 (ED-85): our renewals (charges, approvals, polling, grace and lapse), every hour.
  { name: 'billing-renewals', queue: 'billing.renewals', everySeconds: 3600, perTenant: false },
  // M6-TOPS-03 (ED-96): the per-organisation usage summary every 5 minutes; the daily roll-up and retention hourly.
  { name: 'usage-summary', queue: 'usage.summary', everySeconds: 300, perTenant: false },
  { name: 'usage-rollup', queue: 'usage.rollup', everySeconds: 3600, perTenant: false },
  // M6-MOBL-03 (ED-95): Expo's push receipts (phones that are gone are removed) and lost sends, every 15 minutes.
  { name: 'push-receipts', queue: 'push.receipts', everySeconds: 900, perTenant: true },
  // M6-MOBL-01 (ED-95): the App Review demo organisation's nightly reset; the job itself runs only at 03:00 UTC and
  // only when APP_REVIEW_NIGHTLY_RESET=true.
  { name: 'app-review-reset', queue: 'app_review.reset', everySeconds: 3600, perTenant: false },
  // M6-TOPS-02 (ED-94): the last notice before the purge, and the purge of cancelled organisations, once a day.
  {
    name: 'organisation-lifecycle',
    queue: 'tenant.lifecycle',
    everySeconds: 86_400,
    perTenant: false,
  },
  // M6-TOPS-05 (ED-94): the storage clean-up after 12 months over the plan (off by default), once a day per tenant.
  {
    name: 'storage-cleanup',
    queue: 'plan.storage-cleanup',
    everySeconds: 86_400,
    perTenant: true,
  },
];

export interface SchedulerDeps {
  queue: Pick<PgBossJobQueue, 'enqueue'>;
  controlPlane: Pick<ControlPlaneService, 'listActiveTenants' | 'listTenantsNotBeingDeleted'>;
  logger: Logger;
  producers?: readonly Producer[];
  now?: () => number;
}

export class Scheduler {
  private readonly lastBucket = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private running = Promise.resolve();

  constructor(private readonly deps: SchedulerDeps) {}

  /** Re-evaluates every `tickSeconds`. A producer fans out once per time slot per process. */
  start(tickSeconds: number): void {
    const tick = () => {
      this.running = this.running
        .then(async () => {
          await this.tick();
        })
        .catch((err: unknown) => this.deps.logger.error({ err }, 'scheduler tick failed'));
    };
    tick();
    this.timer = setInterval(tick, tickSeconds * 1000);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  /** One evaluation; returns how many jobs were actually inserted (deduplicated ones excluded). */
  async tick(): Promise<number> {
    const now = (this.deps.now ?? Date.now)();
    let inserted = 0;
    for (const producer of this.deps.producers ?? PRODUCERS) {
      const bucket = Math.floor(now / (producer.everySeconds * 1000));
      if (this.lastBucket.get(producer.name) === bucket) continue;
      inserted += await this.produce(producer, bucket);
      this.lastBucket.set(producer.name, bucket);
    }
    return inserted;
  }

  private async produce(producer: Producer, bucket: number): Promise<number> {
    const { queue, controlPlane, logger } = this.deps;
    let inserted = 0;
    if (!producer.perTenant) {
      const id = await queue.enqueue(
        producer.queue,
        { bucket },
        {
          singletonKey: producer.name,
          singletonSeconds: producer.everySeconds,
        },
      );
      return id ? 1 : 0;
    }
    const tenants = queueDefinition(producer.queue)?.runsWhileSuspended
      ? await controlPlane.listTenantsNotBeingDeleted()
      : await controlPlane.listActiveTenants();
    for (const tenant of tenants) {
      const id = await queue.enqueue(
        producer.queue,
        { tenantId: tenant.tenantId, bucket },
        {
          singletonKey: `${producer.name}:${tenant.tenantId}`,
          singletonSeconds: producer.everySeconds,
        },
      );
      if (id) inserted += 1;
    }
    logger.debug(
      { producer: producer.name, tenants: tenants.length, inserted },
      'fan-out enqueued',
    );
    return inserted;
  }
}
