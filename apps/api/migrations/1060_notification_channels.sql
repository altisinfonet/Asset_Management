-- 1060_notification_channels [V1.1-3; ED-108]: Slack and Microsoft Teams alerts.
--
-- `app.notification_channel` is one channel of the organisation: a name, the app (`slack` or `teams`), the team alert
-- types it gets (`types`), and `active` or `paused` (by an administrator, `manual`, or by the system after repeated
-- failure, `failures`). The link the administrator copied from the app is a SECRET (whoever has it can post to the
-- channel), so the api ENVELOPE-ENCRYPTS it (`link_secret`, the SecretBox format of M1-PLAT-08 bound to the context
-- `notification-channel-link:<tenant>:<channel>`), with the id of the master key that wrapped it (`link_key_id`). It is
-- never stored in clear and never returned again; `link_hint` (its last characters) is what the screens show.
-- `consecutive_failures` / `failing_since` / `last_*` are the channel's health, kept by the posting job.
--
-- `app.notification_channel_item` holds the alerts that wait for the channel's morning summary: the alert type, the
-- only values a channel may show (`vars`, no person's name) and the link into the app. `summarised_at` is set when a
-- summary took the item. One per (channel, `dedupe_key`).
--
-- `app.notification_channel_post` is what is sent: one row per post, an `alert` or a `summary`, with the exact body
-- (`body`, frozen when the post is made: retries send the same), the status (`pending` -> `succeeded`, or `retrying`
-- -> ... -> `dead`; `cancelled` when the channel was paused first), the attempts and the last answer. One per
-- (channel, `dedupe_key`) when it has one.
--
-- Deleting a channel deletes its items and posts (and the encrypted link goes with the row).
--
-- Expand-only (ED-64): three new tables and their indexes. No permission migration: `notification:manage` exists.
-- Migration range 1060-1079 belongs to this change.

-- -----------------------------------------------------------------------------
-- Channels
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'notification_channel',
  $body$
    name                  text not null check (length(name) between 1 and 100),
    app                   text not null check (app in ('slack', 'teams')),
    link_secret           bytea not null check (octet_length(link_secret) between 1 and 16384),
    link_key_id           text not null check (length(link_key_id) between 1 and 64),
    link_hint             text not null check (length(link_hint) between 1 and 8),
    types                 text[] not null
                          check (cardinality(types) between 1 and 8 and array_position(types, null) is null),
    status                text not null default 'active' check (status in ('active', 'paused')),
    paused_reason         text check (paused_reason is null or paused_reason in ('manual', 'failures')),
    paused_at             timestamptz,
    consecutive_failures  integer not null default 0 check (consecutive_failures >= 0),
    failing_since         timestamptz,
    last_post_at          timestamptz,
    last_post_status      text check (last_post_status is null or last_post_status in ('succeeded', 'failed')),
    last_error            text check (last_error is null or length(last_error) <= 500),
    last_success_at       timestamptz,
    constraint notification_channel_paused check ((status = 'paused') = (paused_reason is not null))
  $body$,
  'select, insert, update, delete'
);
-- the routing of an alert: the active channels of the organisation
create index notification_channel_active_idx on app.notification_channel (tenant_id) where status = 'active';

-- -----------------------------------------------------------------------------
-- Alerts waiting for the morning summary
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'notification_channel_item',
  $body$
    channel_id     uuid not null,
    type           text not null check (length(type) between 1 and 100),
    vars           jsonb not null check (jsonb_typeof(vars) = 'object' and pg_column_size(vars) <= 4096),
    link           text check (link is null or length(link) <= 500),
    dedupe_key     text not null check (length(dedupe_key) between 1 and 200),
    summarised_at  timestamptz,
    unique (tenant_id, channel_id, dedupe_key),
    foreign key (tenant_id, channel_id) references app.notification_channel (tenant_id, id) on delete cascade
  $body$,
  'select, insert, update, delete'
);
-- the summary: a channel's waiting items, oldest first
create index notification_channel_item_waiting_idx on app.notification_channel_item (tenant_id, channel_id, created_at)
  where summarised_at is null;

-- -----------------------------------------------------------------------------
-- Posts
-- -----------------------------------------------------------------------------

select app.create_tenant_table(
  'notification_channel_post',
  $body$
    channel_id       uuid not null,
    kind             text not null check (kind in ('alert', 'summary')),
    type             text check (type is null or length(type) between 1 and 100),
    dedupe_key       text check (dedupe_key is null or length(dedupe_key) <= 200),
    body             text not null check (octet_length(body) <= 65536),
    status           text not null default 'pending'
                     check (status in ('pending', 'retrying', 'succeeded', 'dead', 'cancelled')),
    attempt_count    integer not null default 0 check (attempt_count between 0 and 20),
    next_attempt_at  timestamptz,
    last_attempt_at  timestamptz,
    response_status  integer check (response_status is null or response_status between 100 and 599),
    error            text check (error is null or length(error) <= 500),
    foreign key (tenant_id, channel_id) references app.notification_channel (tenant_id, id) on delete cascade
  $body$,
  'select, insert, update, delete'
);
create unique index notification_channel_post_dedupe_idx on app.notification_channel_post
  (tenant_id, channel_id, dedupe_key) where dedupe_key is not null;
-- the sweep: posts whose next attempt is due (a lost job is queued again)
create index notification_channel_post_due_idx on app.notification_channel_post (tenant_id, next_attempt_at)
  where status in ('pending', 'retrying');
