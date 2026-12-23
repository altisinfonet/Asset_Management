import type { AppConfig } from '../../config/env.js';
import type { EntitlementSource } from '../../control-plane/index.js';
import { uuidv7 } from '../../ids/uuidv7.js';
import type { TenantJobContext, TenantStepsJobContext } from '../../jobs/index.js';
import {
  checkOutboundUrl,
  OutboundError,
  OutboundPolicy,
  outboundRequest,
  type OutboundResponse,
} from '../../outbound/index.js';
import type { AuditWriter, JobQueue, OutboxPublisher, SecretBox } from '../../ports/index.js';
import type { Tx } from '../../tenancy/index.js';
import { retryDelaySeconds } from '../../webhooks/signing.js';
import {
  CHANNEL_RETENTION_DAYS,
  channelLinkContext,
  linkHint,
  type ChannelAlertType,
  type ChannelApp,
} from './catalogue.js';

export const CHANNEL_POST_JOB = 'notification_channel.post';
export const CHANNEL_SWEEP_JOB = 'notification_channel.sweep';

/** What is read of an answer (bytes). */
const RESPONSE_KEEP = 2048;
/** The longest wait an app's `Retry-After` is given (seconds). */
const MAX_RETRY_AFTER = 300;
/** The attempts of a post that is only told "too many requests" (the limit of `attempt_count`). */
const RATE_LIMITED_MAX_ATTEMPTS = 20;
/** Answers that will not change on a second try: the link or the body is refused. */
const PERMANENT: ReadonlySet<number> = new Set([400, 403, 404, 410]);
/** Slack's answer words (`no_service`, `channel_is_archived`): the only part of an answer that is kept. */
const ANSWER_WORD = /^[a-z]{1,20}(_[a-z]{1,20}){0,6}$/;

const SLACK_HOSTS: ReadonlySet<string> = new Set(['hooks.slack.com', 'hooks.slack-gov.com']);
const TEAMS_HOSTS = ['.logic.azure.com', '.powerplatform.com'];

export interface ChannelDispatcherDeps {
  jobs: JobQueue;
  audit: AuditWriter;
  outbox: OutboxPublisher;
  secretBox: SecretBox;
  plans: EntitlementSource;
  config: Pick<
    AppConfig,
    | 'OUTBOUND_PRIVATE_ALLOWLIST'
    | 'WEBHOOK_TIMEOUT_MS'
    | 'WEBHOOK_RETRY_BASE_SECONDS'
    | 'CHANNEL_MAX_ATTEMPTS'
    | 'CHANNEL_PAUSE_AFTER_FAILURES'
  >;
  /** Tests: a stubbed or hostile resolver behind the SSRF guard. */
  resolve?: Parameters<typeof outboundRequest>[2]['resolve'];
}

export interface ChannelSendResult {
  ok: boolean;
  status: number | null;
  retryAfterSeconds: number | null;
  error: string | null;
}

interface PostRow {
  id: string;
  channel_id: string;
  body: string;
  attempt_count: number;
  next_attempt_at: Date | null;
  created_at: Date;
}

interface ChannelRow {
  id: string;
  app: ChannelApp;
  status: string;
  link_secret: Uint8Array;
  consecutive_failures: number;
  last_success_at: Date | null;
}

