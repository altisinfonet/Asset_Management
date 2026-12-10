import { Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { NoIdempotencyKey, Public } from '../auth/index.js';
import { CardBillingService } from './card-billing.service.js';

/** The webhook's path; `app.ts` keeps the raw body of this path only (the signature is over the exact bytes). */
export const RAZORPAY_WEBHOOK_PATH = '/v1/billing/razorpay/webhook';

/**
 * `POST /v1/billing/razorpay/webhook` (tag Billing, ED-79): Razorpay's webhook. Public (no session, no API key, no
 * CSRF token, no Idempotency-Key): the signature in `X-Razorpay-Signature` over the raw body is the credential,
 * checked in constant time before anything is read; `X-Razorpay-Event-Id` makes it replay and duplicate safe. Not
 * rate-limited per organisation (it belongs to none); a bad signature is `400` and goes to the security log.
 */
@Controller('billing/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly cards: CardBillingService) {}

  @Post('webhook')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async webhook(@Req() req: FastifyRequest) {
    const raw = (req as FastifyRequest & { rawBody?: string }).rawBody;
    const result = await this.cards.webhook(raw, req.headers);
    return { received: true, outcome: result.status };
  }
}
