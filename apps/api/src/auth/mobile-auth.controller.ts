import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../platform/index.js';
import { NoIdempotencyKey, Public, SelfService } from './access.js';
import { type AuthContext, Client, type ClientInfo, CurrentAuth } from './auth-context.js';
import { switchOrganisationSchema, type SwitchOrganisationBody } from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import {
  type MobileAuthorizeBody,
  type MobileAuthorizeMfaBody,
  type MobileTokenBody,
  mobileAuthorizeMfaSchema,
  mobileAuthorizeSchema,
  mobileRevokeSchema,
  mobileTokenSchema,
} from './mobile-auth.schemas.js';
import { MobileTokenService } from './mobile-token.service.js';
import { OrganisationSwitchService } from './organisation-switch.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

/**
 * `/v1/auth/mobile/*` (tag Auth; M3-AUTH-01, ED-44): the Expo app's sign-in. Authorization code with
 * PKCE (S256) against the first-party sign-in, then bearer tokens. No cookie is ever set here.
 */
@Controller('auth/mobile')
export class MobileAuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: MobileTokenService,
    private readonly switcher: OrganisationSwitchService,
  ) {}

  @Post('authorize')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async authorize(
    @Body(new ZodValidationPipe(mobileAuthorizeSchema)) body: MobileAuthorizeBody,
    @Client() client: ClientInfo,
  ) {
    this.tokens.assertClient(body.client_id, body.redirect_uri);
    const { email, password, tenant_slug } = body;
    const result = await this.auth.login(
      { email, password, ...(tenant_slug ? { tenant_slug } : {}) },
      client,
      {
        client_id: body.client_id,
        redirect_uri: body.redirect_uri,
        code_challenge: body.code_challenge,
        device: {
          id: body.device.id,
          name: body.device.name ?? null,
          platform: body.device.platform,
        },
      },
    );
    return result.body;
  }

  @Post('authorize/mfa')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async authorizeMfa(
    @Body(new ZodValidationPipe(mobileAuthorizeMfaSchema)) body: MobileAuthorizeMfaBody,
    @Client() client: ClientInfo,
  ) {
    return (await this.auth.verifyMfa(body, client, 'mobile')).body;
  }

  @Post('token')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  token(
    @Body(new ZodValidationPipe(mobileTokenSchema)) body: MobileTokenBody,
    @Client() client: ClientInfo,
  ) {
    return this.tokens.token(body, client);
  }

  @Post('revoke')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(204)
  async revoke(
    @Body(new ZodValidationPipe(mobileRevokeSchema)) body: { token: string; client_id: string },
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.tokens.revoke(body.token, body.client_id, client);
  }

  /**
   * M4-TOPS-02 (ED-59): the phone's sign-in moves to another organisation of the same email: a new
   * token pair for the same device, and the current sign-in ends. Needs the phone's access token.
   */
  @Post('switch')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  switchOrganisation(
    @CurrentAuth() auth: AuthContext,
    @Client() client: ClientInfo,
    @Body(new ZodValidationPipe(switchOrganisationSchema)) body: SwitchOrganisationBody,
  ) {
    return this.switcher.switchMobile(auth, body, client);
  }
}
