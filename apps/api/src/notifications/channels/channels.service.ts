import { Inject, Injectable } from '@nestjs/common';
import type { AuthContext } from '../../auth/index.js';
import { APP_CONFIG } from '../../config/config.module.js';
import type { AppConfig } from '../../config/env.js';
import { PlanEnforcement } from '../../control-plane/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import { availableLanguages, regionalOf } from '../../languages/index.js';
import { type IfMatch, assertIfMatch, problem } from '../../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  SECRET_BOX,
  type AuditWriter,
  type OutboxPublisher,
  type SecretBox,
} from '../../ports/index.js';
import { RegistryBase, stalePrecondition } from '../../registry/index.js';
import { Prisma, TenancyService, asBytes, type Tx } from '../../tenancy/index.js';
import {
  CHANNEL_ALERT_TYPES,
  channelLinkContext,
  linkHint,
  MAX_CHANNELS,
  type ChannelApp,
} from './catalogue.js';
import { ChannelDispatcher } from './dispatcher.js';
import { bodyFor, testMessage } from './message.js';
import type { ChannelCreate, ChannelTest, ChannelUpdate } from './schemas.js';

type ChannelRow = NonNullable<Awaited<ReturnType<Tx['notification_channel']['findUnique']>>>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Schema `NotificationChannel`: never the link. */
export function channelDto(r: ChannelRow): Record<string, unknown> {
  return {
    id: r.id,
    name: r.name,
    app: r.app,
    link_hint: r.link_hint,
    types: r.types,
    status: r.status,
    paused_reason: r.paused_reason,
    paused_at: iso(r.paused_at),
    consecutive_failures: r.consecutive_failures,
    failing_since: iso(r.failing_since),
    last_post_at: iso(r.last_post_at),
    last_post_status: r.last_post_status,
    last_error: r.last_error,
    last_success_at: iso(r.last_success_at),
    created_by: r.created_by,
    created_at: r.created_at.toISOString(),
    updated_at: r.updated_at.toISOString(),
  };
}

/** What the audit trail records of a channel: never the link. */
const auditView = (r: ChannelRow) => ({
  name: r.name,
  app: r.app,
  link_hint: r.link_hint,
  types: r.types,
  status: r.status,
});

/** Schema `NotificationChannelTestResult`. */
export interface ChannelTestResult {
  ok: boolean;
  status: number | null;
  message: string;
}

/**
 * The Slack and Teams channels of an organisation (V1.1-3, ED-108), `notification:manage`. The link is envelope
 * encrypted (SECRET_BOX, bound to the organisation and the channel) and is never returned: `link_hint` is all that
 * is shown. Adding, changing, resuming and testing need the plan feature `chat_alerts`; reading, pausing and
 * deleting work on every plan, so that a downgraded organisation can still clean up.
 */
