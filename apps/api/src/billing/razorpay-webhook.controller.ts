import { Controller, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { NoIdempotencyKey, Public } from '../auth/index.js';
import { IdentityDb } from '../identity/index.js';
import { problem, ZodValidationPipe } from '../platform/index.js';
import { BillingEngine } from './engine.service.js';

/** The webhook of 0.6.x (one Razorpay account in the environment); now routed to the console's Razorpay provider. */
export const RAZORPAY_WEBHOOK_PATH = '/v1/billing/razorpay/webhook';

/** The paths whose raw body `app.ts` keeps (the signature is over the exact bytes). */
export const WEBHOOK_PATH_PATTERN =
  /^\/v1\/billing\/(?:webhooks\/[0-9a-fA-F-]{36}|razorpay\/webhook)$/;

const providerParam = z.object({ providerId: z.uuid() }).strict();

/**
 * The payment providers' webhooks (tag Billing, ED-85): `POST /v1/billing/webhooks/{providerId}`, one URL per
 * provider the operator added (the console shows it). Public (no session, no API key, no CSRF token, no
 * Idempotency-Key): the provider's signature over the raw body is the credential, checked in constant time before
 * anything is read; event ids are recorded once per provider. Not rate-limited per organisation (it belongs to none);
 * a bad signature is `400` and goes to the security log.
 */
@Controller('billing')
export class PaymentWebhookController {
  constructor(
    private readonly engine: BillingEngine,
    private readonly identity: IdentityDb,
  ) {}

  @Post('webhooks/:providerId')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async webhook(
    @Param(new ZodValidationPipe(providerParam, 'params')) params: { providerId: string },
    @Req() req: FastifyRequest,
  ) {
    const raw = (req as FastifyRequest & { rawBody?: string }).rawBody;
    const result = await this.engine.webhook(params.providerId, raw, req.headers);
    return { received: true, outcome: result.status };
  }

  /**
   * Deprecated (0.7.0, ED-85): the Razorpay webhook URL of 0.6.x. It goes to the oldest Razorpay provider of the
   * console (its webhook secret); `404` without one. Point the dashboard's webhook at the provider's own URL.
   */
  @Post('razorpay/webhook')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async razorpay(@Req() req: FastifyRequest) {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ id: string }>>`
          select id::text as id from identity.payment_provider
           where kind = 'razorpay' and removed_at is null order by created_at limit 1`,
    );
    if (!rows[0]) throw problem.notFound('No Razorpay provider is set up on this server.');
    const raw = (req as FastifyRequest & { rawBody?: string }).rawBody;
    const result = await this.engine.webhook(rows[0].id, raw, req.headers);
    return { received: true, outcome: result.status };
  }
}
