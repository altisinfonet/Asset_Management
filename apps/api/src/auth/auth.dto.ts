import type { GrantedRole } from './policy.service.js';
import type { CreateOrganisationStepDto } from './signup-resume.js';

/** Response shapes of docs/engineering/openapi.yaml (`User`, `RoleAssignment`, `Me`, `SessionInfo`, `LoginResponse`). */

export interface RoleAssignmentDto {
  id: string;
  role_id: string;
  scope_type: 'tenant' | 'company' | 'location';
  company_id: string | null;
  location_id: string | null;
}

export const roleAssignmentDto = (g: GrantedRole): RoleAssignmentDto => ({
  id: g.assignmentId,
  role_id: g.roleId,
  scope_type: g.scopeType,
  company_id: g.scopeCompanyId,
  location_id: g.scopeLocationId,
});

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  locale: string | null;
  timezone: string | null;
  /** ED-87: the person's own language (null = the organisation's); read-only in `User`, set with `PATCH /v1/auth/me`. */
  language?: string | null;
  mfa_enabled: boolean;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}

/** `personId`: the person record of the login (M2-USR-03); null where the caller has no tenant transaction at hand (login responses). */
export const userDto = (
  u: UserRow,
  grants: readonly GrantedRole[],
  personId: string | null = null,
) => ({
  id: u.id,
  created_at: u.created_at.toISOString(),
  updated_at: u.updated_at.toISOString(),
  archived_at: u.archived_at ? u.archived_at.toISOString() : null,
  email: u.email,
  display_name: u.display_name,
  status: u.status,
  locale: u.locale,
  timezone: u.timezone,
  language: u.language ?? null,
  role_assignments: grants.map(roleAssignmentDto),
  mfa_enabled: u.mfa_enabled,
  last_login_at: u.last_login_at ? u.last_login_at.toISOString() : null,
  person_id: personId,
});

export type UserDto = ReturnType<typeof userDto>;

export interface SessionInfoDto {
  id: string;
  created_at: string;
  last_seen_at: string;
  ip: string | null;
  user_agent: string | null;
  current: boolean;
  /** M3-AUTH-01 (ED-44): a browser cookie session or a signed-in phone. */
  client: 'browser' | 'mobile';
  device_name: string | null;
  device_platform: 'ios' | 'android' | 'other' | null;
}

/** ED-98: the verified identity of a sign-in with Google or Microsoft, for the next step only (sealed, short-lived). */
export interface FederatedTicketDto {
  provider: 'google' | 'microsoft';
  ticket: string;
  ticket_expires_at: string;
  email: string | null;
  display_name: string | null;
}

export type LoginResponseDto =
  | { status: 'authenticated'; csrf_token: string; user: UserDto }
  | { status: 'mfa_required'; mfa: { challenge_id: string; methods: string[] } }
  | {
      status: 'tenant_selection_required';
      tenants: Array<{ slug: string; name: string }>;
      /** ED-98: a sign-in with Google or Microsoft: send `federated.ticket` with the chosen organisation. */
      federated?: FederatedTicketDto;
    }
  /** ED-98: a provider-verified email with no account: the sign-up form (name, password, Terms) with the ticket. */
  | { status: 'signup_details_required'; federated: FederatedTicketDto }
  /** Mobile sign-in only (M3-AUTH-01): redeem at `POST /v1/auth/mobile/token` with the PKCE verifier. */
  | { status: 'authorization_code'; code: string; expires_in: number }
  /**
   * ED-78 amendment of 2026-12-09: the email and password of a sign-up not finished yet (no login matched). The web
   * shows "Confirm your email" (with Send again), or the "Create your organisation" step authorised by `signup.token`.
   */
  | { status: 'signup_verification_required'; signup: { email: string; email_verified: false } }
  | {
      status: 'signup_organisation_required';
      signup: {
        email: string;
        email_verified: true;
        token: string;
        token_expires_at: string;
        step: CreateOrganisationStepDto;
      };
    };
