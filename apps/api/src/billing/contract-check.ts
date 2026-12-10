import { uuidv7 } from '../ids/uuidv7.js';
import { Prisma, type TenancyService } from '../tenancy/index.js';
import type { ControlPlaneMail } from './control-plane-mailer.js';

export const CONTRACT_CHECK_JOB = 'billing.contract-check';

const DAY_MS = 86_400_000;

export interface ContractRow {
  tenant_id: string;
  plan_key: string;
  /** `card`: a Razorpay plan in its grace after a failed payment or the end of its subscription (ED-79). */
  payment: string;
  contract_end: Date;
  grace_days: number | null;
  reminders_sent: number[];
  lapse_recorded_at: Date | null;
  name: string | null;
  slug: string;
}

export interface ContractDecision {
  /** Reminder days due now (not sent yet for this end date); the mail is sent once for the smallest. */
  remind: number[];
  lapse: boolean;
  daysLeft: number;
}

/**
 * What the daily contract job does for one plan row (pure, for the unit tests): a reminder when the contract ends
 * within one of the reminder days (30, 7) not mailed yet for this end date; the lapse, once, when the end (inclusive)
 * and the grace have passed. A reminder day already overtaken (a contract set 5 days before its end) is marked sent
 * together with the one that is due, so a late start sends one mail, not several.
 */
export function decideContract(
  row: Pick<ContractRow, 'contract_end' | 'grace_days' | 'reminders_sent' | 'lapse_recorded_at'>,
  now: Date,
  reminderDays: readonly number[],
  defaultGraceDays: number,
): ContractDecision {
  const endsAt = row.contract_end.getTime() + DAY_MS;
  // whole days from today (UTC) to the end day: 0 = it ends today, negative = it has ended
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysLeft = Math.round((row.contract_end.getTime() - today) / DAY_MS);
  const graceEndsAt = endsAt + (row.grace_days ?? defaultGraceDays) * DAY_MS;
  const remind =
    daysLeft >= 0
      ? reminderDays.filter((d) => daysLeft <= d && !row.reminders_sent.includes(d))
      : [];
  const lapse = row.lapse_recorded_at === null && now.getTime() >= graceEndsAt;
  return { remind, lapse, daysLeft };
}

export interface ContractCheckDeps {
  /** A pool of the operator role (`app_operator`): plan rows, operator accounts, the operator audit log. */
  db: TenancyService;
  mail: (to: string, mail: ControlPlaneMail) => Promise<boolean>;
  reminderDays: readonly number[];
  defaultGraceDays: number;
  consoleUrl: string;
  now?: Date;
}

/**
 * The daily contract job of operator-managed plans (M6-BILL-05, decision 31; ED-77), run by the scheduler on the
 * operator role: reminds the operators (every active operator account, by mail, and an `operator.organisation.
 * contract_reminder` entry in the operator audit log) 30 and 7 days before a contract ends, and records the lapse
 * (`operator.organisation.plan_lapsed`, a mail) once the end and its grace have passed. The lapse itself needs no
 * job: the entitlement source gives the Free limits from that moment on every read.
 */
export async function runContractCheck(
  deps: ContractCheckDeps,
): Promise<{ reminded: number; lapsed: number }> {
  const now = deps.now ?? new Date();
  const rows = await deps.db.withPreTenantTx(
    (trx) =>
      trx.$queryRaw<ContractRow[]>`
        select p.tenant_id::text as tenant_id, p.plan_key, p.payment, p.contract_end, p.grace_days, p.reminders_sent,
               p.lapse_recorded_at, v.name, d.slug
          from identity.tenant_plan p
          join identity.tenant_directory d on d.tenant_id = p.tenant_id
          left join identity.tenant_overview v on v.tenant_id = p.tenant_id
         where p.contract_end is not null and p.lapse_recorded_at is null
         order by p.contract_end`,
  );
  if (rows.length === 0) return { reminded: 0, lapsed: 0 };
  const operators = await deps.db.withPreTenantTx((trx) =>
    trx.operator_account.findMany({ where: { status: 'active' }, select: { email: true } }),
  );
  let reminded = 0;
  let lapsed = 0;
  for (const row of rows) {
    // a card plan's end is the payment provider's (ED-79): no contract reminders, only the lapse is recorded
    const card = row.payment === 'card';
    const decision = decideContract(row, now, card ? [] : deps.reminderDays, deps.defaultGraceDays);
    const org = row.name ?? row.slug;
    const end = row.contract_end.toISOString().slice(0, 10);
    if (decision.remind.length > 0) {
      const days = Math.min(...decision.remind);
      await deps.db.withPreTenantTx(async (trx) => {
        await trx.tenant_plan.update({
          where: { tenant_id: row.tenant_id },
          data: { reminders_sent: [...new Set([...row.reminders_sent, ...decision.remind])] },
          select: { tenant_id: true },
        });
        await audit(trx, 'operator.organisation.contract_reminder', row.tenant_id, {
          days,
          days_left: decision.daysLeft,
          contract_end: end,
        });
      });
      for (const op of operators) {
        await deps.mail(op.email, {
          title:
            decision.daysLeft === 0
              ? `Contract of ${org} ends today`
              : `Contract of ${org} ends in ${decision.daysLeft} day${decision.daysLeft === 1 ? '' : 's'}`,
          body: `The ${row.plan_key} plan of "${org}" (${row.slug}) ends on ${end}. Renew it in the operator console (Plan), or it falls back to the Free limits after the grace period.`,
          url: deps.consoleUrl,
          ctaLabel: 'Open the operator console',
        });
      }
      reminded++;
    }
    if (decision.lapse) {
      await deps.db.withPreTenantTx(async (trx) => {
        await trx.tenant_plan.update({
          where: { tenant_id: row.tenant_id },
          data: { lapse_recorded_at: now },
          select: { tenant_id: true },
        });
        await audit(trx, 'operator.organisation.plan_lapsed', row.tenant_id, {
          plan_key: row.plan_key,
          contract_end: end,
          ...(card ? { payment: 'card' } : {}),
        });
      });
      for (const op of operators) {
        await deps.mail(op.email, {
          title: `${org} is now on the Free limits`,
          body: card
            ? `The card payments of "${org}" (${row.slug}) stopped on ${end} (a failed renewal or a cancelled Razorpay subscription) and the grace period has passed, so the Free limits apply. Its data is untouched. The organisation's administrators can choose a plan again in Settings > Plan and billing.`
            : `The contract of "${org}" (${row.slug}) ended on ${end} and its grace period has passed, so the Free limits apply. Its data is untouched. Set a new contract end in the operator console (Plan) to restore the plan.`,
          url: deps.consoleUrl,
          ctaLabel: 'Open the operator console',
        });
      }
      lapsed++;
    }
  }
  return { reminded, lapsed };
}

async function audit(
  trx: Parameters<Parameters<TenancyService['withPreTenantTx']>[0]>[0],
  action: string,
  tenantId: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await trx.operator_audit.create({
    data: {
      id: uuidv7(),
      action,
      outcome: 'succeeded',
      operator_id: null,
      subject: 'scheduler',
      tenant_id: tenantId,
      detail: detail as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
}
