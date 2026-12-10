import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  type AuthContext,
  Client,
  type ClientInfo,
  CurrentAuth,
  RequirePermission,
} from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import {
  type ActivityQuery,
  activityQuerySchema,
  type GrantSupportAccessBody,
  grantSupportAccessSchema,
  sessionIdParam,
} from './schemas.js';
import { SupportAccessService } from './support-access.service.js';

/**
 * `/v1/settings/support-access` (tag Organisation, M6-TOPS-04, ED-82): Settings > Support access. Only an
 * organisation-wide Administrator (`organisation:manage`, an org-only permission); a support session never reaches
 * these routes (`organisation:manage` is on its deny-list), so it can neither extend nor widen its own grant.
 */
@Controller('settings/support-access')
export class SupportAccessController {
  constructor(private readonly support: SupportAccessService) {}

  @Get()
  @RequirePermission('organisation:manage')
  get(@CurrentAuth() auth: AuthContext) {
    return this.support.get(auth);
  }

  @Post()
  @RequirePermission('organisation:manage')
  @HttpCode(201)
  grant(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(grantSupportAccessSchema)) body: GrantSupportAccessBody,
  ) {
    return this.support.grant(auth, body);
  }

  @Delete()
  @RequirePermission('organisation:manage')
  @HttpCode(204)
  async revoke(@CurrentAuth() auth: AuthContext, @Client() client: ClientInfo): Promise<void> {
    await this.support.revoke(auth, client);
  }

  @Get('sessions/:id/activity')
  @RequirePermission('organisation:manage')
  activity(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(sessionIdParam, 'params')) params: { id: string },
    @Query(new ZodValidationPipe(activityQuerySchema, 'query')) query: ActivityQuery,
  ) {
    return this.support.activity(auth, params.id, query);
  }
}
