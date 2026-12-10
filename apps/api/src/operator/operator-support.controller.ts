import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Client, type ClientInfo, OperatorOnly } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { CurrentOperator, type OperatorContext } from './operator-context.js';
import { OperatorSupportService } from './operator-support.service.js';
import { organisationIdParam } from './operator.schemas.js';

const NoStore = () => Header('Cache-Control', 'no-store');

const startSchema = z
  .object({
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
const sessionListQuery = z.object({ organisation_id: z.uuid().optional() });

/**
 * The operator console's side of the support console (M6-TOPS-04, ED-82), tag Operator. Kept in its own controller
 * (and service) beside the console's other routes; every route is `@OperatorOnly()`.
 */
@Controller('operator')
export class OperatorSupportController {
  constructor(private readonly support: OperatorSupportService) {}

  @Get('support-grants')
  @OperatorOnly()
  @NoStore()
  grants() {
    return this.support.grants();
  }

  @Post('organisations/:id/support-sessions')
  @OperatorOnly()
  @HttpCode(201)
  @NoStore()
  async start(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(startSchema)) body: z.infer<typeof startSchema>,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { body: session, cookie } = await this.support.start(params.id, body, operator, client);
    void reply.header('set-cookie', cookie);
    return session;
  }

  @Get('support-sessions')
  @OperatorOnly()
  @NoStore()
  sessions(
    @Query(new ZodValidationPipe(sessionListQuery, 'query')) query: { organisation_id?: string },
  ) {
    return this.support.sessions(query.organisation_id);
  }

  @Post('support-sessions/:id/end')
  @OperatorOnly()
  @HttpCode(204)
  async end(
    @Param(new ZodValidationPipe(organisationIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    void reply.header('set-cookie', await this.support.end(params.id, operator, client));
  }
}
