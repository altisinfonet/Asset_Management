import { availableLanguages, regionalOf } from '../languages/index.js';
import type { TenantStepsJobContext } from '../jobs/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { SecretBox } from '../ports/index.js';
import type { Tx } from '../tenancy/index.js';
import { isNotificationType, renderPush } from '../notifications/index.js';
import {
  type ExpoMessage,
  type ExpoPushClient,
  ExpoRefusedError,
  type ExpoTicket,
  RECEIPT_BATCH,
  SEND_BATCH,
  chunk,
} from './expo-client.js';
import { pushTokenContext } from './push-devices.js';

export const PUSH_SEND_JOB = 'push.send';
export const PUSH_RECEIPTS_JOB = 'push.receipts';

/** Messages one run claims at a time; a run works through the backlog in rounds. */
const CLAIM = 100;
const MAX_ROUNDS = 20;
/** Attempts of one message before it is given up (`failed`); each waits longer (1, 2, 4, 8 minutes). */
export const MAX_ATTEMPTS = 5;
/** A message left `sending` this long (a crashed run) is taken again. */
const STUCK_MINUTES = 10;
/** Expo recommends reading the receipts some 15 minutes after the send; it keeps them for a day. */
const RECEIPT_AFTER_MINUTES = 15;
const RECEIPT_KEPT_HOURS = 24;
/** Sent and failed messages are kept this long (the delivery log has the record). */
const KEEP_DAYS = 7;
/** A person's phones per message (one row per phone sign-in; a guard, not a product limit). */
const PHONES_PER_PERSON = 10;
/** The Android notification channel the app creates (expo-notifications). */
export const ANDROID_CHANNEL = 'default';

interface Claimed {
  id: string;
  notification_id: string;
  user_id: string;
  attempts: number;
}

interface Outgoing {
  messageId: string;
  notificationId: string;
  userId: string;
  type: string;
  attempts: number;
  sends: Array<{ deviceId: string; message: ExpoMessage }>;
}

/**
 * The worker's side of push notifications (M6-MOBL-03, ED-95).
 *
 * `push.send` { tenantId } (queued by the notifier in the transaction that created the notification; also by
 * `push.receipts` when messages wait): claims up to 100 waiting messages (`FOR UPDATE SKIP LOCKED`, so parallel runs
 * share the work), builds one Expo message per phone of the person (generic text in the person's language, ids only
 * in `data`), sends them in batches of up to 100 with NO transaction open, then records Expo's tickets. A batch Expo
 * could not take (network, 429, 5xx after the client's own retries) waits and is tried again (1, 2, 4, 8 minutes; given
 * up after 5 attempts); a ticket `DeviceNotRegistered` deletes the phone at once.
 *
 * `push.receipts` { tenantId } (every 15 minutes per organisation): reads Expo's receipts of the tickets older than
 * 15 minutes (1000 per request), deletes the phones Expo reports `DeviceNotRegistered`, forgets the tickets, deletes
 * the messages of more than a week, and queues `push.send` when messages wait (a lost job).
 *
 * Both do nothing when `PUSH_ENABLED` is off.
 */
export class PushSender {
  constructor(
    private readonly deps: {
      enabled: boolean;
      client: ExpoPushClient;
      secrets: SecretBox;
      enqueue: (tx: Tx, tenantId: string) => Promise<unknown>;
    },
  ) {}

