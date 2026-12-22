import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodValidationPipe } from '../platform/index.js';
import { NoIdempotencyKey, Public, SelfService } from './access.js';
import { type AuthContext, Client, type ClientInfo, CurrentAuth } from './auth-context.js';
import {
  federatedCallbackSchema,
  federatedContinueSchema,
  federatedLinkSchema,
  federatedProviderParam,
  federatedStartSchema,
  reauthSchema,
  type FederatedCallbackBody,
  type FederatedContinueBody,
  type FederatedLinkBody,
  type FederatedStartBody,
  type ReauthBody,
} from './auth.schemas.js';
import { FederatedService } from './federated.service.js';
import {
  mobileFederatedCallbackSchema,
  mobileFederatedContinueSchema,
  mobileFederatedStartSchema,
  type MobileFederatedCallbackBody,
  type MobileFederatedStartBody,
} from './mobile-auth.schemas.js';
import { MobileTokenService } from './mobile-token.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

function setCookies(reply: FastifyReply, cookies: Array<string | undefined>): void {
  const list = cookies.filter((c): c is string => Boolean(c));
  if (list.length === 1) void reply.header('set-cookie', list[0]);
  else if (list.length > 1) void reply.header('set-cookie', list);
}

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98), tag Auth. `/v1/auth/federated/*` signs in (public: the
 * flow cookie and the provider's code are the credential); `/v1/auth/federated-identities/*` links and unlinks a
 * provider of the signed-in person (Account > Security); `/v1/auth/mobile/federated/*` is the phone app's sign-in
 * (ED-105: no cookie, the sealed flow travels in the body, the answers are those of `/v1/auth/mobile/authorize`).
 */
@Controller('auth')
export class FederatedController {
  constructor(
    private readonly federated: FederatedService,
    private readonly mobileTokens: MobileTokenService,
  ) {}

  @Get('federated/providers')
  @Public()
  providers() {
    return this.federated.providers();
  }

  @Post('federated/:provider/start')
  @Public()
  @HttpCode(200)
  @NoStore()
  async start(
    @Param('provider', new ZodValidationPipe(federatedProviderParam, 'params')) provider: string,
    @Body(new ZodValidationPipe(federatedStartSchema)) body: FederatedStartBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.federated.start(provider, body?.intent ?? 'sign_in', client, {
      ...(body?.tenant_slug ? { tenantSlug: body.tenant_slug } : {}),
    });
    setCookies(reply, [result.cookie]);
    return result.body;
  }

  @Post('federated/callback')
  @Public()
  @HttpCode(200)
  @NoStore()
  async callback(
    @Body(new ZodValidationPipe(federatedCallbackSchema)) body: FederatedCallbackBody,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    // the flow cookie is used up whatever the outcome (a second callback with it is refused)
    setCookies(reply, [this.federated.clearFlowCookie()]);
    const result = await this.federated.callback(body, request.headers.cookie, client);
    // Fastify appends every `set-cookie` header: the clearing above stays
    setCookies(reply, [result.cookie, result.deviceCookie]);
    return result.body;
  }

  @Post('federated/continue')
  @Public()
  @HttpCode(200)
  @NoStore()
  async continueSignIn(
    @Body(new ZodValidationPipe(federatedContinueSchema)) body: FederatedContinueBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.federated.continueWithTicket(body, client);
    setCookies(reply, [result.cookie, result.deviceCookie]);
    return result.body;
  }

  // -------------------------------------------------------------------- the phone app (ED-105)

  @Post('mobile/federated/:provider/start')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async startMobile(
    @Param('provider', new ZodValidationPipe(federatedProviderParam, 'params')) provider: string,
    @Body(new ZodValidationPipe(mobileFederatedStartSchema)) body: MobileFederatedStartBody,
    @Client() client: ClientInfo,
  ) {
    this.mobileTokens.assertClient(body.client_id, body.redirect_uri);
    return this.federated.startMobile(
      provider,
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
      client,
      body.tenant_slug ? { tenantSlug: body.tenant_slug } : {},
    );
  }

  @Post('mobile/federated/callback')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async callbackMobile(
    @Body(new ZodValidationPipe(mobileFederatedCallbackSchema)) body: MobileFederatedCallbackBody,
    @Client() client: ClientInfo,
  ) {
    return (await this.federated.callbackMobile(body, client)).body;
  }

  @Post('mobile/federated/continue')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async continueMobile(
    @Body(new ZodValidationPipe(mobileFederatedContinueSchema)) body: FederatedContinueBody,
    @Client() client: ClientInfo,
  ) {
    return (await this.federated.continueMobile(body, client)).body;
  }

  // -------------------------------------------------------------------- Account > Security

  @Get('federated-identities')
  @SelfService()
  @NoStore()
  list(@CurrentAuth() auth: AuthContext) {
    return this.federated.list(auth);
  }

  @Post('federated-identities/:provider/start')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async startLink(
    @CurrentAuth() auth: AuthContext,
    @Param('provider', new ZodValidationPipe(federatedProviderParam, 'params')) provider: string,
    @Body(new ZodValidationPipe(reauthSchema)) body: ReauthBody,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.federated.startLink(auth, provider, body, client);
    setCookies(reply, [result.cookie]);
    return result.body;
  }

  @Post('federated-identities/:provider')
  @SelfService()
  @NoIdempotencyKey()
  @HttpCode(200)
  @NoStore()
  async link(
    @CurrentAuth() auth: AuthContext,
    @Param('provider', new ZodValidationPipe(federatedProviderParam, 'params')) provider: string,
    @Body(new ZodValidationPipe(federatedLinkSchema)) body: FederatedLinkBody,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    setCookies(reply, [this.federated.clearFlowCookie()]);
    return this.federated.completeLink(
      auth,
      { provider, code: body.code, state: body.state },
      request.headers.cookie,
      client,
    );
  }

  @Delete('federated-identities/:provider')
  @SelfService()
  @HttpCode(204)
  async unlink(
    @CurrentAuth() auth: AuthContext,
    @Param('provider', new ZodValidationPipe(federatedProviderParam, 'params')) provider: string,
  ): Promise<void> {
    await this.federated.unlink(auth, provider);
  }
}
