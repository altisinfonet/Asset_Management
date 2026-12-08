import type { components, operations, TypedClient } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Versioned } from '@/lib/registry/types';

/**
 * Outgoing webhooks (M5-HOOK-01..03, ED-74) over the generated client: the endpoints with their event
 * filter and health, the delivery log of one endpoint with replay, the test event and secret rotation.
 * Everything needs `webhook:manage` (Administrators, organisation-wide only).
 *
 * The signing secret is in the answer of create and rotate ONLY; it is kept in the component that
 * shows it once and never put into the query cache. Those two calls refuse an `Idempotency-Key` (a
 * replayed answer would hand the secret out again), so they go without the key the client adds to
 * every other write.
 */
type S = components['schemas'];
export type WebhookEndpoint = S['WebhookEndpoint'];
export type WebhookEndpointWithSecret = S['WebhookEndpointWithSecret'];
export type WebhookEndpointCreate = S['WebhookEndpointCreate'];
export type WebhookEndpointUpdate = S['WebhookEndpointUpdate'];
export type WebhookEventType = S['WebhookEventType'];
export type WebhookDelivery = S['WebhookDelivery'];
export type WebhookDeliveryDetail = S['WebhookDeliveryDetail'];
export type WebhookAttempt = S['WebhookAttempt'];
export type WebhookDeliveryStatus = WebhookDelivery['status'];
export type WebhookEndpointList = S['WebhookEndpointList'];
export type WebhookDeliveryList = S['WebhookDeliveryList'];
export type WebhookDeliveryQuery = NonNullable<
  operations['listWebhookDeliveries']['parameters']['query']
>;
/** An event type an endpoint can subscribe to (`ping`, the test event, is never one). */
export type SubscribableEvent = Exclude<WebhookEventType['type'], 'ping'>;

/** Who may see Settings > Webhooks and use every call here. */
export const WEBHOOK_PERMISSION = 'webhook:manage';

/** The event catalogue of the contract, in the order the form lists it. */
export const WEBHOOK_EVENTS: readonly SubscribableEvent[] = [
  'asset.created',
  'asset.updated',
  'asset.checked_out',
  'asset.checked_in',
  'asset.status_changed',
  'license.expiring',
  'stocktake.completed',
  'loan.overdue',
];

export type EventGroup = 'assets' | 'licenses' | 'stocktakes' | 'loans';
const GROUP_BY_PREFIX: Record<string, EventGroup> = {
  asset: 'assets',
  license: 'licenses',
  stocktake: 'stocktakes',
  loan: 'loans',
};
export const EVENT_GROUPS: readonly EventGroup[] = ['assets', 'licenses', 'stocktakes', 'loans'];

/** The group an event type is listed under in the form (`asset.created` -> `assets`). */
export function eventGroup(type: string): EventGroup | null {
  return GROUP_BY_PREFIX[type.split('.')[0] ?? ''] ?? null;
}

export const DELIVERY_STATUSES: readonly WebhookDeliveryStatus[] = [
  'pending',
  'retrying',
  'succeeded',
  'dead',
  'cancelled',
];

/** Still on its way: a first attempt queued, or a retry scheduled. */
export const isDeliveryActive = (d: Pick<WebhookDelivery, 'status'>): boolean =>
  d.status === 'pending' || d.status === 'retrying';

/** How often a test or replay just sent is read again, and for how long at most. */
export const DELIVERY_POLL_MS = 1500;
export const DELIVERY_POLL_FOR_MS = 30_000;

/** The overlap of a rotation unless the administrator stops the old secret at once. */
export const DEFAULT_OVERLAP_HOURS = 24;

export const webhookKeys = {
  all: ['webhooks'] as const,
  list: () => ['webhooks', 'list'] as const,
  eventTypes: () => ['webhooks', 'event-types'] as const,
  one: (id: string) => ['webhooks', 'one', id] as const,
  deliveries: (id: string, filters: { status?: string; event_type?: string } = {}) =>
    ['webhooks', 'deliveries', id, filters] as const,
  allDeliveries: (id: string) => ['webhooks', 'deliveries', id] as const,
  delivery: (id: string, deliveryId: string) => ['webhooks', 'delivery', id, deliveryId] as const,
};

