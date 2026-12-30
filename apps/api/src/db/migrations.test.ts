import { describe, expect, it } from 'vitest';
import { DEFAULT_MIGRATIONS_DIR, loadMigrations } from './migrator.js';

/** Static guards over the shipped SQL (the database-level guard is app.schema_lint()). */
describe('shipped migrations', async () => {
  const migrations = await loadMigrations(DEFAULT_MIGRATIONS_DIR);
  const sql = migrations.map((m) => m.sql).join('\n');

  it('have unique, strictly increasing numbers (lanes reserve ranges: 0010-0019 auth, 0020-0029 platform)', () => {
    const numbers = migrations.map((m) => Number(m.id.slice(0, 4)));
    expect(numbers[0]).toBe(1);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });

  it('ships the M1 tables, M2 wave 1 (locations, people, custody) and the wave-2 repairs / notifications / views / exports tables', () => {
    const tables = [
      ...[...sql.matchAll(/create (?:unlogged )?table (app|identity)\.([a-z_]+)/gi)].map(
        (m) => `${m[1]}.${m[2]}`,
      ),
      // tables made through the helper (it applies the tenant conventions itself)
      ...[...sql.matchAll(/create_tenant_table\(\s*'([a-z_]+)'/gi)].map((m) => `app.${m[1]}`),
    ];
    // M2 wave 1 (migrations 0040-0049)
    for (const wave1 of ['location', 'person', 'assignment', 'transfer', 'asset_history']) {
      expect(tables).toContain(`app.${wave1}`);
    }
    // [M2-W2 ACC] accessories and consumables (0080-0089)
    for (const stock of ['accessory', 'consumable', 'stock_movement']) {
      expect(tables).toContain(`app.${stock}`);
    }
    // [M2-W2 LABELS] labels (0070-0079)
    for (const labels of ['label_template', 'label_batch']) {
      expect(tables).toContain(`app.${labels}`);
    }
    // M2 wave 2, repairs / notifications / saved views / export (migrations 0090-0099)
    for (const wave2 of [
      'maintenance_record',
      'notification',
      'notification_preference',
      'notification_rule',
      'notification_delivery',
      'saved_view',
      'export_job',
    ]) {
      expect(tables).toContain(`app.${wave2}`);
    }
    // M2 wave 3, imports (migration 0110)
    for (const imports of ['import_job', 'import_row', 'import_template']) {
      expect(tables).toContain(`app.${imports}`);
    }
    for (const m1 of [
      'tenant',
      'company',
      'role',
      'user_account',
      'invitation',
      'role_assignment',
      'api_key',
      'category',
      'manufacturer',
      'vendor',
      'asset_model',
      'status_label',
      'custom_field_def',
      'asset_tag_counter',
      'asset',
      'attachment',
      'idempotency_key',
      'outbox_event',
      'audit_log',
    ]) {
      expect(tables).toContain(`app.${m1}`);
    }
    // 13 through M2, plus mobile_auth_code and mobile_token (0210, M3-AUTH-01), plus the operator
    // console's operator_account, operator_session, operator_audit and tenant_overview (0232, M4-TOPS-01), plus the
    // rate limit's api_request_window and tenant_api_limit (0440, M5-API-02), plus tenant_plan and free_org_approval
    // (0510, M6-BILL-02) and signup_request and signup_funnel (0520, M6-TOPS-01), billing_subscription and
    // billing_event (0560, M6-BILL-01), account_deletion (0580, M6-MOBL-02), support_grant_lookup and
    // support_session_lookup (0620, M6-TOPS-04), support_request_lookup (0700, M6-TOPS-06), and the payments engine's
    // payment_provider, payment_route, plan_subscription, payment_mandate, billing_payment, payment_event,
    // billing_profile, invoice_series and billing_invoice (0780, ED-85), billing_refund (0795, ED-85 phase 2), plan_price and
    // billing_currency_rule (0798, ED-88), platform_language (0830, ED-87), tenant_lifecycle and tenant_tombstone
    // (0890, ED-94), tenant_usage_hourly, tenant_usage_daily and tenant_usage_summary (0940, ED-96), service_setting and service_image (1000, ED-101),
    // receipt_token (1080, ED-109), price_notice (1121, AUDIT B.159)
    expect(tables.filter((t) => t.startsWith('identity.'))).toHaveLength(53);
    for (const operator of [
      'operator_account',
      'operator_session',
      'operator_audit',
      'tenant_overview',
    ]) {
      expect(tables).toContain(`identity.${operator}`);
    }
  });

  it('every app table is passed through app.apply_tenant_conventions in the same migration', () => {
    for (const m of migrations) {
      const created = [...m.sql.matchAll(/create table app\.([a-z_]+)/gi)].map((x) => x[1]!);
      for (const table of created) {
        expect(m.sql, `${m.id}: app.${table}`).toMatch(
          new RegExp(`apply_tenant_conventions\\('app\\.${table}'`),
        );
      }
    }
  });

  it('never grants through default privileges (partitions must never inherit access)', () => {
    expect(sql).not.toMatch(/alter\s+default\s+privileges/i);
  });

  it('never uses a database-side uuidv7() default (PostgreSQL 18 only, ED-08)', () => {
    expect(sql).not.toMatch(/default\s+(public\.|pg_catalog\.)?uuidv7\s*\(/i);
  });

  it('never declares SECURITY DEFINER', () => {
    // Comments and string literals (the lint rule's own message) are not declarations.
    const code = sql.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''");
    expect(code).not.toMatch(/security\s+definer/i);
  });

  it('never grants anything on a partition by name', () => {
    expect(sql).not.toMatch(
      /grant\s+[^;]*\bon\s+(table\s+)?app\.audit_log_(\d{4}_\d{2}|default)\b/i,
    );
  });
});
