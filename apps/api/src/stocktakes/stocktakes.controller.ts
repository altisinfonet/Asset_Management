import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import {
  IdempotencyRequired,
  type IfMatch,
  OptionalIfMatch,
  ZodValidationPipe,
  setEtag,
} from '../platform/index.js';
import {
  cancelSchema,
  completeSchema,
  flagSchema,
  itemListSchema,
  itemParams,
  markSchema,
  scanSchema,
  stocktakeCreateSchema,
  stocktakeListSchema,
  uuidParam,
  type CancelBody,
  type CompleteBody,
  type FlagBody,
  type ItemListQuery,
  type MarkBody,
  type ScanBody,
  type StocktakeCreate,
  type StocktakeListQuery,
} from './schemas.js';
import { StocktakesService } from './stocktakes.service.js';
import { PlanModule } from '../control-plane/index.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');

/** `/v1/stocktakes` (tag Stocktakes, M3-STK-01, ED-51). Contract: docs/engineering/openapi.yaml. */
@Controller('stocktakes')
@PlanModule('stocktake')
export class StocktakesController {
  constructor(private readonly stocktakes: StocktakesService) {}

  @Get()
  @RequirePermission('stocktake:read')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(stocktakeListSchema, 'query')) query: StocktakeListQuery,
  ) {
    return this.stocktakes.list(auth, query);
  }

  @Post()
  @RequirePermission('stocktake:manage')
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(stocktakeCreateSchema)) body: StocktakeCreate,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.stocktakes.create(auth, body);
    setEtag(reply, version);
    void reply.header('location', `/v1/stocktakes/${data.id}`);
    return data;
  }

  @Get(':id')
  @RequirePermission('stocktake:read')
  async get(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.stocktakes.get(auth, id);
    setEtag(reply, version);
    return data;
  }

  @Get(':id/variance')
  @RequirePermission('stocktake:read')
  variance(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.stocktakes.variance(auth, id);
  }

  @Get(':id/items')
  @RequirePermission('stocktake:read')
  items(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Query(new ZodValidationPipe(itemListSchema, 'query')) query: ItemListQuery,
  ) {
    return this.stocktakes.listItems(auth, id, query);
  }

  @Post(':id/scans')
  @RequirePermission('stocktake:manage')
  @IdempotencyRequired()
  @HttpCode(200)
  scan(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Body(new ZodValidationPipe(scanSchema)) body: ScanBody,
  ) {
    return this.stocktakes.scan(auth, id, body);
  }

  @Post(':id/items/:item_id/mark')
  @RequirePermission('stocktake:manage')
  @HttpCode(200)
  mark(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(itemParams, 'params')) params: { id: string; item_id: string },
    @Body(new ZodValidationPipe(markSchema)) body: MarkBody,
  ) {
    return this.stocktakes.mark(auth, params.id, params.item_id, body);
  }

  @Post(':id/items/:item_id/flag')
  @RequirePermission('stocktake:manage')
  @HttpCode(200)
  flag(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(itemParams, 'params')) params: { id: string; item_id: string },
    @Body(new ZodValidationPipe(flagSchema)) body: FlagBody,
  ) {
    return this.stocktakes.flag(auth, params.id, params.item_id, body);
  }

  @Post(':id/complete')
  @RequirePermission('stocktake:manage')
  @IdempotencyRequired()
  @HttpCode(200)
  async complete(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @OptionalIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(completeSchema)) body: CompleteBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.stocktakes.complete(auth, id, ifMatch, body);
    setEtag(reply, version);
    return data;
  }

  @Post(':id/cancel')
  @RequirePermission('stocktake:manage')
  @HttpCode(200)
  async cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @OptionalIfMatch() ifMatch: IfMatch,
    @Body(new ZodValidationPipe(cancelSchema)) body: CancelBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { data, version } = await this.stocktakes.cancel(auth, id, ifMatch, body);
    setEtag(reply, version);
    return data;
  }
}
