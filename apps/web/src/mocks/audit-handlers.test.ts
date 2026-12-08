import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { auditApi } from '@/lib/audit/api';
import { exportsApi, type ExportJob } from '@/lib/exports/api';
import { seedSession } from '@/test/render';
import { MOCK_GONE_ENTITY_ID, MOCK_AUDIT_MAX_MONTHS } from './audit-handlers';
import { MOCK_ACCOUNTS } from './fixtures';
import { setMockExportDelay } from './w2-misc-handlers';

/**
 * The audit log mock endpoints follow docs/engineering/openapi.yaml (tag Audit, M5-AUD-01/02, ED-73):
 * the entries newest first with their filters and a cursor bound to them, the facets, the retention
 * with `If-Match`, and the `audit_log` export.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}

describe('audit log mock', () => {
  beforeEach(() => {
    seedSession(MOCK_ACCOUNTS.owner);
    setMockExportDelay(0);
  });

  it('pages the entries newest first and binds the cursor to the filters', async () => {
    const first = await auditApi.list({ limit: 30 });
    expect(first.data).toHaveLength(30);
    expect(first.page.has_more).toBe(true);
    const times = first.data.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);
    const second = await auditApi.list({ limit: 30, cursor: first.page.next_cursor! });
    expect(second.page.has_more).toBe(false);
    expect(second.data[0]!.at < first.data[29]!.at).toBe(true);
    const error = await fails(
      auditApi.list({ limit: 30, cursor: first.page.next_cursor!, entity_type: 'asset' }),
    );
    expect(error.status).toBe(400);
  });

  it('filters by record, actor kind, action and time, and names records as they are now', async () => {
    const gone = await auditApi.list({ entity_id: MOCK_GONE_ENTITY_ID });
    expect(gone.data).toHaveLength(1);
    expect(gone.data[0]!.entity_name).toBeNull();
    const system = await auditApi.list({ actor_type: 'system' });
    expect(system.data.map((e) => e.action)).toEqual(['audit_log.purged']);
    expect(system.data[0]!.actor_name).toBeNull();
    const assets = await auditApi.list({ entity_type: 'asset', limit: 200 });
    expect(assets.data.every((e) => e.entity_type === 'asset')).toBe(true);
    expect(assets.data.some((e) => e.entity_name !== null)).toBe(true);
    const future = await auditApi.list({ from: new Date(Date.now() + 86_400_000).toISOString() });
    expect(future.data).toEqual([]);
    const facets = await auditApi.facets();
    expect(facets.entity_types).toContain('license');
    expect(facets.actions).toContain('audit_log.purged');
  });

  it('is for audit:read only', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    expect((await fails(auditApi.list({}))).status).toBe(403);
    expect((await fails(auditApi.settings())).status).toBe(403);
  });

  it('changes the retention with If-Match for an administrator, and records it', async () => {
    const read = await auditApi.settings();
    expect(read.value.retention_months).toBeNull();
    expect(read.value.effective_months).toBe(MOCK_AUDIT_MAX_MONTHS);
    const saved = await auditApi.putSettings(12, read.etag);
    expect(saved.value).toMatchObject({ retention_months: 12, effective_months: 12 });
    expect((await fails(auditApi.putSettings(6, read.etag))).status).toBe(412);
    expect((await fails(auditApi.putSettings(99, saved.etag))).status).toBe(422);
    const latest = await auditApi.list({ limit: 1 });
    expect(latest.data[0]!.action).toBe('tenant_settings.audit_log_updated');

    seedSession(MOCK_ACCOUNTS.auditor);
    expect((await auditApi.settings()).value.retention_months).toBe(12);
    expect((await fails(auditApi.putSettings(null))).status).toBe(403);
  });

  it('exports the filtered log without a secret and refuses an unknown filter', async () => {
    seedSession(MOCK_ACCOUNTS.auditor);
    const job: ExportJob = await exportsApi.create({
      resource: 'audit_log',
      format: 'csv',
      filters: { entity_type: 'license' },
    });
    const done = await exportsApi.get(job.id);
    expect(done.status).toBe('succeeded');
    const csv = await (await fetch(`${window.location.origin}${done.download_url}`)).text();
    expect(csv).toContain('license.updated');
    expect(csv).not.toContain('MOCK-SECRET-KEY');
    const error = await fails(
      exportsApi.create({ resource: 'audit_log', filters: { entity: 'asset' } }),
    );
    expect(error.status).toBe(422);
    expect((error.body as { errors: Array<{ code: string }> }).errors[0]!.code).toBe(
      'unknown-filter',
    );
  });
});
