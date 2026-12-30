import { initialCountry } from '@assettracker/schemas';
import { BillingEngine, ControlPlaneMailer } from '../billing/index.js';
import { mailLifecycleNotice } from '../organisation-lifecycle/index.js';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import { bootstrapTenant, slugify } from '../bootstrap/bootstrap-tenant.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, siteUrl } from '../config/env.js';
import {
  ControlPlaneService,
  countActiveAssets,
  countUsers,
  type Entitlements,
  type TenantStatus,
} from '../control-plane/index.js';
import { type DemoKind, demoKindOf } from '../demo/index.js';
import { generateToken, hashToken, IdentityDb } from '../identity/index.js';
import { recipientRegional } from '../languages/index.js';
import { mailTime } from '../mail/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import {
  ApiProblem,
  bindingFor,
  decodeCursor,
  encodeCursor,
  type ListSpec,
  parseSort,
  problem,
  type SortTerm,
} from '../platform/index.js';
import type { GuideStatus } from '../onboarding/index.js';
import { MAIL_SENDER, type MailSender } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import {
  afterTenantCommit,
  asBytes,
  currentTenantTx,
  Prisma,
  TenancyService,
  tenantTimeZone,
  type Tx,
} from '../tenancy/index.js';
import { type OperatorAction, OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { operatorPlanDto, OperatorPlansService } from './operator-plans.service.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import { type OrganisationListQuery, USAGE_FILTERS } from './operator.schemas.js';

/** Counts older than this are taken again before the list is shown. */
const OVERVIEW_MAX_AGE_SECONDS = 60;
/** Most organisations counted by one list request (the rest keep their older counts until the next one). */
const REFRESH_BATCH = 200;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

interface Owner {
  id: string;
  email: string;
  status: 'invited' | 'active' | 'disabled';
}

/** The activation timestamps and the set-up guide's status (M4-TOPS-03, ED-60): timestamps only. */
interface Activation {
  first_asset_at: Date | null;
  hundred_assets_at: Date | null;
  first_label_printed_at: Date | null;
  guide_status: string | null;
  guide_started_at: Date | null;
  guide_completed_at: Date | null;
  guide_dismissed_at: Date | null;
}

const NO_ACTIVATION: Activation = {
  first_asset_at: null,
  hundred_assets_at: null,
  first_label_printed_at: null,
  guide_status: null,
  guide_started_at: null,
  guide_completed_at: null,
  guide_dismissed_at: null,
};

interface Snapshot {
  tenantId: string;
  name: string;
  activeAssets: number;
  users: number;
  owner: Owner | null;
  activation: Activation;
  /** [ORG-INTL] ED-86: the organisation's country (`app.tenant.country`). */
  country: string | null;
  /** ED-110: which demo organisation this is (from its settings), null for an ordinary one. */
  demoKind: DemoKind | null;
}

export interface CreateOrganisationInput {
  name: string;
  owner_email: string;
  owner_name?: string;
  slug?: string;
  base_currency?: string;
  time_zone?: string;
  /** ED-87 */
  language?: string;
  locale?: string;
  /** [ORG-INTL] ED-86: the organisation's country (else the operator's browser's; else IN). */
  country?: string;
}

type DirectoryRow = {
  tenant_id: string;
  slug: string;
  status: string;
  created_at: Date;
  tenant_overview:
    | ({
        name: string;
        active_assets: number;
        users: number;
        owner_user_id: string | null;
        owner_email: string | null;
        owner_status: string | null;
        refreshed_at: Date;
        country: string | null;
        demo_kind: string | null;
      } & Activation)
    | null;
  /** M6-TOPS-02 (ED-94): the cancellation and the legal hold, when any. */
  tenant_lifecycle: {
    cancelled_at: Date | null;
    purge_after: Date | null;
    cancel_reason: string | null;
    purge_notice_at: Date | null;
    legal_hold: boolean;
    legal_hold_reason: string | null;
    legal_hold_at: Date | null;
  } | null;
};

export interface CancelOrganisationInput {
  reason: string;
  /** Days its data is kept before the purge; default `ORGANISATION_CANCEL_RETENTION_DAYS` (30). */
  retention_days?: number;
}

export interface LegalHoldInput {
  hold: boolean;
  reason?: string;
}

/**
 * What the operator console does to organisations (M4-TOPS-01, ED-58). Two pools, two roles, on purpose:
 *  - the operator pool (`app_operator`) reads and writes only the control-plane tables: the tenant directory
 *    (read), the organisation overview and the operator audit log;
 *  - everything that has to happen INSIDE an organisation runs as the system on the application pool
 *    (`app_user`, a tenant transaction under RLS) through a fixed set of operations: the tenant bootstrap
 *    (bootstrapTenant, the one code path of the CLI and the self-hosted first run), the owner's invitation, the
 *    status change of M1-TEN-07, and the counts (`count(*)` only). No operator input becomes a query of tenant
 *    data, and nothing but the counts, the first owner's email and status and which demo organisation it is (ED-110)
 *    ever leaves an organisation.
 * Every action, refused or not, is written to the operator audit log.
 */
@Injectable()
export class OperatorOrganisationsService {
  private readonly logger = new Logger(OperatorOrganisationsService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    private readonly tenancy: TenancyService,
    private readonly identity: IdentityDb,
    private readonly controlPlane: ControlPlaneService,
    private readonly audit: OperatorAuditService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly plans: OperatorPlansService,
    // M6-TOPS-02 (ED-94): the cancellation mail to the Administrators (a control-plane mail: the organisation's own
    // mail queue is not served while it is inactive)
    private readonly cpMailer: ControlPlaneMailer,
    private readonly settings: ServiceSettings,
    // AUDIT B.159 (ED-111): Cancel organisation cancels its card subscription
    private readonly engine: BillingEngine,
  ) {}

  // ------------------------------------------------------------------------------------- reads

  /**
   * The organisations a page of the console shows (0.6.7, founder 2026-12-11): search on name, slug and the first
   * owner's email, the filters, one sort key and a keyset cursor, all in SQL on the operator pool. Every value
   * filtered or sorted on is a control-plane column the console already reads (directory, overview, plan row,
   * support grant lookup): no operator input reaches a query of tenant data.
   */
  async list(query: OrganisationListQuery) {
    // Organisations never counted yet are counted first (bounded), so that a search or a filter on the overview
    // (name, owner, guide, counts) finds them too.
    if (!query.cursor) await this.refreshMissing();
    const terms = parseSort(query.sort, ORGANISATION_LIST);
    const filters = {
      q: query.q?.toLowerCase(),
      status: query.status,
      plan: query.plan,
      lapsed: query.lapsed,
      payment: query.payment,
      owner: query.owner,
      setup_guide: query.setup_guide,
      support: query.support,
      usage: query.usage,
      country: query.country,
      paying_country: query.paying_country,
      created_from: query.created_from,
      created_to: query.created_to,
    };
    const binding = bindingFor(terms, filters);
    const after = query.cursor ? decodeCursor(query.cursor, terms, binding) : null;
    const where = this.listWhere(query);
    const order = Prisma.join(
      terms.map(
        (t) =>
          Prisma.sql`${SORT_EXPR[t.key as SortKey]} ${t.direction === 'asc' ? Prisma.sql`asc` : Prisma.sql`desc`}`,
      ),
    );
    const read = () =>
      operatorTx(this.db, async (trx) => {
        const keys = await trx.$queryRaw<ListKey[]>`
          select d.tenant_id::text as id,
                 to_char(d.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
                 ${SORT_EXPR.name} as name,
                 ${SORT_EXPR.active_assets} as active_assets,
                 ${SORT_EXPR.users} as users,
                 ${SORT_EXPR.requests_24h} as requests_24h,
                 ${SORT_EXPR.errors_24h} as errors_24h,
                 ${SORT_EXPR.p95_24h} as p95_24h,
                 ${SORT_EXPR.requests_7d} as requests_7d,
                 ${SORT_EXPR.errors_7d} as errors_7d,
                 ${SORT_EXPR.p95_7d} as p95_7d
            from identity.tenant_directory d
            left join identity.tenant_overview v on v.tenant_id = d.tenant_id
            left join identity.tenant_plan p on p.tenant_id = d.tenant_id
            left join identity.tenant_usage_summary u on u.tenant_id = d.tenant_id
           where ${where} and ${after ? keysetSql(terms, after) : Prisma.sql`true`}
           order by ${order}
           limit ${query.limit + 1}`;
        const ids = keys.slice(0, query.limit).map((k) => k.id);
        const rows =
          ids.length === 0
            ? []
            : await trx.tenant_directory.findMany({
                where: { tenant_id: { in: ids } },
                select: DIRECTORY_SELECT,
              });
        const byId = new Map(rows.map((r) => [r.tenant_id, r]));
        return {
          keys,
          rows: ids.map((id) => byId.get(id)).filter((r): r is DirectoryRow => !!r),
        };
      });
    let page = await read();
    // Then the counts of what is shown, when older than a minute.
    const staleBefore = Date.now() - OVERVIEW_MAX_AGE_SECONDS * 1000;
    const stale = page.rows.filter(
      (r) => !r.tenant_overview || r.tenant_overview.refreshed_at.getTime() < staleBefore,
    );
    if (stale.length > 0) {
      for (const r of stale.slice(0, REFRESH_BATCH)) {
        await this.tryRefresh(r.tenant_id, r.tenant_overview?.owner_user_id ?? null);
      }
      page = await read();
    }
    const hasMore = page.keys.length > query.limit;
    const last = page.keys[Math.min(page.keys.length, query.limit) - 1];
    const total = query.include_total
      ? await operatorTx(this.db, async (trx) => {
          const [row] = await trx.$queryRaw<Array<{ n: number }>>`
            select count(*)::int as n
              from identity.tenant_directory d
              left join identity.tenant_overview v on v.tenant_id = d.tenant_id
              left join identity.tenant_plan p on p.tenant_id = d.tenant_id
              left join identity.tenant_usage_summary u on u.tenant_id = d.tenant_id
             where ${where}`;
          return row?.n ?? 0;
        })
      : undefined;
    // M6 (ED-77): the plans of every organisation shown, in one read
    const plans = await this.plans.plansOf(page.rows.map((r) => r.tenant_id));
    const paying = await this.payingCountries(page.rows.map((r) => r.tenant_id));
    // M6-TOPS-03 (ED-96): the usage of the last 24 hours and 7 days of every organisation shown
    const usage = await this.usageOf(page.rows.map((r) => r.tenant_id));
    return {
      data: page.rows.map((r) => ({
        ...this.dto(r, plans.get(r.tenant_id)!, paying.get(r.tenant_id) ?? null),
        usage: usageDto(usage.get(r.tenant_id) ?? null),
      })),
      page: {
        next_cursor: hasMore && last ? encodeCursor(terms, binding, { ...last }) : null,
        has_more: hasMore,
        ...(total !== undefined ? { total } : {}),
      },
    };
  }

  /** The search and the filters as one SQL condition over `d` (directory), `v` (overview) and `p` (plan row). */
  private listWhere(query: OrganisationListQuery): Prisma.Sql {
    const and: Prisma.Sql[] = [Prisma.sql`true`];
    if (query.q) {
      const term = query.q.toLowerCase();
      and.push(Prisma.sql`(strpos(d.slug, ${term}) > 0
        or strpos(lower(coalesce(v.name, '')), ${term}) > 0
        or strpos(lower(coalesce(v.owner_email, '')), ${term}) > 0)`);
    }
    if (query.status) and.push(Prisma.sql`d.status = any(${query.status}::text[])`);
    if (query.plan) and.push(Prisma.sql`${PLAN_EXPR} = any(${query.plan}::text[])`);
    if (query.lapsed !== undefined) {
      const lapsed = Prisma.sql`coalesce(p.plan_key in ('free', 'starter', 'pro', 'enterprise')
        and p.contract_end is not null
        and (now() at time zone 'UTC')::date
            >= p.contract_end + 1 + coalesce(p.grace_days, ${this.config.PLAN_GRACE_DAYS}::int), false)`;
      and.push(query.lapsed ? lapsed : Prisma.sql`not ${lapsed}`);
    }
    if (query.payment) {
      and.push(Prisma.sql`(case when p.plan_key in ('free', 'starter', 'pro', 'enterprise')
        and p.payment in ('card', 'invoiced') then p.payment else 'none' end) = any(${query.payment}::text[])`);
    }
    if (query.owner) {
      const statuses = query.owner.flatMap((o) =>
        o === 'pending' ? ['invited'] : ['active', 'disabled'],
      );
      and.push(Prisma.sql`v.owner_status = any(${statuses}::text[])`);
    }
    if (query.setup_guide) {
      and.push(Prisma.sql`v.guide_status = any(${query.setup_guide}::text[])`);
    }
    // [ORG-INTL] ED-86: the organisation's country (overview) and the paying country (billing details)
    if (query.country) and.push(Prisma.sql`v.country = any(${query.country}::text[])`);
    if (query.paying_country) {
      const codes = query.paying_country.filter((c) => c !== 'none');
      const none = query.paying_country.includes('none');
      and.push(
        Prisma.sql`(${
          codes.length > 0
            ? Prisma.sql`exists (select 1 from identity.billing_profile b
               where b.tenant_id = d.tenant_id and b.country = any(${codes}::text[]))`
            : Prisma.sql`false`
        } or ${
          none
            ? Prisma.sql`not exists (select 1 from identity.billing_profile b where b.tenant_id = d.tenant_id)`
            : Prisma.sql`false`
        })`,
      );
    }
    if (query.support) {
      const granted = Prisma.sql`(d.status = 'active' and exists (
        select 1 from identity.support_grant_lookup g
         where g.tenant_id = d.tenant_id and g.revoked_at is null and g.expires_at > now()))`;
      and.push(query.support === 'granted' ? granted : Prisma.sql`not ${granted}`);
    }
    // M6-TOPS-03 (ED-96): the usage of the last 24 hours (the 5-minute summary); `idle`: no request in 7 days
    if (query.usage) {
      const usage = query.usage.map((u) => USAGE_FILTER_SQL[u]);
      and.push(Prisma.sql`(${Prisma.join(usage, ' or ')})`);
    }
    if (query.created_from) {
      and.push(
        Prisma.sql`d.created_at >= (${query.created_from}::date)::timestamp at time zone 'UTC'`,
      );
    }
    if (query.created_to) {
      and.push(
        Prisma.sql`d.created_at < ((${query.created_to}::date) + 1)::timestamp at time zone 'UTC'`,
      );
    }
    return Prisma.join(and, ' and ');
  }

  /** M6-TOPS-03 (ED-96): the usage summary rows of many organisations, in one read. */
  private async usageOf(ids: string[]): Promise<Map<string, UsageSummaryRow>> {
    if (ids.length === 0) return new Map();
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<UsageSummaryRow[]>`
          select tenant_id::text as tenant_id, requests_24h, errors_4xx_24h, errors_5xx_24h, throttled_24h,
                 p95_ms_24h, requests_7d, errors_4xx_7d, errors_5xx_7d, throttled_7d, p95_ms_7d, refreshed_at
            from identity.tenant_usage_summary where tenant_id = any(${ids}::uuid[])`,
    );
    return new Map(rows.map((r) => [r.tenant_id, r]));
  }

  /** One organisation (404 when unknown), refreshing its overview first when it has none yet. */
  async get(tenantId: string) {
    let row = await this.directoryRow(tenantId);
    if (!row.tenant_overview) {
      await this.refresh(tenantId, null);
      row = await this.directoryRow(tenantId);
    }
    const plans = await this.plans.plansOf([tenantId]);
    const paying = await this.payingCountries([tenantId]);
    return this.dto(row, plans.get(tenantId)!, paying.get(tenantId) ?? null);
  }

  /**
   * [ORG-INTL] ED-86: the paying country of each organisation (its billing details' `country`; absent: none entered).
   * The operator role reads only this column of the billing details (a column grant, migration 0815).
   */
  private async payingCountries(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<Array<{ tenant_id: string; country: string }>>`
          select tenant_id::text as tenant_id, country
            from identity.billing_profile where tenant_id = any(${ids}::uuid[])`,
    );
    return new Map(rows.map((r) => [r.tenant_id, r.country]));
  }

  private async directoryRow(tenantId: string): Promise<DirectoryRow> {
    const row = await operatorTx(this.db, (trx) =>
      trx.tenant_directory.findUnique({ where: { tenant_id: tenantId }, select: DIRECTORY_SELECT }),
    );
    if (!row) throw problem.notFound('Organisation not found.');
    return row;
  }

  private dto(row: DirectoryRow, plan: Entitlements, payingCountry: string | null) {
    const v = row.tenant_overview;
    const l = row.tenant_lifecycle;
    return {
      id: row.tenant_id,
      name: v?.name ?? row.slug,
      slug: row.slug,
      status: row.status as TenantStatus,
      plan: operatorPlanDto(plan),
      active_assets: v?.active_assets ?? 0,
      users: v?.users ?? 0,
      owner_email: v?.owner_email ?? null,
      owner_status: (v?.owner_status ?? null) as Owner['status'] | null,
      // [ORG-INTL] ED-86
      country: v?.country ?? null,
      paying_country: payingCountry,
      // ED-110
      demo: (v?.demo_kind ?? null) as DemoKind | null,
      created_at: row.created_at.toISOString(),
      counted_at: (v?.refreshed_at ?? row.created_at).toISOString(),
      activation: {
        first_asset_at: v?.first_asset_at?.toISOString() ?? null,
        hundred_assets_at: v?.hundred_assets_at?.toISOString() ?? null,
        first_label_printed_at: v?.first_label_printed_at?.toISOString() ?? null,
      },
      setup_guide: {
        status: (v?.guide_status ?? null) as GuideStatus | null,
        started_at: v?.guide_started_at?.toISOString() ?? null,
        completed_at: v?.guide_completed_at?.toISOString() ?? null,
        dismissed_at: v?.guide_dismissed_at?.toISOString() ?? null,
      },
      // M6-TOPS-02 (ED-94)
      cancellation:
        l?.cancelled_at && l.purge_after
          ? {
              cancelled_at: l.cancelled_at.toISOString(),
              purge_after: l.purge_after.toISOString(),
              reason: l.cancel_reason,
              purge_notice_sent_at: l.purge_notice_at?.toISOString() ?? null,
            }
          : null,
      legal_hold: l?.legal_hold
        ? { reason: l.legal_hold_reason, since: (l.legal_hold_at ?? new Date()).toISOString() }
        : null,
    };
  }

  // ------------------------------------------------------------------------- counts (system side)

  /** Counts the organisations that have no overview yet (created by the CLI, the seed or before 0232). */
  private async refreshMissing(): Promise<void> {
    const missing = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<Array<{ tenant_id: string }>>`
        select d.tenant_id::text as tenant_id
          from identity.tenant_directory d
         where not exists (select 1 from identity.tenant_overview v where v.tenant_id = d.tenant_id)
         order by d.created_at desc
         limit ${REFRESH_BATCH}`,
    );
    for (const m of missing) await this.tryRefresh(m.tenant_id, null);
  }

  private async tryRefresh(tenantId: string, ownerUserId: string | null): Promise<void> {
    try {
      await this.refresh(tenantId, ownerUserId);
    } catch (err) {
      // One organisation that cannot be counted must not hide the others: it keeps its older numbers.
      this.logger.warn(`could not refresh the overview of ${tenantId}: ${String(err)}`);
    }
  }

  private async refresh(tenantId: string, ownerUserId: string | null): Promise<void> {
    const snapshot = await this.count(tenantId, ownerUserId);
    await operatorTx(this.db, (trx) => this.saveOverview(trx, snapshot));
  }

  /**
   * The system's count of one organisation: application role, tenant transaction, RLS. Returns aggregate numbers,
   * the organisation's name, its first owner (by id, or the earliest administrator) and the activation timestamps and
   * set-up guide status of its onboarding row (M4-TOPS-03, ED-60). Nothing else is read.
   */
  private count(tenantId: string, ownerUserId: string | null): Promise<Snapshot> {
    return this.tenancy.withTenantTx({ tenantId }, async (trx) => {
      const tenant = await trx.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true, country: true, settings: true },
      });
      // M6 (ED-77): active assets as the plans count them (retired, disposed and archived ones never count)
      const counts = { assets: await countActiveAssets(trx), users: await countUsers(trx) };
      const onboarding = await trx.tenant_onboarding.findUnique({
        where: { tenant_id: tenantId },
        select: ACTIVATION_SELECT,
      });
      return {
        tenantId,
        name: tenant?.name ?? '(unnamed)',
        activeAssets: counts.assets,
        users: counts.users,
        owner: await findOwner(trx, ownerUserId),
        activation: onboarding ?? NO_ACTIVATION,
        country: tenant?.country ?? null,
        demoKind: demoKindOf(tenant?.settings),
      };
    });
  }

  private async saveOverview(trx: Tx, s: Snapshot, createdBy?: string): Promise<void> {
    const values = {
      name: s.name.slice(0, 200),
      active_assets: s.activeAssets,
      users: s.users,
      owner_user_id: s.owner?.id ?? null,
      owner_email: s.owner?.email ?? null,
      owner_status: s.owner?.status ?? null,
      country: s.country,
      demo_kind: s.demoKind,
      ...s.activation,
      refreshed_at: new Date(),
    };
    await trx.tenant_overview.upsert({
      where: { tenant_id: s.tenantId },
      create: { tenant_id: s.tenantId, ...values, ...(createdBy ? { created_by: createdBy } : {}) },
      update: values,
      select: { tenant_id: true },
    });
  }

  // ------------------------------------------------------------------------------------ actions

  /** Runs an operator action and writes it to the operator audit log, refused or not. */
  private async audited<T>(
    operator: OperatorContext,
    client: ClientInfo,
    action: OperatorAction,
    tenantId: string | null,
    detail: Record<string, unknown>,
    fn: () => Promise<T & { tenantId?: string }>,
  ): Promise<T> {
    const info = { ip: client.ip, userAgent: client.userAgent };
    try {
      const result = await fn();
      await this.audit.record({
        action,
        operatorId: operator.operatorId,
        subject: operator.email,
        tenantId: result.tenantId ?? tenantId,
        client: info,
        detail,
      });
      return result;
    } catch (err) {
      await this.audit
        .record({
          action,
          outcome: 'failed',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId,
          client: info,
          detail: { ...detail, error: err instanceof ApiProblem ? err.code : 'internal' },
        })
        .catch((e: unknown) => this.logger.error(`operator audit write failed: ${String(e)}`));
      throw err;
    }
  }

  /**
   * Creates an organisation through the tenant bootstrap and queues the first owner's invitation mail in the
   * same transaction. An existing slug is a 409: the console never silently reuses an organisation.
   */
  async create(input: CreateOrganisationInput, operator: OperatorContext, client: ClientInfo) {
    const ownerEmail = input.owner_email.trim().toLowerCase();
    const slug = input.slug ?? slugify(input.name);
    const detail = { name: input.name, slug, owner_email: ownerEmail };
    const { tenantId } = await this.audited(
      operator,
      client,
      'operator.organisation.create',
      null,
      detail,
      async () => {
        if (!SLUG_PATTERN.test(slug)) {
          throw new ApiProblem({
            code: 'validation',
            detail: 'No valid slug can be derived from this name.',
            errors: [
              {
                pointer: '/slug',
                message: 'Choose a slug: 3-40 characters of a-z, 0-9 and -.',
                code: 'pattern',
              },
            ],
          });
        }
        const taken = await operatorTx(this.db, (trx) =>
          trx.tenant_directory.findUnique({ where: { slug }, select: { tenant_id: true } }),
        );
        if (taken)
          throw problem.conflict(`An organisation with the slug "${slug}" already exists.`);
        const result = await bootstrapTenant(
          { tenancy: this.tenancy, identity: this.identity },
          {
            name: input.name,
            adminEmail: ownerEmail,
            adminName: input.owner_name,
            slug,
            baseCurrency: input.base_currency,
            timeZone: input.time_zone ?? null,
            language: input.language ?? null,
            locale: input.locale ?? null,
            country: input.country ?? null,
          },
          {
            // Inside the bootstrap transaction (ADR 0004): the invitation mail exists iff the organisation does.
            onCreated: async (trx, created) => {
              if (!created.invitationToken) return;
              const invitation = await trx.invitation.findFirst({
                where: { user_id: created.adminUserId, status: 'pending' },
                orderBy: { created_at: 'desc' },
                select: { expires_at: true },
              });
              await this.sendInvitation({
                to: ownerEmail,
                tenantName: input.name,
                inviteeName: input.owner_name ?? ownerEmail.split('@')[0]!,
                token: created.invitationToken,
                expiresAt: invitation?.expires_at ?? new Date(Date.now() + 7 * 86_400_000),
              });
            },
          },
        );
        if (!result.created) {
          // Lost a race with a concurrent create of the same slug.
          throw problem.conflict(`An organisation with the slug "${slug}" already exists.`);
        }
        await operatorTx(this.db, (trx) =>
          this.saveOverview(
            trx,
            {
              tenantId: result.tenantId,
              name: input.name,
              activeAssets: 0,
              users: 1,
              owner: { id: result.adminUserId, email: ownerEmail, status: 'invited' },
              activation: { ...NO_ACTIVATION, guide_status: 'open' },
              country: initialCountry(input.country),
              demoKind: null,
            },
            operator.operatorId,
          ),
        );
        return { tenantId: result.tenantId };
      },
    );
    return this.get(tenantId);
  }

  /** A fresh single-use invitation link for the first owner, while they have not accepted. */
  async resendInvitation(
    tenantId: string,
    operator: OperatorContext,
    client: ClientInfo,
  ): Promise<void> {
    await this.audited(
      operator,
      client,
      'operator.organisation.resend_invitation',
      tenantId,
      {},
      async () => {
        const row = await this.directoryRow(tenantId);
        if (row.status !== 'active') {
          throw problem.conflict('The organisation is not active; reactivate it first.');
        }
        const ownerUserId = row.tenant_overview?.owner_user_id ?? null;
        const owner = await this.tenancy.withTenantTx({ tenantId }, async (trx) => {
          const found = await findOwner(trx, ownerUserId);
          if (!found) throw problem.conflict('The organisation has no owner to invite.');
          if (found.status !== 'invited') {
            throw problem.conflict('The owner has already accepted the invitation.');
          }
          const previous = await trx.invitation.findMany({
            where: { user_id: found.id, status: { in: ['pending', 'expired'] } },
            orderBy: { created_at: 'desc' },
            select: { id: true, role_id: true },
          });
          const ids = previous.map((p) => p.id);
          if (ids.length > 0) {
            // The old link dies; a fresh single-use token with a new expiry replaces it.
            await trx.invitation.updateMany({
              where: { id: { in: ids } },
              data: { status: 'revoked' },
            });
            await this.identity.tx((itx) =>
              itx.invitation_token.deleteMany({ where: { invitation_id: { in: ids } } }),
            );
          }
          const roleId =
            previous[0]?.role_id ??
            (
              await trx.role.findFirstOrThrow({
                where: { key: 'tenant_admin' },
                select: { id: true },
              })
            ).id;
          const token = generateToken();
          const expiresAt = new Date(Date.now() + this.config.INVITATION_TTL_DAYS * 86_400_000);
          const invitationId = uuidv7();
          await trx.invitation.create({
            data: {
              id: invitationId,
              tenant_id: tenantId,
              user_id: found.id,
              email: found.email,
              role_id: roleId,
              expires_at: expiresAt,
            },
          });
          // ED-61: the token row points at the new invitation, so it is written once this transaction
          // committed; with it the owner's email lookup is (re)written, which repairs a bootstrap whose
          // sign-in step failed after its tenant transaction.
          const ownerId = found.id;
          const ownerEmail = found.email.toLowerCase();
          afterTenantCommit(() =>
            this.identity.tx(async (itx) => {
              await itx.login_identity.upsert({
                where: { tenant_id_user_id: { tenant_id: tenantId, user_id: ownerId } },
                create: { tenant_id: tenantId, user_id: ownerId, email_lower: ownerEmail },
                update: {},
              });
              await itx.invitation_token.create({
                data: {
                  token_hash: asBytes(hashToken(token)),
                  tenant_id: tenantId,
                  invitation_id: invitationId,
                  expires_at: expiresAt,
                },
              });
            }),
          );
          const tenant = await trx.tenant.findUniqueOrThrow({
            where: { id: tenantId },
            select: { name: true },
          });
          const user = await trx.user_account.findUniqueOrThrow({
            where: { id: found.id },
            select: { display_name: true },
          });
          // The organisation's own audit log, as the system (the operator is not a person of the organisation).
          const diff = JSON.stringify({
            after: { invitation_id: invitationId, replaced: ids, by: 'operator console' },
          });
          await trx.$executeRaw`
          insert into app.audit_log (id, tenant_id, actor_type, action, entity_type, entity_id, diff)
          values (${uuidv7()}::uuid, ${tenantId}::uuid, 'system', 'invitation.resent', 'user',
                  ${found.id}::uuid, ${diff}::jsonb)`;
          await this.sendInvitation({
            to: found.email,
            tenantName: tenant.name,
            inviteeName: user.display_name,
            token,
            expiresAt,
          });
          return found;
        });
        return { owner_email: owner.email };
      },
    );
  }

  async suspend(
    tenantId: string,
    reason: string | undefined,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    return this.changeStatus(tenantId, 'active', 'suspended', reason, operator, client);
  }

  async reactivate(
    tenantId: string,
    reason: string | undefined,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    return this.changeStatus(tenantId, 'suspended', 'active', reason, operator, client);
  }

  /**
   * Suspend / reactivate (M1-TEN-07 status): the registry row and the tenant row change together; the
   * authentication of every request and the job runner read the registry, so a suspended organisation's
   * requests and jobs are refused from the next one on. Nothing is deleted.
   */
  private async changeStatus(
    tenantId: string,
    from: TenantStatus,
    to: TenantStatus,
    reason: string | undefined,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const action =
      to === 'suspended' ? 'operator.organisation.suspend' : 'operator.organisation.reactivate';
    await this.audited(operator, client, action, tenantId, reason ? { reason } : {}, async () => {
      const row = await this.directoryRow(tenantId);
      if (to === 'active' && row.tenant_lifecycle?.cancelled_at) {
        // ED-94: a cancelled organisation comes back with Undo cancel only (which also stops its purge)
        throw problem.conflict('The organisation is cancelled: use Undo cancel to bring it back.');
      }
      if (row.status !== from) {
        throw problem.conflict(
          to === 'suspended'
            ? 'The organisation is not active.'
            : 'The organisation is not suspended.',
        );
      }
      await this.controlPlane.setTenantStatus(tenantId, to);
      return {};
    });
    return this.get(tenantId);
  }

  // ------------------------------------------------------------- lifecycle (M6-TOPS-02, ED-94)

  /**
   * Cancel organisation: from `active` or `suspended`, the organisation becomes (or stays) `suspended` (every request
   * and job refused with `403 tenant-inactive`, nothing deleted), and its lifecycle row says when it was cancelled,
   * why, by whom and when it is purged (`retention_days`, default `ORGANISATION_CANCEL_RETENTION_DAYS`). The
   * Administrators are mailed after the change (when, until when the data is kept, how to get a copy). The lifecycle
   * row is locked for the change, so the scheduler's purge claim and this never interleave. `409` when it is already
   * cancelled or being deleted. After the commit its card subscription is cancelled at the period end (AUDIT B.159).
   */
  async cancel(
    tenantId: string,
    input: CancelOrganisationInput,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const days = input.retention_days ?? this.config.ORGANISATION_CANCEL_RETENTION_DAYS;
    const cancelledAt = new Date();
    const purgeAfter = new Date(cancelledAt.getTime() + days * 86_400_000);
    await this.audited(
      operator,
      client,
      'operator.organisation.cancel',
      tenantId,
      { reason: input.reason, retention_days: days, purge_after: purgeAfter.toISOString() },
      () =>
        operatorTx(this.db, async (trx) => {
          const status = await this.lockLifecycle(trx, tenantId);
          if (status.cancelled) throw problem.conflict('The organisation is already cancelled.');
          if (status.directory !== 'active' && status.directory !== 'suspended') {
            throw problem.conflict('The organisation is being deleted.');
          }
          await trx.$executeRaw`
            update identity.tenant_lifecycle
               set cancelled_at = ${cancelledAt}, purge_after = ${purgeAfter},
                   cancelled_from = ${status.directory}, cancel_reason = ${input.reason},
                   cancelled_by = ${operator.operatorId}::uuid, purge_notice_at = null, updated_at = now()
             where tenant_id = ${tenantId}::uuid`;
          // last, inside the lock: a failure here rolls the cancellation back
          if (status.directory === 'active') {
            await this.controlPlane.setTenantStatus(tenantId, 'suspended');
          }
          return {};
        }),
    );
    // AUDIT B.159 (ED-111): nothing more is charged. Its card subscription is cancelled at the period end as the
    // customer's own Cancel does it (a Merchant of Record's at the provider). Undo cancel does not restart it.
    try {
      await this.engine.cancelForOrganisation(tenantId);
    } catch (err) {
      // the cancellation stands: our renewals skip a cancelled organisation, and the purge ends the subscription at
      // its provider first (it waits while that fails)
      this.logger.error(`card subscription of ${tenantId} not cancelled: ${String(err)}`);
    }
    try {
      await mailLifecycleNotice(
        { tenancy: this.tenancy, mailer: this.cpMailer, supportEmail: this.settings.supportEmail },
        tenantId,
        'cancelled',
        { cancelledAt, purgeAfter },
      );
    } catch (err) {
      // the cancellation stands; the last notice before the purge is mailed by the scheduler all the same
      this.logger.error(`cancellation mail of ${tenantId} not sent: ${String(err)}`);
    }
    return this.get(tenantId);
  }

  /**
   * Undo cancel: the purge is called off and the organisation goes back to the status it had before the cancellation
   * (`active`, or still `suspended`). `409` when it is not cancelled, or when the purge has already started.
   * AUDIT B.159 (ED-111): its card subscription, cancelled at the period end by the cancellation, stays so (the plan
   * works until then); an Administrator chooses a plan again in Plan and billing.
   */
  async undoCancel(
    tenantId: string,
    reason: string | undefined,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    await this.audited(
      operator,
      client,
      'operator.organisation.cancel_undone',
      tenantId,
      reason ? { reason } : {},
      () =>
        operatorTx(this.db, async (trx) => {
          const status = await this.lockLifecycle(trx, tenantId);
          if (status.directory === 'pending_deletion') {
            throw problem.conflict('The organisation is already being deleted.');
          }
          if (!status.cancelled) throw problem.conflict('The organisation is not cancelled.');
          await trx.$executeRaw`
            update identity.tenant_lifecycle
               set cancelled_at = null, purge_after = null, cancelled_from = null, cancel_reason = null,
                   cancelled_by = null, purge_notice_at = null, updated_at = now()
             where tenant_id = ${tenantId}::uuid`;
          if (status.cancelledFrom === 'active' && status.directory === 'suspended') {
            await this.controlPlane.setTenantStatus(tenantId, 'active');
          }
          return {};
        }),
    );
    return this.get(tenantId);
  }

  /**
   * Legal hold on or off (ED-94): while it is on, the organisation is never purged (neither by the scheduler nor by
   * `tenant:purge`) and the storage clean-up removes none of its files. A hold needs a reason. `409` when the
   * organisation is already being deleted.
   */
  async setLegalHold(
    tenantId: string,
    input: LegalHoldInput,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    await this.audited(
      operator,
      client,
      'operator.organisation.legal_hold',
      tenantId,
      { hold: input.hold, ...(input.reason ? { reason: input.reason } : {}) },
      () =>
        operatorTx(this.db, async (trx) => {
          const status = await this.lockLifecycle(trx, tenantId);
          if (status.directory === 'pending_deletion') {
            throw problem.conflict('The organisation is already being deleted.');
          }
          await trx.$executeRaw`
            update identity.tenant_lifecycle
               set legal_hold = ${input.hold},
                   legal_hold_reason = ${input.hold ? (input.reason ?? null) : null},
                   legal_hold_at = ${input.hold ? new Date() : null},
                   legal_hold_by = ${input.hold ? operator.operatorId : null}::uuid,
                   updated_at = now()
             where tenant_id = ${tenantId}::uuid`;
          return {};
        }),
    );
    return this.get(tenantId);
  }

  /**
   * The organisation's lifecycle row, created when missing and LOCKED until the operator transaction ends (the
   * scheduler's purge claim locks it too), with the directory status read after the lock.
   */
  private async lockLifecycle(
    trx: Tx,
    tenantId: string,
  ): Promise<{ directory: string; cancelled: boolean; cancelledFrom: string | null }> {
    const [dir] = await trx.$queryRaw<Array<{ status: string }>>`
      select status from identity.tenant_directory where tenant_id = ${tenantId}::uuid`;
    if (!dir) throw problem.notFound('Organisation not found.');
    await trx.$executeRaw`
      insert into identity.tenant_lifecycle (tenant_id) values (${tenantId}::uuid)
      on conflict (tenant_id) do nothing`;
    const [life] = await trx.$queryRaw<
      Array<{ cancelled_at: Date | null; cancelled_from: string | null }>
    >`select cancelled_at, cancelled_from from identity.tenant_lifecycle
       where tenant_id = ${tenantId}::uuid for update`;
    // read again after the lock: the scheduler may have claimed the purge meanwhile
    const [now] = await trx.$queryRaw<Array<{ status: string }>>`
      select status from identity.tenant_directory where tenant_id = ${tenantId}::uuid`;
    if (!now) throw problem.notFound('Organisation not found.');
    return {
      directory: now.status,
      cancelled: (life?.cancelled_at ?? null) !== null,
      cancelledFrom: life?.cancelled_from ?? null,
    };
  }

  /** In the new organisation's transaction: its language, regional format and zone (ED-84, ED-87). */
  private async sendInvitation(input: {
    to: string;
    tenantName: string;
    inviteeName: string;
    token: string;
    expiresAt: Date;
  }): Promise<void> {
    const base = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    const trx = currentTenantTx();
    const regional = await recipientRegional(trx, { email: input.to });
    return this.mail.send({
      to: input.to,
      template: 'auth.invitation',
      locale: regional.language,
      data: {
        tenantName: input.tenantName.slice(0, 120),
        inviteeName: input.inviteeName.slice(0, 120),
        acceptUrl: `${base}/invitation?token=${encodeURIComponent(input.token)}`,
        expiresAt: mailTime(input.expiresAt, await tenantTimeZone(trx), regional.locale),
        // 0.8.6 (lawyer brief F-6): the owner accepts the Terms of Service and the Privacy policy with the invitation
        siteUrl: siteUrl(this.config),
      },
    });
  }
}

