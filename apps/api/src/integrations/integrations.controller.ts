import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  CurrentAuth,
  NoIdempotencyKey,
  RequirePermission,
  type AuthContext,
} from '../auth/index.js';
import {
  IdempotencyRequired,
  type IfMatch,
  RequiredIfMatch,
  ZodValidationPipe,
  setEtag,
} from '../platform/index.js';
import { ConnectionsService } from './connections.service.js';
import {
  type ConnectionCreate,
  type ConnectionUpdate,
  type PageQuery,
  type RunCommit,
  type RunCreate,
  type SnipeTest,
  connectionCreateSchema,
  connectionUpdateSchema,
  pageQuerySchema,
  runCommitSchema,
  runCreateSchema,
  snipeTestSchema,
  uuidParam,
} from './schemas.js';
import { SnipeItRunsService } from './snipeit/runs.service.js';
import { PlanModule } from '../control-plane/index.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');
const PERM = 'integration:manage';

/** Saved connections to outside systems (M5-SNIPE-05, ED-71). The credential is never part of an answer. */
@Controller('integrations/connections')
@PlanModule('integrations')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Get()
  @RequirePermission(PERM)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(pageQuerySchema, 'query')) query: PageQuery,
  ) {
    return this.connections.list(auth, query);
  }

  @Post()
  @RequirePermission(PERM)
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(connectionCreateSchema)) body: ConnectionCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.connections.create(auth, body);
    setEtag(reply, version);
    void reply.header('location', `/v1/integrations/connections/${String(data.id)}`);
    return data;
  }

  @Get(':id')
  @RequirePermission(PERM)
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.connections.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Patch(':id')
  @RequirePermission(PERM)
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(connectionUpdateSchema)) body: ConnectionUpdate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.connections.update(auth, id, ifMatch, body);
    setEtag(reply, version);
    return data;
  }

  @Delete(':id')
  @RequirePermission(PERM)
  @HttpCode(204)
  async delete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
  ): Promise<void> {
    await this.connections.delete(auth, id, ifMatch);
  }

  @Post(':id/test')
  @RequirePermission(PERM)
  @HttpCode(200)
  test(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.connections.testSaved(auth, id);
  }
}

/** The Snipe-IT importer (M5-SNIPE-01..04, ED-71). */
@Controller('integrations/snipeit')
@PlanModule('integrations')
export class SnipeItController {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly runs: SnipeItRunsService,
  ) {}

  @Post('test')
  @RequirePermission(PERM)
  @NoIdempotencyKey()
  @HttpCode(200)
  test(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(snipeTestSchema)) body: SnipeTest,
  ) {
    return this.connections.testInline(auth, body);
  }

  @Get('runs')
  @RequirePermission(PERM)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(pageQuerySchema, 'query')) query: PageQuery,
  ) {
    return this.runs.list(auth, query);
  }

  @Post('runs')
  @RequirePermission(PERM)
  @HttpCode(202)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(runCreateSchema)) body: RunCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const run = await this.runs.create(auth, body);
    void reply.header('location', `/v1/integrations/snipeit/runs/${String(run.id)}`);
    void reply.header('retry-after', '2');
    return run;
  }

  @Get('runs/:id')
  @RequirePermission(PERM)
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.runs.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  private queued(reply: FastifyReply, run: Record<string, unknown>) {
    void reply.header('location', `/v1/integrations/snipeit/runs/${String(run.id)}`);
    void reply.header('retry-after', '2');
    return run;
  }

  @Post('runs/:id/dry-run')
  @RequirePermission(PERM)
  @HttpCode(202)
  async dryRun(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.queued(reply, await this.runs.dryRun(auth, id));
  }

  @Post('runs/:id/commit')
  @RequirePermission(PERM)
  @IdempotencyRequired()
  @HttpCode(202)
  async commit(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Body(new ZodValidationPipe(runCommitSchema)) body: RunCommit,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.queued(reply, await this.runs.commit(auth, id, body));
  }

  @Post('runs/:id/cancel')
  @RequirePermission(PERM)
  @HttpCode(200)
  cancel(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.runs.cancel(auth, id);
  }

  @Post('runs/:id/resume')
  @RequirePermission(PERM)
  @HttpCode(202)
  async resume(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return this.queued(reply, await this.runs.resume(auth, id));
  }
}
