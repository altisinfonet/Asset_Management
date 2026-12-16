-- 0850_support_session_operator_status [0.8.2, ED-82 / ED-58 follow-up; AUDIT B.109]: the independent security review of
-- 2026-12-16 (tenant isolation) found that the authentication of a support session never looked at the operator account
-- that started it: a session of an operator disabled or reset by other means than the CLI kept working until it ended.
--
-- `SupportSessionService.lookup` (the authentication of every support request, on the sign-in pool as `app_identity`)
-- now joins `identity.operator_account` and accepts a session only while its operator is `active`. The sign-in role
-- reads two columns of that table, the id and the status, nothing else (never a password hash, a TOTP secret, an
-- email or a name): a column-level grant, checked both ways by the role audit (src/db/maintenance.ts,
-- IDENTITY_ROLE_PRIVILEGES).
--
-- Expand-only (ED-64): one grant.

grant select (id, status) on identity.operator_account to app_identity;
