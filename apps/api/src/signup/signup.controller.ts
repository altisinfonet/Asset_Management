import { Body, Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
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
import { ZodValidationPipe } from '../platform/index.js';
import { SignupService } from './signup.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

const email = z.string().trim().max(320).pipe(z.email());
/** The link's token, or the token of a sign-in that resumed the sign-up (`rs.`, longer: ED-78, 2026-12-09). */
const token = z.string().min(16).max(1000);
const organisationName = z.string().trim().min(1).max(200);
const invitationId = z.uuid();

export const signupSchema = z.strictObject({
  display_name: z.string().trim().min(1).max(200),
  email,
  password: z.string().min(1).max(1024),
  form_token: z.string().min(10).max(1000),
  website: z.string().max(200).optional(),
});
export const signupResendSchema = z.strictObject({ email });
export const signupTokenSchema = z.strictObject({ token });
export const signupOrganisationSchema = z.strictObject({
  token,
  organisation_name: organisationName,
});
export const signupPasswordSchema = z.strictObject({
  token,
  password: z.string().min(1).max(1024),
});
export const signupJoinSchema = z.strictObject({ token, invitation_id: invitationId });
export const signupApprovalSchema = z.strictObject({
  token,
  organisation_name: organisationName.optional(),
});
export const signupCheckoutSchema = z.strictObject({
  token,
  plan: z.enum(['starter', 'pro']),
  organisation_name: organisationName.optional(),
});
export const newOrganisationSchema = z.strictObject({
  organisation_name: organisationName,
  plan: z.enum(['free', 'starter', 'pro']).optional(),
});
export const newOrganisationJoinSchema = z.strictObject({ invitation_id: invitationId });
export const newOrganisationApprovalSchema = z.strictObject({
  organisation_name: organisationName,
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
  ) {
    const result = await this.signups.createOrganisation(
      body.token,
      body.organisation_name,
      client,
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
    const result = await this.signups.join(body.token, body.invitation_id, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('approval-request')
  @Public()
  @HttpCode(202)
  @NoStore()
  requestApproval(
    @Body(new ZodValidationPipe(signupApprovalSchema)) body: z.infer<typeof signupApprovalSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.requestApproval(body.token, body.organisation_name, client);
  }

  @Post('checkout')
  @Public()
  @HttpCode(201)
  @NoStore()
  async checkout(
    @Body(new ZodValidationPipe(signupCheckoutSchema)) body: z.infer<typeof signupCheckoutSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.signups.checkout(
      body.token,
      body.plan,
      body.organisation_name,
      client,
    );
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
  constructor(private readonly signups: SignupService) {}

  @Get()
  @SelfService()
  @NoStore()
  step(@CurrentAuth() auth: AuthContext, @Client() client: ClientInfo) {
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
  ) {
    const result = await this.signups.createInApp(auth, body, client);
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
    const result = await this.signups.joinInApp(auth, body.invitation_id, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('approval-request')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(202)
  @NoStore()
  requestApproval(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(newOrganisationApprovalSchema))
    body: z.infer<typeof newOrganisationApprovalSchema>,
  ) {
    return this.signups.requestApprovalInApp(auth, body.organisation_name, client);
  }
}
