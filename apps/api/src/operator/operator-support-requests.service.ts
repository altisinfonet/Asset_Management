import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_LIMIT, nextTsIdCursor, readTsIdCursor } from '../platform/index.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import type { SupportRequestListQuery } from './operator.schemas.js';

interface Row {
  id: string;
  k0: string;
  reference: string;
  created_at: Date;
  tenant_id: string;
  organisation_name: string;
  organisation_slug: string;
  organisation_status: string;
  user_id: string;
  user_name: string;
  user_email: string;
  user_roles: string;
  category: string;
  message: string;
  app_version: string | null;
  user_agent: string | null;
}

/**
 * The operator console's Support requests page (M6-TOPS-06 follow-up, ED-83, ED-58 amendment of 2026-12-11): the
 * Contact support messages of every organisation, newest first, from the control-plane copy
 * `identity.support_request_lookup` (migration 0700) on the operator pool. The console never reads the tenant table
 * `app.support_request` (its role has no USAGE on schema `app`). Read only, and not written to the operator audit log
 * (no operator read is: the console's lists show what our own staff already receive by email).
 */
@Injectable()
export class OperatorSupportRequestsService {
  constructor(@Inject(OPERATOR_DB) private readonly db: OperatorDb) {}

  /** `GET /v1/operator/support-requests`: keyset on (created_at, id), every filter bound to the cursor. */
  async list(query: SupportRequestListQuery) {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const filters = {
      organisation_id: query.organisation_id ?? null,
      category: query.category ?? null,
      from: query.from ?? null,
      to: query.to ?? null,
    };
    const { binding, after } = readTsIdCursor(query.cursor, filters);
    const afterTs = after?.ts ?? null;
    const afterId = after?.id ?? null;
    const rows = await operatorTx(
      this.db,
      (trx) => trx.$queryRaw<Row[]>`
        select s.id::text as id,
               to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"') as k0,
               s.reference, s.created_at, s.tenant_id::text as tenant_id,
               coalesce(v.name, s.organisation_name) as organisation_name,
               d.slug as organisation_slug, d.status as organisation_status,
               s.user_id::text as user_id, s.user_name, s.user_email, s.user_roles, s.category, s.message,
               s.app_version, s.user_agent
          from identity.support_request_lookup s
          join identity.tenant_directory d on d.tenant_id = s.tenant_id
          left join identity.tenant_overview v on v.tenant_id = s.tenant_id
         where (${filters.organisation_id}::uuid is null or s.tenant_id = ${filters.organisation_id}::uuid)
           and (${filters.category}::text[] is null or s.category = any (${filters.category}::text[]))
           and (${filters.from}::date is null or s.created_at >= (${filters.from}::date)::timestamp at time zone 'UTC')
           and (${filters.to}::date is null
                or s.created_at < ((${filters.to}::date + 1)::timestamp at time zone 'UTC'))
           and (${afterTs}::timestamptz is null
                or (s.created_at, s.id) < (${afterTs}::timestamptz, ${afterId}::uuid))
         order by s.created_at desc, s.id desc
         limit ${limit + 1}`,
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const hasMore = rows.length > limit && last !== undefined;
    return {
      data: page.map(supportRequestDto),
      page: {
        next_cursor: hasMore ? nextTsIdCursor(binding, { k0: last.k0, k1: last.id }) : null,
        has_more: hasMore,
      },
    };
  }
}

function supportRequestDto(r: Row) {
  return {
    id: r.id,
    reference: r.reference,
    received_at: r.created_at.toISOString(),
    organisation: {
      id: r.tenant_id,
      name: r.organisation_name,
      slug: r.organisation_slug,
      status: r.organisation_status,
    },
    person: {
      id: r.user_id,
      name: r.user_name,
      email: r.user_email,
      roles: r.user_roles,
    },
    category: r.category,
    message: r.message,
    app_version: r.app_version,
    user_agent: r.user_agent,
  };
}
