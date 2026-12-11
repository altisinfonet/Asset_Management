import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext, ClientInfo } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { TenancyService } from '../tenancy/index.js';
import { supportReference } from './reference.js';
import { supportRoles } from './support-person.js';
import type { CreateSupportRequestBody } from './schemas.js';

/** The outbox event of a new Contact support message; its subscriber sends the two emails. */
export const SUPPORT_REQUEST_CREATED = 'support_request.created';

/** Schema `SupportRequest`. */
export interface SupportRequestDto {
  id: string;
  reference: string;
  category: CreateSupportRequestBody['category'];
  reply_to: string;
  created_at: string;
}

/**
 * Help and support (M6-TOPS-06, ED-83): a signed-in person's Contact support message. In ONE tenant transaction:
 * the per-person limit (`SUPPORT_REQUESTS_PER_HOUR` messages in the last hour, serialised per person with a
 * transaction-scoped advisory lock so two tabs cannot both pass it), the row (`app.support_request`), the audit
 * entry (`support.request.created`: the reference, the category, the length of the message, never its text) and the
 * outbox event `support_request.created` (ids only). The subscriber ({@link SupportRequestMailer}) then mails the
 * support team and the person, in the relay's transaction: the emails exist if and only if the message was stored.
 *
 * Last, still inside the tenant transaction, the control-plane copy the operator console lists
 * (`identity.support_request_lookup`, migration 0700, on the sign-in pool): ED-61 rule 4, like a support grant. A
 * failure there rolls the whole message back (the person sees an error and sends again); the copy can only outlive
 * its row if the tenant commit itself fails after the copy committed.
 */
@Injectable()
export class SupportRequestsService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly identity: IdentityDb,
  ) {}

  /** `POST /v1/support/requests`. */
  create(
    auth: AuthContext,
    body: CreateSupportRequestBody,
    client: ClientInfo,
    headerAppVersion: string | undefined,
  ): Promise<SupportRequestDto> {
    return this.tenancy.withTenantTx(
      { tenantId: auth.tenantId, actorId: auth.principalId, locationScope: null },
      async (trx) => {
        await trx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`support-request:${auth.tenantId}:${auth.userId}`}, 0))`;
        const limit = this.config.SUPPORT_REQUESTS_PER_HOUR;
        const [recent] = await trx.$queryRaw<Array<{ sent: number; retry_after: number | null }>>`
          select count(*)::int as sent,
                 ceil(extract(epoch from (min(created_at) + interval '1 hour' - now())))::int as retry_after
            from app.support_request
           where user_id = ${auth.userId}::uuid and created_at > now() - interval '1 hour'`;
        if ((recent?.sent ?? 0) >= limit) {
          const retryAfter = Math.max(1, recent?.retry_after ?? 3600);
          throw new ApiProblem({
            code: 'too-many-requests',
            detail: `You can send ${limit} messages to support in an hour. Try again in ${Math.ceil(retryAfter / 60)} min, or email us.`,
            headers: { 'Retry-After': String(retryAfter) },
          });
        }

        const id = uuidv7();
        const reference = supportReference(id);
        const appVersion = body.app_version ?? headerAppVersion ?? null;
        const [row] = await trx.$queryRaw<Array<{ created_at: Date }>>`
          insert into app.support_request
            (id, tenant_id, user_id, reference, category, message, app_version, user_agent, created_by, updated_by)
          values (${id}::uuid, ${auth.tenantId}::uuid, ${auth.userId}::uuid, ${reference}, ${body.category},
                  ${body.message}, ${appVersion}, ${client.userAgent || null}, ${auth.userId}::uuid,
                  ${auth.userId}::uuid)
          returning created_at`;
        await this.audit.write(trx, {
          action: 'support.request.created',
          entityType: 'support_request',
          entityId: id,
          after: {
            reference,
            category: body.category,
            message_length: body.message.length,
            app_version: appVersion,
          },
        });
        await this.outbox.publish(trx, {
          type: SUPPORT_REQUEST_CREATED,
          aggregateType: 'support_request',
          aggregateId: id,
          payload: { supportRequestId: id },
        });
        const [who] = await trx.$queryRaw<
          Array<{ user_name: string; user_email: string; tenant_name: string }>
        >`
          select coalesce(nullif(u.display_name, ''), u.email) as user_name, u.email as user_email,
                 t.name as tenant_name
            from app.user_account u
            join app.tenant t on t.id = u.tenant_id
           where u.id = ${auth.userId}::uuid`;
        const roles = await supportRoles(trx, auth.userId);
        await this.identity.tx(
          (itx) => itx.$executeRaw`
            insert into identity.support_request_lookup
              (id, tenant_id, reference, organisation_name, user_id, user_name, user_email, user_roles, category,
               message, app_version, user_agent, created_at)
            values (${id}::uuid, ${auth.tenantId}::uuid, ${reference}, ${who!.tenant_name.slice(0, 200)},
                    ${auth.userId}::uuid, ${who!.user_name.slice(0, 320)}, ${who!.user_email}, ${roles},
                    ${body.category}, ${body.message}, ${appVersion}, ${client.userAgent || null},
                    ${row!.created_at}::timestamptz)`,
        );
        return {
          id,
          reference,
          category: body.category,
          reply_to: auth.user.email,
          created_at: row!.created_at.toISOString(),
        };
      },
    );
  }
}
