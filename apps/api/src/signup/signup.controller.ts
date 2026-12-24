import { AppReviewPolicy } from '../app-review/policy.js';
import { SalesDemoPolicy } from '../sales-demo/policy.js';
import { TenancyService } from '../tenancy/index.js';
import { Body, Controller, Get, Header, Headers, HttpCode, Post, Res } from '@nestjs/common';
import { LANGUAGE_CODES, countryOfLanguages, regionalDefaults } from '@assettracker/schemas';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  type AuthContext,
  Client,
  type ClientInfo,
  CurrentAuth,
  NoIdempotencyKey,
  Public,
  SelfService,
} from '../auth/index.js';
import type { ProviderCheckout } from '../billing/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { SignupService } from './signup.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

const email = z.string().trim().max(320).pipe(z.email());
/** The link's token, or the token of a sign-in that resumed the sign-up (`rs.`, longer: ED-78, 2026-12-09). */
const token = z.string().min(16).max(1000);
const organisationName = z.string().trim().min(1).max(200);
const invitationId = z.uuid();
/**
 * ED-84: the creating browser's time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`). Never refused: a zone
 * of the list is used (under its current IANA name), anything else gives `Asia/Kolkata`.
 */
const browserTimeZone = z.string().max(100).optional();
// [ORG-INTL] BEGIN ED-86
/**
 * The creating browser's country (the region of `navigator.languages`). Never refused: an ISO 3166-1 code is used,
 * anything else is ignored; without one the request's `Accept-Language`, else IN.
 */
const browserCountry = z.string().max(10).optional();
/** The country hint of a request that creates an organisation: the body's, else its `Accept-Language`'s. */
const countryHint = (body: { country?: string | undefined }, acceptLanguage?: string) =>
  body.country ?? countryOfLanguages(acceptLanguage ?? null) ?? undefined;
// [ORG-INTL] END
/**
 * [LOCALE] ED-87: the new organisation's language and regional format, as the sign-up page chose them; left out, the
 * browser's `Accept-Language`. Never refused: what is not of the lists (or a language not switched on) gives English
 * and `en-IN`.
 */
const browserLanguage = z.string().max(35).optional();
const browserLocale = z.string().max(35).optional();
const regional = { language: browserLanguage, locale: browserLocale };

/** ED-87: the body's choice, else the browser's `Accept-Language` (the bootstrap keeps only what is valid and on). */
export function regionalChoice(
  body: { language?: string | undefined; locale?: string | undefined },
  acceptLanguage: string | undefined,
): { language: string; locale: string } {
  const fromBrowser = regionalDefaults(acceptLanguage, LANGUAGE_CODES);
  return {
    language: body.language ?? fromBrowser.language,
    locale: body.locale ?? fromBrowser.locale,
  };
}

export const signupSchema = z.strictObject({
  display_name: z.string().trim().min(1).max(200),
  email,
  password: z.string().min(1).max(1024),
  form_token: z.string().min(10).max(1000),
  website: z.string().max(200).optional(),
  // 0.8.5 (lawyer brief F-6): "I agree to the Terms of Service and the Privacy policy" is required (422 without it)
  accept_terms: z.literal(true, {
    error: 'Agree to the Terms of Service and the Privacy policy to sign up.',
  }),
});
/**
 * 0.8.6 (AUDIT B.129, lawyer brief F-6): a signed-in person's new login carries their acceptance of the Terms of
 * Service and the Privacy policy in force; when they have none, `true` is required (`422` at `/accept_terms`).
 * 0.8.7 (AUDIT B.131): the same for a sign-up's second step when its request holds no acceptance of the texts in
 * force (a request from before 0.8.5, or the texts changed since).
 */
const acceptTermsWhenAsked = z
  .literal(true, {
    error: 'Only true: tick "I agree to the Terms of Service and the Privacy policy".',
  })
  .optional();
/**
 * ED-98: the sign-up form after "Sign up with Google / Microsoft": the provider verified the email (the ticket holds
 * it), so no link is mailed; the person still chooses a password and agrees to the Terms.
 */
