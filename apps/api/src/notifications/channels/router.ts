/**
 * Which channels a team alert goes to, and when (V1.1-3, ED-108): an urgent one is posted at once, the others wait for
 * the channel's morning summary. Only on a plan with `chat_alerts`; on another the channels stay and post nothing.
 */
import { dayInZone } from '@assettracker/schemas';
import { Inject, Injectable } from '@nestjs/common';
import { ENTITLEMENT_SOURCE, type EntitlementSource } from '../../control-plane/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import type { TenantJobContext } from '../../jobs/index.js';
import { availableLanguages, regionalOf } from '../../languages/index.js';
import { tenantTimeZone, type Tx } from '../../tenancy/index.js';
import { NotificationService, tenantOf } from '../notification.service.js';
import type { Vars } from '../templates.js';
import { type ChannelAlertType, type ChannelApp, IMMEDIATE_CHANNEL_TYPES } from './catalogue.js';
import { ChannelDispatcher } from './dispatcher.js';
import { alertMessage, bodyFor, summaryMessage } from './message.js';

export const CHANNEL_SUMMARY_JOB = 'notification_channel.summary';

export interface ChannelAlert {
  type: ChannelAlertType;
  /** The only values the post shows (`Described.channel`). */
  vars: Record<string, string | number>;
  /** Path inside the web app. */
  link?: string;
  /** One post (or waiting item) per channel and key. */
  dedupeKey: string;
}

interface Target {
  id: string;
  app: ChannelApp;
}

interface ItemRow {
  id: string;
  type: ChannelAlertType;
  vars: Vars;
  link: string | null;
}

@Injectable()
export class ChannelRouter {
  constructor(
    private readonly dispatcher: ChannelDispatcher,
    @Inject(ENTITLEMENT_SOURCE) private readonly plans: EntitlementSource,
    private readonly notifications: NotificationService,
  ) {}

  /** In the caller's tenant transaction: the posts and items commit with the event being delivered. */
  async route(tx: Tx, alert: ChannelAlert): Promise<{ posts: number; items: number }> {
    const done = { posts: 0, items: 0 };
    const channels = await tx.$queryRaw<Target[]>`
      select id, app from app.notification_channel
       where status = 'active' and ${alert.type}::text = any(types)
       order by created_at, id`;
    if (channels.length === 0) return done;
    const tenantId = await tenantOf(tx);
    if (!(await this.allowed(tenantId, tx))) return done;

    if (!IMMEDIATE_CHANNEL_TYPES.has(alert.type)) {
      for (const c of channels) {
        done.items += await tx.$executeRaw`
          insert into app.notification_channel_item (id, tenant_id, channel_id, type, vars, link, dedupe_key)
          values (${uuidv7()}::uuid, ${tenantId}::uuid, ${c.id}::uuid, ${alert.type}::text,
                  ${JSON.stringify(alert.vars)}::jsonb, ${alert.link ?? null}::text, ${alert.dedupeKey}::text)
          on conflict (tenant_id, channel_id, dedupe_key) do nothing`;
      }
      return done;
    }

    const regional = await this.regional(tx);
    const url = alert.link ? this.notifications.absolute(alert.link) : undefined;
    const message = alertMessage(alert.type, regional, alert.vars, url);
    for (const c of channels) {
      const post = await this.dispatcher.createPost(tx, tenantId, {
        channelId: c.id,
        kind: 'alert',
        type: alert.type,
        dedupeKey: alert.dedupeKey,
        body: bodyFor(c.app, message),
      });
      if (post) done.posts += 1;
    }
    return done;
  }

  /**
   * `notification_channel.summary` (once per organisation and local day): one post per active channel of what waits
   * for it, oldest first. Without the plan feature what waits is dropped, so an upgrade does not post old news.
   * `today` is the organisation's day of the run. Returns the number of posts.
   */
  async summary(
    payload: { tenantId: string },
    ctx: Pick<TenantJobContext, 'tx'>,
    today?: string,
  ): Promise<number> {
    const { tx } = ctx;
    const { tenantId } = payload;
    if (!(await this.allowed(tenantId, tx))) {
      await tx.$executeRaw`
        update app.notification_channel_item set summarised_at = now() where summarised_at is null`;
      return 0;
    }
    // an alert unticked since it was queued is not posted, now or later
    await tx.$executeRaw`
      update app.notification_channel_item i set summarised_at = now()
        from app.notification_channel c
       where c.tenant_id = i.tenant_id and c.id = i.channel_id and c.status = 'active'
         and i.summarised_at is null and not (i.type = any(c.types))`;
    const channels = await tx.$queryRaw<Target[]>`
      select c.id, c.app from app.notification_channel c
       where c.status = 'active'
         and exists (select 1 from app.notification_channel_item i
                      where i.tenant_id = c.tenant_id and i.channel_id = c.id and i.summarised_at is null)
       order by c.created_at, c.id`;
    if (channels.length === 0) return 0;

    const day = today ?? dayInZone(await tenantTimeZone(tx), new Date());
    const regional = await this.regional(tx);
    let posts = 0;
    for (const c of channels) {
      const items = await tx.$queryRaw<ItemRow[]>`
        select id, type, vars, link from app.notification_channel_item
         where channel_id = ${c.id}::uuid and summarised_at is null
         order by created_at, id`;
      const message = summaryMessage(
        regional,
        items.map((i) => ({
          type: i.type,
          vars: i.vars,
          ...(i.link ? { url: this.notifications.absolute(i.link) } : {}),
        })),
      );
      const post = await this.dispatcher.createPost(tx, tenantId, {
        channelId: c.id,
        kind: 'summary',
        type: null,
        dedupeKey: `summary:${day}`,
        body: bodyFor(c.app, message),
      });
      // already summarised today: what came since waits for tomorrow
      if (!post) continue;
      await tx.$executeRaw`
        update app.notification_channel_item set summarised_at = now()
         where id = any(${items.map((i) => i.id)}::uuid[])`;
      posts += 1;
    }
    return posts;
  }

  private async allowed(tenantId: string, tx: Tx): Promise<boolean> {
    return (await this.plans.entitlementsFor(tenantId, tx)).features.chat_alerts;
  }

  /** A channel has no reader of its own: the organisation's language and regional format. */
  private async regional(tx: Tx) {
    const organisation = await tx.tenant.findFirst({ select: { language: true, locale: true } });
    return regionalOf(null, organisation, await availableLanguages(tx));
  }
}