const DIRECTORY_SELECT = {
  tenant_id: true,
  slug: true,
  status: true,
  created_at: true,
  tenant_overview: {
    select: {
      name: true,
      active_assets: true,
      users: true,
      owner_user_id: true,
      owner_email: true,
      owner_status: true,
      refreshed_at: true,
      country: true,
      demo_kind: true,
      first_asset_at: true,
      hundred_assets_at: true,
      first_label_printed_at: true,
      guide_status: true,
      guide_started_at: true,
      guide_completed_at: true,
      guide_dismissed_at: true,
    },
  },
  tenant_lifecycle: {
    select: {
      cancelled_at: true,
      purge_after: true,
      cancel_reason: true,
      purge_notice_at: true,
      legal_hold: true,
      legal_hold_reason: true,
      legal_hold_at: true,
    },
  },
} as const;

/** The sort keys of the organisation list and how a cursor carries them (the id is the tiebreaker). */
const ORGANISATION_LIST: ListSpec = {
  sortable: {
    created_at: { kind: 'string' },
    name: { kind: 'string' },
    active_assets: { kind: 'number' },
    users: { kind: 'number' },
    // M6-TOPS-03 (ED-96): the usage summary (0 for an organisation without usage)
    requests_24h: { kind: 'number' },
    errors_24h: { kind: 'number' },
    p95_24h: { kind: 'number' },
    requests_7d: { kind: 'number' },
    errors_7d: { kind: 'number' },
    p95_7d: { kind: 'number' },
  },
  defaultSort: '-created_at',
};
type UsageSortKey =
  'requests_24h' | 'errors_24h' | 'p95_24h' | 'requests_7d' | 'errors_7d' | 'p95_7d';
