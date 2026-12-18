-- 0980_federated_signin [0.8.7, AUDIT B.130, ED-98]: "Sign in with Google" and "Sign in with Microsoft".
--
--   identity.external_identity   (exists since 0007: (provider, subject, tenant) -> login) gains the email the
--                                provider gave when the link was made (shown in Account > Security) and how the link
--                                was made: `account` (the signed-in person linked it), `verified_email` (the first
--                                sign-in with a provider-verified email that a login of this organisation has),
--                                `signup` (a sign-up with the provider created the login).
--   identity.mfa_challenge       `first_factor`: what the challenge followed (the password, or a provider), for the
--                                audit entry of the second step.
--   identity.signup_request      the provider identity of a sign-up made with Google or Microsoft (verified email): the
--                                login it creates or joins is linked to it.
--
-- No new table, role or grant: app_identity already reads, inserts and deletes identity.external_identity and writes
-- the other two (0240); the retention role already deletes the rows of all three (0241, 0880). Expand-only (ED-64):
-- new nullable columns, or one with a default, and checks on the new columns only. Migration range 0980-0999 belongs
-- to this change.

alter table identity.external_identity
  add column email      text,
  add column linked_via text,
  add constraint external_identity_linked_via_check
    check (linked_via is null or linked_via in ('account', 'verified_email', 'signup')),
  add constraint external_identity_email_check check (email is null or length(email) <= 320);

comment on column identity.external_identity.email is
  'The email the identity provider gave when the link was made (lower case; shown to the person). Never used to sign in: the provider''s subject is (0.8.7, ED-98).';
comment on column identity.external_identity.linked_via is
  'How the link was made: account (linked by the signed-in person), verified_email (first sign-in with a provider-verified email of the login), signup (a sign-up with the provider) (0.8.7, ED-98).';

alter table identity.mfa_challenge
  add column first_factor text not null default 'password',
  add constraint mfa_challenge_first_factor_check
    check (first_factor in ('password', 'google', 'microsoft'));

comment on column identity.mfa_challenge.first_factor is
  'What the second step follows: the password, or a sign-in with Google or Microsoft (0.8.7, ED-98). The second factor is asked either way.';

alter table identity.signup_request
  add column federated_provider text,
  add column federated_subject  text,
  add constraint signup_request_federated_check check (
    (federated_provider is null and federated_subject is null)
    or (federated_provider in ('google', 'microsoft') and federated_subject is not null
        and length(federated_subject) <= 300));

comment on column identity.signup_request.federated_provider is
  'A sign-up made with Google or Microsoft (its email verified by the provider): the provider, linked to the login the sign-up creates or joins (0.8.7, ED-98).';
comment on column identity.signup_request.federated_subject is
  'The provider''s stable identity of that sign-up (Google sub; Microsoft tid:oid); cleared with the sign-up''s other secrets when it finishes or expires (0.8.7, ED-98).';

-- the retention job clears the provider identity of an expired sign-up together with its other secrets (as 0880)
grant update (federated_provider, federated_subject) on identity.signup_request to app_retention;
