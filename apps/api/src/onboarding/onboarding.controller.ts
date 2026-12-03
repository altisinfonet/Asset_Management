import { Body, Controller, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import {
  type IfMatch,
  RequiredIfMatch,
  ZodValidationPipe,
  problem,
  setEtag,
} from '../platform/index.js';
import { OnboardingService } from './onboarding.service.js';
import { OrganisationSettingsService } from './organisation-settings.service.js';
import {
  type OnboardingStepInput,
  type OrganisationSettingsInput,
  onboardingStepSchema,
  organisationSettingsSchema,
  stepKeySchema,
} from './schemas.js';

/** `/v1/onboarding` (tag Organisation): the first-run set-up guide (M4-TOPS-03, ED-60). */
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @RequirePermission('organisation:manage')
  get(@CurrentAuth() auth: AuthContext) {
    return this.onboarding.get(auth);
  }

  @Post('start')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  start(@CurrentAuth() auth: AuthContext) {
    return this.onboarding.start(auth);
  }

  @Post('dismiss')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  dismiss(@CurrentAuth() auth: AuthContext) {
    return this.onboarding.dismiss(auth);
  }

  @Put('steps/:step')
  @RequirePermission('organisation:manage')
  setStep(
    @CurrentAuth() auth: AuthContext,
    @Param('step') step: string,
    @Body(new ZodValidationPipe(onboardingStepSchema)) body: OnboardingStepInput,
  ) {
    const key = stepKeySchema.safeParse(step);
    if (!key.success) throw problem.notFound('No such set-up step.');
    return this.onboarding.setStep(auth, key.data, body);
  }
}

/** `/v1/settings/organisation` (tag Organisation): the organisation's name and currency. */
@Controller('settings/organisation')
export class OrganisationSettingsController {
  constructor(private readonly settings: OrganisationSettingsService) {}

  @Get()
  @RequirePermission('organisation:manage')
  async get(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const { data, version } = await this.settings.get(auth);
    setEtag(reply, version);
    return data;
  }

  @Put()
  @RequirePermission('organisation:manage')
  async put(
    @CurrentAuth() auth: AuthContext,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(organisationSettingsSchema)) body: OrganisationSettingsInput,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.settings.put(auth, ifMatch, body);
    setEtag(reply, version);
    return data;
  }
}
