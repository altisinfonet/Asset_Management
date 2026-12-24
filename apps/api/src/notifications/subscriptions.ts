import { PLANS } from '../control-plane/index.js';
import type { OutboxDelivery } from '../outbox/index.js';
import type { Tx } from '../tenancy/index.js';
import {
  type EmailRecipientResolver,
  type RecipientResolver,
  anyOf,
  holdersOf,
  loanBorrowerWithoutLogin,
  loginOfPerson,
  payloadUser,
  poolManagers,
} from './recipients.js';
import type { NotificationType } from './types.js';

/**
 * THE SUBSCRIBER MAPPING (M2-NOT-01): which outbox events become which notification, for whom, with
 * what text. This table is the only thing a module (or the integrator of parallel branches) edits to
 * get a notification out of a domain event:
 *
 *   1. register the TYPE in `types.ts` (label, default delivery, who gets it) and its texts in
 *      `templates.ts` (`notification.<type>.title` / `.body`);
 *   2. add ONE entry below: the outbox `event` type, the `type`, the `recipients` resolver and a
 *      `describe` function that turns the event into template variables, a link and the subject.
 *
 * Entries run in the outbox relay's tenant transaction: whatever they read is read under RLS, and the
 * notification rows and the email commit atomically with the event being marked delivered. The relay
 * redelivers a failed event, so an entry must be idempotent: the `dedupe` key (default: the event id)
 * is unique per recipient, which makes a second delivery a no-op.
 *
 * Every M2 notification event is mapped below (`import.completed` since M2-IMP, `loan.overdue` and
 * `loan.due_soon` since M2-LOAN-03).
 *
 * PAYLOADS ARE IDS ONLY (ids/ids-only.ts): a `describe` function never expects a name in the event; it
 * loads the record by `event.aggregateId` (or an id in the payload) under the tenant context.
 */
export interface Described {
  /** Template variables of `templates.ts` (strings and numbers; ids and free text are fine here). */
  vars: Record<string, string | number>;
  /** The subject, so the bell can link to it. */
  entity?: { type: string; id: string };
  /** Path inside the web app. */
  link?: string;
  /**
   * ED-108: the only values a Slack or Teams channel may show. Set by the team alerts only. More people read a channel
   * than are told of an alert: no person's name, no file name, of an asset only its tag.
   */
  channel?: Record<string, string | number>;
}

export interface Subscription {
  /** Outbox event type (`attachment.infected`) or a prefix pattern (`repair.*`). */
  event: string;
  type: NotificationType;
  recipients: RecipientResolver;
  /** Addresses that are not login accounts and still get the mail (ED-24); no in-app row. */
  emailRecipients?: EmailRecipientResolver;
  /** Return null to send nothing for this event (the subject vanished, nothing to say). */
  describe: (event: OutboxDelivery, tx: Tx) => Promise<Described | null>;
  /** What makes two events "the same" for a recipient. Default: the event id. */
  dedupe?: (event: OutboxDelivery) => string;
  /** What makes two events "the same" for a channel (ED-108). Default: `dedupe`, else the event id. */
  channelDedupe?: (event: OutboxDelivery) => string;
}

// ---------------------------------------------------------------------------------- helpers

const assetLabel = (a: { asset_tag: string; name: string | null }): string =>
  a.name ? `${a.asset_tag} ${a.name}` : a.asset_tag;

/** The subject id of an event: the payload key, else the aggregate. */
const idFrom = (event: OutboxDelivery, key: string): string => {
  const value = event.payload[key];
  return typeof value === 'string' ? value : event.aggregateId;
};

/** The open loan an alert event is about; null when it was returned (or vanished) since the alert. */
async function loanOf(tx: Tx, assignmentId: string) {
  const loan = await tx.assignment.findUnique({
    where: { id: assignmentId },
    select: { asset_id: true, person_id: true, expected_return: true, checked_in_at: true },
  });
  if (!loan || loan.checked_in_at || !loan.asset_id) return null;
  const [asset, person] = await Promise.all([
    tx.asset.findUnique({
      where: { id: loan.asset_id },
      select: { id: true, asset_tag: true, name: true },
    }),
    loan.person_id
      ? tx.person.findUnique({ where: { id: loan.person_id }, select: { display_name: true } })
      : null,
  ]);
  if (!asset) return null;
  return {
    asset,
    borrower: person?.display_name, // none: "unknown" in the recipient's words (templates.ts)
    dueDate: loan.expected_return ? loan.expected_return.toISOString().slice(0, 10) : '',
  };
}

