import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentAuth, RequirePermission, type AuthContext } from '../../auth/index.js';
import { IdempotencyRequired, ZodValidationPipe } from '../../platform/index.js';
import { uuidParam } from '../schemas.js';
import { ReceiptService } from './receipt.service.js';
import { onTheSpotSchema, type OnTheSpotBody } from './receipt.schemas.js';

const idParam = () => new ZodValidationPipe(uuidParam, 'params');

/** The receiver's confirmation of a hand-over (tag Custody, V1.1-6). */
@Controller('assignments/:id/receipt')
export class ReceiptController {
  constructor(private readonly receipts: ReceiptService) {}

  @Get()
  @RequirePermission('asset:read')
  getReceiptConfirmation(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.receipts.detail(auth, id);
  }

  @Post('confirm-here')
  @RequirePermission('asset:checkout')
  @IdempotencyRequired()
  @HttpCode(200)
  answerReceiptOnTheSpot(
    @CurrentAuth() auth: AuthContext,
    @Param('id', idParam()) id: string,
    @Body(new ZodValidationPipe(onTheSpotSchema)) body: OnTheSpotBody,
  ) {
    return this.receipts.answerOnTheSpot(auth, id, body);
  }

  @Post('send-link')
  @RequirePermission('asset:checkout')
  @IdempotencyRequired()
  @HttpCode(200)
  sendReceiptLink(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.receipts.sendAgain(auth, id);
  }

  @Post('sorted')
  @RequirePermission('asset:checkout')
  @IdempotencyRequired()
  @HttpCode(200)
  markReceiptSorted(@CurrentAuth() auth: AuthContext, @Param('id', idParam()) id: string) {
    return this.receipts.markSorted(auth, id);
  }
}
