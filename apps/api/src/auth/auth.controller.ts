import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ZodValidationPipe } from '../platform/index.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { AccountSecurityService } from './account-security.service.js';
import {
  AllowInactiveTenant,
  AllowLimitedSession,
  Authenticated,
  EndsSupportSession,
  NoIdempotencyKey,
  Public,
  SelfService,
} from './access.js';
import { type AuthContext, Client, type ClientInfo, CurrentAuth } from './auth-context.js';
import {
  accountDeletionCancelSchema,
  accountDeletionConfirmSchema,
  accountDeletionRequestSchema,
  acceptInvitationSchema,
  forgotPasswordSchema,
  invitationTokenParam,
  loginSchema,
  meUpdateSchema,
  mfaConfirmSchema,
  mfaEnrolStartSchema,
  type MfaEnrolStartBody,
  mfaVerifySchema,
  reauthSchema,
  resetPasswordSchema,
  switchOrganisationSchema,
  uuidParam,
  type AccountDeletionCancelBody,
  type AccountDeletionConfirmBody,
  type AccountDeletionRequestBody,
  type LoginBody,
  type MeUpdateBody,
  type MfaVerifyBody,
  type ReauthBody,
  type SwitchOrganisationBody,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import { OrganisationSwitchService } from './organisation-switch.service.js';
import { authProblem } from './problems.js';

const NoStore = () => Header('Cache-Control', 'no-store');

function withCookie(reply: FastifyReply, cookie: string | undefined, deviceCookie?: string): void {
  const cookies = [cookie, deviceCookie].filter((c): c is string => Boolean(c));
  if (cookies.length === 1) void reply.header('set-cookie', cookies[0]);
  else if (cookies.length > 1) void reply.header('set-cookie', cookies);
}

/** `/v1/auth/*` (tag Auth). Handlers are thin: validation here, rules in AuthService / AccountSecurityService. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountSecurityService,
    private readonly switcher: OrganisationSwitchService,
    private readonly deletion: AccountDeletionService,
  ) {}

  // ----------------------------------------------------------------------------- unauthenticated

  @Post('login')
  @Public()
  @HttpCode(200)
  @NoStore()
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.login(body, client);
    withCookie(reply, result.cookie, result.deviceCookie);
    return result.body;
  }

  @Post('mfa/verify')
  @Public()
  @HttpCode(200)
  @NoStore()
  async verifyMfa(
    @Body(new ZodValidationPipe(mfaVerifySchema)) body: MfaVerifyBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.verifyMfa(body, client);
    withCookie(reply, result.cookie, result.deviceCookie);
    return result.body;
  }

  @Get('password-policy')
  @Public()
  passwordPolicy() {
    return this.auth.passwordPolicy();
  }

  @Post('password/forgot')
  @Public()
  @HttpCode(202)
  async forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordSchema)) body: { email: string },
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.requestPasswordReset(body.email, client);
  }

  @Post('password/reset')
  @Public()
  @HttpCode(204)
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: { token: string; password: string },
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.resetPassword(body.token, body.password, client);
  }

  @Get('invitations/:token')
  @Public()
  @NoStore()
  getInvitation(
    @Param('token', new ZodValidationPipe(invitationTokenParam, 'params')) token: string,
    @Client() client: ClientInfo,
  ) {
    return this.auth.getInvitation(token, client);
  }

  @Post('invitations/accept')
  @Public()
  @HttpCode(200)
  @NoStore()
  async acceptInvitation(
    @Body(new ZodValidationPipe(acceptInvitationSchema))
    body: { token: string; password: string; display_name: string; accept_terms: true },
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.auth.acceptInvitation(body, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  // ------------------------------------------------------------------------------- signed in

  @Post('logout')
  @Authenticated()
  @AllowLimitedSession()
  @AllowInactiveTenant()
  @EndsSupportSession()
  @HttpCode(204)
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    const { cookie } = await this.auth.logout(auth, client);
    withCookie(reply, cookie);
  }

  @Get('me')
  @Authenticated()
  @AllowLimitedSession()
  @AllowInactiveTenant()
  @NoStore()
  me(@CurrentAuth() auth: AuthContext) {
    // ED-58 (B.60): the same 403 as every other route, plus this session's CSRF token, so Sign out still works.
    if (auth.tenantInactive) throw authProblem.tenantInactive(auth.csrfToken);
    return this.auth.me(auth);
  }

  /** ED-84: the signed-in person's own preferences (their time zone); answers the new `Me`. */
  @Patch('me')
  @SelfService()
  @NoIdempotencyKey()
  @NoStore()
  updateMe(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(meUpdateSchema)) body: MeUpdateBody,
  ) {
    return this.auth.updateMe(auth, body);
  }

  // ------------------------------------------------------------------------ switch organisation

  /** M4-TOPS-02 (ED-59): the caller's organisations (the current one and those a switch can reach). */
  @Get('organisations')
  @SelfService()
  @NoStore()
  listOrganisations(@CurrentAuth() auth: AuthContext, @Client() client: ClientInfo) {
    return this.switcher.list(auth, client);
  }

  /** M4-TOPS-02 (ED-59): a new browser session in another organisation of the same email; this one ends. */
  @Post('switch')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async switchOrganisation(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(switchOrganisationSchema)) body: SwitchOrganisationBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.switcher.switchBrowser(auth, body, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  // ------------------------------------------------------------------------------------- MFA

  @Post('mfa/enrol')
  @SelfService()
  @AllowLimitedSession()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  startMfaEnrolment(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(mfaEnrolStartSchema)) body: MfaEnrolStartBody,
  ) {
    return this.account.startEnrolment(auth, body, client);
  }

  @Post('mfa/enrol/confirm')
  @SelfService()
  @AllowLimitedSession()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async confirmMfaEnrolment(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(mfaConfirmSchema)) body: { code: string },
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.account.confirmEnrolment(auth, body.code, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  @Post('mfa/recovery-codes/regenerate')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  regenerateRecoveryCodes(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(reauthSchema)) body: ReauthBody,
    @Client() client: ClientInfo,
  ) {
    return this.account.regenerateRecoveryCodes(auth, body, client);
  }

  @Delete('mfa')
  @SelfService()
  @HttpCode(204)
  async disableMfa(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(reauthSchema)) body: ReauthBody,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.account.disableMfa(auth, body, client);
  }

  // --------------------------------------------------------------------------------- sessions

  @Get('sessions')
  @SelfService()
  listMySessions(@CurrentAuth() auth: AuthContext) {
    return this.account.listMySessions(auth);
  }

  @Delete('sessions')
  @SelfService()
  @HttpCode(204)
  async revokeOtherSessions(@CurrentAuth() auth: AuthContext): Promise<void> {
    await this.account.revokeOtherSessions(auth);
  }

  @Delete('sessions/:id')
  @SelfService()
  @HttpCode(204)
  async revokeMySession(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ZodValidationPipe(uuidParam, 'params')) id: string,
  ): Promise<void> {
    await this.account.revokeMySession(auth, id);
  }

  // --------------------------------------------------------------- delete my account (ED-80)

  /** M6-MOBL-02 (ED-80): what deleting the caller's account would do (last Administrator, MFA, items, others). */
  @Get('me/deletion')
  @SelfService()
  @NoStore()
  accountDeletionPreview(@CurrentAuth() auth: AuthContext, @Client() client: ClientInfo) {
    return this.deletion.preview(auth, client);
  }

  /** M6-MOBL-02 (ED-80): the signed-in person deletes their own account; signed out everywhere at once. */
  @Post('me/deletion')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(202)
  @NoStore()
  async requestAccountDeletion(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(accountDeletionRequestSchema)) body: AccountDeletionRequestBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.deletion.request(auth, body, client);
    withCookie(reply, result.cookie);
    return result.body;
  }

  /** M6-MOBL-02 (ED-80): the mailed link confirming the deletion of a login in another organisation. */
  @Post('account-deletion/confirm')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  confirmAccountDeletion(
    @Body(new ZodValidationPipe(accountDeletionConfirmSchema)) body: AccountDeletionConfirmBody,
    @Client() client: ClientInfo,
  ) {
    return this.deletion.confirm(body, client);
  }

  /** M6-MOBL-02 (ED-80): the mailed link cancelling a person's own deletion before the erasure. */
  @Post('account-deletion/cancel')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  cancelAccountDeletion(
    @Body(new ZodValidationPipe(accountDeletionCancelSchema)) body: AccountDeletionCancelBody,
    @Client() client: ClientInfo,
  ) {
    return this.deletion.cancel(body, client);
  }
}
