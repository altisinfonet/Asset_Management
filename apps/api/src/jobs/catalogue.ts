/**
 * The job catalogue (M1-PLAT-06/07): every queue the system knows, declared in ONE reviewable place.
 *
 * Queues are created by the `migrate` step (owner role, direct connection, `provisionJobs`), not at
 * runtime: the runtime role has no DDL. Adding a job therefore means a line here, then a deploy
 * (which runs `migrate`). `enqueue` and `register` both refuse a queue that is not listed.
 *
 * Rules every entry inherits (docs/03_system_architecture.md 5.2):
 *  - payloads are IDS ONLY (`ids/ids-only.ts`), because `pgboss.*` has no RLS;
 *  - a tenant-scoped queue requires `tenantId` in the payload and its handler runs inside
 *    `withTenantTx(tenantId)`: there is no way to run a tenant handler without tenant context;
 *  - no queue is created with `notify: true` and no instance enables `useListenNotify`
 *    (LISTEN does not work through PgBouncer transaction pooling; workers poll every 1-2 s).
 */
export type JobPriorityClass = 'interactive' | 'scheduled' | 'bulk';

/** pg-boss priority: higher is fetched first. interactive > scheduled > bulk. */
export const PRIORITY: Record<JobPriorityClass, number> = {
  interactive: 20,
  scheduled: 10,
  bulk: 0,
};

/** Which process role registers a handler for the queue. `scheduler` has the owner connection. */
export type JobRunner = 'worker' | 'scheduler';

export interface QueueDefinition {
  name: string;
  /** Payload must carry `tenantId`; the handler runs in a tenant transaction. */
  tenantScoped: boolean;
  priorityClass: JobPriorityClass;
  runsIn: JobRunner;
  /** Attempts after the first failure (pg-boss `retryLimit`) before the job is dead-lettered. */
  retryLimit: number;
  /** Seconds before the first retry; doubles per attempt (exponential backoff) up to `retryDelayMax`. */
  retryDelay: number;
  retryDelayMax?: number;
  /** A job active longer than this is failed and retried (hung handler). */
  expireInSeconds: number;
  /** `singletonSeconds` applied when `enqueue` receives a `singletonKey` (time-slot dedupe). */
  dedupeSeconds?: number;
  /**
   * Time limit of the tenant transaction the handler runs in (default 30 s, `DEFAULT_TX_OPTIONS`). Only
   * for jobs that legitimately compute for longer, such as rendering a large PDF.
   */
  transactionTimeoutSeconds?: number;
  /**
   * The handler opens its own short tenant transactions (`ctx.withTx`) instead of running inside one, so it can wait
   * on the network with no transaction (and no pooled connection) open: a slow remote server can then neither hold
   * row locks nor be rolled back by the transaction timeout (security review 2026-12-16). Registered with
   * `registerTenantSteps` only.
   */
  ownTransactions?: boolean;
  /**
   * The pg-boss queue policy, set when the queue is created (default `standard`). `stately`: at most one job waiting
   * and one running per `singletonKey`.
   */
  policy?: 'standard' | 'stately';
  /**
   * A tenant queue whose jobs also run while the organisation is suspended (or cancelled): the sweeps that keep a
   * retention promise, such as deleting expired export files. Never for an organisation that is being purged.
   */
  runsWhileSuspended?: boolean;
}

export const DEAD_LETTER_QUEUE = 'dead-letter';

const MINUTE = 60;

