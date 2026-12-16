import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { TenantJobContext, TenantStepsJobContext } from '../jobs/index.js';
import {
  OutboundError,
  OutboundPolicy,
  outboundRequest,
  parseOutboundUrl,
} from '../outbound/index.js';
import type { OutboxDelivery } from '../outbox/index.js';
import type { AuditWriter, JobQueue, OutboxPublisher, SecretBox } from '../ports/index.js';
import type { StocktakesService } from '../stocktakes/index.js';
import type { Tx } from '../tenancy/index.js';
import { PING_EVENT, contextOf, isWebhookEvent, representationOf } from './catalogue.js';
import { retryDelaySeconds, signatureHeader } from './signing.js';

export const WEBHOOK_DELIVER_JOB = 'webhook.deliver';
export const WEBHOOK_SWEEP_JOB = 'webhook.sweep';

/** The context a signing secret is encrypted under: the organisation and the endpoint (ED-74). */
export const secretContext = (tenantId: string, endpointId: string): string =>
  `webhook-secret:${tenantId}:${endpointId}`;

/** What the log keeps of an answer (characters). */
const RESPONSE_KEEP = 2048;
/** At most this many attempts are listed on a delivery (the column has a size cap). */
const ATTEMPTS_KEPT = 20;

export interface DeliveryRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  event_type: string;
  body: string;
  status: string;
  attempt_count: number;
  next_attempt_at: Date | null;
  last_attempt_at: Date | null;
  response_status: number | null;
  response_body: string | null;
  latency_ms: number | null;
  error: string | null;
  attempts: Array<Record<string, unknown>>;
  request_headers: Record<string, string> | null;
  replay_of: string | null;
  requested_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface EndpointRow {
  id: string;
  url: string;
  status: string;
  secret: Uint8Array;
  previous_secret: Uint8Array | null;
  previous_secret_expires_at: Date | null;
  last_success_at: Date | null;
  consecutive_failures: number;
}

export interface WebhookDispatcherDeps {
  jobs: JobQueue;
  audit: AuditWriter;
  outbox: OutboxPublisher;
  secretBox: SecretBox;
  stocktakes: Pick<StocktakesService, 'representation'>;
  config: Pick<
    AppConfig,
    | 'OUTBOUND_PRIVATE_ALLOWLIST'
    | 'WEBHOOK_TIMEOUT_MS'
    | 'WEBHOOK_MAX_ATTEMPTS'
    | 'WEBHOOK_RETRY_BASE_SECONDS'
    | 'WEBHOOK_PAUSE_AFTER_FAILURES'
  >;
  /** Tests: a hostile resolver (DNS rebinding) behind the SSRF guard. */
  resolve?: Parameters<typeof outboundRequest>[2]['resolve'];
}

/** The headers of a delivery, without the signature (the log shows them before the first attempt). */
export const baseHeaders = (d: Pick<DeliveryRow, 'id' | 'event_id' | 'event_type'>) => ({
  'Content-Type': 'application/json',
  'User-Agent': 'AssetTracker-Webhooks/1',
  'X-Event-Id': d.event_id,
  'X-Event-Type': d.event_type,
  'X-Delivery-Id': d.id,
});

/** A plain sentence for a failed attempt. */
function failureText(status: number | null, err: unknown): string {
  if (err instanceof OutboundError) return err.message.slice(0, 500);
  if (err) return 'The request failed.';
  if (status !== null && status >= 300 && status < 400)
    return `The endpoint answered with a redirect (HTTP ${status}); redirects are not followed.`;
  return `The endpoint answered HTTP ${status ?? 0}; only a 2xx answer counts as delivered.`;
}

