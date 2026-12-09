import { Body, Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Authenticated, CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { PlanService } from './plan.service.js';

export const planCheckoutSchema = z.object({ plan: z.enum(['starter', 'pro']) }).strict();

/**
 * `/v1/plan` (tag Organisation, M6-BILL-02, ED-77): the organisation's plan, usage and limits for every signed-in
 * principal (the web's 90 % banner and locked menu items read it), and the placeholder checkout for administrators.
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
    return this.plans.checkout(auth, body.plan);
  }
}