  async send(ctx: TenantStepsJobContext): Promise<void> {
    if (!this.deps.enabled) return;
    let sent = 0;
    let failed = 0;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const batch = await ctx.withTx((tx) => this.claim(tx, ctx.tenantId));
      if (batch.length === 0) break;
      const results = await this.deliver(batch);
      await ctx.withTx((tx) => this.record(tx, ctx.tenantId, batch, results));
      for (const r of results.values()) {
        if (r.kind === 'sent') sent += 1;
        else failed += 1;
      }
      if (batch.length < CLAIM) break;
    }
    if (sent > 0 || failed > 0) ctx.logger.info({ sent, not_sent: failed }, 'push messages sent');
  }

  /** Claims the due messages and builds what goes to Expo (one transaction). */
  private async claim(tx: Tx, tenantId: string): Promise<Outgoing[]> {
    // sign-ins that ran out: their tokens are never used and go now (their tickets with them)
    await tx.push_device.deleteMany({ where: { session_expires_at: { lte: new Date() } } });
    await tx.$executeRaw`
      update app.push_message set status = 'pending', updated_at = now()
       where status = 'sending' and updated_at < now() - make_interval(mins => ${STUCK_MINUTES})`;
    const claimed = await tx.$queryRaw<Claimed[]>`
      update app.push_message m
         set status = 'sending', attempts = m.attempts + 1, updated_at = now()
       where m.id in (select id from app.push_message
                       where status = 'pending' and next_attempt_at <= now()
                       order by next_attempt_at, id
                       limit ${CLAIM}
                       for update skip locked)
      returning m.id::text as id, m.notification_id::text as notification_id, m.user_id::text as user_id,
                m.attempts`;
    if (claimed.length === 0) return [];
    const notifications = new Map(
      (
        await tx.notification.findMany({
          where: { id: { in: claimed.map((c) => c.notification_id) } },
          select: { id: true, type: true, entity_type: true, entity_id: true },
        })
      ).map((n) => [n.id, n]),
    );
    const userIds = [...new Set(claimed.map((c) => c.user_id))];
    const users = new Map(
      (
        await tx.user_account.findMany({
          where: { id: { in: userIds } },
          select: { id: true, status: true, locale: true, language: true },
        })
      ).map((u) => [u.id, u]),
    );
    const devices = await tx.push_device.findMany({
      where: { user_id: { in: userIds } },
      orderBy: [{ updated_at: 'desc' }],
      select: { id: true, user_id: true, token_enc: true, platform: true },
    });
    const organisation = await tx.tenant.findFirst({ select: { language: true, locale: true } });
    const available = await availableLanguages(tx);
    const tokens = new Map<string, string>();
    for (const d of devices) {
      try {
        const plain = await this.deps.secrets.decrypt(
          d.token_enc,
          pushTokenContext(tenantId, d.id),
        );
        tokens.set(d.id, new TextDecoder().decode(plain));
      } catch {
        // an envelope that no longer opens (a rotated-out key): the phone registers again on its next start
      }
    }
    return claimed.map((c) => {
      const n = notifications.get(c.notification_id);
      const user = users.get(c.user_id);
      const out: Outgoing = {
        messageId: c.id,
        notificationId: c.notification_id,
        userId: c.user_id,
        type: n?.type ?? '',
        attempts: c.attempts,
        sends: [],
      };
      if (!n || !user || user.status !== 'active' || !isNotificationType(n.type)) return out;
      const regional = regionalOf(user, organisation, available);
      const text = renderPush(n.type, regional);
      const data: Record<string, string> = { notification_id: n.id, type: n.type };
      if (n.entity_type && n.entity_id) {
        data.entity_type = n.entity_type;
        data.entity_id = n.entity_id;
      }
      out.sends = devices
        .filter((d) => d.user_id === c.user_id && tokens.has(d.id))
        .slice(0, PHONES_PER_PERSON)
        .map((d) => ({
          deviceId: d.id,
          message: {
            to: tokens.get(d.id)!,
            title: text.title,
            body: text.body,
            data,
            sound: 'default',
            priority: 'high',
            ...(d.platform === 'android' ? { channelId: ANDROID_CHANNEL } : {}),
          },
        }));
      return out;
    });
  }

  /** Sends with no transaction open. Messages are packed so that one message's phones share a request. */
  private async deliver(batch: Outgoing[]): Promise<Map<string, DeliveryResult>> {
    const results = new Map<string, DeliveryResult>();
    const requests: Outgoing[][] = [];
    let current: Outgoing[] = [];
    let size = 0;
    for (const item of batch) {
      if (item.sends.length === 0) {
        results.set(item.messageId, { kind: 'no-phone' });
        continue;
      }
      if (size + item.sends.length > SEND_BATCH) {
        requests.push(current);
        current = [];
        size = 0;
      }
      current.push(item);
      size += item.sends.length;
    }
    if (current.length > 0) requests.push(current);

    for (const group of requests) {
      const flat = group.flatMap((g) => g.sends);
      let tickets: ExpoTicket[];
      try {
        tickets = await this.deps.client.send(flat.map((f) => f.message));
      } catch (err) {
        const refused = err instanceof ExpoRefusedError;
        const reason = refused ? 'expo-refused' : 'expo-unavailable';
        for (const g of group)
          results.set(g.messageId, { kind: refused ? 'refused' : 'retry', reason });
        continue;
      }
      let i = 0;
      for (const g of group) {
        const answers = g.sends.map((s) => ({ deviceId: s.deviceId, ticket: tickets[i++]! }));
        results.set(g.messageId, { kind: 'sent', answers });
      }
    }
    return results;
  }

  /** Records what Expo answered (one transaction). */
  private async record(
    tx: Tx,
    tenantId: string,
    batch: Outgoing[],
    results: Map<string, DeliveryResult>,
  ): Promise<void> {
    const gone = new Set<string>();
    const log: Array<{
      notification_id: string;
      user_id: string;
      type: string;
      status: string;
      reason: string | null;
    }> = [];
    for (const item of batch) {
      const result = results.get(item.messageId) ?? { kind: 'retry', reason: 'expo-unavailable' };
      if (result.kind === 'sent') {
        let ok = 0;
        let lastError: string | null = null;
        for (const a of result.answers) {
          if (a.ticket.status === 'ok' && typeof a.ticket.id === 'string') {
            ok += 1;
            await tx.$executeRaw`
              insert into app.push_ticket (id, tenant_id, device_id, ticket_id)
              values (${uuidv7()}::uuid, ${tenantId}::uuid, ${a.deviceId}::uuid, ${a.ticket.id.slice(0, 100)})`;
          } else {
            const code = a.ticket.status === 'error' ? a.ticket.details?.error : undefined;
            lastError = (code ?? 'expo-error').slice(0, 100);
            if (code === 'DeviceNotRegistered') gone.add(a.deviceId);
          }
        }
        await tx.push_message.updateMany({
          where: { id: item.messageId },
          data: {
            status: ok > 0 ? 'sent' : 'failed',
            sent_at: ok > 0 ? new Date() : null,
            error: ok > 0 ? null : lastError,
            updated_at: new Date(),
          },
        });
        log.push({
          notification_id: item.notificationId,
          user_id: item.userId,
          type: item.type,
          status: ok > 0 ? 'delivered' : 'failed',
          reason: ok > 0 ? null : lastError,
        });
      } else if (result.kind === 'retry' && item.attempts < MAX_ATTEMPTS) {
        await tx.push_message.updateMany({
          where: { id: item.messageId },
          data: {
            status: 'pending',
            next_attempt_at: new Date(Date.now() + 60_000 * 2 ** (item.attempts - 1)),
            error: result.reason,
            updated_at: new Date(),
          },
        });
      } else {
        const reason = result.kind === 'no-phone' ? 'no-phone' : result.reason;
        await tx.push_message.updateMany({
          where: { id: item.messageId },
          data: { status: 'failed', error: reason, updated_at: new Date() },
        });
        log.push({
          notification_id: item.notificationId,
          user_id: item.userId,
          type: item.type,
          status: 'failed',
          reason,
        });
      }
    }
    if (gone.size > 0) await tx.push_device.deleteMany({ where: { id: { in: [...gone] } } });
    const known = log.filter((l) => l.type !== '');
    if (known.length > 0) {
      await tx.notification_delivery.createMany({
        data: known.map((l) => ({
          id: uuidv7(),
          tenant_id: tenantId,
          notification_id: l.notification_id,
          user_id: l.user_id,
          type: l.type,
          channel: 'push',
          status: l.status,
          reason: l.reason,
        })),
      });
    }
  }

  async receipts(ctx: TenantStepsJobContext): Promise<void> {
    if (!this.deps.enabled) return;
    const due = await ctx.withTx(async (tx) => {
      await tx.push_device.deleteMany({ where: { session_expires_at: { lte: new Date() } } });
      // Expo keeps a receipt for a day: a ticket older than that is never answered
      await tx.$executeRaw`
        delete from app.push_ticket where created_at < now() - make_interval(hours => ${RECEIPT_KEPT_HOURS})`;
      await tx.$executeRaw`
        delete from app.push_message
         where status in ('sent', 'failed') and updated_at < now() - make_interval(days => ${KEEP_DAYS})`;
      const waiting = await tx.push_message.count({
        where: { status: 'pending', next_attempt_at: { lte: new Date() } },
      });
      if (waiting > 0) await this.deps.enqueue(tx, ctx.tenantId);
      return tx.$queryRaw<Array<{ id: string; ticket_id: string; device_id: string }>>`
        select id::text as id, ticket_id, device_id::text as device_id from app.push_ticket
         where created_at < now() - make_interval(mins => ${RECEIPT_AFTER_MINUTES})
         order by created_at, id
         limit ${RECEIPT_BATCH * 5}`;
    });
    let checked = 0;
    let removed = 0;
    for (const part of chunk(due, RECEIPT_BATCH)) {
      let receipts: Awaited<ReturnType<ExpoPushClient['receipts']>>;
      try {
        receipts = await this.deps.client.receipts(part.map((t) => t.ticket_id));
      } catch {
        // Expo unavailable: the tickets wait for the next run (they are dropped after a day)
        break;
      }
      const answered = part.filter((t) => receipts[t.ticket_id] !== undefined);
      const gone = [
        ...new Set(
          answered
            .filter((t) => {
              const r = receipts[t.ticket_id];
              return r?.status === 'error' && r.details?.error === 'DeviceNotRegistered';
            })
            .map((t) => t.device_id),
        ),
      ];
      await ctx.withTx(async (tx) => {
        if (answered.length > 0) {
          await tx.push_ticket.deleteMany({ where: { id: { in: answered.map((t) => t.id) } } });
        }
        if (gone.length > 0) await tx.push_device.deleteMany({ where: { id: { in: gone } } });
      });
      checked += answered.length;
      removed += gone.length;
    }
    if (checked > 0)
      ctx.logger.info({ receipts: checked, phones_removed: removed }, 'push receipts read');
  }
}

type DeliveryResult =
  | { kind: 'sent'; answers: Array<{ deviceId: string; ticket: ExpoTicket }> }
  | { kind: 'retry'; reason: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'no-phone' };