/**
 * The delivery engine of outgoing webhooks (M5-HOOK-02/03, ED-74).
 *
 * Fan-out runs in the OUTBOX RELAY's tenant transaction (a subscriber to every event): for each active endpoint of the
 * organisation subscribed to the event's type, one `webhook_delivery` row with the envelope body frozen now (the
 * resource as the API returns it, read under RLS) and a `webhook.deliver` job queued in the same transaction, so a
 * delivery exists if and only if the event was handed on, and the job runs right after the relay's commit.
 *
 * Each job is one attempt: the signed POST through the SSRF-safe outbound client (DNS checked in the socket's own
 * lookup, no redirects, 10 s in total, sent with no transaction open), the attempt recorded, the endpoint's health updated; a failure queues the next
 * attempt with exponential backoff and jitter (8 attempts over about 24 hours), then the delivery is `dead`.
 * Repeated failure pauses the endpoint and tells the administrators (`webhook_endpoint.paused`).
 */
export class WebhookDispatcher {
  readonly policy: OutboundPolicy;

  constructor(private readonly deps: WebhookDispatcherDeps) {
    this.policy = new OutboundPolicy(deps.config.OUTBOUND_PRIVATE_ALLOWLIST);
  }

  /**
   * Checks an endpoint address when it is saved: http(s), no credentials, `https` unless the installation allow-lists
   * the host, and every address the name resolves to public (the same policy is applied again on every connection:
   * this check is for a clear answer now, not the protection). Returns a field problem's code and message, or the
   * normalised URL.
   */
  async checkUrl(
    text: string,
  ): Promise<{ ok: true; url: string } | { ok: false; code: string; message: string }> {
    let url: URL;
    try {
      url = parseOutboundUrl(text.trim());
    } catch (err) {
      return { ok: false, code: 'invalid', message: (err as Error).message };
    }
    const allowed = this.policy.hostAllowed(url);
    if (url.protocol !== 'https:' && !allowed)
      return {
        ok: false,
        code: 'https-required',
        message: "Use an https:// address: events carry your organisation's data.",
      };
    if (!allowed) {
      const host = url.hostname.replace(/^\[|\]$/g, '');
      let addresses: string[];
      try {
        addresses =
          isIP(host) !== 0
            ? [host]
            : await new Promise<string[]>((resolve, reject) =>
                (this.deps.resolve ?? dnsLookup)(host, { all: true }, (err, list) =>
                  err ? reject(err) : resolve((list as LookupAddress[]).map((a) => a.address)),
                ),
              );
      } catch {
        return { ok: false, code: 'dns', message: 'This host name could not be found.' };
      }
      if (addresses.length === 0 || addresses.some((a) => !this.policy.addressAllowed(a)))
        return {
          ok: false,
          code: 'blocked-address',
          message:
            'This address is on a private or reserved network (or the cloud metadata service); events are never sent there.',
        };
    }
    return { ok: true, url: url.toString() };
  }

  // ------------------------------------------------------------------------------------------ fan-out

  /** Outbox subscriber (every event): deliveries for the subscribed active endpoints. */
  async fanOut(event: OutboxDelivery, tx: Tx): Promise<number> {
    if (!isWebhookEvent(event.type)) return 0;
    const endpoints = await tx.$queryRaw<Array<{ id: string }>>`
      select id from app.webhook_endpoint
       where status = 'active' and ${event.type}::text = any(events)
       order by id`;
    if (endpoints.length === 0) return 0;
    const body = JSON.stringify({
      id: event.id,
      type: event.type,
      created_at: event.createdAt.toISOString(),
      data: await representationOf(tx, event, this.deps.stocktakes),
      context: contextOf(event),
    });
    for (const endpoint of endpoints) {
      await this.createDelivery(tx, event.tenantId, {
        endpointId: endpoint.id,
        eventId: event.id,
        eventType: event.type,
        body,
      });
    }
    return endpoints.length;
  }

