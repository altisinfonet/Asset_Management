import { describe, expect, it } from 'vitest';
import { planWarnings } from '../billing/plan.service.js';
import {
  formatBytes,
  GB,
  PLANS,
  resolveEntitlements,
  storageLimitProblem,
  type TenantPlanRow,
} from '../control-plane/index.js';
import { renderNotification } from '../notifications/templates.js';
import { decideAuditRetention, purgeMaximum } from '../retention/index.js';
import { auditRetentionView } from './retention-state.js';
import { decideStorageOver, nextReminderAt, type StorageOverState } from './storage-over.js';

const T = '0193c1a0-0000-7000-8000-000000000001';
const NOW = new Date('2027-03-15T12:00:00Z');
const row = (over: Partial<TenantPlanRow> = {}): TenantPlanRow => ({
  plan_key: 'free',
  payment: 'none',
  asset_limit: null,
  user_limit: null,
  addons: [],
  contract_start: null,
  contract_end: null,
  grace_days: null,
  ...over,
});

/** M6-TOPS-03, M6-BILL-03 (ED-81): the per-plan storage, audit retention and job quotas. */
describe('plan limits (ED-81)', () => {
  it('the plan table holds the quotas: storage, audit retention, imports and exports', () => {
    expect(PLANS.free.quotas).toEqual({
      storageBytes: GB,
      auditRetentionMonths: 1,
      concurrentImports: 1,
      concurrentExports: 3,
      importRows: 5_000,
    });
    expect(PLANS.starter.quotas.storageBytes).toBe(10 * GB);
    expect(PLANS.starter.quotas.auditRetentionMonths).toBe(12);
    expect(PLANS.pro.quotas.storageBytes).toBe(50 * GB);
    expect(PLANS.pro.quotas.auditRetentionMonths).toBe(36);
    expect(PLANS.enterprise.quotas.auditRetentionMonths).toBe(36);
    // every quota grows (or stays) with the plan
    const order = [PLANS.free, PLANS.starter, PLANS.pro, PLANS.enterprise];
    for (let i = 1; i < order.length; i++) {
      const [a, b] = [order[i - 1]!.quotas, order[i]!.quotas];
      expect(b.storageBytes!).toBeGreaterThanOrEqual(a.storageBytes!);
      expect(b.auditRetentionMonths).toBeGreaterThanOrEqual(a.auditRetentionMonths);
      expect(b.concurrentImports).toBeGreaterThanOrEqual(a.concurrentImports);
      expect(b.concurrentExports).toBeGreaterThanOrEqual(a.concurrentExports);
      expect(b.importRows).toBeGreaterThanOrEqual(a.importRows);
    }
  });

  it("an operator's overrides replace storage and retention, and a lapsed contract falls back to Free's", () => {
    const e = resolveEntitlements(
      T,
      row({
        plan_key: 'enterprise',
        payment: 'invoiced',
        storage_limit_bytes: BigInt(500 * GB),
        audit_retention_months: 84,
      }),
      NOW,
      14,
    );
    expect(e.quotas.storageBytes).toBe(500 * GB);
    expect(e.quotas.auditRetentionMonths).toBe(84);
    const lapsed = resolveEntitlements(
      T,
      row({
        plan_key: 'enterprise',
        payment: 'invoiced',
        storage_limit_bytes: 500 * GB,
        contract_end: new Date('2026-01-01T00:00:00Z'),
      }),
      NOW,
      14,
    );
    expect(lapsed.quotas).toEqual(PLANS.free.quotas);
    expect(resolveEntitlements(T, null, NOW, 14).quotas).toEqual(PLANS.free.quotas);
  });

  it('says sizes the way the screens do, and the storage problem names the plan and the fix', () => {
    expect(formatBytes(GB)).toBe('1 GB');
    expect(formatBytes(10 * GB)).toBe('10 GB');
    expect(formatBytes(1.5 * GB)).toBe('1.5 GB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
    expect(formatBytes(2048)).toBe('2 KB');
    const p = storageLimitProblem(GB, GB - 1024, 25 * 1024 * 1024, {
      plan: { key: 'free', name: 'Free' },
    });
    expect(p.code).toBe('storage-limit-reached');
    expect(p.detail).toMatch(/^Your plan includes 1 GB of files\. Delete files or upgrade\./);
    expect(p.extensions).toMatchObject({ limit_type: 'storage', limit: GB, plan: 'free' });
  });

  it('warns at 90 % of the storage and at the limit; a pending audit reduction is a warning too', () => {
    const e = resolveEntitlements(T, null, NOW, 14);
    const usage = (bytes: number) => ({
      active_assets: 0,
      users: 1,
      licenses: 0,
      storage_bytes: bytes,
    });
    expect(planWarnings(e, usage(0.5 * GB), NOW)).toEqual([]);
    expect(planWarnings(e, usage(0.95 * GB), NOW)).toEqual(['storage_near_limit']);
    expect(planWarnings(e, usage(GB), NOW)).toEqual(['storage_at_limit']);
    expect(planWarnings(e, usage(0), NOW, false, true)).toEqual(['audit_retention_reducing']);
  });

  it('over the storage since a day is its own warning; without the day it is still "at the limit"', () => {
    const e = resolveEntitlements(T, null, NOW, 14);
    const usage = (bytes: number) => ({
      active_assets: 0,
      users: 1,
      licenses: 0,
      storage_bytes: bytes,
    });
    const since = new Date('2027-02-01T06:00:00Z');
    expect(planWarnings(e, usage(10 * GB), NOW, false, false, since)).toEqual([
      'storage_over_limit',
    ]);
    expect(planWarnings(e, usage(10 * GB), NOW)).toEqual(['storage_at_limit']);
    // exactly at the limit is not over it
    expect(planWarnings(e, usage(GB), NOW, false, false, since)).toEqual(['storage_at_limit']);
  });

  describe('storage over the plan (ED-81, 2026-12-10)', () => {
    const state = (over: Partial<StorageOverState> = {}): StorageOverState => ({
      limitBytes: GB,
      usedBytes: 10 * GB,
      since: null,
      remindedAt: null,
      now: NOW,
      ...over,
    });

    it('starts when first over, reminds once, then waits a month', () => {
      expect(decideStorageOver(state())).toEqual({ kind: 'started' });
      const since = new Date('2027-03-15T06:00:00Z');
      expect(decideStorageOver(state({ since, remindedAt: since }))).toEqual({ kind: 'waiting' });
      // a day short of a month later: still waiting; a month later: one more reminder
      expect(
        decideStorageOver(
          state({ since, remindedAt: since, now: new Date('2027-04-14T12:00:00Z') }),
        ),
      ).toEqual({ kind: 'waiting' });
      expect(
        decideStorageOver(
          state({ since, remindedAt: since, now: new Date('2027-04-15T06:00:00Z') }),
        ),
      ).toEqual({ kind: 'remind' });
    });

    it('a period with no reminder yet (a failed run) is reminded; nothing happens while under the limit', () => {
      const since = new Date('2027-03-01T06:00:00Z');
      expect(decideStorageOver(state({ since }))).toEqual({ kind: 'remind' });
      expect(decideStorageOver(state({ usedBytes: GB }))).toEqual({ kind: 'none' });
      expect(decideStorageOver(state({ limitBytes: null }))).toEqual({ kind: 'none' });
    });

    it('back under the limit (or no limit any more) ends the period', () => {
      const since = new Date('2027-01-01T06:00:00Z');
      expect(decideStorageOver(state({ since, remindedAt: since, usedBytes: GB / 2 }))).toEqual({
        kind: 'cleared',
      });
      expect(decideStorageOver(state({ since, remindedAt: since, limitBytes: null }))).toEqual({
        kind: 'cleared',
      });
      // and a second period starts afresh
      expect(decideStorageOver(state())).toEqual({ kind: 'started' });
    });

    it('a month later is the same day of the next month, never skipping a short month', () => {
      expect(nextReminderAt(new Date('2027-01-15T06:00:00Z')).toISOString()).toBe(
        '2027-02-15T06:00:00.000Z',
      );
      expect(nextReminderAt(new Date('2027-01-31T06:00:00Z')).toISOString()).toBe(
        '2027-02-28T06:00:00.000Z',
      );
      expect(nextReminderAt(new Date('2027-12-10T06:00:00Z')).toISOString()).toBe(
        '2028-01-10T06:00:00.000Z',
      );
    });

    it('the reminder text says what is used, that nothing is deleted, how to fix it and the export', () => {
      const text = renderNotification('plan.storage_over_limit', 'en', {
        plan: 'Free',
        used: '10 GB',
        limit: '1 GB',
        date: '2027-03-15',
      });
      expect(text.title).toBe('Your organisation is over its file storage');
      expect(text.body).toContain('10 GB of files and the Free plan includes 1 GB');
      expect(text.body).toContain('Mar 15, 2027');
      expect(text.body).toContain('Nothing is deleted');
      expect(text.body).toContain('delete files you no longer need, or upgrade');
      expect(text.body).toContain('older files may be removed after advance warning');
      expect(text.body).toContain('Settings > Data export');
      expect(text.body).not.toMatch(/[{}]|notification\./);
    });
  });

  describe('the audit retention of the plan', () => {
    const base = {
      planMonths: 1,
      serviceMonths: 36,
      storedMonths: null,
      oldestEntryAt: new Date('2025-01-01T00:00:00Z'),
      now: NOW,
      noticeDays: 30,
    };

    it('an organisation from before 0600 on Free with older entries gets a notice first, then the purge', () => {
      const first = decideAuditRetention({ ...base, state: null });
      expect(first).toEqual({ kind: 'notice', months: 1, purgeFrom: '2027-04-14', fromMonths: 36 });
      const waiting = {
        maxMonths: null,
        pendingMonths: 1,
        noticeAt: NOW,
        purgeFrom: '2027-04-14',
      };
      expect(decideAuditRetention({ ...base, state: waiting })).toEqual({ kind: 'none' });
      // the purge keeps 36 months while the notice runs
      expect(purgeMaximum(waiting, 1, 36)).toBe(36);
      expect(
        decideAuditRetention({ ...base, state: waiting, now: new Date('2027-04-14T01:00:00Z') }),
      ).toEqual({ kind: 'apply', months: 1, reason: 'notice_passed' });
      expect(purgeMaximum({ maxMonths: 1 }, 1, 36)).toBe(1);
    });

    it('applies at once when nothing would be deleted: a new organisation, or its own shorter choice', () => {
      expect(
        decideAuditRetention({
          ...base,
          state: null,
          oldestEntryAt: new Date('2027-03-01T00:00:00Z'),
        }),
      ).toEqual({ kind: 'apply', months: 1, reason: 'no_loss' });
      expect(decideAuditRetention({ ...base, state: null, oldestEntryAt: null })).toEqual({
        kind: 'apply',
        months: 1,
        reason: 'no_loss',
      });
      expect(decideAuditRetention({ ...base, state: null, storedMonths: 1 })).toEqual({
        kind: 'apply',
        months: 1,
        reason: 'no_loss',
      });
    });

    it('a bigger plan applies at once, ends a notice, and counts for the purge before the job ran', () => {
      const noticed = { maxMonths: 36, pendingMonths: 1, noticeAt: NOW, purgeFrom: '2027-04-14' };
      expect(decideAuditRetention({ ...base, state: noticed, planMonths: 36 })).toEqual({
        kind: 'apply',
        months: 36,
        reason: 'raised',
      });
      expect(decideAuditRetention({ ...base, state: null, planMonths: 36 })).toEqual({
        kind: 'apply',
        months: 36,
        reason: 'first',
      });
      expect(
        decideAuditRetention({
          ...base,
          state: { maxMonths: 36, pendingMonths: null, noticeAt: null, purgeFrom: null },
          planMonths: 36,
        }),
      ).toEqual({ kind: 'none' });
      // applied 1 (Free), now on Pro: the purge keeps 36 at once
      expect(purgeMaximum({ maxMonths: 1 }, 36, 36)).toBe(36);
      // never above the service
      expect(purgeMaximum({ maxMonths: 1 }, 84, 36)).toBe(36);
    });

    it('a further change during the notice starts a new notice (never an earlier purge)', () => {
      const noticed = { maxMonths: 36, pendingMonths: 12, noticeAt: NOW, purgeFrom: '2027-04-14' };
      expect(
        decideAuditRetention({ ...base, state: noticed, now: new Date('2027-04-01T00:00:00Z') }),
      ).toEqual({ kind: 'notice', months: 1, purgeFrom: '2027-05-01', fromMonths: 36 });
    });

    it('the view shows the plan maximum, what the purge applies and a pending reduction', () => {
      const free = resolveEntitlements(T, null, NOW, 14);
      expect(
        auditRetentionView(
          free,
          { maxMonths: null, pendingMonths: 1, noticeAt: NOW, purgeFrom: '2027-04-14' },
          36,
        ),
      ).toEqual({
        max_months: 1,
        in_force_months: 36,
        pending: { months: 1, purge_from: '2027-04-14' },
      });
      const pro = resolveEntitlements(T, row({ plan_key: 'pro' }), NOW, 14);
      expect(
        auditRetentionView(
          pro,
          { maxMonths: 1, pendingMonths: null, noticeAt: null, purgeFrom: null },
          36,
        ),
      ).toEqual({ max_months: 36, in_force_months: 36, pending: null });
    });
  });
});
