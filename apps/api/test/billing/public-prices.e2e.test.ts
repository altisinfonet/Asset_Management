import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PriceList } from '../../src/billing/index.js';
import { contractViolations } from '../support/contract-observer.js';
import { mode } from '../support/db.js';
import { check } from '../support/schema-check.js';
import { Client, dbEnabled, freshIp, ownerSql, startApp } from '../auth/support.js';
import { ROUTING_COUNTRY, setCurrencyRules } from './support.js';

/**
 * The suite's own currency and "countries": the e2e files share one database and run side by side, so this suite
 * never prices a real currency (other suites pay in INR; their countries would move to USD, EUR or GBP once those had
 * prices). XBB is an ISO 4217 code for a bond-market unit nobody prices; the countries are user-assigned codes of the
 * suites' one registry (AUDIT B.114: XJ was plan-currency's paying country too, and this suite's rule and its removal
 * in afterAll took plan-currency's XJ -> XBC away while it ran).
 */
const CUR = 'XBB';
const EXCEPTION_COUNTRY = ROUTING_COUNTRY.publicPricesException;
const UNPRICED_COUNTRY = ROUTING_COUNTRY.publicPricesUnpriced;
const SITE = 'https://site.test';
const LIMIT = 6;

/**
 * 0.8.1: the public price list the website reads (`GET /v1/public/prices`), on the real database (direct and through
 * PgBouncer): the operator's prices for every priced currency, the currency a country pays in exactly as the checkout
 * works it out (an exception, the INR fallback while unpriced), the cache headers and the ETag, CORS for the website's
 * origin only, and the per-address limit.
 */
