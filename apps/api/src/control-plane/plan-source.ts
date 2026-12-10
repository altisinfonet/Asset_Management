import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { TenancyService } from '../tenancy/index.js';
import {
  type Entitlements,
  type EntitlementSource,
  type PlanReader,
  resolveEntitlements,
  type TenantPlanRow,
} from './entitlements.js';

/** Reads one organisation's plan row: the columns the runtime role may read, nothing else. */
export async function readPlanRow(db: PlanReader, tenantId: string): Promise<TenantPlanRow | null> {
  const rows = await db.$queryRaw<TenantPlanRow[]>`
    select plan_key, payment, asset_limit, user_limit, addons, contract_start, contract_end, grace_days,
           storage_limit_bytes, audit_retention_months
      from identity.tenant_plan where tenant_id = ${tenantId}::uuid`;
  return rows[0] ?? null;
}

/**
 * The entitlement source of the Cloud (M6-BILL-02, ED-77): `identity.tenant_plan` (migration 0510) through the
 * definitions of src/control-plane/plans.ts and {@link resolveEntitlements}. The row is read on the runtime role
 * (`app_user` holds SELECT of the plan columns only), inside the caller's transaction when one is given (a tenant
 * transaction never waits for a second connection of its own pool), and kept per instance for
 * `ENTITLEMENTS_CACHE_SECONDS` (30 s): a change made on another instance shows within that time; one made on this
 * instance (the operator's Plan action, a checkout) is seen at once ({@link invalidate}). Only the row is cached; the
 * contract dates are evaluated against the clock on every call. An organisation without a row is on Free (no exemption,
 * founder decision 2026-12-09); the Self-hosted licence file (M4-LIC) will supply a source of its own behind this interface.
 */
@Injectable()
export class DbEntitlementSource implements EntitlementSource {
  private readonly cache = new Map<string, { row: TenantPlanRow | null; until: number }>();
  private readonly ttlMs: number;
  private readonly graceDays: number;

  constructor(
    private readonly tenancy: TenancyService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.ttlMs = config.ENTITLEMENTS_CACHE_SECONDS * 1000;
    this.graceDays = config.PLAN_GRACE_DAYS;
  }

  async entitlementsFor(tenantId: string, trx?: PlanReader): Promise<Entitlements> {
    const now = Date.now();
    const cached = this.cache.get(tenantId);
    let row: TenantPlanRow | null;
    if (cached && cached.until > now) {
      row = cached.row;
    } else {
      row = trx
        ? await readPlanRow(trx, tenantId)
        : await this.tenancy.withPreTenantTx((t) => readPlanRow(t, tenantId));
      if (this.ttlMs > 0) {
        if (this.cache.size > 10_000) this.cache.clear();
        this.cache.set(tenantId, { row, until: now + this.ttlMs });
      }
    }
    return resolveEntitlements(tenantId, row, new Date(now), this.graceDays);
  }

  invalidate(tenantId: string): void {
    this.cache.delete(tenantId);
  }
}
