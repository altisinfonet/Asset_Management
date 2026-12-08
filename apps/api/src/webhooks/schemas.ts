import { z } from 'zod';
import { listQuerySchema } from '../platform/index.js';
import { WEBHOOK_EVENT_TYPES } from './catalogue.js';

/** Request schemas of the webhook endpoints (openapi `WebhookEndpointCreate`, ...). Bodies are strict. */

export const uuidParam = z.uuid();

const url = z.string().trim().min(8).max(2000);
const description = z.string().trim().max(500).nullable();
const events = z
  .array(z.enum(WEBHOOK_EVENT_TYPES as [string, ...string[]]))
  .min(1)
  .max(50)
  .refine((list) => new Set(list).size === list.length, 'Each event type only once.');

export const endpointCreateSchema = z.strictObject({
  url,
  description: description.optional(),
  events,
});
export type EndpointCreate = z.output<typeof endpointCreateSchema>;

export const endpointUpdateSchema = z.strictObject({
  url: url.optional(),
  description: description.optional(),
  events: events.optional(),
});
export type EndpointUpdate = z.output<typeof endpointUpdateSchema>;

export const rotateSchema = z
  .strictObject({ overlap_hours: z.number().int().min(0).max(168).optional() })
  .optional()
  .default({});
export type Rotate = z.output<typeof rotateSchema>;

export const pageQuerySchema = listQuerySchema.pick({ cursor: true, limit: true });
export type PageQuery = z.output<typeof pageQuerySchema>;

export const DELIVERY_STATES = ['pending', 'retrying', 'succeeded', 'dead', 'cancelled'] as const;

export const deliveryQuerySchema = listQuerySchema.pick({ cursor: true, limit: true }).extend({
  status: z.enum(DELIVERY_STATES).optional(),
  event_type: z
    .string()
    .max(100)
    .regex(/^[a-z][a-z0-9_.]*$/)
    .optional(),
});
export type DeliveryQuery = z.output<typeof deliveryQuerySchema>;
