import { browserCountry } from '@/lib/country';
import { browserTimeZone } from '@/lib/time-zone';
import { ApiError, type components } from '@assettracker/api-client';
import { getApi, withoutIdempotencyKey } from '@/lib/api';
import type { LoginResponse } from '@/lib/auth/types';
import { setCsrfToken } from '@/lib/auth/http';
import type { CheckoutPayment } from './razorpay-checkout';

/**
 * Plans and self-service sign-up (M6-BILL-02, M6-BILL-05, M6-TOPS-01; ED-77, ED-78) over the generated
 * client: `GET /v1/plan` (any signed-in person: the banner and the locked menu items read it),
 * `POST /v1/plan/checkout` (Administrators: the placeholder checkout of the fake provider, or Razorpay's,
 * ED-79) with its confirmation, the card subscription's cancel and invoices, the public sign-up routes
 * `/v1/signup*` and a signed-in person's `/v1/auth/new-organisation*`.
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
export type CreateOrganisationStep = S['CreateOrganisationStep'];
export type OpenInvitation = S['OpenInvitation'];
export type SwitchedResponse = S['SwitchOrganisationResponse'];
export type BillingInterval = NonNullable<S['PlanCheckout']['interval']>;
export type CardSubscription = S['CardSubscription'];
export type PlanInvoice = S['PlanInvoice'];
/** ED-85: the billing details printed on our GST tax invoices. */
export type BillingDetails = S['BillingDetails'];
export type BillingDetailsUpdate = S['BillingDetailsUpdate'];
/** 0.7.1: how the first payment sets up the saved payment method (card e-mandate or UPI AutoPay). */
export type PaymentMethod = NonNullable<S['PlanCheckout']['method']>;
/** 0.8.0 (ED-88): a payment provider the customer may choose at a checkout. */
export type PaymentProviderOption = S['PaymentProviderOption'];
/**
 * The customer's choice before the payment page opens: the provider (ED-88, where several are offered), card or UPI
 * AutoPay, and the mobile number a card or the provider needs (sign-up).
 */
export interface PaymentChoice {
  method?: PaymentMethod;
  phone?: string;
  providerId?: string;
}
/** The request members of a choice (nothing for no choice). */
function choiceBody(choice?: PaymentChoice): {
  method?: PaymentMethod;
  phone?: string;
  provider_id?: string;
} {
  return {
    ...(choice?.method ? { method: choice.method } : {}),
    ...(choice?.phone ? { phone: choice.phone } : {}),
    ...(choice?.providerId ? { provider_id: choice.providerId } : {}),
  };
}
/** `202` of a paid creation with Razorpay (ED-79): pay first, then send the same request again. */
export type PaymentRequired = S['PaymentRequired'];

