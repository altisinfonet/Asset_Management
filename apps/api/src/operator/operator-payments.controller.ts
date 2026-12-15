import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { Client, type ClientInfo, OperatorOnly } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { CurrentOperator, type OperatorContext } from './operator-context.js';
import { OperatorPaymentsService } from './operator-payments.service.js';
import {
  type PaymentProviderCreateBody,
  paymentProviderCreateSchema,
  type PaymentProviderUpdateBody,
  paymentProviderUpdateSchema,
  paymentRefundParams,
  type PaymentRefundBody,
  paymentRefundSchema,
  type PaymentRoutingBody,
  paymentRoutingSchema,
  providerIdParam,
} from './operator.schemas.js';

const NoStore = () => Header('Cache-Control', 'no-store');

/**
 * `/v1/operator/payment-providers` and `/v1/operator/payment-routing` (tag Operator, ED-85): the operator manages the
 * payment providers (add with the authenticator code, test, enable, disable, remove) and the routing rules. Operator
 * cookie only (`@OperatorOnly()`); tenant credentials are never read here.
 */
@Controller('operator')
export class OperatorPaymentsController {
  constructor(private readonly payments: OperatorPaymentsService) {}

  @Get('payment-providers')
  @OperatorOnly()
  @NoStore()
  list() {
    return this.payments.list();
  }

  @Post('payment-providers')
  @OperatorOnly()
  @HttpCode(201)
  add(
    @Body(new ZodValidationPipe(paymentProviderCreateSchema)) body: PaymentProviderCreateBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.add(body, operator, client);
  }

  @Get('payment-providers/:id')
  @OperatorOnly()
  @NoStore()
  get(@Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string }) {
    return this.payments.get(params.id);
  }

  @Patch('payment-providers/:id')
  @OperatorOnly()
  @HttpCode(200)
  update(
    @Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string },
    @Body(new ZodValidationPipe(paymentProviderUpdateSchema)) body: PaymentProviderUpdateBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.update(params.id, body, operator, client);
  }

  @Delete('payment-providers/:id')
  @OperatorOnly()
  @HttpCode(204)
  async remove(
    @Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.payments.remove(params.id, operator, client);
  }

  @Post('payment-providers/:id/test')
  @OperatorOnly()
  @HttpCode(200)
  test(
    @Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.test(params.id, operator, client);
  }

  @Post('payment-providers/:id/enable')
  @OperatorOnly()
  @HttpCode(200)
  enable(
    @Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.setStatus(params.id, 'enabled', operator, client);
  }

  @Post('payment-providers/:id/disable')
  @OperatorOnly()
  @HttpCode(200)
  disable(
    @Param(new ZodValidationPipe(providerIdParam, 'params')) params: { id: string },
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.setStatus(params.id, 'disabled', operator, client);
  }

  /** 0.7.2: Refund... on a paid payment of the organisation (Payments in the console's Actions menu). */
  @Post('organisations/:id/payments/:paymentId/refund')
  @OperatorOnly()
  @HttpCode(200)
  refund(
    @Param(new ZodValidationPipe(paymentRefundParams, 'params'))
    params: { id: string; paymentId: string },
    @Body(new ZodValidationPipe(paymentRefundSchema)) body: PaymentRefundBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.refund(params.id, params.paymentId, body, operator, client);
  }

  @Get('payment-routing')
  @OperatorOnly()
  @NoStore()
  routing() {
    return this.payments.routing();
  }

  @Put('payment-routing')
  @OperatorOnly()
  @HttpCode(200)
  setRouting(
    @Body(new ZodValidationPipe(paymentRoutingSchema)) body: PaymentRoutingBody,
    @CurrentOperator() operator: OperatorContext,
    @Client() client: ClientInfo,
  ) {
    return this.payments.setRouting(body, operator, client);
  }
}
