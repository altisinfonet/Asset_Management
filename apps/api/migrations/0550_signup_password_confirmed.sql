-- 0550_signup_password_confirmed [M6-TOPS-01; ED-78 amendment of 2026-12-09, "the password of a pending sign-up"]:
-- the password a waiting sign-up holds is the mailbox owner's.
--
-- Until now signing up again with the email of a waiting sign-up replaced its password hash, and the link of the mail
-- (the mailbox) then created the organisation with whatever hash the request held: anybody could sign up with someone
-- else's email and their own password, and an owner who opened the link handed them the new organisation's login.
-- Now signing up again never replaces the hash, and the hash is used only once the holder of the link (the mailbox)
-- confirmed it: by typing the password chosen at sign-up, or by setting a new one from the link.
--
--   - `password_confirmed_at`: when the holder of the link confirmed (or set) the request's current password. Creating
--     or joining from the link needs it; signing in resumes a sign-up only with it. Requests of the previous release
--     have none: their owner confirms the password at the link once.
--
-- Expand-only (ED-64): a nullable column. Migration range 0550-0559 belongs to this amendment.

alter table identity.signup_request add column password_confirmed_at timestamptz;

comment on column identity.signup_request.password_confirmed_at is
  'when the holder of the link (the mailbox) confirmed or set the current password; needed to create or join, and for signing in to resume (ED-78, 2026-12-09)';
