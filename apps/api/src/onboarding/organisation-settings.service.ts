import { Inject, Injectable } from '@nestjs/common';
import { diffRecords } from '../audit/index.js';
import type { AuthContext } from '../auth/index.js';
import { type IfMatch, assertIfMatch, etagFor, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { TenancyService, type Tx } from '../tenancy/index.js';
import type { OrganisationSettingsInput } from './schemas.js';
import { availableLanguages } from '../languages/index.js';

export interface OrganisationSettings {
  name: string;
  base_currency: string;
  /** ED-84: the organisation's IANA time zone (its day and the hour of its daily mails). */
  time_zone: string;
  /** [LOCALE] ED-87: the organisation's default language and regional format (each person may choose their own). */
  language: string;
  locale: string;
  // [ORG-INTL] BEGIN 0.8.0 (ED-86)
  /** ISO 3166-1 alpha-2: the starting point of the defaults; shown to the operator. */
  country: string;
  /** ISO day number, 1 Monday ... 7 Sunday: the weeks of the Reports overview. */
  first_day_of_week: number;
  /** 1-12: the financial year of the depreciation report and the financial-year report periods. */
  financial_year_start_month: number;
  // [ORG-INTL] END
}

/** The `app.tenant` columns behind {@link OrganisationSettings}, all read and written the same way. */
const SETTINGS_SELECT = {
  name: true,
  base_currency: true,
  time_zone: true,
  // [ORG-INTL] 0.8.0 (ED-86)
  country: true,
  first_day_of_week: true,
  financial_year_start_month: true,
  // [LOCALE] 0.8.0 (ED-87)
  language: true,
  locale: true,
} as const;

/**
 * The organisation's own name and currency (M4-TOPS-03, ED-60): the first steps of the set-up guide and
 * Settings > Organisation. Stored on `app.tenant` and versioned with the tenant row (`ETag` / `If-Match`, like the
 * custody and file settings). Changing the currency changes what new costs and imports default to; amounts already
 * recorded keep their own currency (every cost carries one) and are never converted. The time zone (ED-84) moves the
 * organisation's day (today, overdue, the days of reports) and the hour of its daily mails at once; stored times are
 * not changed, only how they are read. Since 0.8.0 (ED-86) also its country, first day of the week and financial
 * year start: each changes how reports group days, never stored data; changing the country changes no other setting
 * (the web form proposes the country's defaults, the administrator saves them).
 */
@Injectable()
export class OrganisationSettingsService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
  ) {}

  private tx<T>(auth: AuthContext, fn: (trx: Tx) => Promise<T>): Promise<T> {
    return this.tenancy.withTenantTx({ tenantId: auth.tenantId, actorId: auth.principalId }, fn);
  }

  async get(auth: AuthContext): Promise<{ data: OrganisationSettings; version: number }> {
    return this.tx(auth, async (trx) => {
      const { version, ...data } = await trx.tenant.findFirstOrThrow({
        select: { ...SETTINGS_SELECT, version: true },
      });
      return { data, version };
    });
  }

  async put(
    auth: AuthContext,
    ifMatch: IfMatch,
    input: OrganisationSettingsInput,
  ): Promise<{ data: OrganisationSettings; version: number }> {
    return this.tx(auth, async (trx) => {
      const { id, version, ...before } = await trx.tenant.findFirstOrThrow({
        select: { ...SETTINGS_SELECT, id: true, version: true },
      });
      assertIfMatch(ifMatch, version);
      // [LOCALE] ED-87: a language is chosen only when the operator switched it on
      if (input.language && !(await availableLanguages(trx)).includes(input.language)) {
        throw problem.validation([
          {
            pointer: '/language',
            code: 'language-not-available',
            message: 'This language is not available yet.',
          },
        ]);
      }
      const next: OrganisationSettings = {
        name: input.name,
        base_currency: input.base_currency,
        // left out (a client from before 0.6.9): unchanged
        time_zone: input.time_zone ?? before.time_zone,
        // [ORG-INTL] left out (a client from before 0.8.0): unchanged
        country: input.country ?? before.country,
        first_day_of_week: input.first_day_of_week ?? before.first_day_of_week,
        financial_year_start_month:
          input.financial_year_start_month ?? before.financial_year_start_month,
        // [LOCALE] ED-87: left out (a client from before 0.8.0): unchanged
        language: input.language ?? before.language,
        locale: input.locale ?? before.locale,
      };
      const changed = (Object.keys(next) as Array<keyof OrganisationSettings>).some(
        (k) => before[k] !== next[k],
      );
      if (!changed) return { data: before, version };
      const updated = await trx.tenant.updateMany({
        where: { id, version },
        data: next,
      });
      if (updated.count === 0) {
        const now = await trx.tenant.findFirst({ select: { version: true } });
        throw problem.preconditionFailed(
          `The organisation has changed (current ETag ${etagFor(now?.version ?? 0)}). Re-read it and retry.`,
        );
      }
      const after = await trx.tenant.findFirstOrThrow({ select: { version: true } });
      const diff = diffRecords({ ...before }, { ...next });
      await this.audit.write(trx, {
        action: 'tenant.updated',
        entityType: 'tenant',
        entityId: id,
        before: diff.before,
        after: diff.after,
      });
      await this.outbox.publish(trx, {
        type: 'tenant.updated',
        aggregateType: 'tenant',
        aggregateId: id,
        payload: { version: after.version },
      });
      return { data: next, version: after.version };
    });
  }
}