  /** Inserts a delivery and queues its first attempt, in the caller's transaction. */
  async createDelivery(
    tx: Tx,
    tenantId: string,
    d: {
      endpointId: string;
      eventId: string;
      eventType: string;
      body: string;
      replayOf?: string | null;
      requestedBy?: string | null;
    },
  ): Promise<DeliveryRow> {
    const id = uuidv7();
    const [row] = await tx.$queryRaw<DeliveryRow[]>`
      insert into app.webhook_delivery
             (id, tenant_id, endpoint_id, event_id, event_type, body, status, next_attempt_at, replay_of, requested_by)
      values (${id}::uuid, (select nullif(current_setting('app.tenant_id', true), '')::uuid),
              ${d.endpointId}::uuid, ${d.eventId}::uuid, ${d.eventType}::text, ${d.body}::text, 'pending', now(),
              ${d.replayOf ?? null}::uuid, ${d.requestedBy ?? null}::uuid)
      returning *`;
    await this.deps.jobs.enqueue(
      WEBHOOK_DELIVER_JOB,
      { tenantId, deliveryId: id },
      { tx, singletonKey: `${id}:1` },
    );
    return row!;
  }

  // ------------------------------------------------------------------------------------------ one attempt

  /**
   * `webhook.deliver`: one attempt of one delivery, in three parts so that NO transaction is open while the endpoint is
   * waited on (security review 2026-12-16: a receiver dripping its answer held the job's transaction until the
   * transaction timeout rolled the attempt back, so failures were never counted and the sweep sent it again):
   *  1. claim (transaction 1): the delivery (skipped when another attempt holds it or it is not due), its endpoint and
   *     secrets; `next_attempt_at` moves past the attempt's deadline, so the sweep and a duplicate job leave it alone;
   *  2. the signed POST with the outbound client's TOTAL deadline (`WEBHOOK_TIMEOUT_MS`), no transaction open;
   *  3. record (transaction 2): the attempt, only if the delivery is still at the attempt number claimed (so a late or
   *     duplicate job records nothing twice), the next attempt queued, the endpoint's health and auto-pause.
   * A timed-out attempt is a failed attempt like any other. A crash between 2 and 3 leaves the claim to expire and the
   * sweep queues the attempt again (at least once, as webhooks promise).
   */
  async deliver(
    payload: { tenantId: string; deliveryId?: unknown },
    ctx: Pick<TenantStepsJobContext, 'withTx' | 'tenantId'>,
  ): Promise<string> {
    const deliveryId = String(payload.deliveryId);
    const isTestOf = (d: DeliveryRow) => d.event_type === PING_EVENT;
    // the claim lasts the attempt's deadline plus a margin: the sweep re-queues only a minute after it ends
    const claimSeconds = Math.ceil(this.deps.config.WEBHOOK_TIMEOUT_MS / 1000) + 60;

    const claimed = await ctx.withTx(async (tx) => {
      const [d] = await tx.$queryRaw<DeliveryRow[]>`
        select * from app.webhook_delivery
         where id = ${deliveryId}::uuid and status in ('pending', 'retrying')
           for update skip locked`;
      if (!d) return 'nothing' as const;
      // an early or duplicate job (the next attempt is queued by the attempt before it), or an attempt in flight
      if (d.next_attempt_at && d.next_attempt_at.getTime() > Date.now() + 5_000)
        return 'not-due' as const;
      const [endpoint] = await tx.$queryRaw<EndpointRow[]>`
        select id, url, status, secret, previous_secret, previous_secret_expires_at, last_success_at,
               consecutive_failures
          from app.webhook_endpoint where id = ${d.endpoint_id}::uuid`;
      if (!endpoint || (endpoint.status !== 'active' && !isTestOf(d))) {
        await tx.$executeRaw`
          update app.webhook_delivery
             set status = 'cancelled', next_attempt_at = null, updated_at = now(),
                 error = ${endpoint ? 'The endpoint was paused before this delivery was sent.' : 'The endpoint was deleted before this delivery was sent.'}::text
           where id = ${d.id}::uuid`;
        return 'cancelled' as const;
      }
      const secrets = [await this.secret(ctx.tenantId, endpoint.id, endpoint.secret)];
      if (
        endpoint.previous_secret &&
        endpoint.previous_secret_expires_at &&
        endpoint.previous_secret_expires_at.getTime() > Date.now()
      ) {
        secrets.push(await this.secret(ctx.tenantId, endpoint.id, endpoint.previous_secret));
      }
      await tx.$executeRaw`
        update app.webhook_delivery
           set next_attempt_at = now() + make_interval(secs => ${claimSeconds}::double precision)
         where id = ${d.id}::uuid`;
      return { d, url: endpoint.url, secrets };
    });
    if (typeof claimed === 'string') return claimed;
    const { d, secrets } = claimed;
    const isTest = isTestOf(d);

    const timestamp = Math.floor(Date.now() / 1000);
    const headers: Record<string, string> = {
      ...baseHeaders(d),
      'X-Timestamp': String(timestamp),
      'X-Signature': signatureHeader(secrets, timestamp, d.body),
    };

    const started = Date.now();
    let status: number | null = null;
    let responseBody: string | null = null;
    let failure: unknown = null;
    try {
      const res = await outboundRequest(this.policy, claimed.url, {
        method: 'POST',
        headers,
        body: d.body,
        timeoutMs: this.deps.config.WEBHOOK_TIMEOUT_MS,
        maxBytes: RESPONSE_KEEP,
        truncate: true,
        ...(this.deps.resolve ? { resolve: this.deps.resolve } : {}),
      });
      status = res.status;
      responseBody = res.body.toString('utf8').slice(0, RESPONSE_KEEP);
    } catch (err) {
      failure = err;
    }
    const latency = Date.now() - started;
    const ok = failure === null && status !== null && status >= 200 && status < 300;
    const n = d.attempt_count + 1;
    const error = ok ? null : failureText(status, failure);
    const maxAttempts = isTest ? 1 : this.deps.config.WEBHOOK_MAX_ATTEMPTS;
    const dead = !ok && n >= maxAttempts;
    const delay =
      ok || dead ? 0 : retryDelaySeconds(n, this.deps.config.WEBHOOK_RETRY_BASE_SECONDS);
    const attempt = {
      n,
      at: new Date(started).toISOString(),
      outcome: ok ? 'succeeded' : 'failed',
      response_status: status,
      latency_ms: latency,
      error,
    };
    const attempts = [...(d.attempts ?? []), attempt].slice(-ATTEMPTS_KEPT);
    const next = ok ? 'succeeded' : dead ? 'dead' : 'retrying';

    return ctx.withTx(async (tx) => {
      // recorded once: only while the delivery is still at the attempt this job claimed
      const updated = await tx.$executeRaw`
        update app.webhook_delivery
           set status = ${next}::text, attempt_count = ${n}::int,
               next_attempt_at = case when ${next}::text = 'retrying'
                                      then now() + make_interval(secs => ${delay}::double precision) end,
               last_attempt_at = ${new Date(started)}::timestamptz, response_status = ${status}::int,
               response_body = ${responseBody}::text, latency_ms = ${latency}::int, error = ${error}::text,
               attempts = ${JSON.stringify(attempts)}::jsonb, request_headers = ${JSON.stringify(headers)}::jsonb,
               updated_at = now()
         where id = ${d.id}::uuid and attempt_count = ${d.attempt_count}::int
           and status in ('pending', 'retrying')`;
      if (updated === 0) return 'superseded';
      if (next === 'retrying') {
        await this.deps.jobs.enqueue(
          WEBHOOK_DELIVER_JOB,
          { tenantId: ctx.tenantId, deliveryId: d.id },
          { tx, startAfterSeconds: delay, singletonKey: `${d.id}:${n + 1}` },
        );
      }
      // the endpoint as it is now (its failure count may have moved while the request was out)
      const [endpoint] = await tx.$queryRaw<EndpointRow[]>`
        select id, url, status, secret, previous_secret, previous_secret_expires_at, last_success_at,
               consecutive_failures
          from app.webhook_endpoint where id = ${d.endpoint_id}::uuid
           for update`;
      if (endpoint) await this.recordHealth(tx, endpoint, d, { ok, isTest, dead });
      return next;
    });
  }

