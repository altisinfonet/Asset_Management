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

const SETTINGS_COLUMNS = {
  name: true,
  base_currency: true,
  time_zone: true,
  language: true,
  locale: true,
} as const;

export interface OrganisationSettings {
  name: string;
  base_currency: string;
  /** ED-84: the organisation's IANA time zone (its day and the hour of its daily mails). */
  time_zone: string;
  /** ED-86: the organisation's default language and regional format (each person may choose their own). */
  language: string;
  locale: string;
}

/**
 * The organisation's own name and currency (M4-TOPS-03, ED-60): the first steps of the set-up guide and
 * Settings > Organisation. Stored on `app.tenant` and versioned with the tenant row (`ETag` / `If-Match`, like the
 * custody and file settings). Changing the currency changes what new costs and imports default to; amounts already
 * recorded keep their own currency (every cost carries one) and are never converted. The time zone (ED-84) moves the
 * organisation's day (today, overdue, the days of reports) and the hour of its daily mails at once; stored times are
 * not changed, only how they are read.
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
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { ...SETTINGS_COLUMNS, version: true },
      });
      return {
        data: {
          name: tenant.name,
          base_currency: tenant.base_currency,
          time_zone: tenant.time_zone,
          language: tenant.language,
          locale: tenant.locale,
        },
        version: tenant.version,
      };
    });
  }

  async put(
    auth: AuthContext,
    ifMatch: IfMatch,
    input: OrganisationSettingsInput,
  ): Promise<{ data: OrganisationSettings; version: number }> {
    return this.tx(auth, async (trx) => {
      const tenant = await trx.tenant.findFirstOrThrow({
        select: { id: true, ...SETTINGS_COLUMNS, version: true },
      });
      assertIfMatch(ifMatch, tenant.version);
      // [LOCALE] ED-86: a language is chosen only when the operator switched it on
      if (input.language && !(await availableLanguages(trx)).includes(input.language)) {
        throw problem.validation([
          {
            pointer: '/language',
            code: 'language-not-available',
            message: 'This language is not available yet.',
          },
        ]);
      }
      const before = {
        name: tenant.name,
        base_currency: tenant.base_currency,
        time_zone: tenant.time_zone,
        language: tenant.language,
        locale: tenant.locale,
      };
      const next = {
        name: input.name,
        base_currency: input.base_currency,
        // left out (a client from before 0.6.9): unchanged
        time_zone: input.time_zone ?? tenant.time_zone,
        // ED-86: left out (a client from before 0.8.0): unchanged
        language: input.language ?? tenant.language,
        locale: input.locale ?? tenant.locale,
      };
      if ((Object.keys(next) as Array<keyof typeof next>).every((k) => before[k] === next[k])) {
        return { data: before, version: tenant.version };
      }
      const updated = await trx.tenant.updateMany({
        where: { id: tenant.id, version: tenant.version },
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
        entityId: tenant.id,
        before: diff.before,
        after: diff.after,
      });
      await this.outbox.publish(trx, {
        type: 'tenant.updated',
        aggregateType: 'tenant',
        aggregateId: tenant.id,
        payload: { version: after.version },
      });
      return { data: next, version: after.version };
    });
  }
}
