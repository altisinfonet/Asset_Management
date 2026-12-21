import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo, OperatorOnly } from '../auth/index.js';
import { type IfMatch, RequiredIfMatch, setEtag, ZodValidationPipe } from '../platform/index.js';
import { CurrentOperator, type OperatorContext } from './operator-context.js';
import {
  type CodeOnlyBody,
  codeOnlySchema,
  type EmailDraftBody,
  emailDraftSchema,
  type GeneralSettingsBody,
  generalSettingsSchema,
  type ImageKindParam,
  imageKindParam,
  type ImageUploadBody,
  imageUploadSchema,
} from './operator-settings.schemas.js';
import { OperatorSettingsService, type Versioned } from './operator-settings.service.js';

const NoStore = () => Header('Cache-Control', 'no-store');

/** Answers a tab with its version as the `ETag`, which the next change sends back in `If-Match`. */
function answer<T>(reply: FastifyReply, { version, body }: Versioned<T>): T {
  setEtag(reply, version);
  return body;
}

/**
 * `/v1/operator/settings` (tag Operator, ED-101): the installation's mail account, branding and general settings.
 * Operator cookie only (`@OperatorOnly()`).
 */
@Controller('operator/settings')
export class OperatorSettingsController {
  constructor(private readonly settings: OperatorSettingsService) {}

  @Get('email')
  @OperatorOnly()
  @NoStore()
  async email(
    @CurrentOperator() operator: OperatorContext,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.email(operator));
  }

  @Put('email')
  @OperatorOnly()
  async saveEmail(
    @Body(new ZodValidationPipe(emailDraftSchema)) body: EmailDraftBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.saveEmailDraft(body, { ifMatch, operator, client }));
  }

  @Post('email/test')
  @OperatorOnly()
  @HttpCode(200)
  async testEmail(
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.testEmail({ ifMatch, operator, client }));
  }

  @Post('email/switch-on')
  @OperatorOnly()
  @HttpCode(200)
  async switchEmailOn(
    @Body(new ZodValidationPipe(codeOnlySchema)) body: CodeOnlyBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.switchEmailOn(body, { ifMatch, operator, client }));
  }

  @Post('email/use-server')
  @OperatorOnly()
  @HttpCode(200)
  async useServerEmail(
    @Body(new ZodValidationPipe(codeOnlySchema)) body: CodeOnlyBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.useServerEmail(body, { ifMatch, operator, client }));
  }

  @Get('branding')
  @OperatorOnly()
  @NoStore()
  async branding(@Res({ passthrough: true }) reply: FastifyReply) {
    return answer(reply, await this.settings.branding());
  }

  @Put('branding/:kind')
  @OperatorOnly()
  async setImage(
    @Param(new ZodValidationPipe(imageKindParam, 'params')) { kind }: ImageKindParam,
    @Body(new ZodValidationPipe(imageUploadSchema)) body: ImageUploadBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.setImage(kind, body, { ifMatch, operator, client }));
  }

  @Post('branding/:kind/use-default')
  @OperatorOnly()
  @HttpCode(200)
  async useDefaultImage(
    @Param(new ZodValidationPipe(imageKindParam, 'params')) { kind }: ImageKindParam,
    @Body(new ZodValidationPipe(codeOnlySchema)) body: CodeOnlyBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(
      reply,
      await this.settings.useDefaultImage(kind, body, { ifMatch, operator, client }),
    );
  }

  @Get('general')
  @OperatorOnly()
  @NoStore()
  async general(@Res({ passthrough: true }) reply: FastifyReply) {
    return answer(reply, await this.settings.general());
  }

  @Put('general')
  @OperatorOnly()
  async saveGeneral(
    @Body(new ZodValidationPipe(generalSettingsSchema)) body: GeneralSettingsBody,
    @RequiredIfMatch() ifMatch: IfMatch,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return answer(reply, await this.settings.saveGeneral(body, { ifMatch, operator, client }));
  }
}
