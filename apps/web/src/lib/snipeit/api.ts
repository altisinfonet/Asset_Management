import type { components, operations } from '@assettracker/api-client';
import { getApi, withoutIdempotencyKey } from '@/lib/api';
import type { Page, Versioned } from '@/lib/registry/types';

/**
 * The Snipe-IT importer (M5-SNIPE, ED-71) over the generated client: saved connections (the token is
 * write-only, never in an answer), the connection test, and the runs with their phases (read the
 * source, dry run, import), cancel and resume. Every call mirrors docs/engineering/openapi.yaml (tag
 * Integrations); all of it needs `integration:manage` (Administrators).
 */
type S = components['schemas'];
export type IntegrationConnection = S['IntegrationConnection'];
export type IntegrationConnectionCreate = S['IntegrationConnectionCreate'];
export type IntegrationConnectionUpdate = S['IntegrationConnectionUpdate'];
export type SnipeItTestRequest = S['SnipeItTestRequest'];
export type SnipeItTestResult = S['SnipeItTestResult'];
export type SnipeItTestKind = NonNullable<SnipeItTestResult['kind']>;
export type SnipeItEstimate = S['SnipeItEstimate'];
export type SnipeItRun = S['SnipeItRun'];
export type SnipeItRunState = SnipeItRun['state'];
export type SnipeItRunCreate = S['SnipeItRunCreate'];
export type SnipeItObject = SnipeItRun['objects'][number];
export type SnipeItObjectCounts = S['SnipeItObjectCounts'];
export type SnipeItReason = S['SnipeItReason'];

type Query<K extends keyof operations> = operations[K]['parameters'] extends {
  query?: infer Q;
}
  ? Q
  : never;
export type SnipeItRunListQuery = Query<'listSnipeItRuns'>;

/** Query keys: one place, so every screen invalidates the same things. */
export const snipeKeys = {
  all: ['snipeit'] as const,
  runs: () => ['snipeit', 'runs'] as const,
  run: (id: string) => ['snipeit', 'run', id] as const,
  connections: () => ['snipeit', 'connections'] as const,
};

const http = () => getApi().http;
const etagFor = (path: string) => getApi().etags.etagFor(path);
const versioned = <T>(value: T, path: string): Versioned<T> => ({ value, etag: etagFor(path) });
const ifMatchOf = async (etag: string | undefined, load: () => Promise<Versioned<unknown>>) =>
  etag ?? (await load()).etag ?? '';

export const snipeApi = {
  // ---- saved connections ------------------------------------------------------------------------
  async listConnections(): Promise<IntegrationConnection[]> {
    const { data } = await http().GET('/v1/integrations/connections', {
      params: { query: { limit: 100 } },
    });
    return (data as Page<IntegrationConnection>).data;
  },
  async getConnection(id: string): Promise<Versioned<IntegrationConnection>> {
    const { data } = await http().GET('/v1/integrations/connections/{id}', {
      params: { path: { id } },
    });
    return versioned(data as IntegrationConnection, `/v1/integrations/connections/${id}`);
  },
  /** Saves a connection for repeat imports; the token is stored encrypted and never returned. */
  async createConnection(
    body: IntegrationConnectionCreate,
  ): Promise<Versioned<IntegrationConnection>> {
    const { data } = await http().POST('/v1/integrations/connections', { body });
    const created = data as IntegrationConnection;
    return versioned(created, `/v1/integrations/connections/${created.id}`);
  },
  async updateConnection(
    id: string,
    body: IntegrationConnectionUpdate,
    etag?: string,
  ): Promise<Versioned<IntegrationConnection>> {
    const ifMatch = await ifMatchOf(etag, () => snipeApi.getConnection(id));
    const { data } = await http().PATCH('/v1/integrations/connections/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
      body,
    });
    return versioned(data as IntegrationConnection, `/v1/integrations/connections/${id}`);
  },
  /** Deletes the connection and its encrypted token (runs that used it keep their reports). */
  async deleteConnection(id: string, etag?: string): Promise<void> {
    const ifMatch = await ifMatchOf(etag, () => snipeApi.getConnection(id));
    await http().DELETE('/v1/integrations/connections/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
    });
  },
  /** Tests a saved connection with its stored token (`200` whether or not it passed). */
  async testConnection(id: string): Promise<SnipeItTestResult> {
    const { data } = await http().POST('/v1/integrations/connections/{id}/test', {
      params: { path: { id } },
    });
    return data as SnipeItTestResult;
  },
  /**
   * Tests an address and token without saving anything (`200` whether or not it passed). The API
   * refuses an `Idempotency-Key` here (a replay would keep the answer to a token), so it goes without.
   */
  async test(body: SnipeItTestRequest): Promise<SnipeItTestResult> {
    const { data } = await http().POST('/v1/integrations/snipeit/test', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as SnipeItTestResult;
  },

  // ---- runs ------------------------------------------------------------------------------------------
  async listRuns(query: SnipeItRunListQuery = {}): Promise<Page<SnipeItRun>> {
    const { data } = await http().GET('/v1/integrations/snipeit/runs', { params: { query } });
    return data as Page<SnipeItRun>;
  },
  async getRun(id: string): Promise<Versioned<SnipeItRun>> {
    const { data } = await http().GET('/v1/integrations/snipeit/runs/{id}', {
      params: { path: { id } },
    });
    return versioned(data as SnipeItRun, `/v1/integrations/snipeit/runs/${id}`);
  },
  /** Starts a run (`202`, state `fetching`): the worker reads the source; nothing is written yet. */
  async createRun(body: SnipeItRunCreate): Promise<SnipeItRun> {
    const { data } = await http().POST('/v1/integrations/snipeit/runs', { body });
    return data as SnipeItRun;
  },
  /** Queues the dry run of the whole migration (`202`), from `fetched` or `dry_run_done`. */
  async dryRun(id: string): Promise<SnipeItRun> {
    const { data } = await http().POST('/v1/integrations/snipeit/runs/{id}/dry-run', {
      params: { path: { id } },
    });
    return data as SnipeItRun;
  },
  /** Queues the import of the dry run the admin reviewed (`202`); the digest names that dry run. */
  async commit(id: string, digest: string, idempotencyKey: string): Promise<SnipeItRun> {
    const { data } = await http().POST('/v1/integrations/snipeit/runs/{id}/commit', {
      params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } },
      body: { dry_run_digest: digest },
    });
    return data as SnipeItRun;
  },
  /** A waiting run is cancelled at once; a running one stops after its current step. */
  async cancel(id: string): Promise<SnipeItRun> {
    const { data } = await http().POST('/v1/integrations/snipeit/runs/{id}/cancel', {
      params: { path: { id } },
    });
    return data as SnipeItRun;
  },
  /** A failed run goes back to the phase it failed in and continues from its checkpoint (`202`). */
  async resume(id: string): Promise<SnipeItRun> {
    const { data } = await http().POST('/v1/integrations/snipeit/runs/{id}/resume', {
      params: { path: { id } },
    });
    return data as SnipeItRun;
  },
};