export const QUEUES = {
  /** MailSender.send -> worker renders the template and talks SMTP (M1-PLAT-09, ADR 0004). */
  'mail.send': {
    name: 'mail.send',
    tenantScoped: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 6,
    retryDelay: 10,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 2 * MINUTE,
  },
  /** No-op per-tenant tick, used by tests and as the liveness probe of the scheduler -> worker path. */
  'tenant.heartbeat': {
    name: 'tenant.heartbeat',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 5,
    expireInSeconds: MINUTE,
    dedupeSeconds: 60,
  },
  /**
   * Monthly partition rotation (M1-TEN-06). `app.ensure_partitions` is executable by the owner only,
   * so the handler runs in the scheduler role, which holds the direct owner connection.
   */
  'maintenance.partition-rotate': {
    name: 'maintenance.partition-rotate',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 60,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 6 * 60 * MINUTE,
  },
  // ---- M2 files (M2-FILE-02/03) ------------------------------------------------------------
  /** Stream a confirmed upload to ClamAV; clean -> thumbnail, infected -> delete + notify. */
  'attachment.scan': {
    name: 'attachment.scan',
    tenantScoped: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 6,
    retryDelay: 10,
    retryDelayMax: 10 * MINUTE,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
  },
  /** Re-encode a clean image into a metadata-free WebP thumbnail (sharp). */
  'attachment.thumbnail': {
    name: 'attachment.thumbnail',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 15,
    expireInSeconds: 3 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
  },
  /**
   * ED-43: removes the stored object and thumbnail of an archived (deleted) attachment and stamps
   * `purged_at`. Queued in the transaction that archives the row (so it runs after the commit) and by the
   * sweep for archived rows not purged yet. Idempotent; a storage error fails the job, which retries.
   */
  'attachment.purge': {
    name: 'attachment.purge',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 10,
    retryDelay: 30,
    retryDelayMax: 30 * MINUTE,
    expireInSeconds: 2 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
  },
  /** Orphan sweep: abandoned uploads, lost scan jobs, unpurged deleted files (per tenant, from the scheduler). */
  'attachment.sweep': {
    name: 'attachment.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
  },
  // ---- [M2-W2 LABELS] M2-TAG-02 ------------------------------------------------------------
  /** Render a label batch into a PDF (pdfkit + bwip-js), store it, flip the batch to ready. */
  'label.render': {
    name: 'label.render',
    tenantScoped: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 10,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 10 * MINUTE,
    transactionTimeoutSeconds: 2 * MINUTE,
  },
  /** Delete expired label files, re-queue render jobs that were lost (per tenant, from the scheduler). */
  'label.sweep': {
    name: 'label.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 10 * MINUTE,
  },
  // ---- M2 wave 2 (notifications, exports) -----------------------------------------------------
  /** Daily per tenant: one digest email per user with notifications waiting in the digest (M2-NOT-01). */
  'notification.digest': {
    name: 'notification.digest',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 60,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 10 * MINUTE,
    dedupeSeconds: 30 * MINUTE, // hourly (ED-84)
  },
  /** Daily per tenant: raises the overdue and due-soon alerts of loaner loans (M2-LOAN-03, ED-21). */
  'loan.alerts': {
    name: 'loan.alerts',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 60,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 10 * MINUTE,
    dedupeSeconds: 30 * MINUTE, // hourly (ED-84)
  },
  /** Daily per tenant: licence expiry and asset warranty alerts, once per lead time (M5-LIC-03, ED-66). */
  'expiry.alerts': {
    name: 'expiry.alerts',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 60,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 10 * MINUTE,
    dedupeSeconds: 30 * MINUTE, // hourly (ED-84)
  },
  /** Writes one CSV export through the StorageAdapter (M2-REG-02). Ids only: { tenantId, exportId }. */
  'export.run': {
    name: 'export.run',
    tenantScoped: true,
    priorityClass: 'bulk',
    runsIn: 'worker',
    retryLimit: 2,
    retryDelay: 30,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: 30 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
  },
  /** Deletes the files of exports older than their retention and marks them expired (per tenant, hourly). */
  'export.sweep': {
    name: 'export.sweep',
    tenantScoped: true,
    runsWhileSuspended: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 30 * MINUTE,
  },
  // ---- M4 Cloud beta (data portability, M4-SHA-02, ED-63) ----------------------------------------
  /**
   * Writes the full data-export archive of an organisation (every exported table as CSV and JSON, the re-importable
   * CSVs, the original files) as a zip through the StorageAdapter. Ids only: { tenantId, exportId }. Reads in the
   * job's own long transaction (paged, streamed to a temporary file); phase, progress and the outcome are written in
   * short separate transactions so the screen can follow it.
   */
  'data_export.run': {
    name: 'data_export.run',
    tenantScoped: true,
    priorityClass: 'bulk',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 60,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: 60 * MINUTE,
    dedupeSeconds: 5 * MINUTE,
    transactionTimeoutSeconds: 55 * MINUTE,
  },
  /** Deletes data-export archives past their retention; ends runs whose worker was lost (per tenant, hourly). */
  'data_export.sweep': {
    name: 'data_export.sweep',
    tenantScoped: true,
    runsWhileSuspended: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 30 * MINUTE,
  },
  // ---- M2 wave 3 (imports, M2-IMP) -------------------------------------------------------------
  /**
   * Reads the uploaded file, stores its rows and the column profile (M2-IMP-02). Ids only:
   * { tenantId, importId }. Waits (re-queues itself) while the upload is still being scanned.
   */
  'import.analyze': {
    name: 'import.analyze',
    tenantScoped: true,
    priorityClass: 'bulk',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 30,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: 15 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
    transactionTimeoutSeconds: 10 * MINUTE,
  },
  /**
   * ONE batch of a dry run or a commit (M2-IMP-04/05): one short transaction, which queues the next step
   * itself in the same transaction (so a crash loses nothing and repeats nothing). The payload is
   * { tenantId, importId }; the phase is the job's state. A step lost with its worker is retried by the
   * queue (expiry) and, failing that, re-queued by `import.sweep`.
   */
  'import.step': {
    name: 'import.step',
    tenantScoped: true,
    priorityClass: 'bulk',
    runsIn: 'worker',
    retryLimit: 5,
    retryDelay: 10,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: MINUTE,
    dedupeSeconds: 4 * MINUTE,
    transactionTimeoutSeconds: 3 * MINUTE,
  },
  /** Re-queues the step of imports whose worker job was lost (per tenant, every 5 minutes); ends the ones that kept failing for 6 hours. */
  'import.sweep': {
    name: 'import.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  /**
   * M5-SNIPE (ED-71): one step of a Snipe-IT run (a few dozen source requests, a direct-stage batch, or a check of
   * its child import), which queues the next one in the same transaction. Steps carry the run's step number, so a
   * repeated or late job does nothing. HTTP waits happen inside the step: the transaction may last a minute.
   */
  'snipeit.step': {
    name: 'snipeit.step',
    tenantScoped: true,
    priorityClass: 'bulk',
    runsIn: 'worker',
    retryLimit: 5,
    retryDelay: 15,
    retryDelayMax: 5 * MINUTE,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
    transactionTimeoutSeconds: 5 * MINUTE,
  },
  /** Wakes Snipe-IT runs whose step was lost; cancels idle ones after 7 days; purges one-off connections of failed runs after a day. */
  'snipeit.sweep': {
    name: 'snipeit.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  // ---- V1.1-3 Slack and Microsoft Teams alerts (ED-108) --------------------------------------
  /**
   * One attempt of one channel post (ids only), like `webhook.deliver`: claimed in one transaction, posted with none
   * open, recorded in a second one; a failure queues the next attempt itself.
   */
  'notification_channel.post': {
    name: 'notification_channel.post',
    tenantScoped: true,
    ownTransactions: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: MINUTE,
    dedupeSeconds: 30,
  },
  /** Queues posts whose job was lost, cancels those of paused channels, removes old ones (per tenant). */
  'notification_channel.sweep': {
    name: 'notification_channel.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  /** The morning summary of each channel: queued hourly, works once per organisation and local day. */
  'notification_channel.summary': {
    name: 'notification_channel.summary',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 60,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 10 * MINUTE,
    dedupeSeconds: 30 * MINUTE,
  },
  /**
   * M5-HOOK-02 (ED-74): one attempt of one webhook delivery (ids only). The handler claims the delivery in one short
   * transaction, POSTs the signed body with NO transaction open (10 s total deadline), then records the attempt in a
   * second transaction and, on failure, queues the next attempt itself with the delivery's backoff; the queue's own
   * retries only cover a crash of the handler. Interactive: the first attempt follows the commit.
   */
  'webhook.deliver': {
    name: 'webhook.deliver',
    tenantScoped: true,
    ownTransactions: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: MINUTE,
    dedupeSeconds: 30,
  },
  /** Queues deliveries whose attempt is due but whose job was lost; cancels those of paused or deleted endpoints. */
  'webhook.sweep': {
    name: 'webhook.sweep',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  /**
   * M6-BILL-05 (ED-77): once a day, reminders to the operators before an operator-managed contract ends (30 and 7
   * days) and the record of a lapsed one. A system job of the scheduler role, on the operator role's own pool
   * (`OPERATOR_DATABASE_URL`): it touches control-plane tables only.
   */
  'billing.contract-check': {
    name: 'billing.contract-check',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 6 * 60 * MINUTE,
  },
  /**
   * M6-MOBL-02 (ED-80): every hour, the accounts whose deletion's grace has passed are erased (the person erasure of
   * ED-62), as the retention role `app_retention` (`RETENTION_DATABASE_URL`): a system job of the scheduler role,
   * which alone holds that connection. Without it the job logs and does nothing.
   */
  'account.deletion-erase': {
    name: 'account.deletion-erase',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * MINUTE,
    dedupeSeconds: 50 * MINUTE,
  },
  /**
   * 0.8.5 (lawyer brief F-8): an Administrator asked to erase a person without a login (`POST /v1/people/{id}/erase`
   * wrote `app.person_erasure`); the api enqueues this in the same transaction so the scheduler erases the person at
   * once, as the retention role. Payload `{ organisation }` (the organisation's id). A refusal (a full data export
   * running) leaves the request for the hourly `account.deletion-erase` run.
   */
  'person.erasure-requested': {
    name: 'person.erasure-requested',
    tenantScoped: false,
    priorityClass: 'interactive',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 60,
    expireInSeconds: 15 * MINUTE,
  },
  // ---- M6 plan limits (M6-TOPS-03, M6-BILL-03; ED-81) -------------------------------------------
  /**
   * Daily per tenant: recounts the bytes of the organisation's stored files (`app.plan_usage`, kept by a trigger;
   * the recount corrects any drift) and decides the audit retention the purge applies: a bigger plan at once, a
   * smaller one only after a notice to the Administrators (`plan.audit_retention_reduced`, 30 days).
   */
  'plan.limits-check': {
    name: 'plan.limits-check',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 60,
    retryDelayMax: 15 * MINUTE,
    expireInSeconds: 10 * MINUTE,
    dedupeSeconds: 30 * MINUTE, // hourly (ED-84)
  },
  /**
   * Daily: Razorpay subscriptions paid for a sign-up or an in-app creation whose organisation was never created
   * (`BILLING_UNFINISHED_SIGNUP_DAYS`, 7) are cancelled and refunded at Razorpay, or left to the operators when the
   * refund needs a person; the payer gets a mail (ED-79 question 5). On the sign-in pool, in the scheduler role.
   */
  'billing.unfinished-signups': {
    name: 'billing.unfinished-signups',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * MINUTE,
    dedupeSeconds: 6 * 60 * MINUTE,
  },
  /**
   * M6-BILL-03 (ED-85): every hour, our renewals: due renewal charges on saved payment methods (requested
   * `BILLING_DEBIT_LEAD_HOURS` before the renewal date for the pre-debit notification), approvals asked for above the
   * automatic-debit limit, pending debits polled, periods ended (cancelled, grace) and graces lapsed. Idempotent per
   * subscription and period. On the sign-in pool, in the scheduler role.
   */
  'billing.renewals': {
    name: 'billing.renewals',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 2,
    retryDelay: 120,
    expireInSeconds: 30 * MINUTE,
    dedupeSeconds: 50 * MINUTE,
  },
  /**
   * M6-TOPS-04 (ED-82): every 5 minutes per organisation, the support grants and sessions whose time ran out are
   * recorded as expired (an audit entry each). Access already ended at that time (checked on every request).
   */
  'support.expiry': {
    name: 'support.expiry',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  // ---- M6-TOPS-03 per-organisation usage (ED-96) -----------------------------------------------
  /**
   * Every 5 minutes: each organisation's last 24 hours and 7 days (requests, errors, 429s, p95), recomputed from the
   * hourly usage rows into `identity.tenant_usage_summary` (the console's Usage column, sort and filter). A system job
   * of the scheduler role on the operator role's pool (`OPERATOR_DATABASE_URL`; skipped without it).
   */
  'usage.summary': {
    name: 'usage.summary',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 1,
    retryDelay: 60,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 4 * MINUTE,
  },
  /**
   * Every hour: the hourly usage rows of the last two complete UTC days are rolled up into daily rows (idempotent),
   * hourly rows older than 30 days and daily rows older than 13 months are deleted. Scheduler, operator pool.
   */
  'usage.rollup': {
    name: 'usage.rollup',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 15 * MINUTE,
    dedupeSeconds: 50 * MINUTE,
  },
  // ---- M6-MOBL-03 push notifications on the phone (ED-95) ---------------------------------------
  /**
   * Sends the waiting push messages of an organisation through Expo's push service (batches of 100), queued by the
   * notifier in the transaction that created the notification. Waits on the network with no transaction open
   * (`ownTransactions`); a batch Expo could not take is tried again by the message's own backoff.
   */
  'push.send': {
    name: 'push.send',
    tenantScoped: true,
    ownTransactions: true,
    priorityClass: 'interactive',
    runsIn: 'worker',
    retryLimit: 2,
    retryDelay: 30,
    expireInSeconds: 5 * MINUTE,
  },
  /**
   * Every 15 minutes per organisation: Expo's receipts of the sent pushes (a phone that is gone is removed), old rows
   * cleaned, lost sends queued again.
   */
  'push.receipts': {
    name: 'push.receipts',
    tenantScoped: true,
    ownTransactions: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 1,
    retryDelay: 60,
    expireInSeconds: 5 * MINUTE,
    dedupeSeconds: 10 * MINUTE,
  },
  // ---- M6-MOBL-01 the App Review demo organisation (ED-95) ---------------------------------------
  /**
   * Every night (03:00 UTC) when `APP_REVIEW_NIGHTLY_RESET=true`: the App Review demo organisation
   * (`APP_REVIEW_TENANT_SLUG`) is put back to its demo data. A system job of the scheduler role: the wipe runs as the
   * retention role (`RETENTION_DATABASE_URL`), the demo data is written as the runtime role in the organisation's own
   * tenant transaction. The reviewer's login and password are kept.
   */
  'app_review.reset': {
    name: 'app_review.reset',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 2,
    retryDelay: 300,
    expireInSeconds: 15 * MINUTE,
    dedupeSeconds: 50 * MINUTE,
  },
  /**
   * ED-110: "Reset demo data" of the operator console puts the sales demo organisation back to its demo data. Queued
   * by the api (ids only: { organisationId, requestId, operatorId }; `singletonKey` the organisation); a system job of
   * the scheduler role like `app_review.reset`. Not retried: the operator sees the failure and presses again.
   */
  'sales_demo.reset': {
    name: 'sales_demo.reset',
    tenantScoped: false,
    priorityClass: 'interactive',
    runsIn: 'scheduler',
    retryLimit: 0,
    retryDelay: 60,
    expireInSeconds: 15 * MINUTE,
    policy: 'stately',
  },
  /**
   * M6-TOPS-02 (ED-94): once a day, the organisation lifecycle: the last notice to the Administrators of a cancelled
   * organisation `ORGANISATION_PURGE_NOTICE_DAYS` (7) before its purge, then the purge of the cancelled organisations
   * past their window (never one under a legal hold), as the retention role (`RETENTION_DATABASE_URL`): a system job
   * of the scheduler role, which alone holds that connection.
   */
  'tenant.lifecycle': {
    name: 'tenant.lifecycle',
    tenantScoped: false,
    priorityClass: 'scheduled',
    runsIn: 'scheduler',
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 60 * MINUTE,
    dedupeSeconds: 6 * 60 * MINUTE,
  },
  /**
   * M6-TOPS-05 (ED-94): the storage clean-up after 12 months over the plan, per organisation, once a day. Does nothing
   * while `STORAGE_CLEANUP_ENABLED` is off (the default). Opens its own short transactions: removing files talks to
   * the object store with no transaction open, and a removal stopped half way is resumed by the next run.
   */
  'plan.storage-cleanup': {
    name: 'plan.storage-cleanup',
    tenantScoped: true,
    priorityClass: 'scheduled',
    runsIn: 'worker',
    retryLimit: 3,
    retryDelay: 300,
    retryDelayMax: 30 * MINUTE,
    expireInSeconds: 30 * MINUTE,
    dedupeSeconds: 6 * 60 * MINUTE,
    ownTransactions: true,
  },
} as const satisfies Record<string, QueueDefinition>;

export type QueueName = keyof typeof QUEUES;

export function queueDefinition(name: string): QueueDefinition | undefined {
  return (QUEUES as Record<string, QueueDefinition>)[name];
}

export function allQueues(): QueueDefinition[] {
  return Object.values(QUEUES) as QueueDefinition[];
}
