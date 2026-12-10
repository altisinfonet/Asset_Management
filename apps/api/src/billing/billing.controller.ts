import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Authenticated, CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { PlanService } from './plan.service.js';

export const planCheckoutSchema = z
  .object({
    plan: z.enum(['starter', 'pro']),
    interval: z.enum(['monthly', 'yearly']).optional(),
  })
  .strict();

/** Razorpay Checkout's three values after a successful payment (ED-79); verified on the server. */
export const razorpayPaymentFields = {
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{1,40}$/),
  razorpay_subscription_id: z.string().regex(/^sub_[A-Za-z0-9]{1,40}$/),
  razorpay_signature: z.string().regex(/^[0-9a-fA-F]{64}$/),
};
export const planCheckoutConfirmSchema = z.object(razorpayPaymentFields).strict();

/**
 * `/v1/plan` (tag Organisation, M6-BILL-02, M6-BILL-01/03, ED-77, ED-79): the organisation's plan, usage and limits for
 * every signed-in principal (the web's 90 % banner and locked menu items read it); the card checkout, its confirmation,
 * cancelling the card subscription and the invoices for administrators.
 */
@Controller('plan')
export class BillingController {
  constructor(private readonly plans: PlanService) {}

  @Get()
  @Authenticated()
  @Header('Cache-Control', 'no-store')
  get(@CurrentAuth() auth: AuthContext) {
    return this.plans.get(auth);
  }

  @Post('checkout')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  checkout(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(planCheckoutSchema)) body: z.infer<typeof planCheckoutSchema>,
  ) {
    return this.plans.checkout(auth, body.plan, body.interval ?? 'monthly');
  }

  @Post('checkout/confirm')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  confirm(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(planCheckoutConfirmSchema))
    body: z.infer<typeof planCheckoutConfirmSchema>,
  ) {
    return this.plans.confirm(auth, body);
  }

  @Post('subscription/cancel')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  cancel(@CurrentAuth() auth: AuthContext) {
    return this.plans.cancelSubscription(auth);
  }

  @Get('invoices')
  @RequirePermission('organisation:manage')
  @Header('Cache-Control', 'no-store')
  invoices(@CurrentAuth() auth: AuthContext) {
    return this.plans.invoices(auth);
  }
}
