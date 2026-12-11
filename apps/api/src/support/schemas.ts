import { supportRequestCreateSchema } from '@assettracker/schemas';
import type { z } from 'zod';

/**
 * `POST /v1/support/requests` (SupportRequestCreate): the shared schema of @assettracker/schemas, so the web app,
 * the phone app and the API refuse the same messages (a category, 10 to 5000 characters, an optional app version).
 */
export const createSupportRequestSchema = supportRequestCreateSchema;
export type CreateSupportRequestBody = z.output<typeof supportRequestCreateSchema>;
