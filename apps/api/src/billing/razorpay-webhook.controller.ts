import { Controller, Header, HttpCode, Inject, Param, Post, Redirect, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { NoIdempotencyKey, Public, ThrottleService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { IdentityDb } from '../identity/index.js';
import { ApiProblem, problem, ZodValidationPipe } from '../platform/index.js';
import { BillingEngine } from './engine.service.js';

/** The webhook of 0.6.x (one Razorpay account in the environment); now routed to the console's Razorpay provider. */
export const RAZORPAY_WEBHOOK_PATH = '/v1/billing/razorpay/webhook';

/** The paths whose raw body `app.ts` keeps (the signature is over the exact bytes). */
export const WEBHOOK_PATH_PATTERN =
  /^\/v1\/billing\/(?:webhooks\/[0-9a-fA-F-]{36}|razorpay\/webhook)$/;

const providerParam = z.object({ providerId: z.uuid() }).strict();
const checkoutParam = z.object({ checkoutId: z.uuid() }).strict();

/**
 * The payment providers' webhooks (tag Billing, ED-85): `POST /v1/billing/webhooks/{providerId}`, one URL per
 * provider the operator added (the console shows it). Public (no session, no API key, no CSRF token, no
 * Idempotency-Key): the provider's signature over the raw body is the credential, checked in constant time before
 * anything is read; event ids are recorded once per provider. Not rate-limited per organisation (it belongs to none);
 * a bad signature is `400` and goes to the security log. AUDIT B.102: limited per address instead
 * (`BILLING_PUBLIC_MAX_PER_IP` requests in a throttle window, the webhooks and the checkout returns together; `429`
 * with `Retry-After`), generous enough never to block a real provider.
 */
@Controller('billing')
export class PaymentWebhookController {
  constructor(
    private readonly engine: BillingEngine,
    private readonly identity: IdentityDb,
    private readonly throttle: ThrottleService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** AUDIT B.102: the public payment URLs, per address (the shared throttle table: every replica counts the same). */
  private async limit(req: FastifyRequest): Promise<void> {
    const bucket = `billing-public:ip:${req.ip || 'unknown'}`;
    const wait = await this.throttle.blockedFor(bucket, this.config.BILLING_PUBLIC_MAX_PER_IP);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many requests from this address. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    await this.throttle.hit(bucket);
  }

  /**
   * A hosted checkout's return (PayU, ED-85 phase 2): the provider's page posts the customer's browser here (surl and
   * furl) with its answer as a form. Public (a cross-site form POST carries no session cookie, no CSRF token, no
   * Idempotency-Key): the provider's hash over OUR order id and amount is the credential, and the payment is then
   * asked of the provider itself before anything changes. Always `303` to the web app: Settings > Plan and billing
   * for an organisation, the sign-up's payment return otherwise, with `checkout` (our payment id) and `result`
   * (`paid`, `pending`, `failed`); the page confirms through the API with the session. Never shows the answer.
   */
  @Post('checkout-return/:checkoutId')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(303)
  @Redirect(undefined, 303)
  @Header('Cache-Control', 'no-store')
  async checkoutReturn(
    @Param(new ZodValidationPipe(checkoutParam, 'params')) params: { checkoutId: string },
    @Req() req: FastifyRequest,
  ) {
    await this.limit(req);
    const body = req.body;
    const fields: Record<string, string> = {};
    if (body && typeof body === 'object') {
      for (const [k, v] of Object.entries(body as Record<string, unknown>).slice(0, 120)) {
        if (/^[A-Za-z0-9_]{1,60}$/.test(k) && typeof v === 'string') fields[k] = v.slice(0, 2000);
      }
    }
    const { result, owner } = await this.engine.checkoutReturn(params.checkoutId, fields);
    const web = this.config.WEB_BASE_URL.replace(/\/+$/, '');
    const page = owner === 'signup' ? '/signup/payment-return/' : '/settings/plan/';
    const query = new URLSearchParams({ checkout: params.checkoutId, result }).toString();
    return { url: `${web}${page}?${query}`, statusCode: 303 };
  }

  @Post('webhooks/:providerId')
  @Public()
  @NoIdempotencyKey()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async webhook(
    @Param(new ZodValidationPipe(providerParam, 'params')) params: { providerId: string },
    @Req() req: FastifyRequest,
  ) {
    await this.limit(req);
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
    await this.limit(req);
    const raw = (req as FastifyRequest & { rawBody?: string }).rawBody;
    const result = await this.engine.webhook(rows[0].id, raw, req.headers);
    return { received: true, outcome: result.status };
  }
}