  private async secret(tenantId: string, endpointId: string, ct: Uint8Array): Promise<string> {
    const plain = await this.deps.secretBox.decrypt(
      new Uint8Array(ct),
      secretContext(tenantId, endpointId),
    );
    return Buffer.from(plain).toString('utf8');
  }

  /**
   * The endpoint's health after an attempt. A test that fails does not count (it says nothing new about events).
   * The endpoint pauses itself after WEBHOOK_PAUSE_AFTER_FAILURES failed attempts in a row, or when a delivery dies
   * and nothing was delivered to it since that delivery was made (about a day of failure).
   */
  private async recordHealth(
    tx: Tx,
    endpoint: EndpointRow,
    d: DeliveryRow,
    r: { ok: boolean; isTest: boolean; dead: boolean },
  ): Promise<void> {
    if (r.ok) {
      await tx.$executeRaw`
        update app.webhook_endpoint
           set consecutive_failures = 0, failing_since = null, last_success_at = now(),
               last_delivery_at = now(), last_delivery_status = 'succeeded'
         where id = ${endpoint.id}::uuid`;
      return;
    }
    if (r.isTest) {
      await tx.$executeRaw`
        update app.webhook_endpoint set last_delivery_at = now(), last_delivery_status = 'failed'
         where id = ${endpoint.id}::uuid`;
      return;
    }
    const failures = endpoint.consecutive_failures + 1;
    const stale =
      r.dead &&
      (endpoint.last_success_at === null ||
        endpoint.last_success_at.getTime() < d.created_at.getTime());
    const pause =
      endpoint.status === 'active' &&
      (failures >= this.deps.config.WEBHOOK_PAUSE_AFTER_FAILURES || stale);
    await tx.$executeRaw`
      update app.webhook_endpoint
         set consecutive_failures = consecutive_failures + 1,
             failing_since = coalesce(failing_since, now()),
             last_delivery_at = now(), last_delivery_status = 'failed'
       where id = ${endpoint.id}::uuid`;
    if (!pause) return;
    // not through RegistryBase: the job has no user, `updated_by` stays the last administrator's
    await tx.$executeRaw`
      update app.webhook_endpoint
         set status = 'paused', paused_reason = 'failures', paused_at = now()
       where id = ${endpoint.id}::uuid and status = 'active'`;
    await this.deps.audit.write(tx, {
      action: 'webhook_endpoint.paused',
      entityType: 'webhook_endpoint',
      entityId: endpoint.id,
      before: { status: 'active' },
      after: { status: 'paused', paused_reason: 'failures' },
      meta: { consecutive_failures: failures, delivery_id: d.id, automatic: true },
    });
    await this.deps.outbox.publish(tx, {
      type: 'webhook_endpoint.paused',
      aggregateType: 'webhook_endpoint',
      aggregateId: endpoint.id,
      payload: { endpointId: endpoint.id, deliveryId: d.id, failures },
    });
  }

  // ------------------------------------------------------------------------------------------ sweep

  /**
   * `webhook.sweep` (every 5 minutes per tenant): a delivery whose attempt is more than a minute overdue lost its
   * job (a crash between commit and pickup, a queue purge): it is queued again. The attempt itself checks the state,
   * so a job that was only late does nothing twice.
   */
  async sweep(payload: { tenantId: string }, ctx: Pick<TenantJobContext, 'tx'>): Promise<number> {
    const rows = await ctx.tx.$queryRaw<Array<{ id: string; attempt_count: number }>>`
      select id, attempt_count from app.webhook_delivery
       where status in ('pending', 'retrying') and next_attempt_at < now() - interval '1 minute'
       order by next_attempt_at
       limit 200`;
    for (const r of rows) {
      await this.deps.jobs.enqueue(
        WEBHOOK_DELIVER_JOB,
        { tenantId: payload.tenantId, deliveryId: r.id },
        { tx: ctx.tx, singletonKey: `${r.id}:sweep:${r.attempt_count + 1}` },
      );
    }
    return rows.length;
  }
}
