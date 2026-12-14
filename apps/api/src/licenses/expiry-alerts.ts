import { Inject, Injectable } from '@nestjs/common';
import { diffRecords } from '../audit/index.js';
import type { AuthContext } from '../auth/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import type { TenantJobContext } from '../jobs/index.js';
import { type IfMatch, assertIfMatch, etagFor, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { Prisma, TenancyService, tenantToday, type Tx } from '../tenancy/index.js';
import { expiryAlertSettingsSchema, type ExpiryAlertSettingsInput } from './schemas.js';

/** Queue name (src/jobs/catalogue.ts). */
export const EXPIRY_ALERTS_JOB = 'expiry.alerts';

export interface ExpiryAlertSettings {
  license_days: number[];
  warranty_days: number[];
}

export const DEFAULT_EXPIRY_ALERT_SETTINGS: ExpiryAlertSettings = {
  license_days: [60, 30, 7],
  warranty_days: [30],
};

const sorted = (v: number[]): number[] => [...v].sort((a, b) => b - a);

/** Reads `app.tenant.settings.expiry_alerts` defensively (a free-form jsonb object). */
export function parseExpiryAlertSettings(raw: unknown): ExpiryAlertSettings {
  const parsed = expiryAlertSettingsSchema.safeParse(raw && typeof raw === 'object' ? raw : {});
  if (!parsed.success) return DEFAULT_EXPIRY_ALERT_SETTINGS;
  return {
    license_days: sorted(parsed.data.license_days ?? DEFAULT_EXPIRY_ALERT_SETTINGS.license_days),
    warranty_days: sorted(parsed.data.warranty_days ?? DEFAULT_EXPIRY_ALERT_SETTINGS.warranty_days),
  };
}

/**
 * The lead time whose alert is due for something that ends in `daysLeft` days: the SMALLEST lead time that is at
 * least `daysLeft` (with 60/30/7, 25 days left is the 30-day alert, 5 days the 7-day one); null when it is further
 * away than every lead time or already past (`daysLeft < 0`). A subject seen first at 25 days gets the 30-day alert
 * only, never the 60-day one too.
 */
export function dueLead(leads: readonly number[], daysLeft: number): number | null {
  if (daysLeft < 0) return null;
  let best: number | null = null;
  for (const lead of leads) if (lead >= daysLeft && (best === null || lead < best)) best = lead;
  return best;
}

/** Organisation-wide expiry alert settings (M5-LIC-03), stored next to the other settings, versioned with the tenant. */
@Injectable()
export class ExpiryAlertSettingsService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
  ) {}

  async read(trx: Tx): Promise<ExpiryAlertSettings> {
    const tenant = await trx.tenant.findFirstOrThrow({ select: { settings: true } });
    return parseExpiryAlertSettings(
      (tenant.settings as Record<string, unknown> | null)?.expiry_alerts,
    );
  }

  async get(auth: AuthContext): Promise<{ data: ExpiryAlertSettings; version: number }> {
    return this.tx(auth, async (trx) => {
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { settings: true, version: true },
      });
      return {
        data: parseExpiryAlertSettings(
          (tenant.settings as Record<string, unknown> | null)?.expiry_alerts,
        ),
        version: tenant.version,
      };
    });
  }

  async put(
    auth: AuthContext,
    ifMatch: IfMatch,
    input: ExpiryAlertSettingsInput,
  ): Promise<{ data: ExpiryAlertSettings; version: number }> {
    return this.tx(auth, async (trx) => {
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { id: true, version: true, settings: true },
      });
      assertIfMatch(ifMatch, tenant.version);
      const settings = (tenant.settings as Record<string, unknown> | null) ?? {};
      const before = parseExpiryAlertSettings(settings.expiry_alerts);
      const next = parseExpiryAlertSettings(input);
      const updated = await trx.tenant.updateMany({
        where: { id: tenant.id, version: tenant.version },
        data: {
          settings: { ...settings, expiry_alerts: { ...next } } as Prisma.InputJsonObject,
        },
      });
      if (updated.count === 0) {
        const now = await trx.tenant.findFirst({ select: { version: true } });
        throw problem.preconditionFailed(
          `The settings have changed (current ETag ${etagFor(now?.version ?? 0)}). Re-read them and retry.`,
        );
      }
      const after = await trx.tenant.findFirstOrThrow({ select: { version: true } });
      const diff = diffRecords({ ...before }, { ...next });
      await this.audit.write(trx, {
        action: 'tenant_settings.expiry_alerts_updated',
        entityType: 'tenant_settings',
        entityId: tenant.id,
        before: diff.before,
        after: diff.after,
      });
      await this.outbox.publish(trx, {
        type: 'tenant_settings.expiry_alerts_updated',
        aggregateType: 'tenant_settings',
        aggregateId: tenant.id,
        payload: { version: after.version },
      });
      return { data: next, version: after.version };
    });
  }

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }
}

