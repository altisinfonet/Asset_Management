import type { components } from '@assettracker/api-client';

/**
 * Auth wire types, taken from the generated contract (docs/engineering/openapi.yaml) so a contract
 * change that breaks the screens fails the typecheck.
 */
type Schemas = components['schemas'];

export type User = Schemas['User'];
export type TenantChoice = Schemas['TenantChoice'];
export type LoginRequest = Schemas['LoginRequest'];
export type LoginResponse = Schemas['LoginResponse'];
export type MfaVerifyRequest = Schemas['MfaVerifyRequest'];
export type MfaMethod = MfaVerifyRequest['method'];
export type Me = Schemas['Me'];
/** M2-LOC-03: the subtrees a location-scoped principal is limited to (`Me.location_scope`, when not null). */
export type LocationScope = NonNullable<Me['location_scope']>;
export type ScopeLocation = Schemas['ScopeLocation'];
export type InvitationInfo = Schemas['InvitationInfo'];
export type AcceptInvitationRequest = Schemas['AcceptInvitationRequest'];
export type MfaEnrolment = Schemas['MfaEnrolment'];
/** Ten single-use recovery codes, shown exactly once, and the rotated CSRF token. */
export type MfaEnrolmentResult = Schemas['MfaEnrolmentConfirmed'];
export type SessionInfo = Schemas['SessionInfo'];
/** M4-TOPS-02 (ED-59): an organisation of the signed-in email (Switch organisation). */
export type OrganisationChoice = Schemas['OrganisationChoice'];
export type SwitchOrganisationRequest = Schemas['SwitchOrganisationRequest'];
export type SwitchOrganisationResponse = Schemas['SwitchOrganisationResponse'];
/** M6-MOBL-02 (ED-80): "Delete my account". */
export type AccountDeletionPreview = Schemas['AccountDeletionPreview'];
export type AccountDeletionRequest = Schemas['AccountDeletionRequest'];
export type AccountDeletionResult = Schemas['AccountDeletionResult'];
export type AccountDeletionConfirmRequest = Schemas['AccountDeletionConfirmRequest'];
export type AccountDeletionConfirmResponse = Schemas['AccountDeletionConfirmResponse'];
export type AccountDeletionCancelResponse = Schemas['AccountDeletionCancelResponse'];
export type AccountDeletionStatus = Schemas['AccountDeletionStatus'];
/** Ten fresh recovery codes (the old set stops working). */
export type MfaRecoveryCodes = Schemas['MfaRecoveryCodes'];
/**
 * Proof of a recent sign-in for a sensitive action: the current password OR a current TOTP code.
 * Written by hand because the generator renders the contract's `anyOf` as `unknown`.
 */
export type ReauthRequest = { password: string } | { totp_code: string };
