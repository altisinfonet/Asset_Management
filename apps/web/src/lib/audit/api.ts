import type { components, operations } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Versioned } from '@/lib/registry/types';

/**
 * The audit log (M5-AUD-01/02, ED-73) over the generated client: the entries (newest first, keyset
 * paging bound to the filters), the facets of the filter menus and the organisation's audit
 * retention (`ETag` / `If-Match` like the other settings).
 */
type S = components['schemas'];
export type AuditEntry = S['AuditEntry'];
export type AuditEntryList = S['AuditEntryList'];
export type AuditLogFacets = S['AuditLogFacets'];
export type AuditLogSettings = S['AuditLogSettings'];
export type AuditActorType = AuditEntry['actor_type'];
export type AuditLogQuery = NonNullable<operations['listAuditLog']['parameters']['query']>;

/** Reading the log, its facets and the retention (Administrator, Asset manager, Auditor). */
export const AUDIT_READ_PERMISSION = 'audit:read';
/** Changing the retention: organisation-wide Administrators only. */
export const AUDIT_RETENTION_PERMISSION = 'organisation:manage';

const http = () => getApi().http;
const SETTINGS_PATH = '/v1/settings/audit-log';

export const auditApi = {
  async list(query: AuditLogQuery): Promise<AuditEntryList> {
    const { data } = await http().GET('/v1/audit-log', { params: { query } });
    return data as AuditEntryList;
  },
  async facets(): Promise<AuditLogFacets> {
    const { data } = await http().GET('/v1/audit-log/facets');
    return data as AuditLogFacets;
  },
  async settings(): Promise<Versioned<AuditLogSettings>> {
    const { data } = await http().GET(SETTINGS_PATH);
    return { value: data as AuditLogSettings, etag: getApi().etags.etagFor(SETTINGS_PATH) };
  },
  async putSettings(
    retentionMonths: number | null,
    etag?: string,
  ): Promise<Versioned<AuditLogSettings>> {
    const ifMatch = etag ?? (await auditApi.settings()).etag ?? '';
    const { data } = await http().PUT(SETTINGS_PATH, {
      params: { header: { 'If-Match': ifMatch } },
      body: { retention_months: retentionMonths },
    });
    return { value: data as AuditLogSettings, etag: getApi().etags.etagFor(SETTINGS_PATH) };
  },
};
