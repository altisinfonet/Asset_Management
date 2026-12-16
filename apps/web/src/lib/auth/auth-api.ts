import { getApi } from '@/lib/api';
import { setCsrfToken } from './http';
import type {
  AcceptInvitationRequest,
  AccountDeletionCancelResponse,
  AccountDeletionConfirmRequest,
  AccountDeletionConfirmResponse,
  AccountDeletionPreview,
  AccountDeletionRequest,
  AccountDeletionResult,
  InvitationInfo,
  LoginRequest,
  LoginResponse,
  Me,
  MfaEnrolment,
  MfaEnrolmentResult,
  MfaRecoveryCodes,
  MfaVerifyRequest,
  OrganisationChoice,
  ReauthRequest,
  SessionInfo,
  SwitchOrganisationRequest,
  SwitchOrganisationResponse,
} from './types';

/**
 * Typed calls for the auth endpoints, all through the generated client (`getApi().http`): paths,
 * bodies and responses are checked against docs/engineering/openapi.yaml, and the client adds the
 * CSRF header, an idempotency key and turns failures into `ApiError`s.
 *
 * `confirmMfaEnrolment` rotates the session: the response carries the new `csrf_token`, stored here
 * before the next mutation. `disableMfa` and `regenerateRecoveryCodes` need re-authentication in the
 * body (`ReauthRequest`); neither rotates the session or returns a CSRF token. Disabling revokes the
 * user's OTHER sessions and keeps this one.
 */
const http = () => getApi().http;

export const authApi = {
  async getMe(signal?: AbortSignal): Promise<Me> {
    const { data } = await http().GET('/v1/auth/me', { signal });
    const me = data as Me;
    setCsrfToken(me.csrf_token);
    return me;
  },

  /** ED-84: the person's own time zone (`null` = the organisation's); answers the new `Me`. */
  async updateMe(body: {
    timezone?: string | null;
    language?: string | null;
    locale?: string | null;
  }): Promise<Me> {
    const { data } = await http().PATCH('/v1/auth/me', { body });
    const me = data as Me;
    if (me.csrf_token) setCsrfToken(me.csrf_token);
    return me;
  },

  async login(request: LoginRequest): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/auth/login', { body: request });
    const response = data as LoginResponse;
    if (response.csrf_token) setCsrfToken(response.csrf_token);
    return response;
  },

  async verifyMfa(request: MfaVerifyRequest): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/auth/mfa/verify', { body: request });
    const response = data as LoginResponse;
    if (response.csrf_token) setCsrfToken(response.csrf_token);
    return response;
  },

  async logout(): Promise<void> {
    try {
      await http().POST('/v1/auth/logout');
    } finally {
      setCsrfToken(undefined);
    }
  },

  async forgotPassword(email: string): Promise<void> {
    await http().POST('/v1/auth/password/forgot', { body: { email } });
  },

  async resetPassword(token: string, password: string): Promise<void> {
    await http().POST('/v1/auth/password/reset', { body: { token, password } });
  },

  async getInvitation(token: string, signal?: AbortSignal): Promise<InvitationInfo> {
    const { data } = await http().GET('/v1/auth/invitations/{token}', {
      params: { path: { token } },
      signal,
    });
    return data as InvitationInfo;
  },

  async acceptInvitation(request: AcceptInvitationRequest): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/auth/invitations/accept', { body: request });
    const response = data as LoginResponse;
    if (response.csrf_token) setCsrfToken(response.csrf_token);
    return response;
  },

  /** `password`: required when the organisation requires two-step verification and it is not set up yet. */
  async startMfaEnrolment(password?: string): Promise<MfaEnrolment> {
    const { data } = await http().POST('/v1/auth/mfa/enrol', {
      ...(password !== undefined ? { body: { password } } : {}),
    });
    return data as MfaEnrolment;
  },

  async confirmMfaEnrolment(code: string): Promise<MfaEnrolmentResult> {
    const { data } = await http().POST('/v1/auth/mfa/enrol/confirm', { body: { code } });
    const result = data as MfaEnrolmentResult;
    // Becoming MFA-verified rotates the session; the old CSRF token is dead.
    setCsrfToken(result.csrf_token);
    return result;
  },

  async regenerateRecoveryCodes(reauth: ReauthRequest): Promise<MfaRecoveryCodes> {
    const { data } = await http().POST('/v1/auth/mfa/recovery-codes/regenerate', {
      body: reauth,
    });
    return data as MfaRecoveryCodes;
  },

  async disableMfa(reauth: ReauthRequest): Promise<void> {
    await http().DELETE('/v1/auth/mfa', { body: reauth });
  },

  async listSessions(signal?: AbortSignal): Promise<SessionInfo[]> {
    const { data } = await http().GET('/v1/auth/sessions', { signal });
    return (data as { data: SessionInfo[] }).data;
  },

  async revokeSession(id: string): Promise<void> {
    await http().DELETE('/v1/auth/sessions/{id}', { params: { path: { id } } });
  },

  /** Every session of the caller but this one (AT-031): browsers and phones alike (ED-44). */
  async revokeOtherSessions(): Promise<void> {
    await http().DELETE('/v1/auth/sessions', {});
  },

  /** M4-TOPS-02 (ED-59): the current organisation first, then those a switch can reach. */
  async listOrganisations(signal?: AbortSignal): Promise<OrganisationChoice[]> {
    const { data } = await http().GET('/v1/auth/organisations', { signal });
    return (data as { data: OrganisationChoice[] }).data;
  },

  /**
   * M4-TOPS-02 (ED-59): a new session in another organisation (new cookie); this one ends. An
   * `authenticated` answer carries the new CSRF token, stored here at once (the old one is dead).
   */
  async switchOrganisation(
    request: SwitchOrganisationRequest,
  ): Promise<SwitchOrganisationResponse> {
    const { data } = await http().POST('/v1/auth/switch', { body: request });
    const response = data as SwitchOrganisationResponse;
    if (response.status === 'authenticated' && response.csrf_token)
      setCsrfToken(response.csrf_token);
    return response;
  },

  /** M6-MOBL-02 (ED-80): what deleting the account would do (last Administrator, TOTP, items, others). */
  async getAccountDeletion(signal?: AbortSignal): Promise<AccountDeletionPreview> {
    const { data } = await http().GET('/v1/auth/me/deletion', { signal });
    return data as AccountDeletionPreview;
  },

  /**
   * M6-MOBL-02 (ED-80): deletes the signed-in person's account. The session ends with it (the API clears the
   * cookie), so the CSRF token is forgotten here.
   */
  async deleteMyAccount(request: AccountDeletionRequest): Promise<AccountDeletionResult> {
    const { data } = await http().POST('/v1/auth/me/deletion', { body: request });
    setCsrfToken(undefined);
    return data as AccountDeletionResult;
  },

  /** ED-80: the mailed link confirming the deletion of a login in another organisation (public). */
  async confirmAccountDeletion(
    request: AccountDeletionConfirmRequest,
  ): Promise<AccountDeletionConfirmResponse> {
    const { data } = await http().POST('/v1/auth/account-deletion/confirm', { body: request });
    return data as AccountDeletionConfirmResponse;
  },

  /** ED-80: the mailed link cancelling a person's own deletion (public). */
  async cancelAccountDeletion(token: string): Promise<AccountDeletionCancelResponse> {
    const { data } = await http().POST('/v1/auth/account-deletion/cancel', { body: { token } });
    return data as AccountDeletionCancelResponse;
  },
};
