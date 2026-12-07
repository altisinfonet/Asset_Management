import type { components, operations } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Page, Versioned } from '@/lib/registry/types';

/**
 * Software licences (M5-LIC, ED-66) over the generated client. A licence is organisation-wide; its
 * key is write-only (`has_key` says whether there is one) and shown only by the audited reveal
 * call, which is never cached. Seat assignments carry an `Idempotency-Key` (the contract requires
 * it), so a retry after a dropped connection cannot take a second seat.
 */
type S = components['schemas'];
export type License = S['License'];
export type LicenseCreate = S['LicenseCreate'];
export type LicenseUpdate = S['LicenseUpdate'];
export type LicenseSeat = S['LicenseSeat'];
export type LicenseSeatAssignRequest = S['LicenseSeatAssignRequest'];
export type ExpiryAlertSettings = S['ExpiryAlertSettings'];
export type SeatState = 'active' | 'released' | 'all';

type Query<K extends keyof operations> = operations[K]['parameters'] extends {
  query?: infer Q;
}
  ? Q
  : never;
export type LicenseQuery = Query<'listLicenses'>;

const http = () => getApi().http;
const etagFor = (path: string) => getApi().etags.etagFor(path);
const versioned = <T>(value: T, path: string): Versioned<T> => ({ value, etag: etagFor(path) });
const ifMatchOf = async (etag: string | undefined, load: () => Promise<Versioned<unknown>>) =>
  etag ?? (await load()).etag ?? '';

export const licensesApi = {
  async list(query: LicenseQuery = {}): Promise<Page<License>> {
    const { data } = await http().GET('/v1/licenses', { params: { query } });
    return data as Page<License>;
  },
  async get(id: string): Promise<Versioned<License>> {
    const { data } = await http().GET('/v1/licenses/{id}', { params: { path: { id } } });
    return versioned(data as License, `/v1/licenses/${id}`);
  },
  async create(body: LicenseCreate): Promise<Versioned<License>> {
    const { data } = await http().POST('/v1/licenses', { body });
    const created = data as License;
    return versioned(created, `/v1/licenses/${created.id}`);
  },
  async update(id: string, body: LicenseUpdate, etag?: string): Promise<Versioned<License>> {
    const ifMatch = await ifMatchOf(etag, () => licensesApi.get(id));
    const { data } = await http().PATCH('/v1/licenses/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
      body,
    });
    return versioned(data as License, `/v1/licenses/${id}`);
  },
  async archive(id: string, etag?: string): Promise<void> {
    const ifMatch = await ifMatchOf(etag, () => licensesApi.get(id));
    await http().DELETE('/v1/licenses/{id}', {
      params: { path: { id }, header: { 'If-Match': ifMatch } },
    });
  },
  /** `POST /v1/licenses/{id}/reveal-key`: audited on the server; the caller must not cache it. */
  async revealKey(id: string): Promise<string | null> {
    const { data } = await http().POST('/v1/licenses/{id}/reveal-key', {
      params: { path: { id } },
    });
    return (data as S['LicenseKeyReveal']).key;
  },
  async seats(
    id: string,
    query: { state?: SeatState; cursor?: string; limit?: number } = {},
  ): Promise<Page<LicenseSeat>> {
    const { data } = await http().GET('/v1/licenses/{id}/seats', {
      params: { path: { id }, query },
    });
    return data as Page<LicenseSeat>;
  },
  async assign(
    id: string,
    body: LicenseSeatAssignRequest,
    idempotencyKey: string,
  ): Promise<LicenseSeat> {
    const { data } = await http().POST('/v1/licenses/{id}/seats', {
      params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } },
      body,
    });
    return data as LicenseSeat;
  },
  async unassign(id: string, seatId: string, note?: string): Promise<LicenseSeat> {
    const { data } = await http().POST('/v1/licenses/{id}/seats/{seat_id}/unassign', {
      params: { path: { id, seat_id: seatId } },
      body: note ? { note } : {},
    });
    return data as LicenseSeat;
  },
  async reassign(
    id: string,
    seatId: string,
    body: LicenseSeatAssignRequest,
    idempotencyKey: string,
  ): Promise<LicenseSeat> {
    const { data } = await http().POST('/v1/licenses/{id}/seats/{seat_id}/reassign', {
      params: {
        path: { id, seat_id: seatId },
        header: { 'Idempotency-Key': idempotencyKey },
      },
      body,
    });
    return data as LicenseSeat;
  },
  async personSeats(personId: string): Promise<Page<LicenseSeat>> {
    const { data } = await http().GET('/v1/people/{id}/license-seats', {
      params: { path: { id: personId }, query: { limit: 100 } },
    });
    return data as Page<LicenseSeat>;
  },
  async assetSeats(assetId: string): Promise<Page<LicenseSeat>> {
    const { data } = await http().GET('/v1/assets/{id}/license-seats', {
      params: { path: { id: assetId }, query: { limit: 100 } },
    });
    return data as Page<LicenseSeat>;
  },
};

export const expiryAlertsApi = {
  async get(): Promise<Versioned<ExpiryAlertSettings>> {
    const { data } = await http().GET('/v1/settings/expiry-alerts');
    return versioned(data as ExpiryAlertSettings, '/v1/settings/expiry-alerts');
  },
  async put(body: ExpiryAlertSettings, etag?: string): Promise<Versioned<ExpiryAlertSettings>> {
    const ifMatch = await ifMatchOf(etag, () => expiryAlertsApi.get());
    const { data } = await http().PUT('/v1/settings/expiry-alerts', {
      params: { header: { 'If-Match': ifMatch } },
      body,
    });
    return versioned(data as ExpiryAlertSettings, '/v1/settings/expiry-alerts');
  },
};