export const signupFederatedSchema = z.strictObject({
  ticket: z.string().min(16).max(4000),
  display_name: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(1024),
  accept_terms: z.literal(true, {
    error: 'Agree to the Terms of Service and the Privacy policy to sign up.',
  }),
});
export const signupResendSchema = z.strictObject({ email });
export const signupTokenSchema = z.strictObject({ token });
export const signupOrganisationSchema = z.strictObject({
  token,
  organisation_name: organisationName,
  accept_terms: acceptTermsWhenAsked,
  time_zone: browserTimeZone,
  country: browserCountry,
  ...regional,
});
export const signupPasswordSchema = z.strictObject({
  token,
  password: z.string().min(1).max(1024),
});
export const signupJoinSchema = z.strictObject({
  token,
  invitation_id: invitationId,
  accept_terms: acceptTermsWhenAsked,
});
/**
 * The provider's answer after a successful payment (ED-79, ED-85): Razorpay Checkout's `razorpay_payment_id`,
 * `razorpay_order_id` and `razorpay_signature` (`razorpay_subscription_id` of 0.6.x is deprecated and ignored), or
 * `checkout_id` with another provider's `provider_response`. A payment id comes with its signature.
 */
const payment = {
  interval: z.enum(['monthly', 'yearly']).optional(),
  /** The payer's mobile number (ED-85: Razorpay needs one for a card e-mandate; else UPI AutoPay only). */
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{8,15}$/, 'a mobile number: digits, optionally with + and the country code')
    .optional(),
  /** Card (card e-mandate) or UPI AutoPay for the first payment (0.7.1): one of `payment_methods` of the step. */
  method: z.enum(['card', 'upi']).optional(),
  /** The payment provider the customer chose (ED-88): the `id` of one of `payment_providers` of the step. */
  provider_id: z.uuid().optional(),
  checkout_id: z.uuid().optional(),
  razorpay_payment_id: z
    .string()
    .regex(/^pay_[A-Za-z0-9]{1,40}$/)
    .optional(),
  razorpay_order_id: z
    .string()
    .regex(/^order_[A-Za-z0-9]{1,40}$/)
    .optional(),
  razorpay_subscription_id: z
    .string()
    .regex(/^sub_[A-Za-z0-9]{1,40}$/)
    .optional(),
  razorpay_signature: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/)
    .optional(),
  provider_response: z
    .record(z.string().regex(/^[a-z0-9_]{1,60}$/), z.string().max(500))
    .refine((r) => Object.keys(r).length <= 20, 'At most 20 values.')
    .optional(),
};
const allOrNone = (v: { razorpay_payment_id?: string; razorpay_signature?: string }) =>
  (v.razorpay_payment_id === undefined) === (v.razorpay_signature === undefined);
const ALL_OR_NONE = {
  message: 'Send razorpay_payment_id and razorpay_signature (with razorpay_order_id) together.',
  path: ['razorpay_signature'],
};
/** The provider's answer of a paid creation, as the service takes it. */
function answerOf(body: {
  checkout_id?: string | undefined;
  razorpay_payment_id?: string | undefined;
  razorpay_order_id?: string | undefined;
  razorpay_signature?: string | undefined;
  provider_response?: Record<string, string> | undefined;
}): (Record<string, string> & { checkout_id?: string }) | null {
  if (body.razorpay_payment_id && body.razorpay_signature) {
    return {
      razorpay_payment_id: body.razorpay_payment_id,
      razorpay_signature: body.razorpay_signature,
      ...(body.razorpay_order_id ? { razorpay_order_id: body.razorpay_order_id } : {}),
      ...(body.checkout_id ? { checkout_id: body.checkout_id } : {}),
    };
  }
  if (body.checkout_id && body.provider_response) {
    return { ...body.provider_response, checkout_id: body.checkout_id };
  }
  return null;
}
export const signupCheckoutSchema = z
  .strictObject({
    token,
    plan: z.enum(['starter', 'pro']),
    organisation_name: organisationName.optional(),
    accept_terms: acceptTermsWhenAsked,
    time_zone: browserTimeZone,
    country: browserCountry,
    ...regional,
    ...payment,
  })
  .refine(allOrNone, ALL_OR_NONE);
