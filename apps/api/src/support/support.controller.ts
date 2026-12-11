import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import {
  type AuthContext,
  Client,
  type ClientInfo,
  CurrentAuth,
  SelfService,
} from '../auth/index.js';
import { announcedAppVersion, ZodValidationPipe } from '../platform/index.js';
import { type CreateSupportRequestBody, createSupportRequestSchema } from './schemas.js';
import { SupportRequestsService } from './support-requests.service.js';

/**
 * `/v1/support` (tag Support, M6-TOPS-06, ED-83): Help and support. A signed-in PERSON (browser session or the phone
 * app; `@SelfService`: never an API key, never a support session of our own staff) sends a Contact support message
 * of their organisation. An `Idempotency-Key` makes a retry safe, as for every create.
 */
@Controller('support')
export class SupportController {
  constructor(private readonly requests: SupportRequestsService) {}

  @Post('requests')
  @SelfService()
  @HttpCode(201)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(createSupportRequestSchema)) body: CreateSupportRequestBody,
    @Client() client: ClientInfo,
    @Headers('x-app-version') appVersion: string | undefined,
  ) {
    return this.requests.create(auth, body, client, announcedAppVersion(appVersion));
  }
}
