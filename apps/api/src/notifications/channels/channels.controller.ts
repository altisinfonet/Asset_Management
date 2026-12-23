import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  CurrentAuth,
  NoIdempotencyKey,
  RequirePermission,
  type AuthContext,
} from '../../auth/index.js';
import { type IfMatch, RequiredIfMatch, ZodValidationPipe, setEtag } from '../../platform/index.js';
import { ChannelsService } from './channels.service.js';
import {
  type ChannelCreate,
  type ChannelTest,
  type ChannelUpdate,
  channelCreateSchema,
  channelTestSchema,
  channelUpdateSchema,
  uuidParam,
} from './schemas.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');
const PERM = 'notification:manage';

/** Slack and Microsoft Teams channels (V1.1-3, ED-108). No answer ever holds a channel's link. */
@Controller('notification-channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Get()
  @RequirePermission(PERM)
  list(@CurrentAuth() auth: AuthContext) {
    return this.channels.list(auth);
  }

  @Post()
  @RequirePermission(PERM)
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(channelCreateSchema)) body: ChannelCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.channels.create(auth, body);
    setEtag(reply, version);
    void reply.header('location', `/v1/notification-channels/${String(data.id)}`);
    return data;
  }

  @Post('test')
  @RequirePermission(PERM)
  @NoIdempotencyKey()
  @HttpCode(200)
  testLink(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(channelTestSchema)) body: ChannelTest,
  ) {
    return this.channels.testLink(auth, body);
  }

  @Get(':id')
  @RequirePermission(PERM)
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.channels.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Patch(':id')
  @RequirePermission(PERM)
  async update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @RequiredIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(channelUpdateSchema)) body: ChannelUpdate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.channels.update(auth, id, ifMatch, body);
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
    await this.channels.delete(auth, id, ifMatch);
  }

  @Post(':id/pause')
  @RequirePermission(PERM)
  @HttpCode(200)
  async pause(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.channels.pause(auth, id);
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
    const { data, version } = await this.channels.resume(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Post(':id/test')
  @RequirePermission(PERM)
  @HttpCode(200)
  test(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.channels.test(auth, id);
  }
}
