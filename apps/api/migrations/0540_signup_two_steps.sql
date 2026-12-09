-- 0540_signup_two_steps [M6-TOPS-01; ED-78 amendment of 2026-12-09]: sign-up in two steps, and "Create an
-- organisation" for signed-in people.
--
-- Founder 2026-12-09: a new person signs up with their own details (name, email, password) and only after verifying
-- the email chooses to create an organisation (or join one that invited them). So a sign-up request no longer carries
-- the organisation's name when it is made: the name comes with the second step, and is kept on the request only
-- when it must wait (a second Free organisation waits for a paid plan or an operator's approval, decision 30).
--
--   - `organisation_name` may be NULL (a request waiting for its second step has none yet).
--   - `link_opened_at`: when the current link was first opened. The first opening of a link gives the person
--     `SIGNUP_FINISH_DAYS` (7) to finish the step (`expires_at` moves on); a new link (a resend, signing up again, an
--     approval) clears it. `verified_at` stays the first verification ever (the funnel counts it once).
--   - `source`: `public` (the sign-up form) or `in_app` (a signed-in person's "Create an organisation": a row records
--     every organisation they create, so the daily limits and the funnel count it, and a second Free one waiting for
--     an operator's approval appears in the console like a public one).
--
-- Expand-only (ED-64): a relaxed NOT NULL, a nullable column, a column with a constant default, a check replaced by a
-- wider one. Migration range
-- 0540-0549 belongs to the two-step sign-up.

alter table identity.signup_request alter column organisation_name drop not null;

alter table identity.signup_request add column link_opened_at timestamptz;

alter table identity.signup_request
  add column source text not null default 'public' check (source in ('public','in_app'));

comment on column identity.signup_request.link_opened_at is
  'when the current link was first opened; that opening gives SIGNUP_FINISH_DAYS to create the organisation or join one (ED-78, 2026-12-09)';
comment on column identity.signup_request.source is
  'public: the sign-up form; in_app: a signed-in person''s Create an organisation (ED-78, 2026-12-09)';

-- A signed-in person's request for an operator's approval (`in_app`) carries no password: approved, they create the
-- organisation from the app again, where their current login's password is used (no password hash is copied here).
alter table identity.signup_request drop constraint signup_request_check;
-- compatible: strictly wider than the check dropped just above (every row it allowed is allowed); the previous release never writes source = 'in_app'
alter table identity.signup_request add constraint signup_request_password_check
  check (status in ('completed','expired') or password_hash is not null or source = 'in_app');
