import { Injectable } from '@nestjs/common';

/** `CreateOrganisationStep` of the contract: what the second step of a sign-up shows (ED-78). */
export interface CreateOrganisationStepDto {
  email: string;
  display_name: string;
  organisation_name: string | null;
  /** Deprecated since 0.6.7 (no approval of a second Free organisation any more): always `false`. */
  approval_requested: false;
  checkout_available: boolean;
  /** 0.7.1: card or UPI AutoPay, chosen before a paid plan's checkout; [] when there is no choice. */
  payment_methods: Array<'card' | 'upi'>;
  /**
   * 0.7.2: the provider of a paid plan's checkout needs the payer's mobile number whatever is chosen (Cashfree, PayU):
   * the step asks for it with the plan. False: only a card needs one (where `payment_methods` offers the choice).
   */
  phone_required: boolean;
  /**
   * ED-88: the payment providers the customer chooses from for a paid plan (the first preselected; one: nothing to
   * choose), each with its methods and whether it needs the mobile number.
   */
  payment_providers: Array<{
    id: string | null;
    kind: 'razorpay' | 'stripe' | 'cashfree' | 'payu' | 'paddle' | 'fake';
    label: string;
    methods: Array<'card' | 'upi'>;
    phone_required: boolean;
  }>;
  finish_by: string | null;
  /** The holder of the link confirmed (or set) the sign-up's password; always true in the app and after signing in. */
  password_confirmed: boolean;
  /**
   * 0.8.6 (AUDIT B.129): creating or joining needs `accept_terms: true` (no login of the person accepted the Terms
   * of Service and the Privacy policy in force); always false in a sign-up's own step.
   */
  terms_acceptance_required: boolean;
  invitations: Array<{
    id: string;
    organisation_name: string;
    role_name: string;
    expires_at: string;
  }>;
}

/** A verified sign-up reached by signing in: the step and the token that authorises it. */
export interface SignupResumeStep {
  token: string;
  token_expires_at: string;
  step: CreateOrganisationStepDto;
}

/** What the sign-up module does for the sign-in (implemented by `SignupService`). */
export interface SignupResumer {
  /** The second step of a verified, waiting sign-up, with a short-lived token for it; null when it ended meanwhile. */
  stepForSignIn(signupId: string): Promise<SignupResumeStep | null>;
}

/**
 * The seam between the sign-in and self-service sign-up (ED-78 amendment of 2026-12-09, "sign in finishes a
 * sign-up"). The sign-up module depends on the auth module (passwords, invitations, the switch), so the sign-in
 * cannot import it; the sign-up module registers itself here when it starts instead. Without it (a test module
 * without sign-up), a pending sign-up is never resumed at sign-in.
 */
@Injectable()
export class SignupResumeHook {
  private resumer: SignupResumer | null = null;

  register(resumer: SignupResumer): void {
    this.resumer = resumer;
  }

  get(): SignupResumer | null {
    return this.resumer;
  }
}