/** Subjects handled per kind and run; a bigger backlog is drained over the following runs. */
const BATCH = 5000;

interface Candidate {
  id: string;
  expires_on: Date;
  days_left: number;
}

export interface ExpiryAlertsResult {
  today: string;
  licenses: number;
  warranties: number;
}

/**
 * `expiry.alerts` { tenantId } (daily, per tenant, from the scheduler; M5-LIC-03, ED-66): raises
 * `license.expiring` for every live licence and `asset.warranty_expiring` for every live asset whose date is
 * within a lead time of the settings, ONCE per subject, expiry date and lead time. "Once" is a database fact:
 * the alert is first written to `app.expiry_alert` under a unique index and only the run that inserted the row
 * emits the event (retries, two runs in a day and two scheduler replicas cannot alert twice); a new expiry date
 * re-arms the alerts. The notification types default to in-app plus the daily email digest.
 *
 * The day is the organisation's day (its time zone, ED-84); `today` is a parameter so tests and the CLI can move the
 * clock. The worker runs it once per organisation and local day from 08:00 local (`claimDailyRun`).
 */
@Injectable()
export class ExpiryAlerts {
  constructor(
    private readonly settings: ExpiryAlertSettingsService,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
  ) {}

  async run(
    _payload: { tenantId: string },
    ctx: Pick<TenantJobContext, 'tx'> & { logger?: TenantJobContext['logger'] },
    today?: string,
  ): Promise<ExpiryAlertsResult> {
    const day = today ?? (await tenantToday(ctx.tx));
    return runExpiryAlerts(ctx.tx, this.outbox, await this.settings.read(ctx.tx), day).then((r) => {
      ctx.logger?.info(r, 'expiry alerts raised');
      return r;
    });
  }
}

/** The job's work, usable without Nest (the CLI `alerts:expiry`). */
export async function runExpiryAlerts(
  tx: Tx,
  outbox: OutboxPublisher,
  settings: ExpiryAlertSettings,
  today: string,
): Promise<ExpiryAlertsResult> {
  let licenses = 0;
  let warranties = 0;
  const licenseMax = Math.max(-1, ...settings.license_days);
  if (licenseMax >= 0) {
    const rows = await tx.$queryRaw<Candidate[]>`
      select l.id, l.expiration_date as expires_on, (l.expiration_date - ${today}::date) as days_left
        from app.license l
       where l.archived_at is null and l.expiration_date is not null
         and l.expiration_date between ${today}::date and ${today}::date + ${licenseMax}::int
       order by l.expiration_date, l.id
       limit ${BATCH}`;
    for (const r of rows) {
      if (await raise(tx, outbox, 'license', r, settings.license_days, today)) licenses += 1;
    }
  }
  const warrantyMax = Math.max(-1, ...settings.warranty_days);
  if (warrantyMax >= 0) {
    const rows = await tx.$queryRaw<Candidate[]>`
      select a.id, a.warranty_end as expires_on, (a.warranty_end - ${today}::date) as days_left
        from app.asset a
       where a.archived_at is null and a.warranty_end is not null
         and a.warranty_end between ${today}::date and ${today}::date + ${warrantyMax}::int
       order by a.warranty_end, a.id
       limit ${BATCH}`;
    for (const r of rows) {
      if (await raise(tx, outbox, 'asset_warranty', r, settings.warranty_days, today))
        warranties += 1;
    }
  }
  return { today, licenses, warranties };
}

async function raise(
  tx: Tx,
  outbox: OutboxPublisher,
  subject: 'license' | 'asset_warranty',
  r: Candidate,
  leads: readonly number[],
  today: string,
): Promise<boolean> {
  const daysLeft = Number(r.days_left);
  const lead = dueLead(leads, daysLeft);
  if (lead === null) return false;
  const expiresOn = r.expires_on.toISOString().slice(0, 10);
  const inserted = await tx.$queryRaw<Array<{ id: string }>>`
    insert into app.expiry_alert (id, tenant_id, subject_type, subject_id, expires_on, lead_days, alert_date)
    values (${uuidv7()}::uuid, nullif(current_setting('app.tenant_id', true), '')::uuid, ${subject}::text,
            ${r.id}::uuid, ${expiresOn}::date, ${lead}::int, ${today}::date)
    on conflict do nothing
    returning id`;
  if (inserted.length === 0) return false;
  await outbox.publish(tx, {
    type: subject === 'license' ? 'license.expiring' : 'asset.warranty_expiring',
    aggregateType: subject === 'license' ? 'license' : 'asset',
    aggregateId: r.id,
    payload: {
      ...(subject === 'license' ? { licenseId: r.id } : { assetId: r.id }),
      expiresOn,
      leadDays: lead,
      daysLeft,
      alertDate: today,
    },
  });
  return true;
}
