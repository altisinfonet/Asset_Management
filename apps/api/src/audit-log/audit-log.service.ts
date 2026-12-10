import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { diffRecords, redactSensitive } from '../audit/index.js';
import type { AuthContext } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  AUDIT_RETENTION_CHOICES,
  ENTITLEMENT_SOURCE,
  type EntitlementSource,
  type Entitlements,
  firstPlanKeepingAudit,
  PLAN_KEYS,
} from '../control-plane/index.js';
import {
  type AuditRetentionView,
  auditRetentionView,
  readRetentionState,
} from '../plan-limits/index.js';
import {
  DEFAULT_LIMIT,
  type IfMatch,
  MAX_LIMIT,
  type Page,
  assertIfMatch,
  etagFor,
  nextTsIdCursor,
  problem,
  readTsIdCursor,
} from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import {
  effectiveRetentionMonths,
  retentionCutoff,
  storedRetentionMonths,
} from '../retention/index.js';
import { Prisma, TenancyService, type Tx } from '../tenancy/index.js';
import { entityNames } from './entity-names.js';
import type { AuditLogSettingsUpdate } from './settings.js';

const instant = z.iso.datetime({ offset: true });

/** The filters of `GET /v1/audit-log` (and of an `audit_log` export, M5-AUD-01). */
export const auditLogFilterSchema = z.object({
  entity_type: z.string().min(1).max(60).optional(),
  entity_id: z.uuid().optional(),
  actor_user_id: z.uuid().optional(),
  actor_type: z.enum(['user', 'api_key', 'integration', 'system', 'support']).optional(),
  action: z.string().min(1).max(100).optional(),
  request_id: z.string().min(1).max(200).optional(),
  from: instant.optional(),
  to: instant.optional(),
});
export type AuditLogFilters = z.output<typeof auditLogFilterSchema>;

export const auditLogListSchema = auditLogFilterSchema.extend({
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  cursor: z.string().min(1).max(1024).optional(),
});
export type AuditLogListQuery = z.output<typeof auditLogListSchema>;

/** The filter names an `audit_log` export accepts (an unknown one is `422 unknown-filter`, AT-006). */
export const AUDIT_LOG_FILTERS: ReadonlySet<string> = new Set(
  Object.keys(auditLogFilterSchema.shape),
);

/** Schema `AuditEntry`. */
export interface AuditEntryDto {
  id: string;
  at: string;
  actor_type: string;
  actor_user_id: string | null;
  actor_ref: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  diff: Record<string, unknown> | null;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  actor_name: string | null;
  entity_name: string | null;
}

interface AuditRow {
  id: string;
  k0: string;
  at: Date;
  actor_type: string;
  actor_user_id: string | null;
  actor_ref: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  diff: Record<string, unknown> | null;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  actor_name: string | null;
}

/** Schema `AuditLogSettings`. */
export interface AuditLogSettingsDto {
  retention_months: number | null;
  effective_months: number;
  /** The longest the organisation may choose: its plan's maximum (ED-81), never above the service's. */
  max_months: number;
  /** The longest the service keeps any audit log (`AUDIT_LOG_RETENTION_MONTHS`). */
  service_max_months: number;
  plan: { key: string; name: string };
  /** The plan maximum the purge applies today (above `max_months` while a smaller plan's notice runs). */
  in_force_months: number;
  pending: { months: number; purge_from: string } | null;
  options: Array<{ months: number; available: boolean; available_on: string | null }>;
  keeps_from: string;
}

