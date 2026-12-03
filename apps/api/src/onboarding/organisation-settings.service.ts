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

export interface OrganisationSettings {
  name: string;
  base_currency: string;
}

/**
 * The organisation's own name and currency (M4-TOPS-03, ED-60): the first steps of the set-up guide and
 * Settings > Organisation. Stored on `app.tenant` and versioned with the tenant row (`ETag` / `If-Match`, like the
 * custody and file settings). Changing the currency changes what new costs and imports default to; amounts already
 * recorded keep their own currency (every cost carries one) and are never converted.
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
        select: { name: true, base_currency: true, version: true },
      });
      return {
        data: { name: tenant.name, base_currency: tenant.base_currency },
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
        select: { id: true, name: true, base_currency: true, version: true },
      });
      assertIfMatch(ifMatch, tenant.version);
      const before = { name: tenant.name, base_currency: tenant.base_currency };
      const next = { name: input.name, base_currency: input.base_currency };
      if (before.name === next.name && before.base_currency === next.base_currency) {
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
