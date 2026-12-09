import { Body, Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Client, type ClientInfo, Public } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { SignupService } from './signup.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

const email = z.string().trim().max(320).pipe(z.email());
const token = z.string().min(16).max(256);

export const signupSchema = z.strictObject({
  display_name: z.string().trim().min(1).max(200),
  email,
  password: z.string().min(1).max(1024),
  organisation_name: z.string().trim().min(1).max(200),
  form_token: z.string().min(10).max(1000),
  website: z.string().max(200).optional(),
});
export const signupResendSchema = z.strictObject({ email });
export const signupTokenSchema = z.strictObject({ token });
export const signupCheckoutSchema = z.strictObject({ token, plan: z.enum(['starter', 'pro']) });

function withCookie(reply: FastifyReply, cookie: string | undefined): void {
  if (cookie) void reply.header('set-cookie', cookie);
}

/**
 * `/v1/signup` (tag Sign-up, M6-TOPS-01, ED-78): public self-service sign-up. Every route is public and answers
 * `403 signup-disabled` when `SIGNUP_ENABLED` is off (production until the launch). Verify and checkout sign the
 * person in (cookie + `csrf_token`, like an accepted invitation).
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
  @HttpCode(201)
  @NoStore()
  async verify(
    @Body(new ZodValidationPipe(signupTokenSchema)) body: z.infer<typeof signupTokenSchema>,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.signups.verify(body.token, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('approval-request')
  @Public()
  @HttpCode(202)
  @NoStore()
  requestApproval(
    @Body(new ZodValidationPipe(signupTokenSchema)) body: z.infer<typeof signupTokenSchema>,
    @Client() client: ClientInfo,
  ) {
    return this.signups.requestApproval(body.token, client);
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
    const result = await this.signups.checkout(body.token, body.plan, client);
    withCookie(reply, result.cookie);
    return result.body;
  }
}
