import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ClientInfo } from '../auth/index.js';
import {
  BILLING_INTERVALS,
  BillingEngine,
  type BillingInterval,
  EURO_COUNTRIES,
  FALLBACK_CURRENCY,
  PRICE_NOTICE_DAYS,
  priceChange,
  pricedCurrenciesOf,
} from '../billing/index.js';
import type { CardPlanKey } from '../control-plane/index.js';
import { problem } from '../platform/index.js';
import type { Tx } from '../tenancy/index.js';
import { OperatorAuditService } from './operator-audit.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import { OperatorPaymentsService } from './operator-payments.service.js';
import type { CountryCurrenciesBody, CurrencyPricesBody } from './operator.schemas.js';

const PLANS: readonly CardPlanKey[] = ['starter', 'pro'];

interface PriceRowDb {
  plan_key: CardPlanKey;
  billing_interval: BillingInterval;
  currency: string;
  amount: bigint;
  previous_amount: bigint | null;
  existing_from: Date | null;
  notice_at: Date | null;
  updated_at: Date;
  updated_by: string;
}

const n = (v: bigint | number | null) => (v === null ? null : Number(v));

/** The default currencies of the paying countries (plan decision 37), as the console shows them. */
export const DEFAULT_CURRENCIES = [
  { currency: 'INR', countries: ['IN'] },
  { currency: 'EUR', countries: [...EURO_COUNTRIES] },
  { currency: 'GBP', countries: ['GB'] },
  { currency: 'USD', countries: null },
];

/**
 * The console's Prices page (plan decision 37, ED-88), on the operator role's pool: the price list per plan, billing
 * period and currency (amounts before tax, minor units) and the currency of a paying country where it differs from
 * the default. Changing amounts asks for the authenticator code again (as provider keys do); an increase reaches the
 * existing subscriptions only for renewals 30 days after its notice, which the payments engine mails once the change
 * committed. Everything is in the operator audit log.
 */
