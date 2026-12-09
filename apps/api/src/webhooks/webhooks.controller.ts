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
import { type IfMatch, RequiredIfMatch, ZodValidationPipe, setEtag } from '../platform/index.js';
import { eventTypeList } from './catalogue.js';
import {
  type DeliveryQuery,
  type EndpointCreate,
  type EndpointUpdate,
  type PageQuery,
  type Rotate,
  deliveryQuerySchema,
  endpointCreateSchema,
  endpointUpdateSchema,
  pageQuerySchema,
  rotateSchema,
  uuidParam,
} from './schemas.js';
import { WebhooksService } from './webhooks.service.js';
import { PlanModule } from '../control-plane/index.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');
const PERM = 'webhook:manage';

/** Outgoing webhooks (M5-HOOK-01..03, ED-74). The signing secret is part of the create and rotate answers only. */
@Controller('webhooks')
@PlanModule('integrations')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @RequirePermission(PERM)
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(pageQuerySchema, 'query')) query: PageQuery,
  ) {
    return this.webhooks.list(auth, query);
  }

  @Post()
  @RequirePermission(PERM)
  @NoIdempotencyKey()
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(endpointCreateSchema)) body: EndpointCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.create(auth, body);
    setEtag(reply, version);
    void reply.header('location', `/v1/webhooks/${String(data.id)}`);
    return data;
  }

  // declared before ':id'
  @Get('event-types')
  @RequirePermission(PERM)
  eventTypes() {
    return eventTypeList();
  }

  @Get(':id')
  @RequirePermission(PERM)
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Patch(':id')
  @RequirePermission(PERM)
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(endpointUpdateSchema)) body: EndpointUpdate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.update(auth, id, ifMatch, body);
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
    await this.webhooks.delete(auth, id, ifMatch);
  }

  @Post(':id/pause')
  @RequirePermission(PERM)
  @HttpCode(200)
  async pause(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.pause(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Post(':id/resume')
  @RequirePermission(PERM)
  @HttpCode(200)
  async resume(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.resume(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Post(':id/rotate-secret')
  @RequirePermission(PERM)
  @NoIdempotencyKey()
  @HttpCode(200)
  async rotate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Body(new ZodValidationPipe(rotateSchema)) body: Rotate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.webhooks.rotate(auth, id, body);
    setEtag(reply, version);
    return data;
  }

  @Post(':id/test')
  @RequirePermission(PERM)
  @HttpCode(202)
  test(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.webhooks.test(auth, id);
  }

  @Get(':id/deliveries')
  @RequirePermission(PERM)
  deliveries(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Query(new ZodValidationPipe(deliveryQuerySchema, 'query')) query: DeliveryQuery,
  ) {
    return this.webhooks.deliveries(auth, id, query);
  }

  @Get(':id/deliveries/:deliveryId')
  @RequirePermission(PERM)
  delivery(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Param('deliveryId', idParam()) deliveryId: string,
  ) {
    return this.webhooks.delivery(auth, id, deliveryId);
  }

  @Post(':id/deliveries/:deliveryId/replay')
  @RequirePermission(PERM)
  @HttpCode(202)
  replay(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Param('deliveryId', idParam()) deliveryId: string,
  ) {
    return this.webhooks.replay(auth, id, deliveryId);
  }
}
