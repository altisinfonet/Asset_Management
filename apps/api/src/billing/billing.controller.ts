import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Authenticated, CurrentAuth, RequirePermission, type AuthContext } from '../auth/index.js';
import { ZodValidationPipe } from '../platform/index.js';
import { GST_STATE_CODES, gstinValid } from './gst.js';
import { PlanService } from './plan.service.js';

export const planCheckoutSchema = z
  .object({
    plan: z.enum(['starter', 'pro']),
    interval: z.enum(['monthly', 'yearly']).optional(),
    /** The payer's mobile number (Razorpay needs one for a card e-mandate; else UPI AutoPay only). */
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{8,15}$/, 'a mobile number: digits, optionally with + and the country code')
      .optional(),
    /** Card (card e-mandate) or UPI AutoPay for the first payment (0.7.1): one of `payment_methods`. */
    method: z.enum(['card', 'upi']).optional(),
    /** The payment provider the customer chose (ED-88): the `id` of one of `payment_providers`. */
    provider_id: z.uuid().optional(),
  })
  .strict();

/** "Approve your renewal" (0.7.1): an optional body with the method (and, ED-88, the provider) chosen. */
export const approveRenewalSchema = z
  .object({ method: z.enum(['card', 'upi']).optional(), provider_id: z.uuid().optional() })
  .strict()
  .optional();

/**
 * Razorpay Checkout's values after a successful payment (ED-79, ED-85; verified on the server). `razorpay_order_id`
 * (recurring payments) replaces `razorpay_subscription_id` (Razorpay Subscriptions, 0.6.x: deprecated, accepted and
 * ignored).
 */
export const razorpayPaymentFields = {
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{1,40}$/),
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{1,40}$/),
  razorpay_subscription_id: z.string().regex(/^sub_[A-Za-z0-9]{1,40}$/),
  razorpay_signature: z.string().regex(/^[0-9a-fA-F]{64}$/),
};

export const planCheckoutConfirmSchema = z
  .object({
    checkout_id: z.uuid().optional(),
    razorpay_payment_id: razorpayPaymentFields.razorpay_payment_id.optional(),
    razorpay_order_id: razorpayPaymentFields.razorpay_order_id.optional(),
    razorpay_subscription_id: razorpayPaymentFields.razorpay_subscription_id.optional(),
    razorpay_signature: razorpayPaymentFields.razorpay_signature.optional(),
    provider_response: z
      .record(z.string().regex(/^[a-z0-9_]{1,60}$/), z.string().max(500))
      .refine((r) => Object.keys(r).length <= 20, 'At most 20 values.')
      .optional(),
  })
  .strict()
  .refine((v) => v.checkout_id !== undefined || v.razorpay_order_id !== undefined, {
    message: "Send checkout_id (or razorpay_order_id) with the provider's answer.",
    path: ['checkout_id'],
  });
export type PlanCheckoutConfirmBody = z.infer<typeof planCheckoutConfirmSchema>;

/** The provider's answer as one map (the adapter reads its own names). */
export function checkoutResponseOf(body: {
  checkout_id?: string | undefined;
  razorpay_payment_id?: string | undefined;
  razorpay_order_id?: string | undefined;
  razorpay_signature?: string | undefined;
  provider_response?: Record<string, string> | undefined;
}): Record<string, string> & { checkout_id?: string } {
  const out: Record<string, string> = { ...(body.provider_response ?? {}) };
  for (const k of [
    'checkout_id',
    'razorpay_payment_id',
    'razorpay_order_id',
    'razorpay_signature',
  ] as const) {
    const v = body[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

const COUNTRY = z.string().regex(/^[A-Z]{2}$/);
export const billingDetailsSchema = z
  .object({
    legal_name: z.string().trim().min(1).max(200),
    address_line1: z.string().trim().min(1).max(200),
    address_line2: z.string().trim().max(200).nullish(),
    city: z.string().trim().min(1).max(100),
    postal_code: z.string().trim().max(20).nullish(),
    state_code: z.enum(GST_STATE_CODES as [string, ...string[]]).nullish(),
    country: COUNTRY.default('IN'),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine(gstinValid, 'Not a valid GSTIN (15 characters with the right check character).')
      .nullish(),
    email: z.email().max(320).nullish(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{8,15}$/, 'a mobile number: digits, optionally with + and the country code')
      .nullish(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.country === 'IN' && !v.state_code) {
      ctx.addIssue({
        code: 'custom',
        path: ['state_code'],
        message: 'Choose the state (the place of supply).',
      });
    }
    if (v.gstin && v.country !== 'IN') {
      ctx.addIssue({
        code: 'custom',
        path: ['gstin'],
        message: 'A GSTIN is for a customer in India.',
      });
    }
    if (v.gstin && v.state_code && v.gstin.slice(0, 2) !== v.state_code) {
      ctx.addIssue({
        code: 'custom',
        path: ['gstin'],
        message: 'The GSTIN starts with another state code than the state chosen.',
      });
    }
  });
export type BillingDetailsBody = z.infer<typeof billingDetailsSchema>;

const invoiceIdParam = z.object({ id: z.uuid() }).strict();

/**
 * `/v1/plan` (tag Organisation, M6-BILL-02, M6-BILL-01/03/05, ED-77, ED-79, ED-85): the organisation's plan, usage and
 * limits for every signed-in principal (the web's 90 % banner and locked menu items read it); the card checkout, its
 * confirmation, cancel, "Approve your renewal", the billing details and our GST invoices for administrators.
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
    return this.plans.checkout(
      auth,
      body.plan,
      body.interval ?? 'monthly',
      body.phone,
      body.method,
      body.provider_id,
    );
  }

  @Post('checkout/confirm')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  confirm(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(planCheckoutConfirmSchema)) body: PlanCheckoutConfirmBody,
  ) {
    return this.plans.confirm(auth, checkoutResponseOf(body));
  }

  @Post('subscription/cancel')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  cancel(@CurrentAuth() auth: AuthContext) {
    return this.plans.cancelSubscription(auth);
  }

  @Post('subscription/approve-renewal')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  approveRenewal(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(approveRenewalSchema)) body: z.infer<typeof approveRenewalSchema>,
  ) {
    return this.plans.approveRenewal(auth, body?.method, body?.provider_id);
  }

  @Get('invoices')
  @RequirePermission('organisation:manage')
  @Header('Cache-Control', 'no-store')
  invoices(@CurrentAuth() auth: AuthContext) {
    return this.plans.invoices(auth);
  }

  @Get('invoices/:id/pdf')
  @RequirePermission('organisation:manage')
  async invoicePdf(
    @CurrentAuth() auth: AuthContext,
    @Param(new ZodValidationPipe(invoiceIdParam, 'params')) params: { id: string },
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const pdf = await this.plans.invoicePdf(auth, params.id);
    void reply.header('cache-control', 'private, no-store');
    void reply.header('x-content-type-options', 'nosniff');
    return new StreamableFile(pdf.body, {
      type: 'application/pdf',
      disposition: `attachment; filename="${pdf.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`,
    });
  }

  @Get('billing-details')
  @RequirePermission('organisation:manage')
  @Header('Cache-Control', 'no-store')
  billingDetails(@CurrentAuth() auth: AuthContext) {
    return this.plans.billingDetails(auth);
  }

  @Put('billing-details')
  @RequirePermission('organisation:manage')
  @HttpCode(200)
  saveBillingDetails(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(billingDetailsSchema)) body: BillingDetailsBody,
  ) {
    return this.plans.saveBillingDetails(auth, body);
  }
}
