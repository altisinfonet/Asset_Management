import { describe, expect, it } from 'vitest';
import type { Queryable } from '../db/maintenance.js';
import {
  effectiveRetentionMonths,
  purgeExpiredAuditEntries,
  storedRetentionMonths,
} from './audit-retention.js';

/** A fake connection: two organisations, A keeps 1 month (3 old entries), B the default. */
function fakeClient(settings: Record<string, unknown>, deleted: Record<string, number>) {
  const log: Array<{ sql: string; params: unknown[] }> = [];
  let tenant = '';
  const client: Queryable = {
    query: async (sql: string, params: unknown[] = []) => {
      log.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (sql.includes('from identity.tenant_directory')) {
        return { rows: Object.keys(settings).map((id) => ({ id })) };
      }
      if (sql.includes('set_config')) tenant = String(params[0]);
      if (sql.includes('select settings from app.tenant')) {
        return { rows: [{ settings: settings[tenant] }] };
      }
      if (sql.includes('delete from app.audit_log')) return { rows: [{ n: deleted[tenant] ?? 0 }] };
      return { rows: [] };
    },
  } as unknown as Queryable;
  return { client, log };
}

describe('audit retention of each organisation (M5-AUD-02, ED-73)', () => {
  it('reads the stored months defensively and never goes above the service maximum', () => {
    expect(storedRetentionMonths({ audit_log: { retention_months: 12 } })).toBe(12);
    for (const bad of [null, {}, { audit_log: null }, { audit_log: { retention_months: 0 } }]) {
      expect(storedRetentionMonths(bad)).toBeNull();
    }
    expect(storedRetentionMonths({ audit_log: { retention_months: '12' } })).toBeNull();
    expect(storedRetentionMonths({ audit_log: { retention_months: 1.5 } })).toBeNull();
    expect(effectiveRetentionMonths(null, 36)).toBe(36);
    expect(effectiveRetentionMonths(12, 36)).toBe(12);
    expect(effectiveRetentionMonths(60, 36)).toBe(36);
  });

  it("deletes under each organisation's own context, records the purge there and in the control plane", async () => {
    const { client, log } = fakeClient(
      {
        'aaaaaaaa-0000-7000-8000-000000000001': { audit_log: { retention_months: 1 } },
        'bbbbbbbb-0000-7000-8000-000000000002': {},
      },
      { 'aaaaaaaa-0000-7000-8000-000000000001': 3 },
    );
    const now = new Date('2026-12-08T10:00:00Z');
    const result = await purgeExpiredAuditEntries(client, 36, { subject: 'test' }, now);
    expect(result).toEqual([
      {
        tenantId: 'aaaaaaaa-0000-7000-8000-000000000001',
        months: 1,
        keepsFrom: '2026-11-01',
        deleted: 3,
      },
    ]);
    const sql = log.map((l) => l.sql);
    // one transaction per organisation, the tenant context set first, transaction-local
    expect(sql.filter((s) => s === 'begin')).toHaveLength(2);
    expect(sql.filter((s) => s === 'commit')).toHaveLength(2);
    expect(log.find((l) => l.sql.includes('set_config'))!.sql).toContain(', true)');
    const del = log.find((l) => l.sql.includes('delete from app.audit_log'))!;
    expect(del.params).toEqual(['2026-11-01']);
    const entry = log.find((l) => l.sql.includes('insert into app.audit_log'))!;
    expect(entry.sql).toContain("'audit_log.purged'");
    expect(JSON.parse(String(entry.params[1]))).toEqual({
      meta: { deleted: 3, before: '2026-11-01', retention_months: 1, set_by: 'organisation' },
    });
    const control = log.find((l) => l.sql.includes('identity.operator_audit'))!;
    expect(control.params).toContain('operator.retention.audit_purged');
    // B keeps the maximum: the partition drop handles it, nothing is deleted under its context
    expect(log.filter((l) => l.sql.includes('delete from app.audit_log'))).toHaveLength(1);
  });

  it('writes nothing when there is nothing to remove, and rolls back on an error', async () => {
    const quiet = fakeClient(
      { 'aaaaaaaa-0000-7000-8000-000000000001': { audit_log: { retention_months: 6 } } },
      {},
    );
    expect(await purgeExpiredAuditEntries(quiet.client, 36, { subject: 't' })).toEqual([]);
    expect(quiet.log.some((l) => l.sql.includes('insert into'))).toBe(false);

    const sqls: string[] = [];
    const failing = {
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes('tenant_directory')) return { rows: [{ id: 'x' }] };
        if (sql.includes('select settings')) throw new Error('boom');
        return { rows: [] };
      },
    } as unknown as Queryable;
    await expect(purgeExpiredAuditEntries(failing, 36, { subject: 't' })).rejects.toThrow('boom');
    expect(sqls.at(-1)).toBe('rollback');
  });
});
