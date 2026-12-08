import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import {
  type IfMatch,
  type ListSpec,
  type Page,
  assertIfMatch,
  listPage,
  nextTsIdCursor,
  problem,
  readTsIdCursor,
  tsText,
} from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type OutboxPublisher,
  type SecretBox,
} from '../ports/index.js';
import { RegistryBase, stalePrecondition } from '../registry/index.js';
import { Prisma, TenancyService, asBytes, type Tx } from '../tenancy/index.js';
import { PING_EVENT } from './catalogue.js';
import { type DeliveryRow, WebhookDispatcher, baseHeaders, secretContext } from './delivery.js';
import type {
  DeliveryQuery,
  EndpointCreate,
  EndpointUpdate,
  PageQuery,
  Rotate,
} from './schemas.js';
import { newWebhookSecret } from './signing.js';

type EndpointRow = NonNullable<Awaited<ReturnType<Tx['webhook_endpoint']['findUnique']>>>;

/** An organisation has at most this many endpoints. */
export const MAX_ENDPOINTS = 20;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Schema `WebhookEndpoint`: never the secret. */
export function endpointDto(r: EndpointRow): Record<string, unknown> {
  const overlap =
    r.previous_secret_expires_at && r.previous_secret_expires_at.getTime() > Date.now()
      ? r.previous_secret_expires_at
      : null;
  return {
    id: r.id,
    url: r.url,
    description: r.description,
    events: r.events,
    status: r.status,
    paused_reason: r.paused_reason,
    paused_at: iso(r.paused_at),
    secret_rotated_at: iso(r.secret_rotated_at),
    previous_secret_expires_at: iso(overlap),
    consecutive_failures: r.consecutive_failures,
    failing_since: iso(r.failing_since),
    last_delivery_at: iso(r.last_delivery_at),
    last_delivery_status: r.last_delivery_status,
    last_success_at: iso(r.last_success_at),
    created_by: r.created_by,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

/** What the audit trail records of an endpoint: never a secret. */
const auditView = (r: EndpointRow) => ({
  url: r.url,
  description: r.description,
  events: r.events,
  status: r.status,
});

/** Schema `WebhookDelivery`. */
export function deliveryDto(d: DeliveryRow): Record<string, unknown> {
  return {
    id: d.id,
    endpoint_id: d.endpoint_id,
    event_id: d.event_id,
    event_type: d.event_type,
    status: d.status,
    attempt_count: d.attempt_count,
    next_attempt_at: iso(d.next_attempt_at),
    last_attempt_at: iso(d.last_attempt_at),
    response_status: d.response_status,
    latency_ms: d.latency_ms,
    error: d.error,
    replay_of: d.replay_of,
    requested_by: d.requested_by,
    created_at: d.created_at.toISOString(),
    updated_at: d.updated_at.toISOString(),
  };
}

const SPEC: ListSpec = { sortable: { created_at: { kind: 'date' } }, defaultSort: '-created_at' };

/**
 * Webhook endpoints and their delivery log (M5-HOOK-01..03, ED-74). Administrators only (`webhook:manage`). The
 * signing secret is envelope-encrypted (SECRET_BOX, bound to the organisation and the endpoint) and returned only by
 * create and rotate; rotation keeps the previous secret signing for an overlap.
 */
@Injectable()
export class WebhooksService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly dispatcher: WebhookDispatcher,
  ) {
    super(tenancy, audit, outbox);
  }

  private async encrypt(tenantId: string, id: string, secret: string) {
    const ct = await this.secretBox.encrypt(
      Buffer.from(secret, 'utf8'),
      secretContext(tenantId, id),
    );
    const inspect = (this.secretBox as { inspect?: (c: Uint8Array) => { keyId: string } }).inspect;
    const keyId = inspect ? inspect.call(this.secretBox, ct).keyId : 'mk';
    return { secret: asBytes(ct), key_id: keyId.slice(0, 64) || 'mk' };
  }

  private async checkedUrl(text: string): Promise<string> {
    const r = await this.dispatcher.checkUrl(text);
    if (!r.ok) throw problem.validation([{ pointer: '/url', message: r.message, code: r.code }]);
    return r.url;
  }

  private async load(trx: Tx, id: string): Promise<EndpointRow> {
    const row = await trx.webhook_endpoint.findUnique({ where: { id } });
    if (!row) throw problem.notFound('Webhook endpoint not found.');
    return row;
  }

  // ------------------------------------------------------------------------------------------ endpoints

  async list(auth: AuthContext, query: PageQuery): Promise<Page<Record<string, unknown>>> {
    return this.tx(auth, async (trx) => {
      const page = await listPage({
        query: {
          limit: query.limit,
          include_total: false,
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
        spec: SPEC,
        filters: {},
        fetch: ({ take, orderBy, where }) =>
          trx.webhook_endpoint.findMany({
            ...(where ? { where } : {}),
            orderBy,
            take,
          }) as unknown as Promise<Array<EndpointRow & Record<string, unknown>>>,
      });
      return { data: page.data.map(endpointDto), page: page.page };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      return { data: endpointDto(row), version: row.version };
    });
  }

  async create(auth: AuthContext, body: EndpointCreate) {
    const url = await this.checkedUrl(body.url);
    return this.tx(auth, async (trx) => {
      if ((await trx.webhook_endpoint.count()) >= MAX_ENDPOINTS)
        throw problem.conflict(
          `An organisation can have at most ${MAX_ENDPOINTS} webhook endpoints.`,
        );
      const id = uuidv7();
      const secret = newWebhookSecret();
      const row = await trx.webhook_endpoint.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          url,
          description: body.description ?? null,
          events: body.events,
          ...(await this.encrypt(auth.tenantId, id, secret)),
          created_by: auth.userId,
          updated_by: auth.userId,
        },
      });
      await this.audit.write(trx, {
        action: 'webhook_endpoint.created',
        entityType: 'webhook_endpoint',
        entityId: id,
        after: auditView(row),
      });
      const data: Record<string, unknown> = { ...endpointDto(row), secret };
      return { data, version: row.version };
    });
  }

  /** A guarded update of the endpoint row (`If-Match` when given) with its audit row. */
  private async change(
    trx: Tx,
    auth: AuthContext,
    row: EndpointRow,
    data: Prisma.webhook_endpointUpdateManyMutationInput,
    action: string,
    meta?: Record<string, unknown>,
  ): Promise<EndpointRow> {
    const result = await trx.webhook_endpoint.updateMany({
      where: { id: row.id, version: row.version },
      data: { ...data, updated_by: auth.userId },
    });
    if (result.count === 0)
      return stalePrecondition(
        () => trx.webhook_endpoint.findUnique({ where: { id: row.id } }),
        'Webhook endpoint',
      );
    const updated = (await trx.webhook_endpoint.findUnique({ where: { id: row.id } }))!;
    await this.audit.write(trx, {
      action,
      entityType: 'webhook_endpoint',
      entityId: row.id,
      before: auditView(row),
      after: auditView(updated),
      ...(meta ? { meta } : {}),
    });
    return updated;
  }

  async update(auth: AuthContext, id: string, ifMatch: IfMatch, body: EndpointUpdate) {
    const url = body.url !== undefined ? await this.checkedUrl(body.url) : undefined;
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      assertIfMatch(ifMatch, row.version);
      const data: Prisma.webhook_endpointUpdateManyMutationInput = {};
      if (url !== undefined && url !== row.url) data.url = url;
      if (body.description !== undefined && body.description !== row.description)
        data.description = body.description;
      if (body.events !== undefined) data.events = body.events;
      if (Object.keys(data).length === 0) return { data: endpointDto(row), version: row.version };
      const updated = await this.change(trx, auth, row, data, 'webhook_endpoint.updated');
      return { data: endpointDto(updated), version: updated.version };
    });
  }

  async delete(auth: AuthContext, id: string, ifMatch: IfMatch): Promise<void> {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      assertIfMatch(ifMatch, row.version);
      await trx.$executeRaw`
        update app.webhook_delivery
           set status = 'cancelled', next_attempt_at = null, updated_at = now(),
               error = 'The endpoint was deleted before this delivery was sent.'
         where endpoint_id = ${id}::uuid and status in ('pending', 'retrying')`;
      await trx.webhook_endpoint.deleteMany({ where: { id } });
      await this.audit.write(trx, {
        action: 'webhook_endpoint.deleted',
        entityType: 'webhook_endpoint',
        entityId: id,
        before: auditView(row),
      });
    });
  }

  async pause(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      if (row.status === 'paused') return { data: endpointDto(row), version: row.version };
      const updated = await this.change(
        trx,
        auth,
        row,
        { status: 'paused', paused_reason: 'manual', paused_at: new Date() },
        'webhook_endpoint.paused',
      );
      return { data: endpointDto(updated), version: updated.version };
    });
  }

  async resume(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      if (row.status === 'active') return { data: endpointDto(row), version: row.version };
      const updated = await this.change(
        trx,
        auth,
        row,
        {
          status: 'active',
          paused_reason: null,
          paused_at: null,
          consecutive_failures: 0,
          failing_since: null,
        },
        'webhook_endpoint.resumed',
        { paused_reason: row.paused_reason },
      );
      return { data: endpointDto(updated), version: updated.version };
    });
  }

  async rotate(auth: AuthContext, id: string, body: Rotate) {
    const hours = body.overlap_hours ?? this.config.WEBHOOK_SECRET_OVERLAP_HOURS;
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      const secret = newWebhookSecret();
      const now = new Date();
      const fresh = await this.encrypt(auth.tenantId, id, secret);
      const updated = await this.change(
        trx,
        auth,
        row,
        {
          ...fresh,
          previous_secret: hours > 0 ? asBytes(row.secret) : null,
          previous_key_id: hours > 0 ? row.key_id : null,
          previous_secret_expires_at:
            hours > 0 ? new Date(now.getTime() + hours * 3_600_000) : null,
          secret_rotated_at: now,
        },
        'webhook_endpoint.secret_rotated',
        { overlap_hours: hours },
      );
      const data: Record<string, unknown> = { ...endpointDto(updated), secret };
      return { data, version: updated.version };
    });
  }

  // ------------------------------------------------------------------------------------------ deliveries

  async test(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      await this.load(trx, id);
      const eventId = uuidv7();
      const body = JSON.stringify({
        id: eventId,
        type: PING_EVENT,
        created_at: new Date().toISOString(),
        data: { message: 'This is a test event from Asset Tracker.', endpoint_id: id },
        context: {},
      });
      const d = await this.dispatcher.createDelivery(trx, auth.tenantId, {
        endpointId: id,
        eventId,
        eventType: PING_EVENT,
        body,
        requestedBy: auth.userId,
      });
      return deliveryDto(d);
    });
  }

  async deliveries(
    auth: AuthContext,
    id: string,
    query: DeliveryQuery,
  ): Promise<Page<Record<string, unknown>>> {
    return this.tx(auth, async (trx) => {
      await this.load(trx, id);
      const filters = {
        endpoint: id,
        status: query.status ?? null,
        event_type: query.event_type ?? null,
      };
      const cur = readTsIdCursor(query.cursor, filters);
      const where: Prisma.Sql[] = [Prisma.sql`d.endpoint_id = ${id}::uuid`];
      if (query.status) where.push(Prisma.sql`d.status = ${query.status}::text`);
      if (query.event_type) where.push(Prisma.sql`d.event_type = ${query.event_type}::text`);
      if (cur.after)
        where.push(
          Prisma.sql`(d.created_at, d.id) < (${cur.after.ts}::timestamptz, ${cur.after.id}::uuid)`,
        );
      const rows = await trx.$queryRaw<Array<DeliveryRow & { k0: string; k1: string }>>`
        select d.*, ${Prisma.raw(tsText('d.created_at'))} as k0, d.id::text as k1
          from app.webhook_delivery d
         where ${Prisma.join(where, ' and ')}
         order by d.created_at desc, d.id desc
         limit ${query.limit + 1}`;
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      const last = page.at(-1);
      return {
        data: page.map(deliveryDto),
        page: {
          next_cursor: hasMore && last ? nextTsIdCursor(cur.binding, last) : null,
          has_more: hasMore,
        },
      };
    });
  }

  private async loadDelivery(
    trx: Tx,
    endpointId: string,
    deliveryId: string,
  ): Promise<DeliveryRow> {
    const [d] = await trx.$queryRaw<DeliveryRow[]>`
      select * from app.webhook_delivery
       where id = ${deliveryId}::uuid and endpoint_id = ${endpointId}::uuid`;
    if (!d) throw problem.notFound('Delivery not found.');
    return d;
  }

  async delivery(auth: AuthContext, id: string, deliveryId: string) {
    return this.tx(auth, async (trx) => {
      const endpoint = await this.load(trx, id);
      const d = await this.loadDelivery(trx, id, deliveryId);
      return {
        ...deliveryDto(d),
        request: {
          url: endpoint.url,
          headers: d.request_headers ?? baseHeaders(d),
          body: d.body,
        },
        response: { status: d.response_status, body: d.response_body },
        attempts: d.attempts ?? [],
      };
    });
  }

  async replay(auth: AuthContext, id: string, deliveryId: string) {
    return this.tx(auth, async (trx) => {
      const endpoint = await this.load(trx, id);
      const d = await this.loadDelivery(trx, id, deliveryId);
      if (endpoint.status !== 'active')
        throw problem.conflict(
          'The endpoint is paused. Resume it before sending deliveries again.',
        );
      const created = await this.dispatcher.createDelivery(trx, auth.tenantId, {
        endpointId: id,
        eventId: d.event_id,
        eventType: d.event_type,
        body: d.body,
        replayOf: d.id,
        requestedBy: auth.userId,
      });
      await this.audit.write(trx, {
        action: 'webhook_delivery.replayed',
        entityType: 'webhook_endpoint',
        entityId: id,
        meta: { delivery_id: created.id, replay_of: d.id, event_type: d.event_type },
      });
      return deliveryDto(created);
    });
  }
}
