/**
 * Slack and Microsoft Teams alerts (V1.1-3, ED-108): which apps there are, which alerts a team channel gets, and the
 * limits. A channel is read by more people than an alert's recipients, so only these team alerts go there.
 */
import type { NotificationType } from '../types.js';

export const CHANNEL_APPS = ['slack', 'teams'] as const;
export type ChannelApp = (typeof CHANNEL_APPS)[number];

export const CHANNEL_ALERT_TYPES = [
  'loan.overdue',
  'consumable.low_stock',
  'accessory.low_stock',
  'asset_model.low_stock',
  'license.expiring',
  'asset.warranty_expiring',
  'attachment.infected',
  'webhook_endpoint.paused',
] as const satisfies readonly NotificationType[];
export type ChannelAlertType = (typeof CHANNEL_ALERT_TYPES)[number];

/** Posted at once; every other team alert waits for the morning summary. */
export const IMMEDIATE_CHANNEL_TYPES: ReadonlySet<ChannelAlertType> = new Set<ChannelAlertType>([
  'loan.overdue',
  'attachment.infected',
  'webhook_endpoint.paused',
]);

export function isChannelAlertType(t: string): t is ChannelAlertType {
  return (CHANNEL_ALERT_TYPES as readonly string[]).includes(t);
}

/** The SecretBox context a channel's link is encrypted under: it opens for this channel only. */
export function channelLinkContext(tenantId: string, channelId: string): string {
  return `notification-channel-link:${tenantId}:${channelId}`;
}

/** All that is ever shown of a link again. */
export function linkHint(url: string): string {
  return `…${url.slice(-4)}`;
}

export const MAX_CHANNELS = 20;
export const CHANNEL_SUMMARY_MAX_LINES = 20;
export const CHANNEL_RETENTION_DAYS = 30;