/** `Retry-After` in seconds, from either form (a number of seconds or an HTTP date). */
function retryAfter(header: string | string[] | undefined): number | null {
  const text = Array.isArray(header) ? header[0] : header;
  if (!text) return null;
  if (/^\d+$/.test(text.trim())) return Number(text);
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** No error text may hold the link, or the part of it that is the secret. */
function withoutLink(text: string, url: string): string {
  const hint = linkHint(url);
  let out = text.split(url).join(hint);
  try {
    const { pathname, search } = new URL(url);
    const tail = `${pathname}${search}`;
    if (tail.length > 1) out = out.split(tail).join(hint);
  } catch {
    // not a URL: the whole text was replaced above
  }
  return out.slice(0, 500);
}

/** A plain sentence for a failed attempt. */
function failureText(url: string, res: OutboundResponse | null, err: unknown): string {
  const link = `the channel's link (${linkHint(url)})`;
  if (!res) {
    const why = err instanceof OutboundError ? err.message : 'The request failed.';
    return withoutLink(`Nothing could be posted to ${link}. ${why}`, url);
  }
  if (res.status >= 300 && res.status < 400)
    return `The app answered ${link} with a redirect (HTTP ${res.status}); redirects are not followed.`;
  // the answer may quote the request, so only an answer word is kept
  const word = res.body.toString('utf8').trim();
  const said = ANSWER_WORD.test(word) && !url.includes(word) ? ` (${word})` : '';
  return `The app answered HTTP ${res.status}${said} to ${link}.`;
}

/**
 * Posting to Slack and Microsoft Teams (V1.1-3, ED-108), built like the webhooks' delivery engine
 * (`webhooks/delivery.ts`): one row per post with its body frozen, one `notification_channel.post` job per attempt
 * (claim, send with no transaction open, record), the channel's health, the pause after repeated failure, and a sweep
 * for lost jobs. The channel's link is a secret: it is decrypted for the request only and is never part of a job
 * payload, an error text, an audit entry or a log line.
 */
export class ChannelDispatcher {
  readonly policy: OutboundPolicy;

  constructor(private readonly deps: ChannelDispatcherDeps) {
    this.policy = new OutboundPolicy(deps.config.OUTBOUND_PRIVATE_ALLOWLIST);
  }

  /**
   * Checks a link when it is saved: the SSRF check of every customer address, then the shape of the app's links
   * (not asked of an allow-listed host). Returns the normalised link, or a field problem's code and message.
   */
  async checkLink(
    app: ChannelApp,
    text: string,
  ): Promise<{ ok: true; url: string } | { ok: false; code: string; message: string }> {
    const checked = await checkOutboundUrl(this.policy, text, this.deps.resolve);
    if (!checked.ok) {
      if (checked.code === 'https-required')
        return { ok: false, code: checked.code, message: 'Use an https:// link.' };
      if (checked.code === 'blocked-address')
        return {
          ok: false,
          code: checked.code,
          message: 'This link points to a private or reserved network; nothing is posted there.',
        };
      return checked;
    }
    const { url } = checked;
    if (this.policy.hostAllowed(url)) return { ok: true, url: url.toString() };
    const host = url.hostname.toLowerCase();
    if (host === 'outlook.office.com' || host.endsWith('.webhook.office.com'))
      return {
        ok: false,
        code: 'retired-connector',
        message:
          'Microsoft has retired these connector links. In Teams, use Workflows: "Post to a channel when a webhook request is received", and paste its link.',
      };
    const slack = SLACK_HOSTS.has(host);
    const teams = TEAMS_HOSTS.some((end) => host.endsWith(end));
    if ((app === 'slack' && teams) || (app === 'teams' && slack))
      return {
        ok: false,
        code: 'wrong-app',
        message:
          app === 'slack'
            ? 'This is a Microsoft Teams link; choose Teams or paste a Slack link.'
            : 'This is a Slack link; choose Slack or paste a Teams link.',
      };
    const fits = app === 'slack' ? slack && url.pathname.startsWith('/services/') : teams;
    if (!fits)
      return {
        ok: false,
        code: 'invalid',
        message:
          app === 'slack'
            ? 'This is not a Slack incoming webhook link (https://hooks.slack.com/services/...).'
            : 'This is not the link of a Teams Workflows webhook.',
      };
    return { ok: true, url: url.toString() };
  }

  /** One POST of a message body to a link. 2xx is success (Slack answers 200, Teams 202). */
  async send(_app: ChannelApp, url: string, body: string): Promise<ChannelSendResult> {
    let res: OutboundResponse | null = null;
    let failure: unknown = null;
    try {
      res = await outboundRequest(this.policy, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Axemtra-Channels/1' },
        body,
        timeoutMs: this.deps.config.WEBHOOK_TIMEOUT_MS,
        maxBytes: RESPONSE_KEEP,
        truncate: true,
        ...(this.deps.resolve ? { resolve: this.deps.resolve } : {}),
      });
    } catch (err) {
      failure = err;
    }
    const ok = res !== null && res.status >= 200 && res.status < 300;
    return {
      ok,
      status: res?.status ?? null,
      retryAfterSeconds: res ? retryAfter(res.headers['retry-after']) : null,
      error: ok ? null : failureText(url, res, failure),
    };
  }

  /**
   * Inserts a post and queues its first attempt, in the caller's transaction. Null when the channel already has a
   * post with this `dedupeKey` that was delivered or is still on its way; a dead or cancelled one makes room.
   */
  async createPost(
    tx: Tx,
    tenantId: string,
    p: {
      channelId: string;
      kind: 'alert' | 'summary';
      type: ChannelAlertType | null;
      dedupeKey: string | null;
      body: string;
    },
  ): Promise<string | null> {
    // nothing of a dead or cancelled post arrived: the next alert for the same thing is posted (with a new id)
    if (p.dedupeKey !== null) {
      await tx.$executeRaw`
        delete from app.notification_channel_post
         where tenant_id = ${tenantId}::uuid and channel_id = ${p.channelId}::uuid
           and dedupe_key = ${p.dedupeKey}::text and status in ('dead', 'cancelled')`;
    }
    const [row] = await tx.$queryRaw<Array<{ id: string }>>`
      insert into app.notification_channel_post
             (id, tenant_id, channel_id, kind, type, dedupe_key, body, status, next_attempt_at)
      values (${uuidv7()}::uuid, ${tenantId}::uuid, ${p.channelId}::uuid, ${p.kind}::text, ${p.type}::text,
              ${p.dedupeKey}::text, ${p.body}::text, 'pending', now())
      on conflict (tenant_id, channel_id, dedupe_key) where dedupe_key is not null do nothing
      returning id`;
    if (!row) return null;
    await this.deps.jobs.enqueue(
      CHANNEL_POST_JOB,
      { tenantId, postId: row.id },
      { tx, singletonKey: `${row.id}:1` },
    );
    return row.id;
  }

  /**
   * `notification_channel.post`: one attempt of one post, in three parts so that no transaction is open while the app
   * is waited on (as `WebhookDispatcher.deliver`): claim (the post, its channel and link; `next_attempt_at` moves past
   * the attempt's deadline), send, record (only while the post is still at the attempt claimed).
   */
  async post(
    payload: { tenantId: string; postId?: unknown },
    ctx: Pick<TenantStepsJobContext, 'withTx' | 'tenantId'>,
  ): Promise<string> {
    const postId = String(payload.postId);
    const claimSeconds = Math.ceil(this.deps.config.WEBHOOK_TIMEOUT_MS / 1000) + 60;

    const claimed = await ctx.withTx(async (tx) => {
      const [p] = await tx.$queryRaw<PostRow[]>`
        select id, channel_id, body, attempt_count, next_attempt_at, created_at
          from app.notification_channel_post
         where id = ${postId}::uuid and status in ('pending', 'retrying')
           for update skip locked`;
      if (!p) return 'nothing' as const;
      if (p.next_attempt_at && p.next_attempt_at.getTime() > Date.now() + 5_000)
        return 'not-due' as const;
      const channel = await this.channel(tx, p.channel_id);
      // a deleted channel takes its posts with it
      if (!channel) return 'nothing' as const;
      if (channel.status !== 'active') {
        await tx.$executeRaw`
          update app.notification_channel_post
             set status = 'cancelled', next_attempt_at = null, updated_at = now(),
                 error = 'The channel was paused before this post was sent.'
           where id = ${p.id}::uuid`;
        return 'cancelled' as const;
      }
      // queued on a paid plan, played on one without the alerts
      if (!(await this.deps.plans.entitlementsFor(ctx.tenantId, tx)).features.chat_alerts) {
        await tx.$executeRaw`
          update app.notification_channel_post
             set status = 'cancelled', next_attempt_at = null, updated_at = now(),
                 error = 'The plan no longer includes Slack and Teams alerts.'
           where id = ${p.id}::uuid`;
        return 'cancelled' as const;
      }
      const link = await this.deps.secretBox.decrypt(
        new Uint8Array(channel.link_secret),
        channelLinkContext(ctx.tenantId, channel.id),
      );
      await tx.$executeRaw`
        update app.notification_channel_post
           set next_attempt_at = now() + make_interval(secs => ${claimSeconds}::double precision)
         where id = ${p.id}::uuid`;
      return { p, app: channel.app, url: Buffer.from(link).toString('utf8') };
    });
    if (typeof claimed === 'string') return claimed;
    const { p } = claimed;

    const started = new Date();
    const sent = await this.send(claimed.app, claimed.url, p.body);
    const n = p.attempt_count + 1;
    // "too many requests": the app says when to come back, and it says nothing against the channel
    const limited = sent.status === 429 || (sent.status === 503 && sent.retryAfterSeconds !== null);
    // a rate limit does not use up the normal attempts, so a burst or a long limit loses no post
    const cap = limited ? RATE_LIMITED_MAX_ATTEMPTS : this.deps.config.CHANNEL_MAX_ATTEMPTS;
    const dead = !sent.ok && (n >= cap || (sent.status !== null && PERMANENT.has(sent.status)));
    const delay =
      sent.ok || dead
        ? 0
        : limited && sent.retryAfterSeconds !== null
          ? Math.min(Math.max(sent.retryAfterSeconds, 1), MAX_RETRY_AFTER)
          : retryDelaySeconds(n, this.deps.config.WEBHOOK_RETRY_BASE_SECONDS);
    const next = sent.ok ? 'succeeded' : dead ? 'dead' : 'retrying';
    const status = sent.status !== null && sent.status <= 599 ? sent.status : null;

    return ctx.withTx(async (tx) => {
      // 'cancelled' too: the sweep cancels the posts of a paused channel, and this one was already on its way
      const updated = await tx.$executeRaw`
        update app.notification_channel_post
           set status = ${next}::text, attempt_count = ${n}::int,
               next_attempt_at = case when ${next}::text = 'retrying'
                                      then now() + make_interval(secs => ${delay}::double precision) end,
               last_attempt_at = ${started}::timestamptz, response_status = ${status}::int,
               error = ${sent.error}::text, updated_at = now()
         where id = ${p.id}::uuid and attempt_count = ${p.attempt_count}::int
           and status in ('pending', 'retrying', 'cancelled')`;
      if (updated === 0) return 'superseded';
      if (next === 'retrying') {
        await this.deps.jobs.enqueue(
          CHANNEL_POST_JOB,
          { tenantId: ctx.tenantId, postId: p.id },
          { tx, startAfterSeconds: delay, singletonKey: `${p.id}:${n + 1}` },
        );
      }
      // a post that dies counts as a failure, whatever it was last answered
      await this.recordHealth(tx, p, sent, { limited: limited && !dead, dead });
      return next;
    });
  }

  private async channel(tx: Tx, id: string): Promise<ChannelRow | undefined> {
    const [row] = await tx.$queryRaw<ChannelRow[]>`
      select id, app, status, link_secret, consecutive_failures, last_success_at
        from app.notification_channel where id = ${id}::uuid`;
    return row;
  }

  /**
   * The channel's health after an attempt. It pauses itself after CHANNEL_PAUSE_AFTER_FAILURES failed attempts in a
   * row, or when a post dies and nothing was delivered since that post was made. A rate limit counts for neither, unless
   * the post dies of it.
   */
  private async recordHealth(
    tx: Tx,
    post: PostRow,
    sent: ChannelSendResult,
    r: { limited: boolean; dead: boolean },
  ): Promise<void> {
    const id = post.channel_id;
    if (sent.ok) {
      await tx.$executeRaw`
        update app.notification_channel
           set consecutive_failures = 0, failing_since = null, last_success_at = now(),
               last_post_at = now(), last_post_status = 'succeeded', last_error = null
         where id = ${id}::uuid`;
      return;
    }
    // the channel as it is now (its failure count may have moved while the request was out)
    await tx.$queryRaw`select id from app.notification_channel where id = ${id}::uuid for update`;
    const channel = await this.channel(tx, id);
    if (!channel) return;
    const counted = r.limited ? 0 : 1;
    await tx.$executeRaw`
      update app.notification_channel
         set consecutive_failures = consecutive_failures + ${counted}::int,
             failing_since = case when ${counted}::int = 1 then coalesce(failing_since, now())
                                  else failing_since end,
             last_post_at = now(), last_post_status = 'failed', last_error = ${sent.error}::text
       where id = ${id}::uuid`;
    if (r.limited || channel.status !== 'active') return;
    const failures = channel.consecutive_failures + 1;
    const stale =
      r.dead &&
      (channel.last_success_at === null ||
        channel.last_success_at.getTime() < post.created_at.getTime());
    if (failures < this.deps.config.CHANNEL_PAUSE_AFTER_FAILURES && !stale) return;
    await tx.$executeRaw`
      update app.notification_channel
         set status = 'paused', paused_reason = 'failures', paused_at = now()
       where id = ${id}::uuid`;
    // what waited for the morning summary is old news by the time the channel is resumed
    await tx.$executeRaw`
      delete from app.notification_channel_item
       where channel_id = ${id}::uuid and summarised_at is null`;
    await this.deps.audit.write(tx, {
      action: 'notification_channel.paused',
      entityType: 'notification_channel',
      entityId: id,
      before: { status: 'active' },
      after: { status: 'paused', paused_reason: 'failures' },
      meta: { automatic: true, consecutive_failures: failures },
    });
    await this.deps.outbox.publish(tx, {
      type: 'notification_channel.paused',
      aggregateType: 'notification_channel',
      aggregateId: id,
      payload: { channelId: id, failures },
    });
  }

  /**
   * `notification_channel.sweep` (every 5 minutes per tenant): cancels what waits for a paused channel, queues again
   * the attempts whose job was lost (as `WebhookDispatcher.sweep`), and removes finished posts and summarised items
   * older than CHANNEL_RETENTION_DAYS (the post of a loan still out stays). Returns the number of posts queued again.
   */
  async sweep(payload: { tenantId: string }, ctx: Pick<TenantJobContext, 'tx'>): Promise<number> {
    await ctx.tx.$executeRaw`
      update app.notification_channel_post p
         set status = 'cancelled', next_attempt_at = null, updated_at = now(),
             error = 'The channel was paused before this post was sent.'
        from app.notification_channel c
       where c.tenant_id = p.tenant_id and c.id = p.channel_id and c.status = 'paused'
         and p.status in ('pending', 'retrying')`;
    const rows = await ctx.tx.$queryRaw<Array<{ id: string; attempt_count: number }>>`
      select id, attempt_count from app.notification_channel_post
       where status in ('pending', 'retrying') and next_attempt_at < now() - interval '1 minute'
       order by next_attempt_at
       limit 200`;
    for (const r of rows) {
      await this.deps.jobs.enqueue(
        CHANNEL_POST_JOB,
        { tenantId: payload.tenantId, postId: r.id },
        { tx: ctx.tx, singletonKey: `${r.id}:sweep:${r.attempt_count + 1}` },
      );
    }
    // the post of an overdue loan stays while the loan is out: its key is what keeps the next day's alert unposted
    await ctx.tx.$executeRaw`
      delete from app.notification_channel_post p
       where p.status in ('succeeded', 'dead', 'cancelled')
         and p.created_at < now() - make_interval(days => ${CHANNEL_RETENTION_DAYS}::int)
         and not exists (select 1 from app.assignment a
                          where a.tenant_id = p.tenant_id and a.checked_in_at is null
                            and p.dedupe_key = 'loan.overdue:' || a.id::text)`;
    await ctx.tx.$executeRaw`
      delete from app.notification_channel_item
       where summarised_at < now() - make_interval(days => ${CHANNEL_RETENTION_DAYS}::int)`;
    return rows.length;
  }
}
