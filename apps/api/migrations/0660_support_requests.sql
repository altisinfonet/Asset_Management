-- 0660_support_requests [M6-TOPS-06; ED-83]: Help and support. A signed-in person (browser or phone, never an API key
-- nor a support session) sends a Contact support message from the app: a category and a message. The api stores it
-- here, writes an audit entry and announces `support_request.created` through the outbox; the outbox subscriber mails
-- the support team (`SUPPORT_EMAIL`: the reference, the organisation, the person, the plan, the app and the message)
-- and confirms to the person ("We received your message SR-...; we reply by email").
--
-- A tenant table like every other (schema app, FORCE RLS, the standard policy, made by app.create_tenant_table): the
-- organisation's own record of what its people asked, exported with its data. `app_user` may SELECT and INSERT; a
-- message is never changed or deleted by the app (it is erased with the organisation).
--
--   reference    `SR-` and eight Crockford base-32 characters from the id's random bits, what the person quotes and
--                the support team searches for; unique within the organisation (the email to support carries the
--                organisation's id as well)
--   category     question | problem ("Something is not working") | billing | other
--   message      10 to 5000 characters
--   app_version  what the client says it is (the phone app's version, the web app's), at most 40 characters
--   user_agent   the request's User-Agent, at most 300 characters
--
-- The per-person limit (`SUPPORT_REQUESTS_PER_HOUR`, 5) counts this table's rows of the last hour (the index below).
--
-- Expand-only (ED-64): a new table and an index. Migration range 0660-0679 belongs to Help and support.

select app.create_tenant_table(
  'support_request',
  $body$
    user_id      uuid not null,
    reference    text not null check (reference ~ '^SR-[0-9A-HJKMNP-TV-Z]{8}$'),
    category     text not null check (category in ('question', 'problem', 'billing', 'other')),
    message      text not null check (length(btrim(message)) between 10 and 5000),
    app_version  text check (app_version is null or length(app_version) between 1 and 40),
    user_agent   text check (user_agent is null or length(user_agent) between 1 and 300),
    constraint support_request_reference_key unique (tenant_id, reference),
    foreign key (tenant_id, user_id) references app.user_account (tenant_id, id)
  $body$,
  'select, insert'
);
create index support_request_user_idx on app.support_request (tenant_id, user_id, created_at desc);
