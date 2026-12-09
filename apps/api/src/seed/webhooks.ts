import { uuidv7 } from '../ids/uuidv7.js';
import type { SecretBox } from '../ports/index.js';
import { asBytes, type Tx } from '../tenancy/index.js';
import {
  baseHeaders,
  newWebhookSecret,
  representationOf,
  secretContext,
  signatureHeader,
  type WebhookEventType,
} from '../webhooks/index.js';

/** One delivery of a demo endpoint's log: how long ago, the event, and how it went. */
interface DemoDelivery {
  hoursAgo: number;
  event: WebhookEventType | 'ping';
  /** HTTP answers of the attempts in order (null = no answer: the address did not resolve or timed out) */
  answers: Array<number | null>;
  outcome: 'succeeded' | 'dead';
  /** a replay ("Send again") of the delivery listed just before it */
  replay?: boolean;
}

interface DemoEndpointSeed {
  url: string;
  description: string;
  events: WebhookEventType[];
  /** paused by an administrator (`manual`) or by the system after repeated failure (`failures`) */
  paused: 'manual' | 'failures';
  /** the description of the first demo seed (2026-12-08), when these endpoints were seeded active */
  formerDescription?: string;
  /** failures in a row at the end of the log (the health card) */
  failures: number;
  deliveries: DemoDelivery[];
}

/**
 * The demo webhooks (M5-HOOK, ED-74), the same in every demo organisation: a helpdesk that worked but failed its last
 * two tries, a Slack-style alerts channel that always answers, and an old CRM that the system paused after failures.
 * The addresses use the reserved `.example` names, which never resolve, so every demo endpoint starts PAUSED (founder
 * 2026-12-09): active, a big import fanned hundreds of events out to them, they failed on the name lookup, paused
 * themselves and mailed every Administrator. Resuming one shows retries and the auto-pause on purpose.
 * Seeded deliveries are finished (delivered or failed for good), so the delivery job never picks them up.
 */
export const DEMO_WEBHOOKS: DemoEndpointSeed[] = [
  {
    url: 'https://helpdesk.acme.example/hooks/asset-tracker',
    description: 'Helpdesk sync (demo, resume to try)',
    formerDescription: 'Helpdesk sync',
    events: ['asset.checked_out', 'asset.checked_in', 'asset.status_changed', 'loan.overdue'],
    paused: 'manual',
    failures: 2,
    deliveries: [
      { hoursAgo: 330, event: 'ping', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 300, event: 'asset.checked_out', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 260, event: 'asset.checked_in', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 200, event: 'asset.status_changed', answers: [503, 200], outcome: 'succeeded' },
      { hoursAgo: 150, event: 'loan.overdue', answers: [200], outcome: 'succeeded' },
      {
        hoursAgo: 120,
        event: 'asset.status_changed',
        answers: [500, 500, 500, 500, 500, 500, 500, 500],
        outcome: 'dead',
      },
      {
        hoursAgo: 30,
        event: 'asset.status_changed',
        answers: [200],
        outcome: 'succeeded',
        replay: true,
      },
      { hoursAgo: 20, event: 'asset.checked_out', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 8, event: 'asset.checked_in', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 3, event: 'asset.checked_out', answers: [502], outcome: 'dead' },
      { hoursAgo: 1, event: 'asset.checked_in', answers: [502], outcome: 'dead' },
    ],
  },
  {
    url: 'https://hooks.chat.example/services/T000/B000/asset-alerts',
    description: 'IT alerts channel (demo, resume to try)',
    formerDescription: 'IT alerts channel',
    events: ['asset.created', 'license.expiring', 'stocktake.completed'],
    paused: 'manual',
    failures: 0,
    deliveries: [
      { hoursAgo: 240, event: 'ping', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 170, event: 'asset.created', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 96, event: 'license.expiring', answers: [200], outcome: 'succeeded' },
      { hoursAgo: 48, event: 'asset.created', answers: [429, 200], outcome: 'succeeded' },
      { hoursAgo: 24, event: 'license.expiring', answers: [200], outcome: 'succeeded' },
    ],
  },
  {
    url: 'https://crm-old.acme.example/webhooks/assets',
    description: 'Old CRM (retired)',
    events: ['asset.created', 'asset.updated'],
    paused: 'failures',
    failures: 50,
    deliveries: [
      { hoursAgo: 400, event: 'asset.updated', answers: [200], outcome: 'succeeded' },
      {
        hoursAgo: 360,
        event: 'asset.updated',
        answers: [null, null, null, null, null, null, null, null],
        outcome: 'dead',
      },
      {
        hoursAgo: 340,
        event: 'asset.created',
        answers: [null, null, null, null, null, null, null, null],
        outcome: 'dead',
      },
    ],
  },
];

