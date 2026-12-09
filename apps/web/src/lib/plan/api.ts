import type { components } from '@assettracker/api-client';
import { getApi, withoutIdempotencyKey } from '@/lib/api';
import type { LoginResponse } from '@/lib/auth/types';
import { setCsrfToken } from '@/lib/auth/http';

/**
 * Plans and self-service sign-up (M6-BILL-02, M6-BILL-05, M6-TOPS-01; ED-77, ED-78) over the generated
 * client: `GET /v1/plan` (any signed-in person: the banner and the locked menu items read it),
 * `POST /v1/plan/checkout` (Administrators; the placeholder checkout until the payment provider is
 * chosen), and the public sign-up routes `/v1/signup*`.
 */
type S = components['schemas'];
export type OrganisationPlan = S['OrganisationPlan'];
export type PlanOffer = S['PlanOffer'];
export type PlanKey = OrganisationPlan['plan']['key'];
export type PlanWarning = OrganisationPlan['warnings'][number];
export type PlanModules = S['PlanModules'];
export type ModuleKey = keyof PlanModules;
export type CardPlan = S['PlanCheckout']['plan'];
export type SignupStatus = S['SignupStatus'];
export type SignupRequest = S['SignupRequest'];
export type SignupAccepted = S['SignupAccepted'];

/** Who sees Settings > Plan and billing and may change the plan. */
export const PLAN_MANAGE = 'organisation:manage';

/** The web page of the plans (`upgrade_url` of a `plan-limit-reached` problem). */
export const PLAN_PAGE = '/settings/plan';

const http = () => getApi().http;

export const planApi = {
  async get(signal?: AbortSignal): Promise<OrganisationPlan> {
    const { data } = await http().GET('/v1/plan', { signal });
    return data as OrganisationPlan;
  },
  /** Placeholder checkout: the fake provider changes the plan at once (development and tests only). */
  async checkout(plan: CardPlan): Promise<OrganisationPlan> {
    const { data } = await http().POST('/v1/plan/checkout', { body: { plan } });
    return data as OrganisationPlan;
  },
};

/**
 * The public sign-up calls. They carry no session, so no `Idempotency-Key` either: a sign-up is not
 * replayed from a stored answer (a second send mails a new link, which is what a person expects).
 */
export const signupApi = {
  async status(signal?: AbortSignal): Promise<SignupStatus> {
    const { data } = await http().GET('/v1/signup', { signal });
    return data as SignupStatus;
  },
  async signUp(body: SignupRequest): Promise<SignupAccepted> {
    const { data } = await http().POST('/v1/signup', {
      body,
      middleware: [withoutIdempotencyKey],
    });
    return data as SignupAccepted;
  },
  async resend(email: string): Promise<SignupAccepted> {
    const { data } = await http().POST('/v1/signup/resend', {
      body: { email },
      middleware: [withoutIdempotencyKey],
    });
    return data as SignupAccepted;
  },
  /** Verifies the email and creates the organisation; the answer signs the person in. */
  async verify(token: string): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/signup/verify', {
      body: { token },
      middleware: [withoutIdempotencyKey],
    });
    const response = data as LoginResponse;
    if (response.csrf_token) setCsrfToken(response.csrf_token);
    return response;
  },
  async requestApproval(token: string): Promise<void> {
    await http().POST('/v1/signup/approval-request', {
      body: { token },
      middleware: [withoutIdempotencyKey],
    });
  },
  /** Placeholder checkout of a second organisation on a paid plan; signs the person in. */
  async checkout(token: string, plan: CardPlan): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/signup/checkout', {
      body: { token, plan },
      middleware: [withoutIdempotencyKey],
    });
    const response = data as LoginResponse;
    if (response.csrf_token) setCsrfToken(response.csrf_token);
    return response;
  },
};

/** Share of a limit in use, 0..1 (0 when unlimited). */
export function shareOf(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return limit === 0 ? 1 : 0;
  return Math.min(1, used / limit);
}

/**
 * Nav items and settings links that belong to a module: a module the plan leaves out hides them
 * (every plan includes every module today, plan 8.2, so this only matters once one does not).
 */
export const NAV_MODULE: Readonly<Record<string, ModuleKey>> = {
  stocktake: 'stocktake',
  repairs: 'maintenance',
  reports: 'reports',
  imports: 'imports',
  snipeit: 'integrations',
  webhooks: 'integrations',
  'audit-log': 'audit_log',
  'api-keys': 'api_access',
};

/** Whether the item with this id is open under the plan's modules (unknown plan: open). */
export function moduleOpen(id: string, modules: PlanModules | undefined): boolean {
  const key = NAV_MODULE[id];
  if (!key || !modules) return true;
  return modules[key] !== false;
}
