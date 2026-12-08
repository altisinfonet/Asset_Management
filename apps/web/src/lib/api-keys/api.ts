import type { components, TypedClient } from '@assettracker/api-client';
import { getApi } from '@/lib/api';

/**
 * API keys (M5-API-01, ED-75) over the generated client: the organisation's keys with their owner,
 * status and last use, create (the secret in that answer ONLY) and revoke. Everything needs
 * `apikey:manage` (Administrators, organisation-wide only).
 *
 * The create answer holds the secret: it is kept in the dialog that shows it once and never put into
 * the query cache. Create refuses an `Idempotency-Key` (a replayed answer would hand the secret out
 * again), so it goes without the key the client adds to every other write.
 */
type S = components['schemas'];
export type ApiKey = S['ApiKey'];
export type ApiKeyCreated = S['ApiKeyCreated'];
export type ApiKeyCreate = S['ApiKeyCreate'];
export type ApiKeyList = S['ApiKeyList'];
export type ApiKeyStatus = ApiKey['status'];
/** The list's filter (`active` also lists `disabled` keys, with their status). */
export type ApiKeyFilter = 'active' | 'expired' | 'revoked';
export const API_KEY_FILTERS: readonly ApiKeyFilter[] = ['active', 'expired', 'revoked'];

/** Who may see Settings > API keys and use every call here. */
export const API_KEY_PERMISSION = 'apikey:manage';

export const apiKeyKeys = {
  all: ['api-keys'] as const,
  list: (status: ApiKeyFilter | null) => ['api-keys', 'list', status ?? 'all'] as const,
};

/** The per-request middleware type of the generated client (openapi-fetch's `Middleware`). */
type Middleware = Parameters<TypedClient['use']>[0];

const withoutIdempotencyKey: Middleware = {
  onRequest({ request }) {
    request.headers.delete('idempotency-key');
  },
};

const http = () => getApi().http;

export const apiKeysApi = {
  async list(
    query: { status?: ApiKeyFilter; cursor?: string; limit?: number } = {},
  ): Promise<ApiKeyList> {
    const { data } = await http().GET('/v1/api-keys', { params: { query } });
    return data as ApiKeyList;
  },
  async get(id: string): Promise<ApiKey> {
    const { data } = await http().GET('/v1/api-keys/{id}', { params: { path: { id } } });
    return data as ApiKey;
  },
  /** The answer carries the secret: show it once, never cache it. */
  async create(body: ApiKeyCreate): Promise<ApiKeyCreated> {
    const { data } = await http().POST('/v1/api-keys', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as ApiKeyCreated;
  },
  async revoke(id: string): Promise<void> {
    await http().DELETE('/v1/api-keys/{id}', { params: { path: { id } } });
  },
};
