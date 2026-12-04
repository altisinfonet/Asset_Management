import { z } from 'zod';
import { listQuerySchema } from '../platform/index.js';

/** Request schemas of the data-export endpoints (openapi `DataExport`, M4-SHA-02). */

export const uuidParam = z.uuid();
export const DATA_EXPORT_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'expired',
] as const;

/** `POST /v1/data-exports` takes no options (everything is exported): an empty object or no body. */
export const dataExportCreateSchema = z.strictObject({}).optional();

const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .max(200)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item).max(5));

export const dataExportListSchema = listQuerySchema.pick({ limit: true, cursor: true }).extend({
  status: csv(z.enum(DATA_EXPORT_STATUSES)).optional(),
});
export type DataExportListQuery = z.output<typeof dataExportListSchema>;
