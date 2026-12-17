-- 0880_privacy_gaps [0.8.5; ED-93, AUDIT B.121; lawyer brief F-1, F-2, F-3, F-6, F-7, F-8, F-9]: five privacy gaps found
-- by the review of docs/legal/lawyer-brief.md, fixed together.
--
-- 1. Retention periods for records kept forever (F-1, F-2; ED-93). The retention role (`app_retention`, the scheduler's
--    daily partition job and `cli retention:run`) deletes, in batches, each with its operator audit row:
--      identity.session           ended (signed out, revoked or expired) more than RETENTION_SESSION_DAYS (90) ago
--      identity.operator_session  the same rule (our staff's sessions)
--      identity.security_event    older than RETENTION_SECURITY_EVENT_MONTHS (12)
--      identity.operator_audit    older than RETENTION_OPERATOR_AUDIT_MONTHS (24); the records of a purge and of an
--                                 erasure are kept (our proof that the data was deleted; ids and counts only)
--      app.notification (+ delivery rows)  older than RETENTION_NOTIFICATION_MONTHS (12)
--      app.support_request (+ the console's copy)  not changed for RETENTION_SUPPORT_REQUEST_MONTHS (24)
--      identity.signup_request    unfinished or ended more than RETENTION_SIGNUP_DAYS (30) ago (was: about 1 in 100
--                                 new sign-ups swept them)
--    It already holds SELECT and DELETE on the session, security log, sign-up and tenant tables. New here: DELETE on
--    the operator audit and the operator sessions with SELECT of the columns the rule reads (never a token hash, an
--    address or a detail), and UPDATE of the three columns the sign-up sweep clears (an expired request loses its
--    password and link hashes at once, as the api's old sweep did).
--
-- 2. Terms of Service and Privacy policy accepted at sign-up (F-6). `POST /v1/signup` refuses a form without the
--    acceptance (422); the time and the version of the texts (`LEGAL_TERMS_VERSION`) are kept on the sign-up request
--    and copied to the login the sign-up creates or joins (`app.user_account`, exported with the organisation's data).
--    Logins from before (or made by an invitation) have none: nullable columns.
--
-- 3. An Administrator erases a person without a login from the web app (F-8). `POST /v1/people/{id}/erase` writes a
--    request to `app.person_erasure` (a tenant table: FORCE RLS, the standard policy, `app_user` SELECT and INSERT,
--    `app_retention` SELECT and DELETE by the conventions) and wakes the scheduler, which erases the person as the
--    retention role (the code of `cli person:erase`) and deletes the request in the erasure's transaction. One open
--    request per person.
--
-- 4. Erasure clears the copies of the person's address outside the person record (F-3): the organisation's sign-up
--    email in `identity.tenant_plan` and the owner address of the operator console's overview row. UPDATE of those
--    two columns only.
--
-- 5. The "new sign-in" email (F-7; ED-93). A sign-in (browser or phone, after any second factor) records a device key
--    on its session: the SHA-256 of the browser's long-lived device cookie, or of the phone's device id (never the IP
--    address or the user agent). A sign-in from a key not seen for the person in the last 90 days mails them
--    `auth.new-login`; `new_login_mailed_at` marks the sessions that did (the per-person hourly limit counts them).
--
-- Expand-only (ED-64): nullable columns, a new table, an index, grants. Migration range 0880-0899 belongs to this
-- change.

-- ---- 1. retention grants
grant select (id, at, action) on identity.operator_audit to app_retention;
grant delete on identity.operator_audit to app_retention;
grant select (id, expires_at, idle_expires_at, revoked_at) on identity.operator_session to app_retention;
grant delete on identity.operator_session to app_retention;
grant update (status, password_hash, token_hash) on identity.signup_request to app_retention;

-- ---- 2. terms acceptance
alter table identity.signup_request
  add column terms_accepted_at timestamptz,
  add column terms_version text check (terms_version is null or terms_version ~ '^[A-Za-z0-9._-]{1,40}$');
comment on column identity.signup_request.terms_accepted_at is
  'F-6: when the person ticked "I agree to the Terms of Service and the Privacy policy" (null: before 0.8.5).';
comment on column identity.signup_request.terms_version is
  'F-6: the version of the texts accepted (LEGAL_TERMS_VERSION at the time).';

alter table app.user_account
  add column terms_accepted_at timestamptz,
  add column terms_version text check (terms_version is null or terms_version ~ '^[A-Za-z0-9._-]{1,40}$');
comment on column app.user_account.terms_accepted_at is
  'F-6: when this login accepted the Terms of Service and the Privacy policy at sign-up (null: invited, or before 0.8.5).';
comment on column app.user_account.terms_version is
  'F-6: the version of the texts accepted (LEGAL_TERMS_VERSION).';

-- ---- 3. an Administrator's erasure request of a person without a login
select app.create_tenant_table(
  'person_erasure',
  $body$
    person_id     uuid not null,
    requested_by  uuid not null,
    constraint person_erasure_person_key unique (tenant_id, person_id),
    foreign key (tenant_id, person_id) references app.person (tenant_id, id),
    foreign key (tenant_id, requested_by) references app.user_account (tenant_id, id)
  $body$,
  'select, insert'
);

-- ---- 4. erasure clears the copies of the address
grant update (signup_email) on identity.tenant_plan to app_retention;
grant update (owner_email) on identity.tenant_overview to app_retention;

-- ---- 5. the new-device sign-in email
alter table identity.session
  add column device_key text check (device_key is null or device_key ~ '^[0-9a-f]{64}$'),
  add column new_login_mailed_at timestamptz;
comment on column identity.session.device_key is
  'ED-93: SHA-256 (hex) of the browser''s device cookie or of the phone''s device id; never an address or a user agent.';
comment on column identity.session.new_login_mailed_at is
  'ED-93: this sign-in mailed the person "New sign-in" (the per-person hourly limit counts these).';
-- compatible: identity.session is small (one row per sign-in, ended rows deleted after 90 days since this release)
create index session_device_key_idx on identity.session (tenant_id, user_id, device_key)
  where device_key is not null;
