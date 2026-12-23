-- 1080_receiver_confirmation [V1.1-6; ED-109]: the receiver of a hand-over confirms it, or says it is not right.
--
-- `app.assignment` already has `acceptance_state` (0041: `not_required`, `pending`, `accepted`, `declined`). These
-- columns hold the answer to it: when it was given (`acceptance_answered_at`) and how (`acceptance_via`: the
-- `email`ed link, or `on_the_spot` on the screen of the staff member who hands over), on which kind of device
-- (`acceptance_device`: `web` or `phone`), the name the receiver typed (`acceptance_typed_name`), the staff member
-- whose screen took an on-the-spot answer (`acceptance_staff_user_id`), the receiver's comment
-- (`acceptance_comment`, for "not right"), when the link was last mailed (`acceptance_link_sent_at`), and when and by
-- whom a reported hand-over was marked as sorted (`acceptance_sorted_at`, `acceptance_sorted_by`). The typed name and
-- the comment are personal data: erasing the person clears them (the retention role holds UPDATE on these two only).
--
-- `identity.receipt_token` is the link in the receiver's mail: the receiver has no login, so the link alone must find
-- the hand-over before any tenant is known. Only the SHA-256 HASH of the token is kept, never the token: the link
-- cannot be rebuilt from the database. It points at one assignment, expires (`expires_at`) and is used once
-- (`used_at`, `answer`). It goes with its assignment (on delete cascade), with the person's erasure and with the
-- organisation's purge. The sign-in role (`app_identity`) reads and writes it; the runtime role does not.
--
-- The asset history gets `receipt_confirmed`, `receipt_reported` and `receipt_sorted`; the security log gets
-- `receipt_link_invalid`.
--
-- Expand-only (ED-64): nullable columns, wider checks, a new table and an index. Migration range 1080-1099 belongs to
-- this change.

-- -----------------------------------------------------------------------------
-- The answer, on the custody period
-- -----------------------------------------------------------------------------

alter table app.assignment
  add column acceptance_answered_at   timestamptz,
  add column acceptance_via           text check (acceptance_via in ('email', 'on_the_spot')),
  add column acceptance_device        text check (acceptance_device in ('web', 'phone')),
  add column acceptance_typed_name    text check (char_length(acceptance_typed_name) between 1 and 200),
  add column acceptance_staff_user_id uuid,
  add column acceptance_comment       text check (char_length(acceptance_comment) <= 500),
  add column acceptance_link_sent_at  timestamptz,
  add column acceptance_sorted_at     timestamptz,
  add column acceptance_sorted_by     uuid,
  add constraint assignment_acceptance_via_chk
    check (acceptance_via is null or acceptance_answered_at is not null),
  add foreign key (tenant_id, acceptance_staff_user_id) references app.user_account (tenant_id, id),
  add foreign key (tenant_id, acceptance_sorted_by) references app.user_account (tenant_id, id);

-- the list filter: open hand-overs still waiting for an answer, or reported as not right
create index assignment_acceptance_open_idx on app.assignment (tenant_id, acceptance_state)
  where checked_in_at is null and acceptance_state in ('pending', 'declined');

-- person erasure (ED-62) clears the two personal texts, nothing else of the custody record
grant update (acceptance_typed_name, acceptance_comment) on app.assignment to app_retention;

-- -----------------------------------------------------------------------------
-- The link in the mail
-- -----------------------------------------------------------------------------

create table identity.receipt_token (
  token_hash    bytea primary key,
  tenant_id     uuid not null,
  assignment_id uuid not null,
  expires_at    timestamptz not null,
  used_at       timestamptz,
  answer        text check (answer in ('confirmed', 'not_right')),
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, assignment_id) references app.assignment (tenant_id, id) on delete cascade
);
create index receipt_token_assignment_idx on identity.receipt_token (tenant_id, assignment_id);
create index receipt_token_expires_idx on identity.receipt_token (expires_at);
comment on table identity.receipt_token is
  'non-tenant: the hash of a mailed confirmation link must resolve to its organisation and hand-over before any tenant context can open';

grant select, insert, update, delete on identity.receipt_token to app_identity;
grant select, delete on identity.receipt_token to app_retention;

-- -----------------------------------------------------------------------------
-- Event types
-- -----------------------------------------------------------------------------

-- the check lives on the partitioned parent and is inherited by every partition, as in 0130
alter table app.asset_history drop constraint asset_history_event_type_check;
alter table app.asset_history add constraint asset_history_event_type_check check (event_type in (
  'created','updated','status_changed','location_changed','checked_out','checked_in',
  'transferred','repair_opened','repair_completed','archived','restored','label_printed','imported',
  'custody_undone',
  'receipt_confirmed','receipt_reported','receipt_sorted'));

alter table identity.security_event drop constraint security_event_event_type_check;
alter table identity.security_event add constraint security_event_event_type_check check (event_type in (
  'login_failed','api_key_invalid','session_invalid','tenant_inactive','other',
  'account_locked','mfa_failed','password_reset_requested','password_reset_failed',
  'invitation_token_invalid','csrf_rejected','throttled',
  -- 0210 (M3-AUTH-01)
  'mobile_grant_invalid','refresh_token_reused','access_token_invalid',
  -- 1080 (V1.1-6)
  'receipt_link_invalid'));
