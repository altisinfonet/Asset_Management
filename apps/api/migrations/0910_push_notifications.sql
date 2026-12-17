-- 0910_push_notifications [M6-MOBL-03; ED-95]: push notifications on the phone (Cloud only, `PUSH_ENABLED`).
--
-- A person turns "Phone notifications" on in the app (Me); the app asks the phone's permission then, and only then,
-- and registers its Expo push token for ITS sign-in (one phone session). The worker sends the notifications the person
-- wants on the phone through Expo's push service, in batches, and checks Expo's receipts afterwards.
--
--   push_device   one row per phone sign-in (identity.session of client kind `mobile`) with a push token: the token
--                 ENCRYPTED with the api's SecretBox (context `<tenant>:push:<id>`; whoever holds an Expo push token
--                 can address the phone) and its SHA-256 for uniqueness (the same phone signed in again replaces its
--                 row). `session_expires_at` is the absolute end of that sign-in: a row past it is never used and is
--                 removed by the next send. Removed on sign-out, on the revocation of the sign-in (every path that
--                 revokes a session, see src/push/push-devices.ts), when Expo answers DeviceNotRegistered, and with
--                 the person (erasure) or the organisation (purge).
--   push_message  the notifications waiting to go to the person's phones (one row per notification), claimed by the
--                 `push.send` job; `sent` rows are kept a few days for the receipts, then deleted.
--   push_ticket   Expo's ticket of one message to one device, kept until its receipt was read (`push.receipts`).
--
-- notification_preference gains `push` (null: the type's default, src/notifications/types.ts) and the delivery log the
-- channel `push`.
--
-- Expand-only (ED-64): three new tables, a nullable column and a wider IN-list.

select app.create_tenant_table(
  'push_device',
  $body$
    user_id             uuid not null,
    session_id          uuid not null,
    platform            text not null check (platform in ('ios', 'android')),
    token_hash          bytea not null check (octet_length(token_hash) = 32),
    token_enc           bytea not null check (octet_length(token_enc) between 16 and 2048),
    session_expires_at  timestamptz not null,
    last_sent_at        timestamptz,
    constraint push_device_session_key unique (tenant_id, session_id),
    constraint push_device_token_key unique (tenant_id, token_hash),
    foreign key (tenant_id, user_id) references app.user_account (tenant_id, id)
  $body$,
  'select, insert, update, delete'
);
create index push_device_user_idx on app.push_device (tenant_id, user_id);

select app.create_tenant_table(
  'push_message',
  $body$
    notification_id  uuid not null,
    user_id          uuid not null,
    status           text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
    attempts         integer not null default 0 check (attempts between 0 and 100),
    next_attempt_at  timestamptz not null default now(),
    sent_at          timestamptz,
    error            text check (error is null or length(error) <= 200),
    constraint push_message_notification_key unique (tenant_id, notification_id),
    foreign key (tenant_id, notification_id) references app.notification (tenant_id, id),
    foreign key (tenant_id, user_id) references app.user_account (tenant_id, id)
  $body$,
  'select, insert, update, delete'
);
create index push_message_due_idx on app.push_message (tenant_id, next_attempt_at)
  where status in ('pending', 'sending');

select app.create_tenant_table(
  'push_ticket',
  $body$
    device_id   uuid not null,
    ticket_id   text not null check (length(ticket_id) between 1 and 100),
    foreign key (tenant_id, device_id) references app.push_device (tenant_id, id) on delete cascade
  $body$,
  'select, insert, delete'
);
create index push_ticket_device_idx on app.push_ticket (tenant_id, device_id);

-- the person's choice per type for the phone; null = the type's default
alter table app.notification_preference add column push boolean;

-- the delivery log records the phone channel too
alter table app.notification_delivery drop constraint notification_delivery_channel_check,
  add constraint notification_delivery_channel_check
  check (channel in ('in_app', 'email', 'push'));

-- the retention role (ED-62): erasure of a person and the purge of an organisation delete these rows too
grant select, delete on app.push_device, app.push_message, app.push_ticket to app_retention;