type SortKey = 'created_at' | 'name' | 'active_assets' | 'users' | 'id' | UsageSortKey;

/** One row of the key query: the id and the sort values (the creation time to the microsecond, as text). */
interface ListKey {
  id: string;
  created_at: string;
  name: string;
  active_assets: number;
  users: number;
  requests_24h: number;
  errors_24h: number;
  p95_24h: number;
  requests_7d: number;
  errors_7d: number;
  p95_7d: number;
}

const SORT_EXPR: Record<SortKey, Prisma.Sql> = {
  created_at: Prisma.sql`d.created_at`,
  name: Prisma.sql`lower(coalesce(v.name, d.slug))`,
  active_assets: Prisma.sql`coalesce(v.active_assets, 0)`,
  users: Prisma.sql`coalesce(v.users, 0)`,
  requests_24h: Prisma.sql`coalesce(u.requests_24h, 0)`,
  errors_24h: Prisma.sql`coalesce(u.errors_5xx_24h, 0)`,
  p95_24h: Prisma.sql`coalesce(u.p95_ms_24h, 0)`,
  requests_7d: Prisma.sql`coalesce(u.requests_7d, 0)`,
  errors_7d: Prisma.sql`coalesce(u.errors_5xx_7d, 0)`,
  p95_7d: Prisma.sql`coalesce(u.p95_ms_7d, 0)`,
  id: Prisma.sql`d.tenant_id`,
};