/** Minutes between the attempts of a seeded delivery (the real schedule's first steps, ED-74). */
const ATTEMPT_GAP_MINUTES = [0, 1, 5, 25, 125, 420, 420, 420];

/**
 * Adds the demo webhook endpoints (with an encrypted signing secret, like the API makes them) and their delivery
 * logs, once: an organisation that already has any of the demo addresses is left alone, except that a demo endpoint
 * the first seed left active, untouched (its first description), is paused once and renamed. The bodies are real
 * envelopes of the organisation's own assets and licences, signed with the endpoint's secret. Without a SecretBox
 * (tests that do not pass one) nothing is added: an endpoint cannot exist without its encrypted secret.
 */
export async function ensureDemoWebhooks(
  trx: Tx,
  tenantId: string,
  secretBox: SecretBox | undefined,
  now: Date = new Date(),
): Promise<{ endpoints: number; deliveries: number }> {
  if (!secretBox) return { endpoints: 0, deliveries: 0 };
  // the first demo seed (2026-12-08) left two endpoints active: pause them once, if nobody has edited them since
  for (const spec of DEMO_WEBHOOKS) {
    if (!spec.formerDescription) continue;
    await trx.$executeRaw`
      update app.webhook_endpoint
         set status = 'paused', paused_reason = 'manual', paused_at = ${now}::timestamptz,
             description = ${spec.description}, updated_at = ${now}::timestamptz
       where url = ${spec.url} and description = ${spec.formerDescription} and status = 'active'`;
  }
  const existing = await trx.$queryRaw<Array<{ url: string }>>`
    select url from app.webhook_endpoint`;
  const have = new Set(existing.map((e) => e.url));
  const missing = DEMO_WEBHOOKS.filter((e) => !have.has(e.url));
  if (missing.length === 0) return { endpoints: 0, deliveries: 0 };

  // what the bodies describe: the organisation's own records, as the API shows them
  const assets = await trx.asset.findMany({
    where: { archived_at: null },
    orderBy: { asset_tag: 'asc' },
    take: 12,
    select: { id: true },
  });
  if (assets.length === 0) return { endpoints: 0, deliveries: 0 }; // not a provisioned demo tenant
  const license = await trx.license.findFirst({
    where: { expiration_date: { not: null } },
    orderBy: { expiration_date: 'asc' },
    select: { id: true },
  });
  const loan = await trx.assignment.findFirst({
    where: { checked_in_at: null },
    orderBy: { checked_out_at: 'asc' },
    select: { id: true },
  });
  const noStocktakes = { representation: async () => null };

  let endpoints = 0;
  let deliveries = 0;
  let pick = 0;
  for (const spec of missing) {
    const id = uuidv7();
    const secret = newWebhookSecret();
    const ct = await secretBox.encrypt(Buffer.from(secret, 'utf8'), secretContext(tenantId, id));
    const inspect = (secretBox as { inspect?: (c: Uint8Array) => { keyId: string } }).inspect;
    const keyId = (inspect ? inspect.call(secretBox, ct).keyId : 'mk').slice(0, 64) || 'mk';
    const created = new Date(
      now.getTime() - (Math.max(...spec.deliveries.map((d) => d.hoursAgo)) + 2) * 3600_000,
    );
    const last = spec.deliveries[spec.deliveries.length - 1]!;
    const lastAt = new Date(now.getTime() - last.hoursAgo * 3600_000);
    const lastOk = [...spec.deliveries].reverse().find((d) => d.outcome === 'succeeded');
    const firstFailing =
      spec.deliveries[spec.deliveries.length - Math.min(spec.failures, spec.deliveries.length)];
    await trx.$executeRaw`
      insert into app.webhook_endpoint
        (id, tenant_id, url, description, events, status, paused_reason, paused_at, secret, key_id,
         consecutive_failures, failing_since, last_delivery_at, last_delivery_status, last_success_at,
         created_at, updated_at)
      values
        (${id}::uuid, ${tenantId}::uuid, ${spec.url}, ${spec.description}, ${spec.events}::text[],
         'paused', ${spec.paused}::text,
         ${spec.paused === 'failures' ? lastAt : now}::timestamptz, ${asBytes(ct)}, ${keyId},
         ${spec.failures}::int,
         ${spec.failures > 0 && firstFailing ? new Date(now.getTime() - firstFailing.hoursAgo * 3600_000) : null}::timestamptz,
         ${lastAt}::timestamptz, ${last.outcome === 'succeeded' ? 'succeeded' : 'failed'}::text,
         ${lastOk ? new Date(now.getTime() - lastOk.hoursAgo * 3600_000) : null}::timestamptz,
         ${created}::timestamptz, ${created}::timestamptz)`;
    endpoints += 1;

    let previous: { id: string; eventId: string; body: string } | null = null;
    for (const d of spec.deliveries) {
      const at = new Date(now.getTime() - d.hoursAgo * 3600_000);
      let eventId = uuidv7();
      let body: string;
      if (d.replay && previous) {
        eventId = previous.eventId;
        body = previous.body;
      } else {
        const assetId = assets[pick++ % assets.length]!.id;
        const data =
          d.event === 'ping'
            ? { message: 'This is a test event from Asset Tracker.' }
            : await representationOf(
                trx,
                d.event === 'license.expiring' && license
                  ? { type: d.event, aggregateId: license.id, payload: { licenseId: license.id } }
                  : d.event === 'loan.overdue' && loan
                    ? { type: d.event, aggregateId: loan.id, payload: { assignmentId: loan.id } }
                    : { type: d.event, aggregateId: assetId, payload: { assetId } },
                noStocktakes,
              );
        body = JSON.stringify({
          id: eventId,
          type: d.event,
          created_at: at.toISOString(),
          data,
          context: {},
        });
      }
      const deliveryId = uuidv7();
      const attempts = d.answers.map((status, i) => {
        const tried = new Date(
          at.getTime() + ATTEMPT_GAP_MINUTES.slice(0, i + 1).reduce((a, b) => a + b, 0) * 60_000,
        );
        const ok = status !== null && status >= 200 && status < 300;
        return {
          n: i + 1,
          at: tried.toISOString(),
          outcome: ok ? 'succeeded' : 'failed',
          response_status: status,
          latency_ms: status === null ? 10_000 : 80 + ((i * 37 + d.hoursAgo) % 220),
          error: ok
            ? null
            : status === null
              ? 'The address could not be reached in time.'
              : `The receiver answered ${status}.`,
        };
      });
      const lastTry = attempts[attempts.length - 1]!;
      const timestamp = Math.floor(new Date(lastTry.at).getTime() / 1000);
      const headers = {
        ...baseHeaders({ id: deliveryId, event_id: eventId, event_type: d.event }),
        'X-Timestamp': String(timestamp),
        'X-Signature': signatureHeader([secret], timestamp, body),
      };
      const status = lastTry.response_status;
      await trx.$executeRaw`
        insert into app.webhook_delivery
          (id, tenant_id, endpoint_id, event_id, event_type, body, status, attempt_count, last_attempt_at,
           response_status, response_body, latency_ms, error, attempts, request_headers, replay_of,
           created_at, updated_at)
        values
          (${deliveryId}::uuid, ${tenantId}::uuid, ${id}::uuid, ${eventId}::uuid, ${d.event}, ${body},
           ${d.outcome}, ${attempts.length}::int, ${new Date(lastTry.at)}::timestamptz,
           ${status}::int, ${status === null ? null : status < 300 ? '{"ok":true}' : 'Service unavailable'}::text,
           ${lastTry.latency_ms}::int, ${lastTry.error}::text, ${JSON.stringify(attempts)}::jsonb,
           ${JSON.stringify(headers)}::jsonb, ${d.replay && previous ? previous.id : null}::uuid,
           ${at}::timestamptz, ${new Date(lastTry.at)}::timestamptz)`;
      deliveries += 1;
      previous = { id: deliveryId, eventId, body };
    }
  }
  return { endpoints, deliveries };
}
