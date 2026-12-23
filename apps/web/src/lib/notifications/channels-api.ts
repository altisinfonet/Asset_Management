import type { components } from '@axemtra/api-client';
import { getApi, withoutIdempotencyKey } from '@/lib/api';
import type { Versioned } from '@/lib/registry/types';

/**
 * Slack and Microsoft Teams channels (V1.1-3, ED-108) over the generated client; `notification:manage`.
 * A channel's link is write-only: it is sent when a channel is added or changed and never comes back
 * (`link_hint` is all that is shown of it). The test of a link that is not saved yet refuses an
 * `Idempotency-Key`, so it goes without the key the client adds to every other write.
 */
type S = components['schemas'];
export type NotificationChannel = S['NotificationChannel'];
export type NotificationChannelCreate = S['NotificationChannelCreate'];
export type NotificationChannelUpdate = S['NotificationChannelUpdate'];
export type NotificationChannelTest = S['NotificationChannelTest'];
export type NotificationChannelTestResult = S['NotificationChannelTestResult'];
export type ChannelApp = NotificationChannel['app'];
export type ChannelAlertType = S['ChannelAlertType'];

/** The team alerts a channel can get, in the order of the API. */
export const CHANNEL_ALERT_TYPES: readonly ChannelAlertType[] = [
  'loan.overdue',
  'consumable.low_stock',
  'accessory.low_stock',
  'asset_model.low_stock',
  'license.expiring',
  'asset.warranty_expiring',
  'attachment.infected',
  'webhook_endpoint.paused',
];

/** Posted at once; the others wait for the morning summary. */
export const IMMEDIATE_ALERT_TYPES: ReadonlySet<ChannelAlertType> = new Set<ChannelAlertType>([
  'loan.overdue',
  'attachment.infected',
  'webhook_endpoint.paused',
]);

export const channelKeys = {
  list: () => ['notifications', 'channels'] as const,
};

const http = () => getApi().http;
const etagFor = (id: string) => getApi().etags.etagFor(`/v1/notification-channels/${id}`);

export const channelsApi = {
  async list(): Promise<NotificationChannel[]> {
    const { data } = await http().GET('/v1/notification-channels');
    return (data as S['NotificationChannelList']).data;
  },
  /** One channel with its ETag, the version a change or a delete is made against. */
  async get(id: string): Promise<Versioned<NotificationChannel>> {
    const { data } = await http().GET('/v1/notification-channels/{id}', {
      params: { path: { id } },
    });
    return { value: data as NotificationChannel, etag: etagFor(id) };
  },
  async create(body: NotificationChannelCreate): Promise<NotificationChannel> {
    const { data } = await http().POST('/v1/notification-channels', { body });
    return data as NotificationChannel;
  },
  async update(
    id: string,
    version: string | undefined,
    body: NotificationChannelUpdate,
  ): Promise<Versioned<NotificationChannel>> {
    const ifMatch = version ?? (await channelsApi.get(id)).etag ?? '';
    const { data } = await http().PATCH('/v1/notification-channels/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
      body,
    });
    return { value: data as NotificationChannel, etag: etagFor(id) };
  },
  async remove(id: string, version?: string): Promise<void> {
    const ifMatch = version ?? (await channelsApi.get(id)).etag ?? '';
    await http().DELETE('/v1/notification-channels/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
    });
  },
  async pause(id: string): Promise<NotificationChannel> {
    const { data } = await http().POST('/v1/notification-channels/{id}/pause', {
      params: { path: { id } },
    });
    return data as NotificationChannel;
  },
  async resume(id: string): Promise<NotificationChannel> {
    const { data } = await http().POST('/v1/notification-channels/{id}/resume', {
      params: { path: { id } },
    });
    return data as NotificationChannel;
  },
  /** A test post to the saved link. */
  async test(id: string): Promise<NotificationChannelTestResult> {
    const { data } = await http().POST('/v1/notification-channels/{id}/test', {
      params: { path: { id } },
    });
    return data as NotificationChannelTestResult;
  },
  /** A test post to a link that is not saved yet; nothing is stored. */
  async testLink(body: NotificationChannelTest): Promise<NotificationChannelTestResult> {
    const { data } = await http().POST('/v1/notification-channels/test', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as NotificationChannelTestResult;
  },
};