/** M6-TOPS-03 (ED-96): the usage filter values over the summary (`u`). */
const USAGE_FILTER_SQL: Record<(typeof USAGE_FILTERS)[number], Prisma.Sql> = {
  server_errors: Prisma.sql`coalesce(u.errors_5xx_24h, 0) > 0`,
  client_errors: Prisma.sql`coalesce(u.errors_4xx_24h, 0) > 0`,
  throttled: Prisma.sql`coalesce(u.throttled_24h, 0) > 0`,
  active: Prisma.sql`coalesce(u.requests_24h, 0) > 0`,
  idle: Prisma.sql`coalesce(u.requests_7d, 0) = 0`,
};

interface UsageSummaryRow {
  tenant_id: string;
  requests_24h: number;
  errors_4xx_24h: number;
  errors_5xx_24h: number;
  throttled_24h: number;
  p95_ms_24h: number | null;
  requests_7d: number;
  errors_4xx_7d: number;
  errors_5xx_7d: number;
  throttled_7d: number;
  p95_ms_7d: number | null;
  refreshed_at: Date;
}

/** The usage member of an organisation in the list (zeros without usage in 7 days). */
function usageDto(u: UsageSummaryRow | null) {
  return {
    requests_24h: u?.requests_24h ?? 0,
    errors_4xx_24h: u?.errors_4xx_24h ?? 0,
    errors_5xx_24h: u?.errors_5xx_24h ?? 0,
    throttled_24h: u?.throttled_24h ?? 0,
    p95_ms_24h: u?.p95_ms_24h ?? null,
    requests_7d: u?.requests_7d ?? 0,
    errors_4xx_7d: u?.errors_4xx_7d ?? 0,
    errors_5xx_7d: u?.errors_5xx_7d ?? 0,
    throttled_7d: u?.throttled_7d ?? 0,
    p95_ms_7d: u?.p95_ms_7d ?? null,
    summarised_at: u?.refreshed_at.toISOString() ?? null,
  };
}

