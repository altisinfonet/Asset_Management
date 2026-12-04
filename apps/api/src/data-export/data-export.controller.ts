import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { DataExportService } from './data-export.service.js';
import {
  type DataExportListQuery,
  dataExportCreateSchema,
  dataExportListSchema,
  uuidParam,
} from './schemas.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');

/**
 * `/v1/data-exports` (tag Organisation, M4-SHA-02, ED-63). Every operation needs `organisation:manage`, which only
 * an organisation-wide role assignment confers (a location-scoped administrator gets 403).
 */
@Controller('data-exports')
export class DataExportController {
  constructor(private readonly exports: DataExportService) {}

  @Post()
  @RequirePermission('organisation:manage')
  @HttpCode(202)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(dataExportCreateSchema)) _body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const created = await this.exports.create(auth);
    void reply.header('location', `/v1/data-exports/${String(created.id)}`);
    // A small organisation is done in seconds; poll the Location.
    void reply.header('retry-after', '5');
    return created;
  }

  @Get()
  @RequirePermission('organisation:manage')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(dataExportListSchema, 'query')) query: DataExportListQuery,
  ) {
    return this.exports.list(auth, query);
  }

  @Get(':id')
  @RequirePermission('organisation:manage')
  get(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.exports.get(auth, id);
  }

  @Post(':id/download')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  download(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.exports.download(auth, id);
  }
}
