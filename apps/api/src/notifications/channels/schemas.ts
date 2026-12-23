import { z } from 'zod';
import { CHANNEL_ALERT_TYPES, CHANNEL_APPS } from './catalogue.js';

/** Request schemas of the Slack and Teams channels (openapi `NotificationChannelCreate`, ...). Bodies are strict. */

export const uuidParam = z.uuid();

const name = z.string().trim().min(1).max(100);
const app = z.enum(CHANNEL_APPS);
/** The link copied from the app: a secret. Spaces and line breaks around a pasted link are dropped. */
const url = z.string().trim().min(8).max(2000);
const types = z
  .array(z.enum(CHANNEL_ALERT_TYPES))
  .min(1)
  .max(CHANNEL_ALERT_TYPES.length)
  .refine((list) => new Set(list).size === list.length, 'Each alert type only once.');

export const channelCreateSchema = z.strictObject({
  name,
  app,
  url,
  types: types.optional(),
});
export type ChannelCreate = z.output<typeof channelCreateSchema>;

export const channelUpdateSchema = z.strictObject({
  name: name.optional(),
  url: url.optional(),
  types: types.optional(),
});
export type ChannelUpdate = z.output<typeof channelUpdateSchema>;

export const channelTestSchema = z.strictObject({ app, url });
export type ChannelTest = z.output<typeof channelTestSchema>;