describe.skipIf(!dbEnabled)(`the public price list (0.8.1; ${mode})`, () => {
  let app: NestFastifyApplication;

  const get = (url: string, headers: Record<string, string> = {}, ip = freshIp()) =>
    new Client(app, ip).request('GET', url, { headers, cookie: false });

  beforeAll(async () => {
    ({ app } = await startApp({
      SITE_URL: `${SITE}/,https://www.site.test`,
      BILLING_PUBLIC_MAX_PER_IP: String(LIMIT),
      BILLING_DEFAULT_COUNTRY: 'IN',
    }));
    await ownerSql(
      `insert into identity.plan_price (plan_key, billing_interval, currency, amount, updated_by)
       values ('starter', 'monthly', $1, 3900, 'e2e'), ('starter', 'yearly', $1, 39000, 'e2e'),
              ('pro', 'monthly', $1, 11900, 'e2e')
       on conflict (plan_key, billing_interval, currency) do update set amount = excluded.amount`,
      [CUR],
    );
    await setCurrencyRules([[EXCEPTION_COUNTRY, CUR]]);
  });

  afterAll(async () => {
    await ownerSql(`delete from identity.plan_price where currency = $1`, [CUR]);
    await setCurrencyRules([[EXCEPTION_COUNTRY, null]]);
    await app?.close();
    expect(contractViolations()).toEqual([]);
  });

  it('is public: every priced currency with the prices a checkout charges, INR first with GST', async () => {
    const res = await get('/v1/public/prices');
    expect(res.status, res.raw).toBe(200);
    expect(check({ $ref: '#/components/schemas/PublicPrices' }, res.body)).toEqual([]);
    expect(res.body).toMatchObject({ country: 'IN', currency: 'INR', fallback_currency: 'INR' });
    const codes = res.body.currencies.map((c: { currency: string }) => c.currency);
    expect(codes[0]).toBe('INR');
    expect(codes).toContain(CUR);
    // the INR prices are the operator's rows, exactly
    const rows = (
      await ownerSql(
        `select plan_key, billing_interval, amount::int as amount from identity.plan_price where currency = 'INR'`,
      )
    ).rows as Array<{
      plan_key: 'starter' | 'pro';
      billing_interval: 'monthly' | 'yearly';
      amount: number;
    }>;
    const inr = res.body.currencies[0];
    expect(inr.tax).toBe('gst');
    for (const r of rows) expect(inr.prices[r.plan_key][r.billing_interval]).toBe(r.amount);
    expect(res.body.currencies.find((c: { currency: string }) => c.currency === CUR)).toEqual({
      currency: CUR,
      tax: 'local',
      prices: { starter: { monthly: 3900, yearly: 39000 }, pro: { monthly: 11900, yearly: null } },
    });
  });

  it("a country's currency is the checkout's: the operator's exception, else INR while its currency is unpriced", async () => {
    const prices = app.get(PriceList);
    const exception = await get(`/v1/public/prices?country=${EXCEPTION_COUNTRY.toLowerCase()}`);
    expect(exception.status, exception.raw).toBe(200);
    expect(exception.body).toMatchObject({ country: EXCEPTION_COUNTRY, currency: CUR });
    expect((await prices.forCountry(EXCEPTION_COUNTRY)).currency).toBe(CUR);
    // the checkout's own prices of that currency are the ones answered
    const checkout = (await prices.forCountry(EXCEPTION_COUNTRY)).prices;
    const answered = exception.body.currencies.find(
      (c: { currency: string }) => c.currency === CUR,
    );
    expect(answered.prices.starter.monthly).toBe(checkout.starter.monthly?.amount);
    expect(answered.prices.pro.yearly).toBe(checkout.pro.yearly?.amount ?? null);

    const unpriced = await get(`/v1/public/prices?country=${UNPRICED_COUNTRY}`);
    expect(unpriced.status, unpriced.raw).toBe(200);
    expect(unpriced.body).toMatchObject({ country: UNPRICED_COUNTRY, currency: 'INR' }); // USD has no price
    expect((await prices.forCountry(UNPRICED_COUNTRY)).currency).toBe('INR');

    const india = await get('/v1/public/prices?country=IN');
    expect(india.body.currency).toBe('INR');

    const bad = await get('/v1/public/prices?country=India');
    expect(bad.status, bad.raw).toBe(400);
    expect(bad.body.code).toBe('bad-request');
  });

  it('is cached for 5 minutes with a weak ETag; If-None-Match answers 304 with no body', async () => {
    // the answer lists every priced currency, and the suites beside this one add and remove theirs (XTS, XBC): when
    // the list changed between the two requests, the second has another tag and is answered in full; asked again
    // (AUDIT B.114). An unchanged tag answered 200 still fails.
    let first;
    let etag = '';
    let again;
    for (let i = 0; i < 10; i++) {
      first = await get('/v1/public/prices?country=DE');
      etag = String(first.headers.etag);
      again = await get('/v1/public/prices?country=DE', { 'if-none-match': etag });
      if (again.status === 304 || again.headers.etag === etag) break;
    }
    expect(first!.headers['cache-control']).toBe('public, max-age=300');
    expect(etag).toMatch(/^W\/"[^"]+"$/);
    again = again!;
    expect(again.status).toBe(304);
    expect(again.raw).toBe('');
    expect(again.headers.etag).toBe(etag);
    // another country (another answer) has another tag
    const other = await get(`/v1/public/prices?country=${EXCEPTION_COUNTRY}`);
    expect(other.headers.etag).not.toBe(etag);
    const stale = await get('/v1/public/prices?country=DE', { 'if-none-match': 'W/"old"' });
    expect(stale.status).toBe(200);
  });

  it("answers CORS to the website's origins only", async () => {
    const site = await get('/v1/public/prices', { origin: SITE });
    expect(site.headers['access-control-allow-origin']).toBe(SITE);
    expect(String(site.headers.vary)).toMatch(/Origin/i);
    const www = await get('/v1/public/prices', { origin: 'https://www.site.test' });
    expect(www.headers['access-control-allow-origin']).toBe('https://www.site.test');
    const other = await get('/v1/public/prices', { origin: 'https://elsewhere.test' });
    expect(other.status).toBe(200);
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
    const none = await get('/v1/public/prices');
    expect(none.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('is limited per address (429 with Retry-After, still readable by the website); other addresses go on', async () => {
    const ip = freshIp();
    const codes: number[] = [];
    let last;
    for (let i = 0; i < LIMIT + 2; i++) {
      last = await get('/v1/public/prices', { origin: SITE }, ip);
      codes.push(last.status);
    }
    expect(codes.slice(0, LIMIT).every((c) => c === 200)).toBe(true);
    expect(codes.slice(LIMIT)).toEqual([429, 429]);
    expect(last!.headers['retry-after']).toBeTruthy();
    expect(last!.headers['access-control-allow-origin']).toBe(SITE);
    expect(last!.headers['cache-control']).toBe('no-store');
    expect((await get('/v1/public/prices')).status).toBe(200);
  });
});