/** Takes the `Idempotency-Key` off a request (create and rotate refuse one, see above). */
/** The per-request middleware type of the generated client (openapi-fetch's `Middleware`). */
type Middleware = Parameters<TypedClient['use']>[0];

const withoutIdempotencyKey: Middleware = {
  onRequest({ request }) {
    request.headers.delete('idempotency-key');
  },
};

const http = () => getApi().http;
const etagFor = (path: string) => getApi().etags.etagFor(path);
const pathOf = (id: string) => `/v1/webhooks/${id}`;
const versioned = <T>(value: T, path: string): Versioned<T> => ({ value, etag: etagFor(path) });

export const webhooksApi = {
  async list(query: { cursor?: string; limit?: number } = {}): Promise<WebhookEndpointList> {
    const { data } = await http().GET('/v1/webhooks', { params: { query } });
    return data as WebhookEndpointList;
  },
  async eventTypes(): Promise<WebhookEventType[]> {
    const { data } = await http().GET('/v1/webhooks/event-types');
    return (data as S['WebhookEventTypeList']).data;
  },
  async get(id: string): Promise<Versioned<WebhookEndpoint>> {
    const { data } = await http().GET('/v1/webhooks/{id}', { params: { path: { id } } });
    return versioned(data as WebhookEndpoint, pathOf(id));
  },
  /** The answer carries the signing secret: show it once, never cache it. */
  async create(body: WebhookEndpointCreate): Promise<WebhookEndpointWithSecret> {
    const { data } = await http().POST('/v1/webhooks', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as WebhookEndpointWithSecret;
  },
  async update(
    id: string,
    body: WebhookEndpointUpdate,
    etag?: string,
  ): Promise<Versioned<WebhookEndpoint>> {
    const ifMatch = etag ?? (await webhooksApi.get(id)).etag ?? '';
    const { data } = await http().PATCH('/v1/webhooks/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
      body,
    });
    return versioned(data as WebhookEndpoint, pathOf(id));
  },
  async remove(id: string, etag?: string): Promise<void> {
    const ifMatch = etag ?? (await webhooksApi.get(id)).etag ?? '';
    await http().DELETE('/v1/webhooks/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
    });
  },
  async pause(id: string): Promise<WebhookEndpoint> {
    const { data } = await http().POST('/v1/webhooks/{id}/pause', { params: { path: { id } } });
    return data as WebhookEndpoint;
  },
  async resume(id: string): Promise<WebhookEndpoint> {
    const { data } = await http().POST('/v1/webhooks/{id}/resume', { params: { path: { id } } });
    return data as WebhookEndpoint;
  },
  /** A new secret (in the answer only); the old one keeps signing for `overlapHours` (0: stops now). */
  async rotateSecret(id: string, overlapHours: number): Promise<WebhookEndpointWithSecret> {
    const { data } = await http().POST('/v1/webhooks/{id}/rotate-secret', {
      params: { path: { id } },
      body: { overlap_hours: overlapHours },
      middleware: [withoutIdempotencyKey],
    });
    return data as WebhookEndpointWithSecret;
  },
  async sendTest(id: string): Promise<WebhookDelivery> {
    const { data } = await http().POST('/v1/webhooks/{id}/test', { params: { path: { id } } });
    return data as WebhookDelivery;
  },
  async deliveries(id: string, query: WebhookDeliveryQuery = {}): Promise<WebhookDeliveryList> {
    const { data } = await http().GET('/v1/webhooks/{id}/deliveries', {
      params: { path: { id }, query },
    });
    return data as WebhookDeliveryList;
  },
  async delivery(id: string, deliveryId: string): Promise<WebhookDeliveryDetail> {
    const { data } = await http().GET('/v1/webhooks/{id}/deliveries/{deliveryId}', {
      params: { path: { id, deliveryId } },
    });
    return data as WebhookDeliveryDetail;
  },
  /** `409` when the endpoint is paused (resume it first). */
  async replay(id: string, deliveryId: string): Promise<WebhookDelivery> {
    const { data } = await http().POST('/v1/webhooks/{id}/deliveries/{deliveryId}/replay', {
      params: { path: { id, deliveryId } },
    });
    return data as WebhookDelivery;
  },
};

/** A JSON body pretty-printed for reading; any other text as it is. */
export function prettyJson(body: string | null | undefined): string {
  if (!body) return '';
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