/** Whether an answer is the `202 payment_required` of a paid creation. */
export function isPaymentRequired(value: unknown): value is PaymentRequired {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { status?: unknown }).status === 'payment_required'
  );
}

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
  /**
   * Starts paying for Starter or Pro. The fake provider (development and tests) changes the plan at once; a real
   * provider (Razorpay, chosen by the operator's routing, ED-85) answers the plan unchanged with `checkout`, to open
   * its checkout with. `choice`: card or UPI AutoPay (0.7.1, where `payment_methods` has both) and the payer's
   * mobile number (a card e-mandate needs one; else the billing details' is used).
   */
  async checkout(
    plan: CardPlan,
    interval?: BillingInterval,
    choice?: PaymentChoice,
  ): Promise<OrganisationPlan> {
    const { data } = await http().POST('/v1/plan/checkout', {
      body: { plan, ...(interval ? { interval } : {}), ...choiceBody(choice) },
    });
    return data as OrganisationPlan;
  },
  /** The provider's answer after a payment: the API verifies it and changes the plan (or renews it). */
  async confirm(payment: CheckoutPayment): Promise<OrganisationPlan> {
    const { data } = await http().POST('/v1/plan/checkout/confirm', { body: payment });
    return data as OrganisationPlan;
  },
  /**
   * "Approve your renewal" and "Pay now" (ED-85): the plan with `checkout` for the renewal payment (confirm it like
   * a checkout), or already renewed (the fake provider). `method`: card or UPI AutoPay (0.7.1); `providerId`: another
   * provider of `subscription.payment_providers` (ED-88).
   */
  async approveRenewal(method?: PaymentMethod, providerId?: string): Promise<OrganisationPlan> {
    const body = {
      ...(method ? { method } : {}),
      ...(providerId ? { provider_id: providerId } : {}),
    };
    const { data } = await http().POST('/v1/plan/subscription/approve-renewal', {
      ...(Object.keys(body).length > 0 ? { body } : {}),
    });
    return data as OrganisationPlan;
  },
  /** Cancels the card subscription at the end of the paid period. */
  async cancelSubscription(): Promise<OrganisationPlan> {
    const { data } = await http().POST('/v1/plan/subscription/cancel');
    return data as OrganisationPlan;
  },
  /** Our GST tax invoices and credit notes, newest first (ED-85). */
  async invoices(signal?: AbortSignal): Promise<PlanInvoice[]> {
    const { data } = await http().GET('/v1/plan/invoices', { signal });
    return (data as S['PlanInvoiceList']).data;
  },
  /** The PDF of an invoice or credit note, saved by the browser. */
  async downloadInvoice(invoice: Pick<PlanInvoice, 'id' | 'number'>): Promise<void> {
    await download(
      `/v1/plan/invoices/${encodeURIComponent(invoice.id)}/pdf`,
      `${invoice.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`,
    );
  },
  /** The billing details of the invoices (ED-85). */
  async billingDetails(signal?: AbortSignal): Promise<BillingDetails> {
    const { data } = await http().GET('/v1/plan/billing-details', { signal });
    return data as BillingDetails;
  },
  async setBillingDetails(body: BillingDetailsUpdate): Promise<BillingDetails> {
    const { data } = await http().PUT('/v1/plan/billing-details', { body });
    return data as BillingDetails;
  },
};

/** A PDF download outside the typed client (it expects JSON); a failure throws an `ApiError` like the typed calls. */
async function download(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(new URL(path, window.location.origin), {
    credentials: 'same-origin',
    headers: { accept: 'application/pdf' },
  });
  if (!response.ok) {
    let body: unknown = {};
    try {
      body = await response.json();
    } catch {
      // not a problem document
    }
    throw new ApiError(`GET ${path} failed with ${response.status}`, response.status, body);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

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
  /** Verifies the email of the link and answers the second step (nothing is created). */
  async verify(token: string, signal?: AbortSignal): Promise<CreateOrganisationStep> {
    const { data } = await http().POST('/v1/signup/verify', {
      body: { token },
      signal,
      middleware: [withoutIdempotencyKey],
    });
    return data as CreateOrganisationStep;
  },
  /**
   * The holder of the link confirms the password chosen at sign-up (2026-12-09): needed once before
   * creating or joining from the link. `422` at `/password` (code `incorrect`) when it is not that one.
   */
  async confirmPassword(token: string, password: string): Promise<CreateOrganisationStep> {
    const { data } = await http().POST('/v1/signup/password', {
      body: { token, password },
      middleware: [withoutIdempotencyKey],
    });
    return data as CreateOrganisationStep;
  },
  /** "Forgot the password you chose? Set a new one": only from the link of the mail. */
  async newPassword(token: string, password: string): Promise<CreateOrganisationStep> {
    const { data } = await http().POST('/v1/signup/password/new', {
      body: { token, password },
      middleware: [withoutIdempotencyKey],
    });
    return data as CreateOrganisationStep;
  },
  /**
   * The second step: the organisation on Free; the answer signs the person in. `acceptTerms` (0.8.7, AUDIT B.131):
   * the person ticked the Terms box the step asked for (`terms_acceptance_required`: a sign-up from before 0.8.5).
   */
  async createOrganisation(
    token: string,
    organisationName: string,
    acceptTerms?: boolean,
  ): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/signup/organisation', {
      body: {
        token,
        organisation_name: organisationName,
        ...(acceptTerms ? { accept_terms: true as const } : {}),
        ...creatorZone(),
      },
      middleware: [withoutIdempotencyKey],
    });
    return signedIn(data as LoginResponse);
  },
  /** The second step: join an organisation that invited the email; the answer signs the person in. */
  async join(token: string, invitationId: string, acceptTerms?: boolean): Promise<LoginResponse> {
    const { data } = await http().POST('/v1/signup/join', {
      body: {
        token,
        invitation_id: invitationId,
        ...(acceptTerms ? { accept_terms: true as const } : {}),
      },
      middleware: [withoutIdempotencyKey],
    });
    return signedIn(data as LoginResponse);
  },
  /**
   * An organisation on a paid plan; signs the person in (`201`). With Razorpay the first call answers `202`
   * `payment_required` and creates nothing: pay, then call again with `payment` (ED-79).
   */
  async checkout(
    token: string,
    plan: CardPlan,
    organisationName?: string,
    payment?: CheckoutPayment,
    choice?: PaymentChoice,
    acceptTerms?: boolean,
  ): Promise<LoginResponse | PaymentRequired> {
    const { data } = await http().POST('/v1/signup/checkout', {
      body: {
        token,
        plan,
        ...(organisationName ? { organisation_name: organisationName } : {}),
        // kept on the sign-up by the first call (0.8.7): a hosted provider's return needs no tick again
        ...(acceptTerms ? { accept_terms: true as const } : {}),
        ...creatorZone(),
        ...choiceBody(choice),
        ...payment,
      },
      middleware: [withoutIdempotencyKey],
    });
    if (isPaymentRequired(data)) return data;
    return signedIn(data as LoginResponse);
  },
};

