import { Body, Controller, Get, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { type IfMatch, RequiredIfMatch, ZodValidationPipe, setEtag } from '../platform/index.js';
import {
  type AuditLogListQuery,
  AuditLogService,
  auditLogListSchema,
} from './audit-log.service.js';
import { type AuditLogSettingsUpdate, auditLogSettingsUpdateSchema } from './settings.js';
import { PlanModule } from '../control-plane/index.js';

/** `/v1/audit-log` (tag Audit, M5-AUD-01, ED-73). Contract: docs/engineering/openapi.yaml. */
@Controller('audit-log')
@PlanModule('audit_log')
export class AuditLogController {
  constructor(private readonly auditLog: AuditLogService) {}

  @Get()
  @RequirePermission('audit:read')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(auditLogListSchema, 'query')) query: AuditLogListQuery,
  ) {
    return this.auditLog.list(auth, query);
  }

  @Get('facets')
  @RequirePermission('audit:read')
  facets(@CurrentAuth() auth: AuthContext) {
    return this.auditLog.facets(auth);
  }
}

/** `/v1/settings/audit-log` (tag Audit, M5-AUD-02): how long the organisation keeps its audit log. */
@Controller('settings/audit-log')
@PlanModule('audit_log')
export class AuditLogSettingsController {
  constructor(private readonly auditLog: AuditLogService) {}

  @Get()
  @RequirePermission('audit:read')
  async get(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) reply: FastifyReply) {
    const { data, version } = await this.auditLog.getSettings(auth);
    setEtag(reply, version);
    return data;
  }

  @Put()
  @RequirePermission('organisation:manage')
  async put(
    @CurrentAuth() auth: AuthContext,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(auditLogSettingsUpdateSchema)) body: AuditLogSettingsUpdate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.auditLog.putSettings(auth, ifMatch, body);
    setEtag(reply, version);
    return data;
  }
}