export const newOrganisationSchema = z
  .strictObject({
    organisation_name: organisationName,
    accept_terms: acceptTermsWhenAsked,
    plan: z.enum(['free', 'starter', 'pro']).optional(),
    time_zone: browserTimeZone,
    country: browserCountry,
    ...regional,
    ...payment,
  })
  .refine(allOrNone, ALL_OR_NONE);

/** `202`: pay at the payment provider first (ED-79, ED-85). */
function paymentRequired(reply: FastifyReply, checkout: ProviderCheckout) {
  void reply.status(202);
  return { status: 'payment_required' as const, checkout };
}
export const newOrganisationJoinSchema = z.strictObject({
  invitation_id: invitationId,
  accept_terms: acceptTermsWhenAsked,
});

function withCookie(reply: FastifyReply, cookie: string | undefined): void {
  if (cookie) void reply.header('set-cookie', cookie);
}

/**
 * `/v1/signup` (tag Sign-up, M6-TOPS-01, ED-78 and its amendment of 2026-12-09): public self-service sign-up in two
 * steps. Every route is public and answers `403 signup-disabled` when `SIGNUP_ENABLED` is off (production until the
 * launch). The first step (`POST /v1/signup`) takes the person's own details; the link of the mail opens the second
 * (`/verify`), where they create an organisation (`/organisation`, `/checkout`) or join one that invited them
 * (`/join`): those sign the person in (cookie + `csrf_token`, like an accepted invitation).
 */
@Controller('signup')
export class SignupController {
  constructor(private readonly signups: SignupService) {}

  @Get()
  @Public()
  @NoStore()
  status() {
    return this.signups.status();
  }

  @Post()
  @Public()
  @HttpCode(202)
  @NoStore()
  signUp(
    @Body(new ZodValidationPipe(signupSchema)) body: z.infer<typeof signupSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.signUp(body, client);
  }

  /** ED-98: the sign-up of a Google or Microsoft account whose email the provider verified: the second step at once. */
  @Post('federated')
  @Public()
  @HttpCode(200)
  @NoStore()
  signUpFederated(
    @Body(new ZodValidationPipe(signupFederatedSchema)) body: z.infer<typeof signupFederatedSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.signUpFederated(body, client);
  }

  @Post('resend')
  @Public()
  @HttpCode(202)
  @NoStore()
  resend(
    @Body(new ZodValidationPipe(signupResendSchema)) body: z.infer<typeof signupResendSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.resend(body.email, client);
  }

  @Post('verify')
  @Public()
  @HttpCode(200)
  @NoStore()
  verify(
    @Body(new ZodValidationPipe(signupTokenSchema)) body: z.infer<typeof signupTokenSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.verify(body.token, client);
  }

  /** The holder of the link confirms the password chosen at sign-up (2026-12-09). */
  @Post('password')
  @Public()
  @HttpCode(200)
  @NoStore()
  confirmPassword(
    @Body(new ZodValidationPipe(signupPasswordSchema)) body: z.infer<typeof signupPasswordSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.confirmPassword(body.token, body.password, client);
  }

  /** "Forgot the password you chose? Set a new one": only from the link (2026-12-09). */
  @Post('password/new')
  @Public()
  @HttpCode(200)
  @NoStore()
  newPassword(
    @Body(new ZodValidationPipe(signupPasswordSchema)) body: z.infer<typeof signupPasswordSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.newPassword(body.token, body.password, client);
  }

