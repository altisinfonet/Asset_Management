import { licenseDto, seatsUsedBy } from '../licenses/index.js';
import { assignmentDto, loadAssignment } from '../lifecycle/index.js';
import type { OutboxDelivery } from '../outbox/index.js';
import { assetDto, loadAsset } from '../registry/index.js';
import type { StocktakesService } from '../stocktakes/index.js';
import { tenantToday, type Tx } from '../tenancy/index.js';

/**
 * The webhook event catalogue (M5-HOOK-01, ED-74): the outbox events an endpoint can subscribe to, what each means
 * and which resource its `data` holds. `ping` is the test event (never subscribed to).
 */
export const WEBHOOK_EVENTS = {
  'asset.created': { resource: 'asset', description: 'An asset was added.' },
  'asset.updated': { resource: 'asset', description: "An asset's details were changed." },
  'asset.checked_out': {
    resource: 'asset',
    description: 'An asset was checked out to a person, a place or another asset.',
  },
  'asset.checked_in': { resource: 'asset', description: 'An asset was checked in.' },
  'asset.status_changed': {
    resource: 'asset',
    description:
      'The status of an asset changed (an edit, marked lost or found, disposed of). `context.previous_status_id` is the old status.',
  },
  'license.expiring': {
    resource: 'license',
    description:
      'A licence ends soon (at the lead times of the expiry alert settings, 60, 30 and 7 days by default).',
  },
  'stocktake.completed': { resource: 'stocktake', description: 'A stocktake was completed.' },
  'loan.overdue': {
    resource: 'assignment',
    description: 'A loaned asset was not returned by its due date (once a day while it is late).',
  },
} as const satisfies Record<string, { resource: string; description: string }>;

export type WebhookEventType = keyof typeof WEBHOOK_EVENTS;
export const WEBHOOK_EVENT_TYPES = Object.keys(WEBHOOK_EVENTS) as WebhookEventType[];
export const PING_EVENT = 'ping';

export const isWebhookEvent = (type: string): type is WebhookEventType =>
  Object.hasOwn(WEBHOOK_EVENTS, type);

/** `GET /v1/webhooks/event-types`. */
export function eventTypeList() {
  return {
    data: [
      ...WEBHOOK_EVENT_TYPES.map((type) => ({
        type,
        description: WEBHOOK_EVENTS[type].description,
        resource: WEBHOOK_EVENTS[type].resource,
      })),
      {
        type: PING_EVENT,
        description: 'The test event, sent by "Send test event". Never subscribed to.',
        resource: null,
      },
    ],
  };
}

/**
 * The outbox payload members a receiver may see, by event type, renamed to snake_case. Payloads are ids only
 * (ids/ids-only.ts) and every id listed here is an id the API shows; nothing else of the payload leaves (ED-74).
 */
const CONTEXT_KEYS: Record<WebhookEventType, Record<string, string>> = {
  'asset.created': {},
  'asset.updated': {},
  'asset.checked_out': {
    assignmentId: 'assignment_id',
    personId: 'person_id',
    locationId: 'location_id',
    loanerPoolId: 'loaner_pool_id',
  },
  'asset.checked_in': { assignmentId: 'assignment_id' },
  'asset.status_changed': { fromStatusId: 'previous_status_id', toStatusId: 'status_id' },
  'license.expiring': { expiresOn: 'expires_on', leadDays: 'lead_days', daysLeft: 'days_left' },
  'stocktake.completed': {},
  'loan.overdue': {
    assetId: 'asset_id',
    personId: 'person_id',
    poolId: 'loaner_pool_id',
    daysOverdue: 'days_overdue',
  },
};

export function contextOf(
  event: Pick<OutboxDelivery, 'type' | 'payload'>,
): Record<string, unknown> {
  if (!isWebhookEvent(event.type)) return {};
  const out: Record<string, unknown> = {};
  for (const [from, to] of Object.entries(CONTEXT_KEYS[event.type])) {
    const v = event.payload[from];
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[to] = v;
  }
  return out;
}

/**
 * `data` of an event: the resource as the API returns it now (the asset of `GET /v1/assets/{id}`, the licence, the
 * stocktake, the loan's assignment), read in the relay's tenant transaction; `null` when it no longer exists.
 */
export async function representationOf(
  tx: Tx,
  event: Pick<OutboxDelivery, 'type' | 'aggregateId' | 'payload'>,
  stocktakes: Pick<StocktakesService, 'representation'>,
): Promise<Record<string, unknown> | null> {
  if (!isWebhookEvent(event.type)) return null;
  switch (WEBHOOK_EVENTS[event.type].resource) {
    case 'asset': {
      const id =
        typeof event.payload.assetId === 'string' ? event.payload.assetId : event.aggregateId;
      const row = await loadAsset(tx, id);
      return row ? (assetDto(row) as Record<string, unknown>) : null;
    }
    case 'license': {
      const id =
        typeof event.payload.licenseId === 'string' ? event.payload.licenseId : event.aggregateId;
      const row = await tx.license.findUnique({ where: { id } });
      if (!row) return null;
      return licenseDto(row, (await seatsUsedBy(tx, [id])).get(id) ?? 0, await tenantToday(tx));
    }
    case 'stocktake':
      return stocktakes.representation(tx, event.aggregateId);
    case 'assignment': {
      const id =
        typeof event.payload.assignmentId === 'string'
          ? event.payload.assignmentId
          : event.aggregateId;
      const row = await loadAssignment(tx, id);
      return row ? assignmentDto(row) : null;
    }
  }
}