/** A cursor value as SQL of its column's type. */
function sortValue(key: SortKey, value: string | number | Date): Prisma.Sql {
  if (key === 'created_at') return Prisma.sql`${String(value)}::timestamptz`;
  if (key === 'id') return Prisma.sql`${String(value)}::uuid`;
  if (key === 'name') return Prisma.sql`${String(value)}::text`;
  return Prisma.sql`${Number(value)}::int`;
}

/** "Strictly after the cursor row": (a > x) or (a = x and b > y) ..., `<` for descending terms. */
function keysetSql(terms: SortTerm[], values: Array<string | number | Date>): Prisma.Sql {
  const alternatives = terms.map((term, i) => {
    const and: Prisma.Sql[] = [];
    for (let j = 0; j < i; j++) {
      const k = terms[j]!.key as SortKey;
      and.push(Prisma.sql`${SORT_EXPR[k]} = ${sortValue(k, values[j]!)}`);
    }
    const k = term.key as SortKey;
    const op = term.direction === 'asc' ? Prisma.sql`>` : Prisma.sql`<`;
    and.push(Prisma.sql`${SORT_EXPR[k]} ${op} ${sortValue(k, values[i]!)}`);
    return Prisma.sql`(${Prisma.join(and, ' and ')})`;
  });
  return Prisma.sql`(${Prisma.join(alternatives, ' or ')})`;
}

