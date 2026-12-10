import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  type AddonKey,
  ENTITLEMENT_SOURCE,
  storageInUse,
  type EntitlementSource,
  type Entitlements,
  isPlanKey,
  PLANS,
  type PlanKey,
  resolveEntitlements,
  type TenantPlanRow,
} from '../control-plane/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { auditRetentionView, readRetentionState } from '../plan-limits/index.js';
import { SignupService } from '../signup/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import { type OperatorAction, OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import type {
  FreeApprovalBody,
  PlanUpdateBody,
  UnfinishedResolveBody,
} from './operator.schemas.js';

/** Everything of a plan row the console shows (the operator role reads every column). */
interface FullPlanRow extends TenantPlanRow {
  tenant_id: string;
  note: string | null;
  signup_email: string | null;
  updated_at: Date;
  updated_by: string | null;
  storage_limit_bytes: bigint | null;
  audit_retention_months: number | null;
}

/** What the console shows of an organisation's usage (ED-81): counted as the system, under its RLS. */
interface UsageView {
  storageBytes: number;
  retention: ReturnType<typeof auditRetentionView>;
}

const PLAN_SELECT = {
  tenant_id: true,
  plan_key: true,
  payment: true,
  asset_limit: true,
  user_limit: true,
  addons: true,
  contract_start: true,
  contract_end: true,
  grace_days: true,
  note: true,
  signup_email: true,
  updated_at: true,
  updated_by: true,
  storage_limit_bytes: true,
  audit_retention_months: true,
} as const;

const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** The newest Razorpay subscription of an organisation (ED-79), as the console shows it (read-only). */
interface SubscriptionView {
  subscription_id: string;
  status: string;
  plan_key: string;
  billing_interval: string;
  verified_at: Date | null;
  current_end: Date | null;
  cancel_at_period_end: boolean;
  payment_failed_at: Date | null;
  created_at: Date;
}

async function newestSubscription(trx: Tx, tenantId: string): Promise<SubscriptionView | null> {
  const rows = await trx.$queryRaw<SubscriptionView[]>`
    select subscription_id, status, plan_key, billing_interval, verified_at, current_end, cancel_at_period_end,
           payment_failed_at, created_at
      from identity.billing_subscription
     where tenant_id = ${tenantId}::uuid
     order by (verified_at is not null) desc, created_at desc
     limit 1`;
  return rows[0] ?? null;
}