/**
 * The host of a webhook endpoint's URL (`hooks.example.com`, with the port when it has one), never its path, query
 * or user information: those can be the receiver's credential (AUDIT B.109).
 */
export const webhookHost = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    // never stored (the column checks the scheme and the API parses the URL); never the address itself
    return '';
  }
};

/** Where a stock item opens in the web app. */
const stockLink = (kind: 'accessory' | 'consumable', id: string): string =>
  `/stock/view?kind=${kind}&id=${encodeURIComponent(id)}`;

/** The web path that shows a record of an attachment owner type, when there is one. */
function ownerLink(type: string, id: string): string | undefined {
  switch (type) {
    case 'asset':
      return `/assets/view?id=${encodeURIComponent(id)}`;
    case 'person':
      return `/people/view?id=${encodeURIComponent(id)}`;
    default:
      return undefined;
  }
}

// -------------------------------------------------------------------------------- the table

export const NOTIFICATION_SUBSCRIPTIONS: readonly Subscription[] = [
  // M5-HOOK-02 (ED-74): a webhook endpoint paused itself after repeated failure. Payload { endpointId, deliveryId,
  // failures }. Recipients: the users who manage webhooks (the Administrators).
  {
    event: 'webhook_endpoint.paused',
    type: 'webhook_endpoint.paused',
    recipients: holdersOf('webhook:manage'),
    async describe(event, tx) {
      const id = idFrom(event, 'endpointId');
      const endpoint = await tx.webhook_endpoint.findUnique({
        where: { id },
        select: { id: true, url: true, status: true, consecutive_failures: true },
      });
      if (!endpoint || endpoint.status !== 'paused') return null;
      const deliveryId =
        typeof event.payload.deliveryId === 'string' ? event.payload.deliveryId : null;
      const [last] = deliveryId
        ? await tx.$queryRaw<Array<{ error: string | null }>>`
            select error from app.webhook_delivery where id = ${deliveryId}::uuid`
        : [];
      // the host only: a webhook URL can carry a credential in its path or query (AUDIT B.109), and the
      // notification is mailed and kept in the bell; the full address stays on the endpoint's page
      const host = webhookHost(endpoint.url);
      return {
        vars: {
          url: host,
          failures: endpoint.consecutive_failures,
          // none: "unknown" per recipient
          ...(last?.error ? { error: last.error.split(endpoint.url).join(host) } : {}),
        },
        channel: { host },
        entity: { type: 'webhook_endpoint', id: endpoint.id },
        link: `/settings/webhooks/view?id=${encodeURIComponent(endpoint.id)}`,
      };
    },
  },
  // V1.1-3 (ED-108): a Slack or Teams channel paused itself after repeated failure. Payload { channelId, failures }.
  // Recipients: the users who manage notifications (the Administrators). The name only: the link is a secret.
  {
    event: 'notification_channel.paused',
    type: 'notification_channel.paused',
    recipients: holdersOf('notification:manage'),
    async describe(event, tx) {
      const id = idFrom(event, 'channelId');
      const [channel] = await tx.$queryRaw<
        Array<{ name: string; status: string; consecutive_failures: number }>
      >`select name, status, consecutive_failures from app.notification_channel where id = ${id}::uuid`;
      if (!channel || channel.status !== 'paused') return null;
      return {
        vars: { name: channel.name, failures: channel.consecutive_failures },
        entity: { type: 'notification_channel', id },
        link: '/settings/notifications',
      };
    },
  },
  // M6-BILL-03 (ED-79): a card plan's payment failed (Razorpay `subscription.pending` / `halted`, `payment.failed`).
  // Payload { plan, graceEndsOn }. Recipients: the users who manage the organisation (the Administrators).
  {
    event: 'plan.payment_failed',
    type: 'plan.payment_failed',
    recipients: holdersOf('organisation:manage'),
    async describe(event) {
      // no plan name: the sentence reads without it ("the plan"); no day: "the end of the grace period" per recipient
      const plan = typeof event.payload.plan === 'string' ? event.payload.plan : '';
      const grace = typeof event.payload.graceEndsOn === 'string' ? event.payload.graceEndsOn : '';
      return {
        vars: { plan, ...(grace ? { grace_ends_on: grace } : {}) },
        entity: { type: 'tenant', id: event.aggregateId },
        link: '/settings/plan',
      };
    },
  },
  // M6-BILL-03 (ED-81): the plan keeps the audit log for less time from a date (a notice before the purge).
  // Payload { plan, months, purgeFrom }. Recipients: the users who manage the organisation (the Administrators).
  {
    event: 'plan.audit_retention_reduced',
    type: 'plan.audit_retention_reduced',
    recipients: holdersOf('organisation:manage'),
    async describe(event) {
      const plan = typeof event.payload.plan === 'string' ? event.payload.plan : '';
      const months = typeof event.payload.months === 'number' ? event.payload.months : 1;
      const from = typeof event.payload.purgeFrom === 'string' ? event.payload.purgeFrom : '';
      return {
        vars: {
          plan,
          months, // {months_text} is written per recipient (templates.ts)
          ...(from ? { purge_from: from } : {}), // none: "the end of the notice period" per recipient
        },
        entity: { type: 'tenant', id: event.aggregateId },
        link: '/settings/audit-log',
      };
    },
  },
  // M6-TOPS-03 (ED-81, amended 2026-12-10): the organisation stores more than its plan includes. Payload { plan (key),
  // usedBytes, limitBytes, since (the day it went over) }. Recipients: the users who manage the organisation (the
  // Administrators). One when it first goes over, then at most one a month (the daily job decides).
  {
    event: 'plan.storage_over_limit',
    type: 'plan.storage_over_limit',
    recipients: holdersOf('organisation:manage'),
    async describe(event) {
      const key = typeof event.payload.plan === 'string' ? event.payload.plan : '';
      const plan = Object.hasOwn(PLANS, key) ? PLANS[key as keyof typeof PLANS].name : '';
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      const since = typeof event.payload.since === 'string' ? event.payload.since : '';
      return {
        vars: {
          plan,
          // {used} and {limit} are written per recipient, in the regional format (templates.ts)
          used_bytes: num(event.payload.usedBytes),
          limit_bytes: num(event.payload.limitBytes),
          date: since,
          // M6-TOPS-05 (ED-94): the day of the clean-up, from month 11 when it is switched on ({cleanup_note})
          ...(typeof event.payload.cleanupOn === 'string'
            ? { cleanup_on: event.payload.cleanupOn }
            : {}),
        },
        entity: { type: 'tenant', id: event.aggregateId },
        link: '/settings/plan',
      };
    },
  },
  // M6-TOPS-05 (ED-94): the storage clean-up's warning, 30 and 7 days before the removal day. Payload { plan (key), warning,
  // removalOn, since, files, bytes, limitBytes }. Recipients: the Administrators.
  {
    event: 'plan.storage_cleanup_warning',
    type: 'plan.storage_cleanup_warning',
    recipients: holdersOf('organisation:manage'),
    async describe(event) {
      const key = typeof event.payload.plan === 'string' ? event.payload.plan : '';
      const plan = Object.hasOwn(PLANS, key) ? PLANS[key as keyof typeof PLANS].name : '';
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
      const day = (v: unknown) => (typeof v === 'string' ? v : '');
      return {
        vars: {
          plan,
          // {date}, {since}, {limit} and {files} are written per recipient (templates.ts)
          date: day(event.payload.removalOn),
          since_day: day(event.payload.since),
          limit_bytes: num(event.payload.limitBytes),
          files: num(event.payload.files),
          bytes: num(event.payload.bytes),
        },
        entity: { type: 'tenant', id: event.aggregateId },
        link: '/settings/plan',
      };
    },
  },
  // M6-MOBL-02 (ED-80): a person deleted their own account. Payload { items, eraseAfter }; the name is read from the
  // login now (before the erasure). Recipients: the users who manage users (the Administrators).
  {
    event: 'user.account_deleted',
    type: 'user.account_deleted',
    recipients: holdersOf('user:manage'),
    async describe(event, tx) {
      const user = await tx.user_account.findUnique({
        where: { id: event.aggregateId },
        select: { display_name: true },
      });
      if (!user) return null;
      const person = await tx.person.findFirst({
        where: { user_id: event.aggregateId },
        select: { id: true },
      });
      const items = typeof event.payload.items === 'number' ? event.payload.items : 0;
      return {
        vars: {
          name: user.display_name,
          erase_on: typeof event.payload.eraseAfter === 'string' ? event.payload.eraseAfter : '',
          items, // picks the plural form of the body (templates.ts)
        },
        entity: { type: 'user', id: event.aggregateId },
        link: person ? `/people/view?id=${encodeURIComponent(person.id)}` : '/settings/users',
      };
    },
  },
  // Review 2026-12-16 (M2): the person cancelled their own deletion with the mailed link. Payload { status } (the
  // login's status now: `active`, or `disabled` when an Administrator disabled it meanwhile). Recipients: the users
  // who manage users (the Administrators).
  {
    event: 'user.account_deletion_cancelled',
    type: 'user.account_deletion_cancelled',
    recipients: holdersOf('user:manage'),
    async describe(event, tx) {
      const user = await tx.user_account.findUnique({
        where: { id: event.aggregateId },
        select: { display_name: true },
      });
      if (!user) return null;
      const person = await tx.person.findFirst({
        where: { user_id: event.aggregateId },
        select: { id: true },
      });
      return {
        vars: { name: user.display_name },
        entity: { type: 'user', id: event.aggregateId },
        link: person ? `/people/view?id=${encodeURIComponent(person.id)}` : '/settings/users',
      };
    },
  },
  // M6-TOPS-04 (ED-82): a support session started. The aggregate is the session (`app.support_session`, read under
  // RLS for the operator's name, reason, level and end). Recipients: the users who manage the organisation.
  {
    event: 'support.session_started',
    type: 'support.session_started',
    recipients: holdersOf('organisation:manage'),
    async describe(event, tx) {
      const session = await tx.support_session.findUnique({
        where: { id: event.aggregateId },
        select: { operator_name: true, reason: true, level: true, expires_at: true },
      });
      if (!session) return null;
      return {
        vars: {
          operator: session.operator_name,
          reason: session.reason,
          // {level} and {ends_at} are written per recipient, in their words and regional format (templates.ts)
          access: session.level === 'allow_changes' ? 'allow_changes' : 'read_only',
          ends_at_iso: session.expires_at.toISOString(),
        },
        entity: { type: 'support_session', id: event.aggregateId },
        link: '/settings/support-access',
      };
    },
  },
  // The virus scan found something in a file: tell whoever uploaded it (M2-SEC-02).
  {
    event: 'attachment.infected',
    type: 'attachment.infected',
    recipients: payloadUser('uploaded_by'),
    async describe(event, tx) {
      const file = await tx.attachment.findFirst({
        where: { id: event.aggregateId },
        select: { filename: true, scan_detail: true, entity_type: true, entity_id: true },
      });
      return {
        // a missing name or signature is worded per recipient (templates.ts)
        vars: {
          ...(file?.filename ? { filename: file.filename } : {}),
          ...(file?.scan_detail ? { signature: file.scan_detail } : {}),
        },
        channel: {},
        entity: { type: 'attachment', id: event.aggregateId },
        ...(file && ownerLink(file.entity_type, file.entity_id)
          ? { link: ownerLink(file.entity_type, file.entity_id)! }
          : {}),
      };
    },
  },

  // An asset was checked out to a person who has a login (M2-LIFE-02).
  {
    event: 'asset.checked_out',
    type: 'asset.checked_out',
    recipients: loginOfPerson('personId'),
    async describe(event, tx) {
      const asset = await tx.asset.findUnique({
        where: { id: event.aggregateId },
        select: { id: true, asset_tag: true, name: true },
      });
      if (!asset) return null;
      const assignmentId = event.payload.assignmentId;
      const assignment =
        typeof assignmentId === 'string'
          ? await tx.assignment.findUnique({
              where: { id: assignmentId },
              select: { expected_return: true },
            })
          : null;
      // {due} ("Expected back by ...") is written per recipient from the day (templates.ts)
      return {
        vars: {
          asset: assetLabel(asset),
          ...(assignment?.expected_return
            ? { due_on: assignment.expected_return.toISOString().slice(0, 10) }
            : {}),
        },
        entity: { type: 'asset', id: asset.id },
        link: `/assets/view?id=${encodeURIComponent(asset.id)}`,
      };
    },
    dedupe: (event) => `asset.checked_out:${String(event.payload.assignmentId ?? event.id)}`,
  },

  // V1.1-6 (ED-109): the receiver reported a hand-over as not right. Payload { assetId, personId, checkedOutBy }.
  // Recipients: who checked it out and the Administrators.
  {
    event: 'assignment.receipt_reported',
    type: 'assignment.receipt_reported',
    recipients: anyOf(payloadUser('checkedOutBy'), holdersOf('organisation:manage')),
    async describe(event, tx) {
      const handOver = await tx.assignment.findUnique({
        where: { id: event.aggregateId },
        select: {
          asset_id: true,
          person_id: true,
          acceptance_state: true,
          acceptance_sorted_at: true,
          acceptance_comment: true,
        },
      });
      // confirmed or sorted since the report: nothing left to tell
      if (!handOver?.asset_id || handOver.acceptance_state !== 'declined') return null;
      if (handOver.acceptance_sorted_at) return null;
      const asset = await tx.asset.findUnique({
        where: { id: handOver.asset_id },
        select: { id: true, asset_tag: true, name: true },
      });
      if (!asset) return null;
      const person = handOver.person_id
        ? await tx.person.findUnique({
            where: { id: handOver.person_id },
            select: { display_name: true },
          })
        : null;
      return {
        vars: {
          asset: assetLabel(asset),
          ...(person ? { receiver: person.display_name } : {}),
          comment: handOver.acceptance_comment ?? '',
        },
        entity: { type: 'asset', id: asset.id },
        link: `/assets/view?id=${encodeURIComponent(asset.id)}`,
      };
    },
  },

  // A CSV export finished (M2-REG-02, src/exports).
  {
    event: 'export.completed',
    type: 'export.completed',
    recipients: payloadUser('requestedBy'),
    async describe(event, tx) {
      const job = await tx.export_job.findUnique({
        where: { id: event.aggregateId },
        select: { filename: true, row_count: true },
      });
      if (!job) return null;
      return {
        vars: { ...(job.filename ? { filename: job.filename } : {}), rows: job.row_count ?? 0 },
        entity: { type: 'export', id: event.aggregateId },
      };
    },
  },

  // M4-SHA-02 (ED-63): a full data export finished or failed. Payload { requestedBy }; the size, the retention and the
  // reason are read here from the export row, under RLS.
  {
    event: 'data_export.ready',
    type: 'data_export.ready',
    recipients: payloadUser('requestedBy'),
    async describe(event, tx) {
      const job = await tx.data_export.findUnique({
        where: { id: event.aggregateId },
        select: { id: true, size_bytes: true, completed_at: true, expires_at: true },
      });
      if (!job) return null;
      const org = await tx.tenant.findFirst({ select: { name: true } });
      const days =
        job.completed_at && job.expires_at
          ? Math.round((job.expires_at.getTime() - job.completed_at.getTime()) / 86_400_000)
          : 7;
      return {
        vars: {
          ...(org?.name ? { organisation: org.name } : {}),
          size_bytes: Number(job.size_bytes ?? 0), // {size} per recipient (templates.ts)
          days,
        },
        entity: { type: 'data_export', id: job.id },
        link: '/settings/data-export',
      };
    },
  },
  {
    event: 'data_export.failed',
    type: 'data_export.failed',
    recipients: payloadUser('requestedBy'),
    async describe(event, tx) {
      const job = await tx.data_export.findUnique({
        where: { id: event.aggregateId },
        select: { id: true, error: true },
      });
      if (!job) return null;
      const org = await tx.tenant.findFirst({ select: { name: true } });
      return {
        vars: {
          ...(org?.name ? { organisation: org.name } : {}),
          ...(job.error ? { reason: job.error } : {}),
        },
        entity: { type: 'data_export', id: job.id },
        link: '/settings/data-export',
      };
    },
  },

  // Consumables (ADR 0008): the stock fell to or below the minimum. The outbox event carries ids only
  // ({ consumableId, movementId? }); the name and the counts are read here, under RLS. Recipients are the
  // stock managers (holders of consumable:manage) unless an administrator re-addressed the type.
  {
    event: 'consumable.low_stock',
    type: 'consumable.low_stock',
    recipients: holdersOf('consumable:manage'),
    async describe(event, tx) {
      const id = idFrom(event, 'consumableId');
      const item = await tx.consumable.findUnique({
        where: { id },
        select: { id: true, name: true, qty_on_hand: true, min_qty: true },
      });
      if (!item) return null;
      return {
        vars: {
          name: item.name,
          quantity: item.qty_on_hand, // {detail} is written per recipient (templates.ts)
          minimum: item.min_qty,
        },
        channel: { name: item.name, quantity: item.qty_on_hand, minimum: item.min_qty },
        entity: { type: 'consumable', id: item.id },
        link: stockLink('consumable', item.id),
      };
    },
    // one notification per crossing: the movement that caused it (or the item when there is none)
    dedupe: (event) => `consumable.low_stock:${String(event.payload.movementId ?? event.id)}`,
  },

  // Accessories (ADR 0008): the units on the shelf (total minus units out) fell to or below the minimum.
  // Payload: { accessoryId, assignmentId? }.
  {
    event: 'accessory.low_stock',
    type: 'accessory.low_stock',
    recipients: holdersOf('accessory:manage'),
    async describe(event, tx) {
      const id = idFrom(event, 'accessoryId');
      const [row] = await tx.$queryRaw<
        Array<{ id: string; name: string; min_qty: number; available: number }>
      >`
        select a.id, a.name, a.min_qty,
               (a.qty_total - coalesce((
                  select sum(s.quantity - s.quantity_returned)
                    from app.assignment s
                   where s.tenant_id = a.tenant_id and s.accessory_id = a.id and s.checked_in_at is null
                ), 0))::int as available
          from app.accessory a
         where a.id = ${id}::uuid`;
      if (!row) return null;
      return {
        vars: {
          name: row.name,
          quantity: row.available, // {detail} is written per recipient (templates.ts)
          minimum: row.min_qty,
        },
        channel: { name: row.name, quantity: row.available, minimum: row.min_qty },
        entity: { type: 'accessory', id: row.id },
        link: stockLink('accessory', row.id),
      };
    },
    dedupe: (event) => `accessory.low_stock:${String(event.payload.assignmentId ?? event.id)}`,
  },

  // Model stock (M2-REG-04, ED-42): the in-stock units of a model (organisation-wide) fell to or below its
  // minimum. Payload { modelId }; the latch (`asset_model_stock_alert`) makes it one event per crossing.
  // Recipients: the users who add assets. The count covers the whole organisation, so `keepInScope`
  // drops every location-scoped recipient (entity `asset_model`): they are never told about units
  // outside their scope.
  {
    event: 'asset_model.low_stock',
    type: 'asset_model.low_stock',
    recipients: holdersOf('asset:create'),
    async describe(event, tx) {
      const id = idFrom(event, 'modelId');
      const [row] = await tx.$queryRaw<
        Array<{ id: string; name: string; min_in_stock: number | null; in_stock: number }>
      >`
        select m.id, m.name, m.min_in_stock,
               (select count(*) from app.asset a
                  join app.status_label s on s.tenant_id = a.tenant_id and s.id = a.status_id
                 where a.model_id = m.id and a.archived_at is null and s.state_type = 'deployable')::int as in_stock
          from app.asset_model m
         where m.id = ${id}::uuid`;
      if (!row || row.min_in_stock === null) return null;
      return {
        // {detail} is written per recipient (templates.ts)
        vars: { name: row.name, quantity: row.in_stock, minimum: row.min_in_stock },
        channel: { name: row.name, quantity: row.in_stock, minimum: row.min_in_stock },
        entity: { type: 'asset_model', id: row.id },
        link: `/stock/model?id=${encodeURIComponent(row.id)}`,
      };
    },
    dedupe: (event) => `asset_model.low_stock:${event.id}`,
  },

  // Loaner loans (M2-LOAN-03, ED-21): the daily `loan.alerts` job raised an overdue alert. Payload
  // { assignmentId, assetId, personId, poolId, daysOverdue, alertDate }; the job's ledger makes it once
  // per loan and day, and the dedupe key says so again for a redelivered event. The borrower (when they
  // have a login) and the pool's owner or managers are told; the copy escalates with the days.
  {
    event: 'loan.overdue',
    type: 'loan.overdue',
    recipients: anyOf(loginOfPerson('personId'), poolManagers('poolId')),
    emailRecipients: loanBorrowerWithoutLogin(),
    async describe(event, tx) {
      const loan = await loanOf(tx, idFrom(event, 'assignmentId'));
      if (!loan) return null;
      const days = typeof event.payload.daysOverdue === 'number' ? event.payload.daysOverdue : 1;
      return {
        vars: {
          asset: assetLabel(loan.asset),
          due_date: loan.dueDate,
          days_overdue: days,
          ...(loan.borrower ? { borrower: loan.borrower } : {}),
          // {escalation} is written per recipient from days_overdue (templates.ts)
        },
        channel: { asset: loan.asset.asset_tag, due_date: loan.dueDate },
        entity: { type: 'asset', id: loan.asset.id },
        link: `/assets/view?id=${encodeURIComponent(loan.asset.id)}`,
      };
    },
    dedupe: (event) =>
      `loan.overdue:${String(event.payload.assignmentId ?? event.id)}:${String(event.payload.alertDate ?? '')}`,
    // a channel hears of a loan once, not every day
    channelDedupe: (event) => `loan.overdue:${String(event.payload.assignmentId ?? event.id)}`,
  },

  // Loaner loans: the due date is within the tenant's reminder lead time. Payload
  // { assignmentId, assetId, personId, poolId, dueOn, alertDate }; only the borrower is told.
  {
    event: 'loan.due_soon',
    type: 'loan.due_soon',
    recipients: loginOfPerson('personId'),
    emailRecipients: loanBorrowerWithoutLogin(),
    async describe(event, tx) {
      const loan = await loanOf(tx, idFrom(event, 'assignmentId'));
      if (!loan) return null;
      return {
        vars: { asset: assetLabel(loan.asset), due_date: loan.dueDate },
        entity: { type: 'asset', id: loan.asset.id },
        link: `/assets/view?id=${encodeURIComponent(loan.asset.id)}`,
      };
    },
    dedupe: (event) =>
      `loan.due_soon:${String(event.payload.assignmentId ?? event.id)}:${String(event.payload.dueOn ?? '')}`,
  },

  // Licences (M5-LIC-03, ED-66): the daily `expiry.alerts` job raised a licence expiry alert. Payload
  // { licenseId, expiresOn, leadDays, daysLeft, alertDate }; the ledger makes it once per lead time and expiry date.
  {
    event: 'license.expiring',
    type: 'license.expiring',
    recipients: holdersOf('license:manage'),
    async describe(event, tx) {
      const id = idFrom(event, 'licenseId');
      const lic = await tx.license.findUnique({
        where: { id },
        select: { id: true, name: true, seats: true, expiration_date: true, archived_at: true },
      });
      if (!lic || lic.archived_at || !lic.expiration_date) return null;
      const used = await tx.license_seat.count({ where: { license_id: id, unassigned_at: null } });
      const days = typeof event.payload.daysLeft === 'number' ? event.payload.daysLeft : 0;
      return {
        vars: {
          name: lic.name,
          date: lic.expiration_date.toISOString().slice(0, 10),
          // {when} and {seats} are written per recipient (templates.ts)
          days_left: days,
          seats_used: used,
          seats_total: lic.seats,
        },
        channel: { name: lic.name, date: lic.expiration_date.toISOString().slice(0, 10) },
        entity: { type: 'license', id: lic.id },
        link: `/licenses/view?id=${encodeURIComponent(lic.id)}`,
      };
    },
    dedupe: (event) =>
      `license.expiring:${String(event.payload.licenseId ?? event.id)}:${String(event.payload.expiresOn ?? '')}:${String(event.payload.leadDays ?? '')}`,
  },

  // Warranty (M5-LIC-03): an asset's warranty ends within a lead time. Payload { assetId, expiresOn, leadDays,
  // daysLeft, alertDate }. Recipients: the users who edit assets; scoped ones only for assets inside their scope.
  {
    event: 'asset.warranty_expiring',
    type: 'asset.warranty_expiring',
    recipients: holdersOf('asset:update'),
    async describe(event, tx) {
      const id = idFrom(event, 'assetId');
      const asset = await tx.asset.findUnique({
        where: { id },
        select: { id: true, asset_tag: true, name: true, warranty_end: true, archived_at: true },
      });
      if (!asset || asset.archived_at || !asset.warranty_end) return null;
      const days = typeof event.payload.daysLeft === 'number' ? event.payload.daysLeft : 0;
      return {
        vars: {
          asset: assetLabel(asset),
          date: asset.warranty_end.toISOString().slice(0, 10),
          days_left: days, // {when} is written per recipient (templates.ts)
        },
        channel: { asset: asset.asset_tag, date: asset.warranty_end.toISOString().slice(0, 10) },
        entity: { type: 'asset', id: asset.id },
        link: `/assets/view?id=${encodeURIComponent(asset.id)}`,
      };
    },
    dedupe: (event) =>
      `asset.warranty_expiring:${String(event.payload.assetId ?? event.id)}:${String(event.payload.expiresOn ?? '')}:${String(event.payload.leadDays ?? '')}`,
  },

  // Labels (ADR 0007): a batch finished rendering. Payload { batch_id, requested_by, version }; the
  // requester is the only recipient, the link opens the print dialog on the batch.
  {
    event: 'label.batch.ready',
    type: 'label.batch.ready',
    recipients: payloadUser('requested_by'),
    async describe(event, tx) {
      const id = idFrom(event, 'batch_id');
      const batch = await tx.label_batch.findUnique({
        where: { id },
        select: { id: true, label_count: true },
      });
      if (!batch) return null;
      return {
        vars: { count: batch.label_count },
        entity: { type: 'label_batch', id: batch.id },
        link: `/assets?label_batch=${encodeURIComponent(batch.id)}`,
      };
    },
  },

  // Imports (M2-IMP-05): a commit finished. Payload { requestedBy } on the import job; the counts are read
  // here, under RLS. The link opens the import, whose results page offers the error report.
  {
    event: 'import.completed',
    type: 'import.completed',
    recipients: payloadUser('requestedBy'),
    async describe(event, tx) {
      const job = await tx.import_job.findUnique({
        where: { id: event.aggregateId },
        select: {
          id: true,
          filename: true,
          done_create: true,
          done_update: true,
          done_error: true,
        },
      });
      if (!job) return null;
      return {
        vars: {
          ...(job.filename ? { filename: job.filename } : {}),
          created: job.done_create,
          updated: job.done_update,
          failed: job.done_error,
        },
        entity: { type: 'import_job', id: job.id },
        link: `/imports/view?id=${encodeURIComponent(job.id)}`,
      };
    },
  },

  // Labels: the render failed for good (the batch is `failed`). Payload { batch_id, requested_by, code }.
  {
    event: 'label.batch.failed',
    type: 'label.batch.failed',
    recipients: payloadUser('requested_by'),
    describe(event) {
      const id = idFrom(event, 'batch_id');
      const code = typeof event.payload.code === 'string' ? event.payload.code : 'render-failed';
      return Promise.resolve({
        vars: { reason: code },
        entity: { type: 'label_batch', id },
        link: `/assets?label_batch=${encodeURIComponent(id)}`,
      });
    },
  },
];
