-- 0700_support_request_lookup [M6-TOPS-06 follow-up; ED-83, ED-58 amendments of 2026-12-11]: the operator console's
-- Support requests page. A Contact support message (0660) is a tenant row, `app.support_request` (FORCE RLS), which
-- the operator console's role `app_operator` must never read (ED-58: no USAGE on schema `app`). The console reads a
-- CONTROL-PLANE COPY instead, like the support grants (`identity.support_grant_lookup`, 0620) and the organisation
-- counts (`identity.tenant_overview`, 0232):
--
--   identity.support_request_lookup   one row per message: the reference, the organisation (its id, and its name when
--                                      the message was sent), the person (id, name, email, roles), the category, the
--                                      message, the app version, the user agent and the time.
--
-- The message is customer content, but content the customer chose to send TO US: the same text is already mailed to
-- the support address (`SUPPORT_EMAIL`) with the same details, so the copy adds no exposure beyond that email, and
-- it lets the console list, filter and read the requests without a mailbox. Nothing secret is copied: no session,
-- token, key or IP address.
--
-- Who touches it (the role audit in src/db/maintenance.ts checks the exact sets):
--   - `app_identity` (the api's sign-in pool) INSERT only, blind like the security log: the api writes the copy in
--     the request that stores the message, LAST, inside the tenant transaction after the row, the audit entry and the
--     outbox event (ED-61 rule 4, like a support grant). Not the outbox subscriber: it runs in the worker, which has
--     no sign-in pool, and the runtime role `app_user` must never write a control-plane row (a SQL injection in a
--     tenant query could then forge requests for another organisation);
--   - `app_operator` SELECT (the console's list, its filters and the detail);
--   - `app_retention` SELECT, DELETE: deleted with the organisation, and a person's rows when that person is erased
--     (DSAR, ED-62; "Delete my account", ED-80), since the copy names them;
--   - no tenant role (`app_user`) reads it.
--
-- The organisation's own row, its export (`support_requests`) and its audit entry are unchanged.
--
-- Backfill: the messages stored before this migration are copied once, per organisation under its RLS context (the
-- owner is bound by FORCE RLS, as in 0300), with the person's roles as the support email names them.
--
-- Expand-only (ED-64): a new control-plane table, its indexes and grants, and a backfill INTO the new table only.
-- Migration range 0700-0719 belongs to this change.

create table identity.support_request_lookup (
  id                 uuid primary key,
  tenant_id          uuid not null references identity.tenant_directory (tenant_id),
  reference          text not null check (reference ~ '^SR-[0-9A-HJKMNP-TV-Z]{8}$'),
  organisation_name  text not null check (length(organisation_name) between 1 and 200),
  user_id            uuid not null,
  user_name          text not null check (length(user_name) between 1 and 320),
  user_email         text not null check (length(user_email) between 3 and 320),
  user_roles         text not null default '' check (length(user_roles) <= 300),
  category           text not null check (category in ('question', 'problem', 'billing', 'other')),
  message            text not null check (length(btrim(message)) between 10 and 5000),
  app_version        text check (app_version is null or length(app_version) between 1 and 40),
  user_agent         text check (user_agent is null or length(user_agent) between 1 and 300),
  created_at         timestamptz not null,
  constraint support_request_lookup_reference_key unique (tenant_id, reference)
);
create index support_request_lookup_created_idx on identity.support_request_lookup (created_at desc, id desc);
create index support_request_lookup_tenant_idx
  on identity.support_request_lookup (tenant_id, created_at desc, id desc);
create index support_request_lookup_user_idx on identity.support_request_lookup (tenant_id, user_id);
comment on table identity.support_request_lookup is
  'non-tenant: the control-plane copy of a Contact support message (the text the customer sent to us, the organisation, the person and the app) that the operator console lists (ED-83); written by the api as app_identity';

-- Grants: explicit, per table.
grant insert         on identity.support_request_lookup to app_identity;
grant select         on identity.support_request_lookup to app_operator;
grant select, delete on identity.support_request_lookup to app_retention;

-- compatible: copies the existing Contact support messages into the NEW table only (one pass per organisation under its RLS context); no existing row or object changes
do $$
declare
  t uuid;
begin
  for t in select tenant_id from identity.tenant_directory loop
    perform set_config('app.tenant_id', t::text, true);
    insert into identity.support_request_lookup
      (id, tenant_id, reference, organisation_name, user_id, user_name, user_email, user_roles, category, message,
       app_version, user_agent, created_at)
    select s.id, s.tenant_id, s.reference, left(tn.name, 200), u.id,
           left(coalesce(nullif(u.display_name, ''), u.email), 320), u.email,
           left(coalesce((
             select string_agg(case when ra.scope_type = 'tenant' then r.name
                                    else r.name || ' (' || ra.scope_type || ')' end,
                               ', ' order by r.name, ra.scope_type)
               from app.role_assignment ra
               join app.role r on r.id = ra.role_id
              where ra.user_id = u.id), ''), 300),
           s.category, s.message, s.app_version, s.user_agent, s.created_at
      from app.support_request s
      join app.user_account u on u.id = s.user_id
      join app.tenant tn on tn.id = s.tenant_id
    on conflict do nothing;
  end loop;
  perform set_config('app.tenant_id', '', true);
end
$$;
