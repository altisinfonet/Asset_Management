import { createHash } from 'node:crypto';
import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public, ThrottleService } from '../auth/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import { type AppConfig, siteOrigins } from '../config/env.js';
import { ApiProblem, ZodValidationPipe } from '../platform/index.js';
import type { PlanPrices } from './catalogue.js';
import {
  FALLBACK_CURRENCY,
  PriceList,
  pricedCurrenciesOf,
  pricesOf,
  resolveCurrency,
} from './prices.js';

const query = z
  .object({
    /** ISO 3166-1 alpha-2, any letter case (`de` is `DE`). */
    country: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .transform((c) => c.toUpperCase())
      .optional(),
  })
  .strict();

/** The tax added to a currency's prices: GST (18 %) in India, else the local tax at checkout. */
export type PublicTax = 'gst' | 'local';

export interface PublicPrices {
  country: string;
  currency: string;
  fallback_currency: string;
  currencies: Array<{
    currency: string;
    tax: PublicTax;
    prices: Record<keyof PlanPrices, { monthly: number | null; yearly: number | null }>;
  }>;
}

/**
 * The public price list (pure, for the unit tests): every priced currency (INR first) with its four prices in minor
 * units before tax, and the currency `country` pays in, by the checkout's own rule (`resolveCurrency`: the operator's
 * exception, else the default, INR while that currency has no price at all).
 */
export function publicPrices(
  country: string,
  rows: Parameters<typeof pricesOf>[0],
  exceptions: ReadonlyMap<string, string>,
): PublicPrices {
  const priced = pricedCurrenciesOf(rows);
  const { currency } = resolveCurrency(country, exceptions, new Set(priced));
  return {
    country,
    currency,
    fallback_currency: FALLBACK_CURRENCY,
    currencies: priced.map((c) => {
      const p = pricesOf(rows, c);
      return {
        currency: c,
        tax: c === 'INR' ? 'gst' : 'local',
        prices: {
          starter: {
            monthly: p.starter.monthly?.amount ?? null,
            yearly: p.starter.yearly?.amount ?? null,
          },
          pro: { monthly: p.pro.monthly?.amount ?? null, yearly: p.pro.yearly?.amount ?? null },
        },
      };
    }),
  };
}

/**
 * `GET /v1/public/prices` (tag Billing, 0.8.1): the list prices the app charges, for the public website (a static
 * export on another origin, so read by the visitor's browser). Public and read-only: the operator's price list
 * (`identity.plan_price`, the console's Prices page) per plan and billing period for every priced currency, and the
 * currency a country pays in, worked out exactly as a checkout does (`resolveCurrency`; no `country`: the cell's
 * `BILLING_DEFAULT_COUNTRY`). No private data. Cached for 5 minutes with a weak ETag (`If-None-Match` is `304`), so
 * a change in the console reaches the website within 5 minutes. CORS: `Access-Control-Allow-Origin` for the origins
 * of `SITE_URL` only (a simple GET, no preflight). Limited per address like the other public billing URLs
 * (`BILLING_PUBLIC_MAX_PER_IP` in a throttle window, its own count; `429` with `Retry-After`).
 */
@Controller('public')
export class PublicPricesController {
  private readonly origins: ReadonlySet<string>;

  constructor(
    private readonly prices: PriceList,
    private readonly throttle: ThrottleService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.origins = new Set(siteOrigins(config));
  }

  @Get('prices')
  @Public()
  async list(
    @Query(new ZodValidationPipe(query, 'query')) q: z.infer<typeof query>,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublicPrices | ''> {
    // CORS first: a refusal (429, 400) must reach the website's script too
    const origin = req.headers.origin;
    void reply.header('Vary', 'Origin');
    if (typeof origin === 'string' && this.origins.has(origin)) {
      void reply.header('Access-Control-Allow-Origin', origin);
    }
    const bucket = `public-prices:ip:${req.ip || 'unknown'}`;
    const wait = await this.throttle.blockedFor(bucket, this.config.BILLING_PUBLIC_MAX_PER_IP);
    if (wait > 0) {
      throw new ApiProblem({
        code: 'too-many-requests',
        detail: 'Too many requests from this address. Try again later.',
        headers: { 'Retry-After': String(wait) },
      });
    }
    await this.throttle.hit(bucket);

    const [rows, exceptions] = await Promise.all([this.prices.rows(), this.prices.exceptions()]);
    const body = publicPrices(q.country ?? this.config.BILLING_DEFAULT_COUNTRY, rows, exceptions);
    const etag = `W/"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
    void reply.header('Cache-Control', 'public, max-age=300');
    void reply.header('ETag', etag);
    const match = req.headers['if-none-match'];
    if (
      typeof match === 'string' &&
      match
        .split(',')
        .map((m) => m.trim())
        .some((m) => m === etag || m === '*')
    ) {
      void reply.status(304);
      return '';
    }
    return body;
  }
}
