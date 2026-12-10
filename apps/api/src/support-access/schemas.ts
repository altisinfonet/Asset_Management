import { z } from 'zod';
import { MAX_LIMIT } from '../platform/index.js';

/** The durations an Administrator can grant (ED-82): 1 hour, 24 hours (the default), 7 days. */
export const SUPPORT_DURATIONS = { '1h': 1, '24h': 24, '7d': 168 } as const;
export type SupportDuration = keyof typeof SUPPORT_DURATIONS;

/** `POST /v1/settings/support-access` (SupportGrantCreate): read-only and 24 hours unless chosen otherwise. */
export const grantSupportAccessSchema = z
  .object({
    duration: z.enum(['1h', '24h', '7d']).default('24h'),
    level: z.enum(['read_only', 'allow_changes']).default('read_only'),
    note: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => (v ? v : undefined)),
  })
  .strict();
export type GrantSupportAccessBody = z.output<typeof grantSupportAccessSchema>;

export const activityQuerySchema = z.object({
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(50),
});
export type ActivityQuery = z.output<typeof activityQuerySchema>;

export const sessionIdParam = z.object({ id: z.uuid() });
