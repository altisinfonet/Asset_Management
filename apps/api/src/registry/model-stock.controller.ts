import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { IdempotencyRequired, ZodValidationPipe } from '../platform/index.js';
import { ModelStockService } from './model-stock.js';
import { AssetReceiptsService } from './receipts.js';
import {
  type ModelStockListQuery,
  type ReceiptCheck,
  type ReceiptCreate,
  modelStockListSchema,
  receiptCheckSchema,
  receiptCreateSchema,
  uuidParam,
} from './schemas.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');

/**
 * Model stock and receiving (M2-REG-04, ED-42): `/v1/model-stock`, `/v1/models/{id}/stock` (tag Models)
 * and `/v1/asset-receipts` (tag Assets). Contract: docs/engineering/openapi.yaml.
 */
@Controller()
export class ModelStockController {
  constructor(
    private readonly stock: ModelStockService,
    private readonly receipts: AssetReceiptsService,
  ) {}

  @Get('model-stock')
  @RequirePermission('asset:read')
  list(
    @CurrentAuth() auth: AuthContext,
    @Query(new ZodValidationPipe(modelStockListSchema, 'query')) query: ModelStockListQuery,
  ) {
    return this.stock.list(auth, query);
  }

  @Get('models/:id/stock')
  @RequirePermission('asset:read')
  get(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.stock.get(auth, id);
  }

  @Post('asset-receipts')
  @RequirePermission('asset:create')
  @IdempotencyRequired()
  @HttpCode(201)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(receiptCreateSchema)) body: ReceiptCreate,
  ) {
    return this.receipts.create(auth, body);
  }

  @Post('asset-receipts/check')
  @RequirePermission('asset:create')
  @HttpCode(200)
  check(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(receiptCheckSchema)) body: ReceiptCheck,
  ) {
    return this.receipts.check(auth, body);
  }
}