/** The plan as set (an organisation without a plan row, or with an unknown key, is on Free). */
const PLAN_EXPR = Prisma.sql`(case when p.plan_key in ('free', 'starter', 'pro', 'enterprise') then p.plan_key else 'free' end)`;

const ACTIVATION_SELECT = {
  first_asset_at: true,
  hundred_assets_at: true,
  first_label_printed_at: true,
  guide_status: true,
  guide_started_at: true,
  guide_completed_at: true,
  guide_dismissed_at: true,
} as const;

/** The first owner: the user the organisation was created with, else its earliest administrator. */
async function findOwner(trx: Tx, ownerUserId: string | null): Promise<Owner | null> {
  if (ownerUserId) {
    const user = await trx.user_account.findUnique({
      where: { id: ownerUserId },
      select: { id: true, email: true, status: true, archived_at: true },
    });
    if (user && !user.archived_at) {
      return { id: user.id, email: user.email, status: user.status as Owner['status'] };
    }
  }
  const [first] = await trx.$queryRaw<Array<{ id: string; email: string; status: string }>>`
    select u.id::text as id, u.email, u.status
      from app.user_account u
     where u.archived_at is null
       and exists (select 1 from app.role_assignment ra join app.role r on r.id = ra.role_id
                    where ra.user_id = u.id and r.key = 'tenant_admin')
     order by u.created_at asc, u.id asc
     limit 1`;
  return first
    ? { id: first.id, email: first.email, status: first.status as Owner['status'] }
    : null;
}
