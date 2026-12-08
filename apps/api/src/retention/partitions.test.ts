import { describe, expect, it } from 'vitest';
import type { Queryable } from '../db/maintenance.js';
import { dropExpiredPartitions, retentionCutoff } from './partitions.js';

describe('retentionCutoff (ED-62)', () => {
  it('is the first day of the month N whole months before the current one (UTC)', () => {
    expect(retentionCutoff(new Date('2026-12-04T10:00:00Z'), 36)).toBe('2023-12-01');
    expect(retentionCutoff(new Date('2026-12-31T23:59:59Z'), 84)).toBe('2019-12-01');
    expect(retentionCutoff(new Date('2027-01-01T00:00:00Z'), 12)).toBe('2026-01-01');
  });
});

/** A client that lists `expired` partitions and fails the first locking attempts with the given SQLSTATEs. */
function scripted(expired: string[], lockFailures: string[] = []) {
  const statements: Array<{ text: string; values?: unknown[] }> = [];
  const client: Queryable = {
    async query(text, values) {
      statements.push({ text: text.trim(), ...(values ? { values } : {}) });
      if (text.includes('from pg_class c') && text.includes('pg_inherits')) {
        return { rows: expired.map((name) => ({ name })) };
      }
      if (text.includes('from pg_constraint')) return { rows: [{ rel: 'app.asset' }] };
      if (text.startsWith('lock table') && text.includes('access exclusive')) {
        const code = lockFailures.shift();
        if (code) throw Object.assign(new Error('could not obtain lock'), { code });
      }
      return { rows: [] };
    },
  };
  return { client, statements };
}

describe('dropExpiredPartitions (ED-62)', () => {
  const retention = { auditLogMonths: 36, assetHistoryMonths: 84, webhookDeliveryMonths: 3 };
  const now = new Date('2026-12-04T10:00:00Z');

  it('drops nothing and writes no audit row when every month is within retention', async () => {
    const { client, statements } = scripted([]);
    const result = await dropExpiredPartitions(client, retention, { subject: 't' }, now);
    expect(result).toEqual({
      dropped: [],
      keepsFrom: {
        audit_log: '2023-12-01',
        asset_history: '2019-12-01',
        webhook_delivery: '2026-09-01',
      },
    });
    expect(statements.some((s) => s.text.startsWith('drop table'))).toBe(false);
    expect(statements.some((s) => s.text.includes('operator_audit'))).toBe(false);
    expect(statements.at(-1)!.text).toBe('commit');
  });

  it('locks up front with NOWAIT, drops, audits and commits in one transaction; retries a busy lock', async () => {
    const pauses: number[] = [];
    const { client, statements } = scripted(['audit_log_2023_10', 'audit_log_2023_11'], ['55P03']);
    const result = await dropExpiredPartitions(
      client,
      retention,
      { subject: 'scheduler' },
      now,
      async (ms) => {
        pauses.push(ms);
      },
    );
    expect(result.dropped).toEqual(['audit_log_2023_10', 'audit_log_2023_11']);
    expect(pauses).toHaveLength(1);
    expect(statements.filter((s) => s.text === 'begin')).toHaveLength(2);
    expect(statements.filter((s) => s.text === 'rollback')).toHaveLength(1);
    expect(statements.filter((s) => s.text.startsWith('drop table')).map((s) => s.text)).toEqual([
      'drop table app."audit_log_2023_10"',
      'drop table app."audit_log_2023_11"',
    ]);
    for (const lock of statements.filter((s) => s.text.startsWith('lock table'))) {
      expect(lock.text).toMatch(/nowait$/);
    }
    const audit = statements.find((s) => s.text.includes('identity.operator_audit'))!;
    expect(audit.values?.[1]).toBe('operator.retention.partitions_dropped');
    expect(audit.values?.[4]).toBe('scheduler');
    expect(statements.at(-1)!.text).toBe('commit');
  });

  it('does not retry other errors', async () => {
    const { client } = scripted(['audit_log_2023_10'], ['42501']);
    await expect(
      dropExpiredPartitions(client, retention, { subject: 't' }, now, async () => undefined),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