@Injectable()
export class ChannelsService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
    @Inject(SECRET_BOX) private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly dispatcher: ChannelDispatcher,
    private readonly plans: PlanEnforcement,
  ) {
    super(tenancy, audit, outbox);
  }

  private assertPlan(auth: AuthContext): Promise<void> {
    return this.plans.assertFeature(auth.tenantId, 'chat_alerts');
  }

  private async checkedLink(app: ChannelApp, text: string): Promise<string> {
    const r = await this.dispatcher.checkLink(app, text);
    if (!r.ok) throw problem.validation([{ pointer: '/url', message: r.message, code: r.code }]);
    return r.url;
  }

  /** The columns a link is stored in. */
  private async stored(tenantId: string, id: string, url: string) {
    const ct = await this.secretBox.encrypt(
      Buffer.from(url, 'utf8'),
      channelLinkContext(tenantId, id),
    );
    const inspect = (this.secretBox as { inspect?: (c: Uint8Array) => { keyId: string } }).inspect;
    const keyId = inspect ? inspect.call(this.secretBox, ct).keyId : 'mk';
    return {
      link_secret: asBytes(ct),
      link_key_id: keyId.slice(0, 64) || 'mk',
      link_hint: linkHint(url),
    };
  }

  private async load(trx: Tx, id: string): Promise<ChannelRow> {
    const row = await trx.notification_channel.findUnique({ where: { id } });
    if (!row) throw problem.notFound('Channel not found.');
    return row;
  }

  async list(auth: AuthContext): Promise<{ data: Record<string, unknown>[] }> {
    return this.tx(auth, async (trx) => {
      const rows = await trx.notification_channel.findMany({
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });
      return { data: rows.map(channelDto) };
    });
  }

  async get(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      return { data: channelDto(row), version: row.version };
    });
  }

  async create(auth: AuthContext, body: ChannelCreate) {
    await this.assertPlan(auth);
    const url = await this.checkedLink(body.app, body.url);
    return this.tx(auth, async (trx) => {
      if ((await trx.notification_channel.count()) >= MAX_CHANNELS)
        throw problem.conflict(`An organisation can have at most ${MAX_CHANNELS} channels.`);
      const id = uuidv7();
      const row = await trx.notification_channel.create({
        data: {
          id,
          tenant_id: auth.tenantId,
          name: body.name,
          app: body.app,
          types: body.types ?? [...CHANNEL_ALERT_TYPES],
          ...(await this.stored(auth.tenantId, id, url)),
          created_by: auth.userId,
          updated_by: auth.userId,
        },
      });
      await this.audit.write(trx, {
        action: 'notification_channel.created',
        entityType: 'notification_channel',
        entityId: id,
        after: auditView(row),
      });
      return { data: channelDto(row), version: row.version };
    });
  }

  /** A guarded update of the channel row with its audit row. */
  private async change(
    trx: Tx,
    auth: AuthContext,
    row: ChannelRow,
    data: Prisma.notification_channelUpdateManyMutationInput,
    action: string,
    meta?: Record<string, unknown>,
  ) {
    const result = await trx.notification_channel.updateMany({
      where: { id: row.id, version: row.version },
      data: { ...data, updated_by: auth.userId },
    });
    if (result.count === 0)
      return stalePrecondition(
        () => trx.notification_channel.findUnique({ where: { id: row.id } }),
        'Channel',
      );
    const updated = (await trx.notification_channel.findUnique({ where: { id: row.id } }))!;
    await this.audit.write(trx, {
      action,
      entityType: 'notification_channel',
      entityId: row.id,
      before: auditView(row),
      after: auditView(updated),
      ...(meta ? { meta } : {}),
    });
    return { data: channelDto(updated), version: updated.version };
  }

  async update(auth: AuthContext, id: string, ifMatch: IfMatch, body: ChannelUpdate) {
    await this.assertPlan(auth);
    // the link's shape depends on the channel's app, which never changes; checked with no transaction open
    let url: string | undefined;
    if (body.url !== undefined) {
      const { app } = await this.tx(auth, (trx) => this.load(trx, id));
      url = await this.checkedLink(app as ChannelApp, body.url);
    }
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      assertIfMatch(ifMatch, row.version);
      const data: Prisma.notification_channelUpdateManyMutationInput = {};
      if (body.name !== undefined && body.name !== row.name) data.name = body.name;
      if (body.types !== undefined) data.types = body.types;
      // a new link: what was known about the old one says nothing about it
      if (url !== undefined)
        Object.assign(data, await this.stored(auth.tenantId, id, url), {
          consecutive_failures: 0,
          failing_since: null,
          last_post_at: null,
          last_post_status: null,
          last_error: null,
          last_success_at: null,
        });
      if (Object.keys(data).length === 0) return { data: channelDto(row), version: row.version };
      return this.change(
        trx,
        auth,
        row,
        data,
        'notification_channel.updated',
        url === undefined ? undefined : { link_changed: true },
      );
    });
  }

  /** The items and posts go with the row (foreign keys), and the encrypted link with it. */
  async delete(auth: AuthContext, id: string, ifMatch: IfMatch): Promise<void> {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      assertIfMatch(ifMatch, row.version);
      await trx.notification_channel.deleteMany({ where: { id } });
      await this.audit.write(trx, {
        action: 'notification_channel.deleted',
        entityType: 'notification_channel',
        entityId: id,
        before: auditView(row),
      });
    });
  }

  async pause(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      if (row.status === 'paused') return { data: channelDto(row), version: row.version };
      const paused = await this.change(
        trx,
        auth,
        row,
        { status: 'paused', paused_reason: 'manual', paused_at: new Date() },
        'notification_channel.paused',
      );
      // as the pause after failures: what waited for the summary is old news by the time the channel is resumed
      await trx.$executeRaw`
        delete from app.notification_channel_item
         where channel_id = ${id}::uuid and summarised_at is null`;
      return paused;
    });
  }

  async resume(auth: AuthContext, id: string) {
    await this.assertPlan(auth);
    return this.tx(auth, async (trx) => {
      const row = await this.load(trx, id);
      if (row.status === 'active') return { data: channelDto(row), version: row.version };
      return this.change(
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
        'notification_channel.resumed',
        { paused_reason: row.paused_reason },
      );
    });
  }

  // ------------------------------------------------------------------------------------------ Send a test

  /**
   * One test message, posted while the person waits and with no transaction open. It is not part of the channel's
   * health: a failed test does not count toward the pause.
   */
  private async post(auth: AuthContext, app: ChannelApp, url: string): Promise<ChannelTestResult> {
    const regional = await this.tx(auth, async (trx) => {
      const organisation = await trx.tenant.findFirst({ select: { language: true, locale: true } });
      return regionalOf(null, organisation, await availableLanguages(trx));
    });
    const appUrl = `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/`;
    const sent = await this.dispatcher.send(app, url, bodyFor(app, testMessage(regional, appUrl)));
    return {
      ok: sent.ok,
      status: sent.status,
      message: sent.ok
        ? 'The test message was posted.'
        : (sent.error ?? 'Nothing could be posted to the link.'),
    };
  }

  /** A link that is not saved yet: nothing is stored. */
  async testLink(auth: AuthContext, body: ChannelTest): Promise<ChannelTestResult> {
    await this.assertPlan(auth);
    return this.post(auth, body.app, await this.checkedLink(body.app, body.url));
  }

  async test(auth: AuthContext, id: string): Promise<ChannelTestResult> {
    await this.assertPlan(auth);
    const row = await this.tx(auth, (trx) => this.load(trx, id));
    const link = await this.secretBox.decrypt(
      new Uint8Array(row.link_secret),
      channelLinkContext(auth.tenantId, id),
    );
    const result = await this.post(auth, row.app as ChannelApp, Buffer.from(link).toString('utf8'));
    await this.tx(auth, (trx) =>
      this.audit.write(trx, {
        action: 'notification_channel.tested',
        entityType: 'notification_channel',
        entityId: id,
        meta: { ok: result.ok },
      }),
    );
    return result;
  }
}
