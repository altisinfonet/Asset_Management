import { Inject, Injectable } from '@nestjs/common';
import { currentRequestId } from '../context/request-context.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { DEFAULT_LIMIT, nextTsIdCursor, readTsIdCursor } from '../platform/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';

/** What an operator did (identity.operator_audit.action). */
export type OperatorAction =
  | 'operator.login'
  | 'operator.logout'
  | 'operator.organisation.create'
  | 'operator.organisation.resend_invitation'
  | 'operator.organisation.suspend'
  | 'operator.organisation.reactivate'
  // M6 (ED-77, ED-78): the Plan action, and the scheduler's contract job
  | 'operator.organisation.plan_set'
  // a second Free organisation approved: no longer written since 0.6.7 (ED-78 amendment of 2026-12-11); older
  // entries keep it
  | 'operator.signup.free_approved'
  | 'operator.organisation.contract_reminder'
  | 'operator.organisation.plan_lapsed'
  // M6-BILL-01/03 (ED-79): written by the sign-in pool when Razorpay changed a plan (a verified payment; a failed,
  // recovered or cancelled subscription)
  | 'operator.organisation.plan_checkout'
  | 'operator.organisation.plan_payment'
  // M6-BILL-03 (ED-81): the sweep of paid but unfinished sign-ups (the scheduler) and an operator's refund by hand
  | 'operator.billing.unfinished_signup_swept'
  | 'operator.billing.unfinished_signup_resolved'
  // M6-TOPS-04 (ED-82): the support console (`operator.support.request` is written by the api's sign-in pool for
  // every request of a support session)
  | 'operator.support.session_started'
  | 'operator.support.session_ended';

export interface OperatorAuditEntry {
  action: OperatorAction;
  outcome?: 'succeeded' | 'failed';
  operatorId?: string | null;
  /** The operator's email; for a failed sign-in, the email that was tried. */
  subject?: string | null;
  tenantId?: string | null;
  client?: { ip: string | null; userAgent: string | null } | null;
  detail?: Record<string, unknown>;
}

/**
 * The control-plane operator audit log (M4-TOPS-01, ED-58): every operator action and every sign-in attempt,
 * with the operator, the action, the organisation, the time and the IP. Append-only for `app_operator` (SELECT
 * and INSERT only). Never the tenant audit log: an organisation's own log is written separately, as the system,
 * where the action changed something inside it (the resent invitation).
 */
@Injectable()
export class OperatorAuditService {
  constructor(@Inject(OPERATOR_DB) private readonly db: OperatorDb) {}

  /** Writes inside `trx` (an operator transaction) when given, otherwise in its own transaction. */
  async record(entry: OperatorAuditEntry, trx?: Tx): Promise<void> {
    const write = (t: Tx) =>
      t.operator_audit.create({
        data: {
          id: uuidv7(),
          action: entry.action,
          outcome: entry.outcome ?? 'succeeded',
          operator_id: entry.operatorId ?? null,
          subject: entry.subject?.slice(0, 320) ?? null,
          tenant_id: entry.tenantId ?? null,
          ip: entry.client?.ip ?? null,
          user_agent: entry.client?.userAgent ?? null,
          request_id: currentRequestId() ?? null,
          detail: (entry.detail ?? {}) as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
    if (trx) await write(trx);
    else await operatorTx(this.db, write);
  }

  /** `GET /v1/operator/audit-events`: newest first, keyset on (at, id). */
  async list(query: { cursor?: string; limit?: number; organisation_id?: string }) {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const tenantId = query.organisation_id ?? null;
    const { binding, after } = readTsIdCursor(query.cursor, { organisation_id: tenantId });
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<
          Array<{
            id: string;
            k0: string;
            at: Date;
            operator_id: string | null;
            operator_email: string | null;
            action: string;
            outcome: string;
            tenant_id: string | null;
            organisation_name: string | null;
            ip: string | null;
            detail: Record<string, unknown>;
          }>
        >`
        select a.id::text as id,
               to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"') as k0,
               a.at, a.operator_id::text as operator_id,
               coalesce(o.email, a.subject) as operator_email,
               a.action, a.outcome, a.tenant_id::text as tenant_id,
               v.name as organisation_name, host(a.ip) as ip, a.detail
          from identity.operator_audit a
          left join identity.operator_account o on o.id = a.operator_id
          left join identity.tenant_overview v on v.tenant_id = a.tenant_id
         where (${tenantId}::uuid is null or a.tenant_id = ${tenantId}::uuid)
           and (${after?.ts ?? null}::timestamptz is null
                or (a.at, a.id) < (${after?.ts ?? null}::timestamptz, ${after?.id ?? null}::uuid))
         order by a.at desc, a.id desc
         limit ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const hasMore = rows.length > limit && last !== undefined;
    return {
      data: page.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        operator_id: r.operator_id,
        operator_email: r.operator_email,
        action: r.action,
        outcome: r.outcome,
        organisation_id: r.tenant_id,
        organisation_name: r.organisation_name,
        ip: r.ip,
        detail: r.detail ?? {},
      })),
      page: {
        next_cursor: hasMore ? nextTsIdCursor(binding, { k0: last.k0, k1: last.id }) : null,
        has_more: hasMore,
      },
    };
  }
}
