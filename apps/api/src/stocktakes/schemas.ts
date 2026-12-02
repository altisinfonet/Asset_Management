import { z } from 'zod';
import { listQuerySchema } from '../platform/index.js';

/**
 * Request schemas of the stocktake endpoints (openapi `StocktakeCreate`, `StocktakeScanRequest`,
 * `StocktakeItemMark`, `StocktakeComplete`, the list queries). Bodies are strict.
 */

const str = () =>
  z.string().refine((v) => !v.includes('\u0000'), 'must not contain NUL characters');
export const uuidParam = z.uuid();
export const itemParams = z.strictObject({ id: z.uuid(), item_id: z.uuid() });

export const STOCKTAKE_STATUSES = ['open', 'in_progress', 'completed', 'cancelled'] as const;
export type StocktakeStatus = (typeof STOCKTAKE_STATUSES)[number];
/** What an item is in the API: `pending` = expected and not yet counted (stored as a null result). */
export const ITEM_RESULTS = ['pending', 'found', 'missing', 'unexpected', 'unknown'] as const;
export type ItemResult = (typeof ITEM_RESULTS)[number];
export const RESOLUTIONS = ['mark_lost', 'move', 'check_in', 'ignore'] as const;
export type Resolution = (typeof RESOLUTIONS)[number];
/**
 * Why an unexpected asset is unexpected (ED-54), read when the item is read: `checked_out` (it has an
 * open custody period: a person, a place or another asset holds it), `elsewhere` (registered at a place
 * that is neither the counted place nor below it: Move offered), `in_place` (registered at the counted
 * place or below it, so never moved there).
 */
export const UNEXPECTED_REASONS = ['checked_out', 'elsewhere', 'in_place'] as const;
export type UnexpectedReason = (typeof UNEXPECTED_REASONS)[number];

/** The most assets one stocktake may expect (the snapshot is one statement; the phone pages the list). */
export const MAX_EXPECTED = 10_000;

const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .max(500)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).min(1).max(10));

const boolParam = z.enum(['true', 'false']).transform((v) => v === 'true');

export const stocktakeCreateSchema = z.strictObject({
  name: str().trim().min(1).max(200).optional(),
  location_id: z.uuid().optional(),
  include_sublocations: z.boolean().default(true),
  category_id: z.uuid().optional(),
  saved_view_id: z.uuid().optional(),
  note: str().trim().max(2000).optional(),
});
export type StocktakeCreate = z.output<typeof stocktakeCreateSchema>;

export const stocktakeListSchema = listQuerySchema.pick({ limit: true, cursor: true }).extend({
  status: csv(z.enum(STOCKTAKE_STATUSES)).optional(),
  location_id: z.uuid().optional(),
});
export type StocktakeListQuery = z.output<typeof stocktakeListSchema>;

export const itemListSchema = listQuerySchema.pick({ limit: true, cursor: true }).extend({
  result: csv(z.enum(ITEM_RESULTS)).optional(),
  /** Only what needs attention: missing, not yet counted, unexpected, unknown, or found elsewhere. */
  variance: boolParam.optional(),
  /** Only assets found at a place that is neither where they are registered nor above it. */
  misplaced: boolParam.optional(),
  /** Only unexpected assets that are checked out to somebody (found here although checked out). */
  checked_out: boolParam.optional(),
  /** Only items flagged for review. */
  flagged: boolParam.optional(),
  q: str().trim().min(1).max(200).optional(),
});
export type ItemListQuery = z.output<typeof itemListSchema>;

export const scanSchema = z.strictObject({
  code: str().trim().min(1).max(200),
  /** Where the scan happened, when not the stocktake's own place (a room of the building being counted). */
  location_id: z.uuid().optional(),
});
export type ScanBody = z.output<typeof scanSchema>;

export const markSchema = z.strictObject({
  result: z.enum(['found', 'missing', 'pending']),
  location_id: z.uuid().optional(),
});
export type MarkBody = z.output<typeof markSchema>;

export const flagSchema = z.strictObject({ flagged: z.boolean() });
export type FlagBody = z.output<typeof flagSchema>;

export const completeSchema = z
  .strictObject({
    /** What to do with every missing (and not yet counted) expected asset, unless listed below. */
    missing_action: z.enum(['ignore', 'mark_lost']).default('ignore'),
    /** What to do with every unexpected asset, unless listed below. */
    unexpected_action: z.enum(['ignore', 'move']).default('ignore'),
    resolutions: z
      .array(z.strictObject({ item_id: z.uuid(), action: z.enum(RESOLUTIONS) }))
      .max(MAX_EXPECTED)
      .default([]),
    note: str().trim().max(2000).optional(),
  })
  .default({ missing_action: 'ignore', unexpected_action: 'ignore', resolutions: [] });
export type CompleteBody = z.output<typeof completeSchema>;

export const cancelSchema = z.strictObject({ note: str().trim().max(2000).optional() }).default({});
export type CancelBody = z.output<typeof cancelSchema>;
