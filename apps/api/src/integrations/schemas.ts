import { z } from 'zod';
import { listQuerySchema } from '../platform/index.js';
import { SNIPE_OBJECTS } from './snipeit/objects.js';

/**
 * Request schemas of the integration endpoints (openapi `IntegrationConnectionCreate`, `SnipeItRunCreate`, ...).
 * Bodies are strict; update schemas carry no defaults.
 */

export const uuidParam = z.uuid();

const baseUrl = z.string().trim().min(8).max(2000);
// The token goes into an HTTP header: a pasted line break is trimmed, any other control or non-ASCII character is
// refused here (DAST, AUDIT B.119: `Invalid character in header content` answered 500).
const token = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(
    /^[\x20-\x7E]+$/,
    'Use the API token exactly as Snipe-IT shows it (visible ASCII characters only).',
  );
const rate = z.number().int().min(1).max(6000);
const pageSize = z.number().int().min(1).max(5000);

export const connectionCreateSchema = z.strictObject({
  provider: z.literal('snipeit'),
  label: z.string().trim().min(1).max(100),
  base_url: baseUrl,
  token,
  rate_per_minute: rate.default(120),
  page_size: pageSize.default(500),
});
export type ConnectionCreate = z.output<typeof connectionCreateSchema>;

export const connectionUpdateSchema = z.strictObject({
  label: z.string().trim().min(1).max(100).optional(),
  base_url: baseUrl.optional(),
  token: token.optional(),
  rate_per_minute: rate.optional(),
  page_size: pageSize.optional(),
});
export type ConnectionUpdate = z.output<typeof connectionUpdateSchema>;

export const pageQuerySchema = listQuerySchema.pick({ cursor: true, limit: true });
export type PageQuery = z.output<typeof pageQuerySchema>;

export const snipeTestSchema = z.strictObject({
  base_url: baseUrl,
  token,
  rate_per_minute: rate.default(120),
  page_size: pageSize.default(500),
});
export type SnipeTest = z.output<typeof snipeTestSchema>;

export const runCreateSchema = z
  .strictObject({
    connection_id: z.uuid().optional(),
    connection: z
      .strictObject({
        base_url: baseUrl,
        token,
        label: z.string().trim().min(1).max(100).optional(),
        save: z.boolean().default(false),
        rate_per_minute: rate.default(120),
        page_size: pageSize.default(500),
      })
      .optional(),
    objects: z
      .array(z.enum(SNIPE_OBJECTS))
      .min(1)
      .refine((a) => new Set(a).size === a.length, 'Each object type at most once.')
      .optional(),
    include_history: z.boolean().default(false),
    include_files: z.boolean().default(false),
  })
  .superRefine((b, ctx) => {
    if ((b.connection_id === undefined) === (b.connection === undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['connection_id'],
        message: 'Give either connection_id (a saved connection) or connection (URL and token).',
      });
  });
export type RunCreate = z.output<typeof runCreateSchema>;

export const runCommitSchema = z.strictObject({
  dry_run_digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RunCommit = z.output<typeof runCommitSchema>;
