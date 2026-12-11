import type { components, TypedClient } from '@assettracker/api-client';
import type { SupportCategory } from '@assettracker/schemas';
import { APP_VERSION } from './config';
import { REQUEST_TIMEOUT_MS, withTimeout } from './custody-api';

export type SupportRequest = components['schemas']['SupportRequest'];

/**
 * Help and support (M6-TOPS-06, ED-83): Contact support from the phone, `POST /v1/support/requests` with the app's
 * version (the typed client adds an `Idempotency-Key`, so a retry never sends the message twice). Never queued: the
 * person sees the reference at once, or the reason it was not sent.
 */
export async function sendSupportRequest(
  api: TypedClient,
  input: { category: SupportCategory; message: string },
): Promise<SupportRequest> {
  const { data } = await withTimeout(REQUEST_TIMEOUT_MS, (signal) =>
    api.POST('/v1/support/requests', {
      body: { category: input.category, message: input.message, app_version: APP_VERSION },
      signal,
    }),
  );
  return data as SupportRequest;
}