  @Post('organisation')
  @Public()
  @HttpCode(201)
  @NoStore()
  async createOrganisation(
    @Body(new ZodValidationPipe(signupOrganisationSchema))
    body: z.infer<typeof signupOrganisationSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const result = await this.signups.createOrganisation(
      body.token,
      body.organisation_name,
      client,
      body.time_zone,
      countryHint(body, acceptLanguage),
      regionalChoice(body, acceptLanguage),
      body.accept_terms,
    );
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('join')
  @Public()
  @HttpCode(201)
  @NoStore()
  async join(
    @Body(new ZodValidationPipe(signupJoinSchema)) body: z.infer<typeof signupJoinSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.signups.join(
      body.token,
      body.invitation_id,
      client,
      body.accept_terms,
    );
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('checkout')
  @Public()
  @HttpCode(201)
  @NoStore()
  async checkout(
    @Body(new ZodValidationPipe(signupCheckoutSchema)) body: z.infer<typeof signupCheckoutSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const country = countryHint(body, acceptLanguage);
    const result = await this.signups.checkout(
      body.token,
      body.plan,
      body.organisation_name,
      client,
      {
        ...(body.interval ? { interval: body.interval } : {}),
        ...(body.phone ? { phone: body.phone } : {}),
        ...(body.method ? { method: body.method } : {}),
        ...(body.provider_id ? { providerId: body.provider_id } : {}),
        ...(body.time_zone ? { timeZone: body.time_zone } : {}),
        ...(country ? { country } : {}),
        regional: regionalChoice(body, acceptLanguage),
        ...(answerOf(body) ? { payment: answerOf(body)! } : {}),
        ...(body.accept_terms ? { acceptTerms: true as const } : {}),
      },
    );
    if ('paymentRequired' in result) return paymentRequired(reply, result.paymentRequired);
    withCookie(reply, result.cookie);
    return result.body;
  }
}

/**
 * `/v1/auth/new-organisation` (tag Auth, ED-78 amendment of 2026-12-09): "Create an organisation" for a signed-in
 * person, the same second step as a sign-up's for the email of their sign-in. Browser sessions only (the web's user
 * menu; not on an organisation's own hostname); `SIGNUP_ENABLED` governs it too. Creating or joining ends in a switch
 * of the browser session to that organisation (ED-59): a new cookie and `csrf_token`, the current session ends.
 */
@Controller('auth/new-organisation')
export class NewOrganisationController {
  private readonly review: AppReviewPolicy;
  private readonly salesDemo: SalesDemoPolicy;

  constructor(
    private readonly signups: SignupService,
    tenancy: TenancyService,
  ) {
    // M6-MOBL-01 (ED-95): the App Review demo account never leaves its organisation
    this.review = new AppReviewPolicy(tenancy);
    // ED-110: nor does a login of the sales demo organisation
    this.salesDemo = new SalesDemoPolicy(tenancy);
  }

  @Get()
  @SelfService()
  @NoStore()
  async step(@CurrentAuth() auth: AuthContext, @Client() client: ClientInfo) {
    await this.review.assertAllowed(auth, 'new-organisation');
    await this.salesDemo.assertAllowed(auth, 'new-organisation');
    return this.signups.inAppStep(auth, client);
  }

  @Post()
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(201)
  @NoStore()
  async create(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(newOrganisationSchema)) body: z.infer<typeof newOrganisationSchema>,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    await this.review.assertAllowed(auth, 'new-organisation');
    await this.salesDemo.assertAllowed(auth, 'new-organisation');
    const result = await this.signups.createInApp(
      auth,
      {
        ...body,
        country: countryHint(body, acceptLanguage),
        ...regionalChoice(body, acceptLanguage),
      },
      client,
    );
    if ('paymentRequired' in result) return paymentRequired(reply, result.paymentRequired);
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('join')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async join(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(newOrganisationJoinSchema))
    body: z.infer<typeof newOrganisationJoinSchema>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    await this.review.assertAllowed(auth, 'new-organisation');
    await this.salesDemo.assertAllowed(auth, 'new-organisation');
    const result = await this.signups.joinInApp(
      auth,
      body.invitation_id,
      client,
      body.accept_terms,
    );
    withCookie(reply, result.cookie);
    return result.body;
  }
}