@Injectable()
export class OperatorPricesService {
  private readonly logger = new Logger(OperatorPricesService.name);

  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    private readonly audit: OperatorAuditService,
    private readonly payments: OperatorPaymentsService,
    private readonly engine: BillingEngine,
  ) {}

  private async rows(trx: Tx, currency?: string, lock = false): Promise<PriceRowDb[]> {
    if (currency) {
      return lock
        ? trx.$queryRaw<PriceRowDb[]>`
            select plan_key, billing_interval, currency, amount, previous_amount, existing_from, notice_at, updated_at,
                   updated_by
              from identity.plan_price where currency = ${currency} for update`
        : trx.$queryRaw<PriceRowDb[]>`
            select plan_key, billing_interval, currency, amount, previous_amount, existing_from, notice_at, updated_at,
                   updated_by
              from identity.plan_price where currency = ${currency}`;
    }
    return trx.$queryRaw<PriceRowDb[]>`
      select plan_key, billing_interval, currency, amount, previous_amount, existing_from, notice_at, updated_at,
             updated_by
        from identity.plan_price order by currency, plan_key, billing_interval`;
  }

  /** `GET /v1/operator/prices`: the price list, the currencies, the countries' exceptions and the defaults. */
  async list() {
    return operatorTx(this.db, async (trx) => {
      const rows = await this.rows(trx);
      const rules = await trx.$queryRaw<
        Array<{ country: string; currency: string; updated_at: Date; updated_by: string }>
      >`select country, currency, updated_at, updated_by from identity.billing_currency_rule order by country`;
      const now = Date.now();
      const priced = rows.map((r) => ({
        ...r,
        amount: n(r.amount)!,
        previous_amount: n(r.previous_amount),
      }));
      return {
        prices: priced.map((r) => {
          const underNotice = r.existing_from !== null && r.existing_from.getTime() > now;
          return {
            plan: r.plan_key,
            interval: r.billing_interval,
            currency: r.currency,
            amount: r.amount,
            tax: 'before_tax' as const,
            existing_amount: underNotice ? r.previous_amount : null,
            existing_from: underNotice ? r.existing_from!.toISOString() : null,
            notice_sent_at: underNotice && r.notice_at ? r.notice_at.toISOString() : null,
            updated_at: r.updated_at.toISOString(),
            updated_by: r.updated_by,
          };
        }),
        currencies: pricedCurrenciesOf(priced),
        country_currencies: rules.map((r) => ({
          country: r.country,
          currency: r.currency,
          updated_at: r.updated_at.toISOString(),
          updated_by: r.updated_by,
        })),
        default_currencies: DEFAULT_CURRENCIES,
        fallback_currency: FALLBACK_CURRENCY,
        notice_days: PRICE_NOTICE_DAYS,
      };
    });
  }

  /**
   * `PUT /v1/operator/prices/{currency}`: sets the four prices of one currency (a new currency is added this way; a
   * `null` removes that price; all `null` removes the currency). Asks for the authenticator code again. An increase
   * for the existing subscriptions starts the 30-day notice; the notices are mailed after the change committed.
   */
  async setCurrency(
    currency: string,
    body: CurrencyPricesBody,
    operator: OperatorContext,
    client: ClientInfo,
    now: Date = new Date(),
  ) {
    await this.payments.assertCode(
      operator,
      body.code,
      'operator.billing.prices_updated',
      client,
      currency,
    );
    const notices: Array<{
      plan: CardPlanKey;
      interval: BillingInterval;
      from: number;
      to: number;
      existing_from: Date;
    }> = [];
    await operatorTx(this.db, async (trx) => {
      const before = await this.rows(trx, currency, true);
      const changes: Array<Record<string, unknown>> = [];
      for (const plan of PLANS) {
        for (const interval of BILLING_INTERVALS) {
          const wanted = body.prices[plan][interval];
          const current = before.find(
            (r) => r.plan_key === plan && r.billing_interval === interval,
          );
          const cur = current
            ? {
                amount: n(current.amount)!,
                previous_amount: n(current.previous_amount),
                existing_from: current.existing_from,
                notice_at: current.notice_at,
              }
            : null;
          if (wanted === null) {
            if (!current) continue;
            await trx.$executeRaw`
              delete from identity.plan_price
               where plan_key = ${plan} and billing_interval = ${interval} and currency = ${currency}`;
            changes.push({ plan, interval, from: cur!.amount, to: null });
            continue;
          }
          const next = priceChange(cur, wanted, now);
          if (cur && cur.amount === wanted && !next.notice) continue;
          await trx.$executeRaw`
            insert into identity.plan_price
              (plan_key, billing_interval, currency, amount, previous_amount, existing_from, notice_at, updated_at,
               updated_by)
            values (${plan}, ${interval}, ${currency}, ${next.amount}, ${next.previous_amount}, ${next.existing_from},
                    ${next.notice_at}, ${now}, ${operator.email})
            on conflict (plan_key, billing_interval, currency) do update
              set amount = excluded.amount, previous_amount = excluded.previous_amount,
                  existing_from = excluded.existing_from, notice_at = excluded.notice_at,
                  updated_at = excluded.updated_at, updated_by = excluded.updated_by`;
          changes.push({
            plan,
            interval,
            from: cur?.amount ?? null,
            to: wanted,
            ...(next.notice
              ? {
                  existing_from: next.existing_from!.toISOString(),
                  existing_keep: next.in_force,
                }
              : {}),
          });
          if (next.notice) {
            notices.push({
              plan,
              interval,
              from: next.in_force!,
              to: wanted,
              existing_from: next.existing_from!,
            });
          }
        }
      }
      if (changes.length === 0) return;
      await this.audit.record(
        {
          action: 'operator.billing.prices_updated',
          operatorId: operator.operatorId,
          subject: currency,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { currency, tax: 'before_tax', changes },
        },
        trx,
      );
    });
    // after the commit: the 30-day notices of the increases (the payments engine mails the payers)
    const sent: Array<{
      plan: CardPlanKey;
      interval: BillingInterval;
      currency: string;
      from: number;
      to: number;
      existing_from: string;
      subscriptions: number;
      mailed: number;
    }> = [];
    for (const nn of notices) {
      const r = await this.engine
        .noticePriceIncrease({
          plan: nn.plan,
          interval: nn.interval,
          currency,
          from: nn.from,
          to: nn.to,
          existingFrom: nn.existing_from,
        })
        .catch((err: unknown) => {
          this.logger.error(
            `price notices of ${currency} ${nn.plan} ${nn.interval}: ${String(err)}`,
          );
          return { subscriptions: 0, mailed: 0 };
        });
      sent.push({
        plan: nn.plan,
        interval: nn.interval,
        currency,
        from: nn.from,
        to: nn.to,
        existing_from: nn.existing_from.toISOString(),
        ...r,
      });
    }
    return { ...(await this.list()), notices: sent };
  }

  /**
   * `PUT /v1/operator/country-currencies`: replaces the operator's exceptions (a paying country and the currency it
   * pays in, where it differs from the default). No code: it changes no amount (an exception to a currency without
   * prices falls back to INR while that currency has none; the page warns).
   */
  async setCountryCurrencies(
    body: CountryCurrenciesBody,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const seen = new Set<string>();
    const errors = body.rules
      .map((r, i) => {
        if (seen.has(r.country)) {
          return {
            pointer: `/rules/${i}/country`,
            code: 'duplicate',
            message: 'This country is listed twice.',
          };
        }
        seen.add(r.country);
        return null;
      })
      .filter((e): e is { pointer: string; code: string; message: string } => e !== null);
    if (errors.length > 0) throw problem.validation(errors);
    await operatorTx(this.db, async (trx) => {
      const before = await trx.$queryRaw<Array<{ country: string; currency: string }>>`
        select country, currency from identity.billing_currency_rule order by country`;
      await trx.$executeRaw`delete from identity.billing_currency_rule`;
      for (const r of body.rules) {
        await trx.$executeRaw`
          insert into identity.billing_currency_rule (country, currency, updated_by)
          values (${r.country}, ${r.currency}, ${operator.email})`;
      }
      await this.audit.record(
        {
          action: 'operator.billing.currency_rules_updated',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { before, after: body.rules },
        },
        trx,
      );
    });
    return this.list();
  }
}