/**
 * The audit log screen (M5-AUD-01) and the organisation's audit retention (M5-AUD-02), ED-73.
 *
 *  - `list`: newest first, keyset on `(at, id)` (the `audit_log_tenant_time_idx` order; the entity, actor and action
 *    filters have their own indexes), the cursor bound to the filters. Tenant isolation is row-level security only:
 *    `audit:read` is organisation-wide (ED-26), so there is no location scope to apply. The diff was redacted when it
 *    was written; it is redacted AGAIN here (defence in depth: a key named sensitive after the entry was written is
 *    hidden too). The actor's and the record's names are looked up for the page (as they are now).
 *  - `facets`: the distinct entity types and actions of the organisation's log, each a loose index scan (a
 *    recursive CTE that jumps from one value to the next) over `audit_log_entity_idx` / `audit_log_action_idx`, so it
 *    costs one index probe per value and partition, never a scan of the log.
 *  - the retention setting lives in `app.tenant.settings.audit_log` and is versioned with the tenant row like the
 *    other settings (`ETag` / `If-Match`, audit, outbox). The removal itself is the retention job's
 *    (`retention/audit-retention.ts`), as `app_retention`; the runtime role still cannot delete an entry.
 */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
  ) {}

  list(auth: AuthContext, query: AuditLogListQuery): Promise<Page<AuditEntryDto>> {
    return this.tx(auth, (trx) => this.page(trx, query));
  }

  /** One page in the caller's transaction (the export job pages through the same reader). */
  async page(trx: Tx, query: AuditLogListQuery): Promise<Page<AuditEntryDto>> {
    const { limit, cursor, ...filters } = query;
    const { binding, after } = readTsIdCursor(cursor, filters);
    const where: Prisma.Sql[] = [Prisma.sql`true`];
    if (filters.entity_type) where.push(Prisma.sql`a.entity_type = ${filters.entity_type}`);
    if (filters.entity_id) where.push(Prisma.sql`a.entity_id = ${filters.entity_id}::uuid`);
    if (filters.actor_user_id) {
      where.push(Prisma.sql`a.actor_user_id = ${filters.actor_user_id}::uuid`);
    }
    if (filters.actor_type) where.push(Prisma.sql`a.actor_type = ${filters.actor_type}`);
    if (filters.action) where.push(Prisma.sql`a.action = ${filters.action}`);
    if (filters.request_id) where.push(Prisma.sql`a.request_id = ${filters.request_id}`);
    if (filters.from) where.push(Prisma.sql`a.at >= ${filters.from}::timestamptz`);
    if (filters.to) where.push(Prisma.sql`a.at < ${filters.to}::timestamptz`);
    if (after) {
      where.push(Prisma.sql`(a.at, a.id) < (${after.ts}::timestamptz, ${after.id}::uuid)`);
    }
    const rows = await trx.$queryRaw<AuditRow[]>`
      select a.id::text as id,
             to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"') as k0,
             a.at, a.actor_type, a.actor_user_id::text as actor_user_id, a.actor_ref::text as actor_ref,
             a.action, a.entity_type, a.entity_id::text as entity_id, a.diff, host(a.ip) as ip,
             a.user_agent, a.request_id,
             -- a person by name; an API key by the key's name (M5-API-01, ED-75); a support session by the
             -- operator's name, marked support (ED-82)
             coalesce(nullif(u.display_name, ''), u.email, k.name,
                      ss.operator_name || ' (support)') as actor_name
        from app.audit_log a
        left join app.user_account u on u.id = a.actor_user_id
        left join app.api_key k on a.actor_type = 'api_key' and k.id = a.actor_ref
        left join app.support_session ss on a.actor_type = 'support' and ss.id = a.actor_ref
       where ${Prisma.join(where, ' and ')}
       order by a.at desc, a.id desc
       limit ${limit + 1}`;
    const page = rows.slice(0, limit);
    const names = await entityNames(trx, page);
    const last = page[page.length - 1];
    const hasMore = rows.length > limit && last !== undefined;
    return {
      data: page.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        actor_type: r.actor_type,
        actor_user_id: r.actor_user_id,
        actor_ref: r.actor_ref,
        action: r.action,
        entity_type: r.entity_type,
        entity_id: r.entity_id,
        diff: r.diff ? redactSensitive(r.diff) : null,
        ip: r.ip,
        user_agent: r.user_agent,
        request_id: r.request_id,
        actor_name: r.actor_name,
        entity_name: r.entity_id ? (names.get(`${r.entity_type}:${r.entity_id}`) ?? null) : null,
      })),
      page: {
        next_cursor: hasMore ? nextTsIdCursor(binding, { k0: last.k0, k1: last.id }) : null,
        has_more: hasMore,
      },
    };
  }

  facets(auth: AuthContext): Promise<{ entity_types: string[]; actions: string[] }> {
    return this.tx(auth, async (trx) => {
      const types = await trx.$queryRaw<Array<{ v: string }>>`
        with recursive t(v) as (
          (select entity_type from app.audit_log order by tenant_id, entity_type limit 1)
          union all
          select (select a.entity_type from app.audit_log a
                   where a.entity_type > t.v order by a.tenant_id, a.entity_type limit 1)
            from t where t.v is not null
        )
        select v from t where v is not null`;
      const actions = await trx.$queryRaw<Array<{ v: string }>>`
        with recursive t(v) as (
          (select action from app.audit_log order by tenant_id, action limit 1)
          union all
          select (select a.action from app.audit_log a
                   where a.action > t.v order by a.tenant_id, a.action limit 1)
            from t where t.v is not null
        )
        select v from t where v is not null`;
      const sorted = (rows: Array<{ v: string }>) =>
        rows.map((r) => r.v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { entity_types: sorted(types), actions: sorted(actions) };
    });
  }

  async getSettings(auth: AuthContext): Promise<{ data: AuditLogSettingsDto; version: number }> {
    return this.tx(auth, async (trx) => {
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { settings: true, version: true },
      });
      const { e, view } = await this.planRetention(trx, auth.tenantId);
      return {
        data: this.settingsDto(storedRetentionMonths(tenant.settings), e, view),
        version: tenant.version,
      };
    });
  }

  async putSettings(
    auth: AuthContext,
    ifMatch: IfMatch,
    input: AuditLogSettingsUpdate,
  ): Promise<{ data: AuditLogSettingsDto; version: number }> {
    const serviceMax = this.config.AUDIT_LOG_RETENTION_MONTHS;
    if (input.retention_months !== null && input.retention_months > serviceMax) {
      throw problem.validation([
        {
          pointer: '/retention_months',
          message: `at most ${serviceMax} months (the longest this service keeps the audit log); null keeps it that long`,
          code: 'too_big',
        },
      ]);
    }
    return this.tx(auth, async (trx) => {
      const { e, view } = await this.planRetention(trx, auth.tenantId);
      const max = view.max_months;
      // ED-81: the plan sets the longest; the organisation may choose less, never more
      if (input.retention_months !== null && input.retention_months > max) {
        const next = availableOn(input.retention_months, e);
        throw problem.validation([
          {
            pointer: '/retention_months',
            message: `The ${e.plan.name} plan keeps the audit log for at most ${monthsText(max)}${next ? `; ${monthsText(input.retention_months)} is available on ${next}` : ''}. Choose ${monthsText(max)} or less, or null for the longest the plan allows.`,
            code: 'plan-maximum',
          },
        ]);
      }
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { id: true, version: true, settings: true },
      });
      assertIfMatch(ifMatch, tenant.version);
      const settings = (tenant.settings as Record<string, unknown> | null) ?? {};
      const before = storedRetentionMonths(settings);
      const updated = await trx.tenant.updateMany({
        where: { id: tenant.id, version: tenant.version },
        data: {
          settings: {
            ...settings,
            audit_log: { retention_months: input.retention_months },
          } as Prisma.InputJsonObject,
        },
      });
      if (updated.count === 0) {
        const now = await trx.tenant.findFirst({ select: { version: true } });
        throw problem.preconditionFailed(
          `The settings have changed (current ETag ${etagFor(now?.version ?? 0)}). Re-read them and retry.`,
        );
      }
      const after = await trx.tenant.findFirstOrThrow({ select: { version: true } });
      const diff = diffRecords(
        { retention_months: before },
        { retention_months: input.retention_months },
      );
      await this.audit.write(trx, {
        action: 'tenant_settings.audit_log_updated',
        entityType: 'tenant_settings',
        entityId: tenant.id,
        before: diff.before,
        after: diff.after,
        meta: { max_months: max },
      });
      await this.outbox.publish(trx, {
        type: 'tenant_settings.audit_log_updated',
        aggregateType: 'tenant_settings',
        aggregateId: tenant.id,
        payload: { version: after.version },
      });
      return { data: this.settingsDto(input.retention_months, e, view), version: after.version };
    });
  }

  /** The plan's part of the audit retention (ED-81), read in the caller's transaction. */
  private async planRetention(
    trx: Tx,
    tenantId: string,
  ): Promise<{ e: Entitlements; view: AuditRetentionView }> {
    const e = await this.source.entitlementsFor(tenantId, trx);
    const view = auditRetentionView(
      e,
      await readRetentionState(trx),
      this.config.AUDIT_LOG_RETENTION_MONTHS,
    );
    return { e, view };
  }

  private settingsDto(
    stored: number | null,
    e: Entitlements,
    view: AuditRetentionView,
    now: Date = new Date(),
  ): AuditLogSettingsDto {
    const serviceMax = this.config.AUDIT_LOG_RETENTION_MONTHS;
    const effective = effectiveRetentionMonths(stored, view.in_force_months);
    const months = [...new Set([...AUDIT_RETENTION_CHOICES, view.max_months])]
      .filter((m) => m <= serviceMax)
      .sort((a, b) => a - b);
    return {
      retention_months: stored,
      effective_months: effective,
      max_months: view.max_months,
      service_max_months: serviceMax,
      plan: { key: e.plan.key, name: e.plan.name },
      in_force_months: view.in_force_months,
      pending: view.pending,
      options: months.map((m) => ({
        months: m,
        available: m <= view.max_months,
        available_on: m <= view.max_months ? null : availableOn(m, e),
      })),
      keeps_from: retentionCutoff(now, effective),
    };
  }

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }
}

const monthsText = (n: number): string => `${n} month${n === 1 ? '' : 's'}`;

/** The cheapest plan above the organisation's own that keeps the audit log `months` long ("Available on Pro"). */
function availableOn(months: number, e: Pick<Entitlements, 'plan'>): string | null {
  const first = firstPlanKeepingAudit(months);
  if (!first) return null;
  return PLAN_KEYS.indexOf(first.key) > PLAN_KEYS.indexOf(e.plan.key) ? first.name : null;
}