function subscriptionDto(s: SubscriptionView | null) {
  if (!s) return null;
  return {
    provider: 'razorpay' as const,
    subscription_id: s.subscription_id,
    status: s.status,
    plan: s.plan_key,
    interval: s.billing_interval,
    verified_at: s.verified_at?.toISOString() ?? null,
    current_period_end: s.current_end?.toISOString() ?? null,
    cancel_at_period_end: s.cancel_at_period_end,
    payment_failed_at: s.payment_failed_at?.toISOString() ?? null,
    created_at: s.created_at.toISOString(),
  };
}
const toDate = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00Z`) : null);

/** The plan of an organisation as the operator list shows it (ED-77). */
export function operatorPlanDto(e: Entitlements) {
  return {
    key: e.configuredPlan.key,
    name: e.configuredPlan.name,
    payment: e.payment,
    contract_end: e.contract?.end ?? null,
    lapsed: e.lapsed,
  };
}

/**
 * The operator console's plans (M6-BILL-05, decision 31; ED-77) and second Free organisations (decision 30; ED-78):
 * the Plan action (read and set an organisation's plan row on the operator pool, audited with the settings before and
 * after), the sign-ups waiting for an approval, the approval itself, and the sign-up funnel. Counts and settings
 * only: nothing of an organisation's data is read here.
 */
@Injectable()
export class OperatorPlansService {
  private readonly logger = new Logger(OperatorPlansService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    @Inject(ENTITLEMENT_SOURCE) private readonly source: EntitlementSource,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: OperatorAuditService,
    private readonly signups: SignupService,
    private readonly tenancy: TenancyService,
  ) {}

  /**
   * The organisation's stored bytes and the audit retention its plan applies (ED-81): read as the system in ONE tenant
   * transaction under its RLS (the counter row only; nothing of its data). Null when it cannot be read.
   */
  private async usage(tenantId: string, row: TenantPlanRow | null): Promise<UsageView | null> {
    try {
      return await this.tenancy.withTenantTx({ tenantId }, async (trx) => ({
        storageBytes: await storageInUse(trx),
        retention: auditRetentionView(
          this.resolve(tenantId, row),
          await readRetentionState(trx),
          this.config.AUDIT_LOG_RETENTION_MONTHS,
        ),
      }));
    } catch (err) {
      this.logger.warn(`could not read the usage of ${tenantId}: ${String(err)}`);
      return null;
    }
  }

  private resolve(tenantId: string, row: TenantPlanRow | null): Entitlements {
    return resolveEntitlements(tenantId, row, new Date(), this.config.PLAN_GRACE_DAYS);
  }

  /** The plans of many organisations in one read (the organisation list). */
  async plansOf(tenantIds: string[]): Promise<Map<string, Entitlements>> {
    const rows =
      tenantIds.length === 0
        ? []
        : await operatorTx(this.db, (trx) =>
            trx.tenant_plan.findMany({
              where: { tenant_id: { in: tenantIds } },
              select: PLAN_SELECT,
            }),
          );
    const byId = new Map(rows.map((r) => [r.tenant_id, r]));
    return new Map(tenantIds.map((id) => [id, this.resolve(id, byId.get(id) ?? null)]));
  }

  private async directoryExists(trx: Tx, tenantId: string): Promise<void> {
    const found = await trx.tenant_directory.findUnique({
      where: { tenant_id: tenantId },
      select: { tenant_id: true },
    });
    if (!found) throw problem.notFound('Organisation not found.');
  }

  private detail(
    tenantId: string,
    row: FullPlanRow | null,
    sub: SubscriptionView | null = null,
    usage: UsageView | null = null,
  ) {
    const e = this.resolve(tenantId, row);
    return {
      organisation_id: tenantId,
      plan_key: (row && isPlanKey(row.plan_key) ? row.plan_key : 'free') as PlanKey,
      payment: e.payment,
      asset_limit: row?.asset_limit ?? null,
      user_limit: row?.user_limit ?? null,
      addons: (row?.addons ?? []) as AddonKey[],
      contract_start: isoDate(row?.contract_start ?? null),
      contract_end: isoDate(row?.contract_end ?? null),
      grace_days: row?.grace_days ?? null,
      note: row?.note ?? null,
      signup_email: row?.signup_email ?? null,
      storage_limit_bytes:
        row?.storage_limit_bytes === null || row?.storage_limit_bytes === undefined
          ? null
          : Number(row.storage_limit_bytes),
      audit_retention_months: row?.audit_retention_months ?? null,
      effective: {
        plan: { key: e.plan.key, name: e.plan.name },
        lapsed: e.lapsed,
        grace_ends_on: e.contract?.graceEndsOn ?? null,
        limits: { ...e.limits, storage_bytes: e.quotas.storageBytes },
        features: { ...e.features },
        storage_bytes: e.quotas.storageBytes,
        audit_retention_months: Math.min(
          e.quotas.auditRetentionMonths,
          this.config.AUDIT_LOG_RETENTION_MONTHS,
        ),
      },
      usage: usage
        ? {
            storage_bytes: usage.storageBytes,
            audit_retention_in_force_months: usage.retention.in_force_months,
            audit_retention_pending: usage.retention.pending,
          }
        : null,
      updated_at: row?.updated_at.toISOString() ?? null,
      updated_by: row?.updated_by ?? null,
      subscription: subscriptionDto(sub),
    };
  }

  async get(tenantId: string) {
    const { row, sub } = await operatorTx(this.db, async (trx) => {
      await this.directoryExists(trx, tenantId);
      return {
        row: await trx.tenant_plan.findUnique({
          where: { tenant_id: tenantId },
          select: PLAN_SELECT,
        }),
        sub: await newestSubscription(trx, tenantId),
      };
    });
    return this.detail(tenantId, row, sub, await this.usage(tenantId, row));
  }

  /** Field errors of a plan update the schema cannot see (combinations). */
  private check(body: PlanUpdateBody): void {
    const errors: Array<{ pointer: string; message: string; code: string }> = [];
    const def = PLANS[body.plan_key];
    for (const [i, addon] of (body.addons ?? []).entries()) {
      if (!def.addonsAllowed.includes(addon)) {
        errors.push({
          pointer: `/addons/${i}`,
          message: `The ${def.name} plan takes no ${addon} add-on (SAML: Pro; Enterprise includes it).`,
          code: 'not-allowed',
        });
      }
    }
    if (body.contract_start && body.contract_end && body.contract_end < body.contract_start) {
      errors.push({
        pointer: '/contract_end',
        message: 'The contract cannot end before it starts.',
        code: 'invalid',
      });
    }
    if (body.payment === 'card' && !['starter', 'pro'].includes(body.plan_key)) {
      errors.push({
        pointer: '/payment',
        message:
          'Only Starter and Pro are paid by card; Enterprise is invoiced, Free costs nothing.',
        code: 'invalid',
      });
    }
    if (body.payment === 'invoiced' && body.plan_key === 'free') {
      errors.push({
        pointer: '/payment',
        message: 'Free costs nothing: choose "none".',
        code: 'invalid',
      });
    }
    if (errors.length > 0) throw problem.validation(errors);
  }

  /** The Plan action: replaces the organisation's plan settings, audited with before and after. */
  async set(tenantId: string, body: PlanUpdateBody, operator: OperatorContext, client: ClientInfo) {
    const info = { ip: client.ip, userAgent: client.userAgent };
    try {
      this.check(body);
      const { before, after } = await operatorTx(this.db, async (trx) => {
        await this.directoryExists(trx, tenantId);
        const before = await trx.tenant_plan.findUnique({
          where: { tenant_id: tenantId },
          select: PLAN_SELECT,
        });
        const contractEnd = toDate(body.contract_end);
        const endChanged = isoDate(before?.contract_end ?? null) !== isoDate(contractEnd);
        const values = {
          plan_key: body.plan_key,
          payment: body.payment,
          asset_limit: body.asset_limit ?? null,
          user_limit: body.user_limit ?? null,
          addons: [...new Set(body.addons ?? [])],
          contract_start: toDate(body.contract_start),
          contract_end: contractEnd,
          grace_days: body.grace_days ?? null,
          note: body.note ?? null,
          storage_limit_bytes:
            body.storage_limit_bytes === null || body.storage_limit_bytes === undefined
              ? null
              : BigInt(body.storage_limit_bytes),
          audit_retention_months: body.audit_retention_months ?? null,
          // a new end date starts the reminders and the lapse record again
          ...(endChanged ? { reminders_sent: [], lapse_recorded_at: null } : {}),
          updated_at: new Date(),
          updated_by: operator.email,
        };
        const after = await trx.tenant_plan.upsert({
          where: { tenant_id: tenantId },
          create: { tenant_id: tenantId, ...values },
          update: values,
          select: PLAN_SELECT,
        });
        await this.audit.record(
          {
            action: 'operator.organisation.plan_set',
            operatorId: operator.operatorId,
            subject: operator.email,
            tenantId,
            client: info,
            detail: {
              before: before ? auditView(before) : { plan_key: 'free', plan_row: false },
              after: auditView(after),
            },
          },
          trx,
        );
        return { before, after };
      });
      void before;
      this.source.invalidate(tenantId);
      const sub = await operatorTx(this.db, (trx) => newestSubscription(trx, tenantId));
      return this.detail(tenantId, after, sub, await this.usage(tenantId, after));
    } catch (err) {
      await this.audit
        .record({
          action: 'operator.organisation.plan_set',
          outcome: 'failed',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId,
          client: info,
          detail: {
            plan_key: body.plan_key,
            error: err instanceof ApiProblem ? err.code : 'internal',
          },
        })
        .catch((e: unknown) => this.logger.error(`operator audit write failed: ${String(e)}`));
      throw err;
    }
  }

  // ------------------------------------------------------------------- second Free organisations

  async waiting() {
    const rows = await operatorTx(this.db, async (trx) => {
      const requests = await trx.signup_request.findMany({
        where: { status: { in: ['needs_approval', 'approval_requested'] } },
        orderBy: [
          { approval_requested_at: { sort: 'desc', nulls: 'last' } },
          { verified_at: 'desc' },
        ],
        select: {
          id: true,
          email: true,
          display_name: true,
          organisation_name: true,
          status: true,
          source: true,
          verified_at: true,
          approval_requested_at: true,
        },
        take: 200,
      });
      const emails = [...new Set(requests.map((r) => r.email))];
      const free =
        emails.length === 0
          ? []
          : await trx.$queryRaw<Array<{ email: string; id: string; name: string; slug: string }>>`
              select p.signup_email as email, d.tenant_id::text as id,
                     coalesce(v.name, d.slug) as name, d.slug
                from identity.tenant_plan p
                join identity.tenant_directory d on d.tenant_id = p.tenant_id
                left join identity.tenant_overview v on v.tenant_id = p.tenant_id
               where p.plan_key = 'free' and p.signup_email = any(${emails}::text[])
               order by d.created_at`;
      return { requests, free };
    });
    return {
      data: rows.requests.map((r) => ({
        id: r.id,
        email: r.email,
        display_name: r.display_name,
        // ED-78 (2026-12-09): a waiting request always names its organisation (the second step sets it)
        organisation_name: r.organisation_name ?? '',
        status: r.status as 'needs_approval' | 'approval_requested',
        source: r.source as 'public' | 'in_app',
        verified_at: r.verified_at?.toISOString() ?? null,
        approval_requested_at: r.approval_requested_at?.toISOString() ?? null,
        free_organisations: rows.free
          .filter((f) => f.email === r.email)
          .map((f) => ({ id: f.id, name: f.name, slug: f.slug })),
      })),
    };
  }

  /** Approves one more Free organisation for an email; a waiting sign-up of it gets a fresh link to finish. */
  async approve(body: FreeApprovalBody, operator: OperatorContext, client: ClientInfo) {
    const email = body.email.trim().toLowerCase();
    const id = uuidv7();
    const approval = await operatorTx(this.db, async (trx) => {
      const created = await trx.free_org_approval.create({
        data: { id, email, approved_by: operator.operatorId, note: body.note ?? null },
        select: { id: true, email: true, approved_at: true, note: true },
      });
      await this.audit.record(
        {
          action: 'operator.signup.free_approved' satisfies OperatorAction,
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { email, ...(body.note ? { note: body.note } : {}) },
        },
        trx,
      );
      return created;
    });
    // the system side, on the sign-in pool: a waiting sign-up of this email gets a fresh link by mail
    const notified = await this.signups.resumeAfterApproval(email).catch((err: unknown) => {
      this.logger.error(`could not mail the approved sign-up: ${String(err)}`);
      return false;
    });
    return {
      id: approval.id,
      email: approval.email,
      approved_at: approval.approved_at.toISOString(),
      note: approval.note,
      notified,
    };
  }

  // --------------------------------------------------------------- paid but unfinished sign-ups (ED-81)

  /**
   * Razorpay subscriptions paid for a sign-up or an in-app creation whose organisation does not exist (yet): the ones
   * still waiting (the sweep cancels and refunds them after `BILLING_UNFINISHED_SIGNUP_DAYS`), the ones swept, and
   * the refunds left to an operator (`refund_status = manual` until resolved). Newest first; no payer email.
   */
  async unfinished() {
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<
          Array<{
            id: string;
            subscription_id: string;
            plan_key: string;
            billing_interval: string;
            source: string;
            verified_at: Date;
            abandoned_at: Date | null;
            status: string;
            refund_status: string | null;
            refund_id: string | null;
            refund_note: string | null;
            resolved_at: Date | null;
            resolved_by: string | null;
          }>
        >`
        select id::text as id, subscription_id, plan_key, billing_interval,
               case when signup_id is not null then 'signup' else 'in_app' end as source, verified_at, abandoned_at,
               status, refund_status, refund_id, refund_note, resolved_at, resolved_by
          from identity.billing_subscription
         where tenant_id is null and verified_at is not null
         order by (refund_status = 'manual' and resolved_at is null) desc nulls last, verified_at desc
         limit 200`,
    );
    const days = this.config.BILLING_UNFINISHED_SIGNUP_DAYS;
    return {
      sweep_after_days: days,
      refund: this.config.BILLING_UNFINISHED_REFUND,
      data: rows.map((r) => ({
        id: r.id,
        subscription_id: r.subscription_id,
        plan: r.plan_key,
        interval: r.billing_interval,
        source: r.source as 'signup' | 'in_app',
        paid_at: r.verified_at.toISOString(),
        sweep_on: new Date(r.verified_at.getTime() + days * 86_400_000).toISOString().slice(0, 10),
        state: (r.abandoned_at === null
          ? 'waiting'
          : r.refund_status === 'manual' && r.resolved_at === null
            ? 'refund_to_do'
            : r.refund_status === null
              ? 'cancelling'
              : 'done') as 'waiting' | 'cancelling' | 'refund_to_do' | 'done',
        cancelled_at: r.abandoned_at?.toISOString() ?? null,
        refund_status: r.refund_status as 'refunded' | 'manual' | 'not_needed' | null,
        refund_id: r.refund_id,
        refund_note: r.refund_note,
        resolved_at: r.resolved_at?.toISOString() ?? null,
        resolved_by: r.resolved_by,
      })),
    };
  }

  /** An operator refunded a swept sign-up by hand (Razorpay dashboard): the task is done; audited. */
  async resolveUnfinished(
    id: string,
    body: UnfinishedResolveBody,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    await operatorTx(this.db, async (trx) => {
      const rows = await trx.$queryRaw<
        Array<{ subscription_id: string; refund_status: string | null; resolved_at: Date | null }>
      >`
        select subscription_id, refund_status, resolved_at from identity.billing_subscription
         where id = ${id}::uuid and tenant_id is null and abandoned_at is not null for update`;
      const row = rows[0];
      if (!row) throw problem.notFound('No swept sign-up with this id.');
      if (row.refund_status !== 'manual' || row.resolved_at !== null) {
        throw problem.conflict('This sign-up has no refund left to do.');
      }
      await trx.$executeRaw`
        update identity.billing_subscription
           set resolved_at = now(), resolved_by = ${operator.email}
         where id = ${id}::uuid and resolved_at is null`;
      await this.audit.record(
        {
          action: 'operator.billing.unfinished_signup_resolved',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: {
            subscription_id: row.subscription_id,
            ...(body.note ? { note: body.note } : {}),
          },
        },
        trx,
      );
    });
    return this.unfinished();
  }

  // -------------------------------------------------------------------------------------- funnel

  async funnel(days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const counts = await operatorTx(this.db, async (trx) => {
      const events = await trx.$queryRaw<Array<{ event: string; n: number }>>`
        select event, count(*)::int as n from identity.signup_funnel where at >= ${since}
         group by event`;
      const [activation] = await trx.$queryRaw<
        Array<{ first_asset: number; hundred_assets: number; first_label_printed: number }>
      >`
        select count(v.first_asset_at)::int as first_asset,
               count(v.hundred_assets_at)::int as hundred_assets,
               count(v.first_label_printed_at)::int as first_label_printed
          from identity.signup_funnel f
          join identity.tenant_overview v on v.tenant_id = f.tenant_id
         where f.event = 'organisation_created' and f.at >= ${since}`;
      return { events, activation };
    });
    const of = (event: string) => counts.events.find((e) => e.event === event)?.n ?? 0;
    return {
      days,
      since: since.toISOString(),
      counts: {
        signup_started: of('signup_started'),
        email_verified: of('email_verified'),
        organisation_created: of('organisation_created'),
        checkout_completed: of('checkout_completed'),
        first_asset: counts.activation?.first_asset ?? 0,
        hundred_assets: counts.activation?.hundred_assets ?? 0,
        first_label_printed: counts.activation?.first_label_printed ?? 0,
      },
    };
  }
}

/** The settings of a plan row as the operator audit log keeps them (no sign-up email). */
function auditView(row: FullPlanRow) {
  return {
    plan_key: row.plan_key,
    payment: row.payment,
    asset_limit: row.asset_limit,
    user_limit: row.user_limit,
    addons: row.addons,
    contract_start: isoDate(row.contract_start),
    contract_end: isoDate(row.contract_end),
    grace_days: row.grace_days,
    note: row.note,
    storage_limit_bytes: row.storage_limit_bytes === null ? null : Number(row.storage_limit_bytes),
    audit_retention_months: row.audit_retention_months,
  };
}
