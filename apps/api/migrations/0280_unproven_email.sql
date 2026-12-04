-- 0280_unproven_email [M4-SHA-04; ED-65]: an email address changed by an administrator is not proven.
--
-- The security review before the Cloud beta (AUDIT B.62, finding SR-01) found that an administrator of one
-- organisation could change their own (or another user's) email to a person's address in another organisation and
-- then use Switch organisation (ED-59), which trusts the live sign-in of the same email, to enter that person's
-- login without a password. From 0.4.0 an email change by `PATCH /v1/users/{id}` ends every sign-in of the user,
-- deletes the login's password and its outstanding reset and invitation links, so only a link mailed to the new
-- address opens the login again. The sign-in role therefore needs DELETE on `identity.credential` (until now it
-- could only insert and update a password; the role audit in src/db/maintenance.ts checks the new exact set).
-- Migration range 0280-0289 belongs to the security review.

grant delete on identity.credential to app_identity;
