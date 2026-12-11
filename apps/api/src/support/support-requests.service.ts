import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext, ClientInfo } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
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
 */
@Injectable()
export class SupportRequestsService {
  constructor(
    private readonly tenancy: TenancyService,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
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