/**
 * ED-84: a new organisation starts on the creating browser's time zone (the server falls back to Asia/Kolkata); ED-86:
 * and in its country (the region of its languages; the server falls back to Accept-Language, else IN).
 */
function creatorZone(): { time_zone?: string; country?: string } {
  const zone = browserTimeZone();
  const country = browserCountry();
  return { ...(zone ? { time_zone: zone } : {}), ...(country ? { country } : {}) };
}

function signedIn(response: LoginResponse): LoginResponse {
  if (response.csrf_token) setCsrfToken(response.csrf_token);
  return response;
}

function switched(response: SwitchedResponse): SwitchedResponse {
  if (response.status === 'authenticated' && response.csrf_token) setCsrfToken(response.csrf_token);
  return response;
}

/**
 * "Create an organisation" for a signed-in person (ED-78, 2026-12-09): the same step for the email of
 * the sign-in. Creating or joining switches this browser's session to that organisation (ED-59).
 * Routes under `/v1/auth/`: the client sends no `Idempotency-Key` there.
 */
export const newOrganisationApi = {
  async step(signal?: AbortSignal): Promise<CreateOrganisationStep> {
    const { data } = await http().GET('/v1/auth/new-organisation', { signal });
    return data as CreateOrganisationStep;
  },
  /**
   * `201` switched; on a paid plan with Razorpay first `202` `payment_required`: pay, then call again with `payment`.
   * `acceptTerms` (0.8.6, AUDIT B.129): the person ticked the Terms box the step asked for (`terms_acceptance_required`).
   */
  async create(
    organisationName: string,
    plan?: CardPlan,
    payment?: CheckoutPayment,
    choice?: PaymentChoice,
    acceptTerms?: boolean,
  ): Promise<SwitchedResponse | PaymentRequired> {
    const { data } = await http().POST('/v1/auth/new-organisation', {
      body: {
        organisation_name: organisationName,
        ...(plan ? { plan } : {}),
        ...(acceptTerms ? { accept_terms: true as const } : {}),
        ...creatorZone(),
        ...choiceBody(choice),
        ...payment,
      },
    });
    if (isPaymentRequired(data)) return data;
    return switched(data as SwitchedResponse);
  },
  async join(invitationId: string, acceptTerms?: boolean): Promise<SwitchedResponse> {
    const { data } = await http().POST('/v1/auth/new-organisation/join', {
      body: {
        invitation_id: invitationId,
        ...(acceptTerms ? { accept_terms: true as const } : {}),
      },
    });
    return switched(data as SwitchedResponse);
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
