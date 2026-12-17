import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import type { MailTransport } from '../mail/index.js';
import { renderMetrics } from '../observability/index.js';
import type { StorageAdapter } from '../ports/index.js';
import type { TenancyService } from '../tenancy/index.js';
import { DependencyStatusService } from './dependency-status.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://app_user:dev@pgbouncer:6432/app',
  IDENTITY_DATABASE_URL: 'postgres://app_identity:dev@pgbouncer:6432/app',
});

/** A fake transaction whose `$queryRaw` answers by the text of the query. */
function tenancyWith(fail = false): TenancyService {
  const trx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      if (fail) throw new Error('connect ECONNREFUSED 10.0.0.5:6432');
      const sql = strings.join('?');
      if (sql.includes('pg_stat_activity'))
        return [{ used: 12, max: 300, size: 123_456_789n, archived: 1_765_000_000.4, failed: 2n }];
      if (sql.includes('group by name')) {
        return [
          { name: 'mail.send', ready: 3, oldest: 42.4, failed: 1 },
          { name: 'not-a-queue-of-ours', ready: 9, oldest: 9, failed: 9 },
        ];
      }
      return [{ age: 17.2 }];
    },
  };
  return {
    withPreTenantTx: (fn: (t: typeof trx) => Promise<unknown>) => fn(trx),
  } as unknown as TenancyService;
}

const storage = (ok: boolean) =>
  ({
    ensureReady: async () => {
      if (!ok) throw new Error('bucket assettracker-files: AccessDenied');
    },
  }) as unknown as StorageAdapter;
const mail = { deliver: async () => ({ messageId: 'x' }), close: () => undefined };

describe('DependencyStatusService (internal /status, AUDIT B.117)', () => {
  it('reports every dependency, the queues and the database, and exports the gauges', async () => {
    const service = new DependencyStatusService(
      tenancyWith(),
      new IdentityDb(null),
      storage(true),
      { ...mail, verify: async () => undefined } as MailTransport,
      config,
    );
    const s = await service.status();
    expect(s.ok).toBe(true);
    expect(s.checks.database).toMatchObject({ status: 'ok', through: 'pgbouncer' });
    expect(s.checks.identity_db.status).toBe('off');
    expect(s.checks.storage.status).toBe('ok');
    expect(s.checks.mail.status).toBe('ok');
    expect(s.queues).toEqual([
      { queue: 'mail.send', ready: 3, oldest_ready_seconds: 42, failed_last_hour: 1 },
    ]);
    expect(s.worker_last_job_seconds).toBe(17);
    expect(s.database).toEqual({
      connections_used: 12,
      connections_max: 300,
      size_bytes: 123_456_789,
      wal_last_archived_at: 1_765_000_000,
      wal_archive_failures: 2,
    });
    const { body } = await renderMetrics();
    expect(body).toMatch(/dependency_up\{[^}]*dependency="storage"[^}]*\} 1/);
    expect(body).toMatch(/jobs_oldest_ready_age_seconds\{[^}]*queue="mail\.send"[^}]*\} 42/);
    expect(body).toMatch(/db_server_connections\{[^}]*state="max"[^}]*\} 300/);
    expect(body).toMatch(/db_wal_last_archived_timestamp_seconds{[^}]*} 1765000000/);
    expect(body).not.toContain('not-a-queue-of-ours');
  });

  it('a failing storage or mail is reported but does not make the api not ok; a failing database does', async () => {
    const degraded = await new DependencyStatusService(
      tenancyWith(),
      new IdentityDb(null),
      storage(false),
      mail as MailTransport,
      config,
    ).check();
    expect(degraded.ok).toBe(true);
    expect(degraded.checks.storage).toMatchObject({ status: 'error' });
    expect(degraded.checks.mail.status).toBe('off');

    const down = await new DependencyStatusService(
      tenancyWith(true),
      new IdentityDb(null),
      storage(true),
      mail as MailTransport,
      config,
    ).check();
    expect(down.ok).toBe(false);
    expect(down.checks.database.status).toBe('error');
    expect(down.checks.jobs.status).toBe('error');
    expect(down.database).toBeNull();
  });
});
