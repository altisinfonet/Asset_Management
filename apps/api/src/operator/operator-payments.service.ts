import { Inject, Injectable } from '@nestjs/common';
import { authProblem, type ClientInfo } from '../auth/index.js';
import {
  acceptedCurrencies,
  buildAdapter,
  BUILT_KINDS,
  CREDENTIAL_FIELDS,
  lastFour,
  modeOfKeyId,
  openSecrets,
  PriceList,
  PROVIDER_CURRENCY_SUPPORT,
  PROVIDER_KINDS,
  type ProviderKind,
  RefundService,
  sealSecrets,
} from '../billing/index.js';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { ApiProblem, problem } from '../platform/index.js';
import { SECRET_BOX, type SecretBox } from '../ports/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import type { OperatorAuditAction } from './operator-actions.js';
import { OperatorAuditService } from './operator-audit.service.js';
import { OperatorAuthService } from './operator-auth.service.js';
import type { OperatorContext } from './operator-context.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import type {
  PaymentProviderCreateBody,
  PaymentProviderUpdateBody,
  PaymentRefundBody,
  PaymentRoutingBody,
} from './operator.schemas.js';

export interface Row {
  id: string;
  kind: ProviderKind;
  label: string;
  mode: 'test' | 'live';
  status: 'enabled' | 'disabled';
  key_id: string | null;
  secret_ciphertext: Uint8Array | null;
  secret_hints: Record<string, string>;
  settings: Record<string, unknown>;
  last_tested_at: Date | null;
  last_test_ok: boolean | null;
  last_test_error: string | null;
  created_at: Date;
  created_by: string;
  updated_at: Date;
  updated_by: string;
}

export interface Usage {
  subscriptions: number;
  mandates: number;
  pending_payments: number;
}

/** 0.8.2: the currencies a kind's "Currencies accepted" may name; null = any. */
function supportedOf(kind: ProviderKind): string[] | null {
  const support = PROVIDER_CURRENCY_SUPPORT[kind];
  return support === 'any' ? null : [...support];
}

const methodOf = (settings: Record<string, unknown>) =>
  settings.method === 'card' || settings.method === 'upi' ? settings.method : null;

/** ED-89: Paddle's tax category of our products (`saas` when not set). */
const taxCategoryOf = (settings: Record<string, unknown>) =>
  typeof settings.tax_category === 'string' ? settings.tax_category : 'saas';

/** ED-89: the Paddle products of our two plans, once the connection test prepared them (else null). */
function productIdsOf(settings: Record<string, unknown>): { starter: string; pro: string } | null {
  const ids = settings.product_ids as Record<string, unknown> | undefined;
  return typeof ids?.starter === 'string' && typeof ids.pro === 'string'
    ? { starter: ids.starter, pro: ids.pro }
    : null;
}

/** What asks for the authenticator code again; its wrong codes count like failed sign-ins (per operator, per window). */
const CODE_ACTIONS = [
  'operator.billing.provider_added',
  'operator.billing.provider_keys_changed',
  'operator.billing.payment_refunded',
  'operator.billing.prices_updated',
  'operator.settings.email_saved',
  'operator.settings.email_switched_on',
  'operator.settings.email_switched_off',
  'operator.settings.branding_updated',
  'operator.settings.general_updated',
  'operator.settings.storage_saved',
  'operator.settings.storage_switched_on',
  'operator.settings.storage_switched_off',
] as const satisfies readonly OperatorAuditAction[];
export type CodeAction = (typeof CODE_ACTIONS)[number];

const COLUMNS =
  Prisma.raw(`id::text as id, kind, label, mode, status, key_id, secret_ciphertext, secret_hints, settings,
  last_tested_at, last_test_ok, last_test_error, created_at, created_by, updated_at, updated_by`);

/**
 * The operator console's payment providers and routing rules (ED-85, plan decision 36), on the operator role's pool.
 * Keys are encrypted with the secret box (context `payment-provider:<id>`) and never answered again: only their last
 * 4 characters. Adding a provider or changing its keys asks for the operator's authenticator code again (as a support
 * session does, ED-82; wrong codes count like failed sign-ins). Every change is in the operator audit log (with the
 * last 4 characters, never a key). A provider still used by a subscription, a mandate or a pending payment cannot be
 * removed (`409 provider-in-use` with the counts): disable it instead (no new checkout; existing mandates keep
 * renewing).
 */
@Injectable()
export class OperatorPaymentsService {
  constructor(
    @Inject(OPERATOR_DB) private readonly db: OperatorDb,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly auth: OperatorAuthService,
    private readonly audit: OperatorAuditService,
    private readonly refunds: RefundService,
    private readonly priceList: PriceList,
  ) {}

  private webhookUrl(id: string): string {
    const base = (this.config.API_PUBLIC_URL ?? this.config.WEB_BASE_URL).replace(/\/+$/, '');
    return `${base}/v1/billing/webhooks/${id}`;
  }

  /** The kinds an operator may add here (fake only outside production). */
  private addable(kind: ProviderKind): boolean {
    if (kind === 'fake') return this.config.NODE_ENV !== 'production';
    return BUILT_KINDS.includes(kind);
  }

  private async usage(trx: Tx, id: string): Promise<Usage> {
    const [u] = await trx.$queryRaw<Usage[]>`
      select
        (select count(*)::int from identity.plan_subscription
          where provider_id = ${id}::uuid and status in ('incomplete','active','pending_approval','past_due','grace')) as subscriptions,
        (select count(*)::int from identity.payment_mandate
          where provider_id = ${id}::uuid and status in ('pending','active','paused')) as mandates,
        (select count(*)::int from identity.billing_payment
          where provider_id = ${id}::uuid and status in ('created','pending','requires_approval')) as pending_payments`;
    return u ?? { subscriptions: 0, mandates: 0, pending_payments: 0 };
  }

  private dto(r: Row, usage: Usage) {
    const fields = CREDENTIAL_FIELDS[r.kind];
    return {
      id: r.id,
      kind: r.kind,
      label: r.label,
      mode: r.mode,
      status: r.status,
      key_id: r.key_id,
      secrets: fields.secrets.map((name) => ({
        name,
        set: Boolean(r.secret_hints[name]),
        last4: r.secret_hints[name] ?? null,
      })),
      settings: {
        method:
          r.settings.method === 'card' || r.settings.method === 'upi' ? r.settings.method : null,
        // 0.8.2: the currencies a new checkout may go through it in (INR when never set)
        currencies: acceptedCurrencies(r.kind, r.settings),
        // ED-89 (Paddle only): the tax category of its products and the products the connection test prepared
        ...(r.kind === 'paddle'
          ? { tax_category: taxCategoryOf(r.settings), product_ids: productIdsOf(r.settings) }
          : {}),
        // ED-99 (Stripe only): Stripe Tax on or off, the products the connection test prepared, the account's country
        // and default currency as Stripe answered them
        ...(r.kind === 'stripe'
          ? {
              stripe_tax: r.settings.stripe_tax === true,
              product_ids: productIdsOf(r.settings),
              account_country:
                typeof r.settings.account_country === 'string' ? r.settings.account_country : null,
              account_currency:
                typeof r.settings.account_currency === 'string'
                  ? r.settings.account_currency
                  : null,
            }
          : {}),
      },
      webhook_url: this.webhookUrl(r.id),
      last_test: r.last_tested_at
        ? {
            at: r.last_tested_at.toISOString(),
            ok: r.last_test_ok === true,
            error: r.last_test_error,
          }
        : null,
      usage,
      created_at: r.created_at.toISOString(),
      created_by: r.created_by,
      updated_at: r.updated_at.toISOString(),
      updated_by: r.updated_by,
    };
  }

  private async row(trx: Tx, id: string, lock = false): Promise<Row> {
    const rows = lock
      ? await trx.$queryRaw<Row[]>`
          select ${COLUMNS} from identity.payment_provider where id = ${id}::uuid and removed_at is null for update`
      : await trx.$queryRaw<Row[]>`
          select ${COLUMNS} from identity.payment_provider where id = ${id}::uuid and removed_at is null`;
    if (!rows[0]) throw problem.notFound('No payment provider with this id.');
    return rows[0];
  }

  /** `GET /v1/operator/payment-providers`: the providers (keys only by their last 4 characters) and the kinds. */
  async list() {
    return operatorTx(this.db, async (trx) => {
      const rows = await trx.$queryRaw<Row[]>`
        select ${COLUMNS} from identity.payment_provider where removed_at is null order by created_at`;
      const data = [];
      for (const r of rows) data.push(this.dto(r, await this.usage(trx, r.id)));
      return {
        data,
        kinds: PROVIDER_KINDS.map((kind) => ({
          kind,
          available: this.addable(kind),
          key_id_label: CREDENTIAL_FIELDS[kind].keyId,
          secrets: [...CREDENTIAL_FIELDS[kind].secrets],
          // 0.8.2: what "Currencies accepted" may name (null: any currency the account is set up for)
          currencies: supportedOf(kind),
        })),
      };
    });
  }

  async get(id: string) {
    return operatorTx(this.db, async (trx) =>
      this.dto(await this.row(trx, id), await this.usage(trx, id)),
    );
  }

  /** The operator's authenticator code asked again ({@link CODE_ACTIONS}); also used by the Prices and Settings pages. */
  async assertCode(
    operator: OperatorContext,
    code: string | undefined,
    action: CodeAction,
    client: ClientInfo,
    subject: string | null,
    tenantId: string | null = null,
  ): Promise<void> {
    const windowMinutes = this.config.AUTH_THROTTLE_WINDOW_MINUTES;
    const [row] = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<Array<{ n: number }>>`
          select count(*)::int as n from identity.operator_audit
           where action in (${Prisma.join(CODE_ACTIONS)})
             and outcome = 'failed' and operator_id = ${operator.operatorId}::uuid and detail ->> 'reason' = 'code'
             and at > now() - make_interval(mins => ${windowMinutes}::int)`,
    );
    if ((row?.n ?? 0) >= this.config.LOGIN_MAX_FAILURES_PER_ACCOUNT) {
      throw authProblem.accountLocked(windowMinutes * 60);
    }
    if (!code || !(await this.auth.verifyCodeAgain(operator.operatorId, code))) {
      await this.audit.record({
        action,
        outcome: 'failed',
        operatorId: operator.operatorId,
        subject: subject ?? operator.email,
        tenantId,
        client: { ip: client.ip, userAgent: client.userAgent },
        detail: { reason: 'code' },
      });
      throw authProblem.mfaInvalidCode(422);
    }
  }

  private validateCredentials(
    kind: ProviderKind,
    keyId: string | null | undefined,
    secrets: Record<string, string> | undefined,
    partial: boolean,
  ): void {
    const fields = CREDENTIAL_FIELDS[kind];
    const errors: Array<{ pointer: string; code: string; message: string }> = [];
    if (
      fields.keyIdPattern &&
      keyId !== undefined &&
      keyId !== null &&
      !fields.keyIdPattern.test(keyId)
    ) {
      errors.push({
        pointer: '/key_id',
        code: 'invalid',
        message: `Not a ${kind} ${fields.keyId?.toLowerCase() ?? 'key id'}.`,
      });
    }
    if (!partial && fields.keyIdPattern && !keyId) {
      errors.push({
        pointer: '/key_id',
        code: 'required',
        message: `${fields.keyId ?? 'Key id'} is required.`,
      });
    }
    for (const name of Object.keys(secrets ?? {})) {
      if (!fields.secrets.includes(name)) {
        errors.push({
          pointer: `/secrets/${name}`,
          code: 'unknown',
          message: `${kind} has no ${name}.`,
        });
      }
    }
    if (!partial) {
      for (const name of fields.secrets) {
        if (!secrets?.[name])
          errors.push({
            pointer: `/secrets/${name}`,
            code: 'required',
            message: `${name} is required.`,
          });
      }
    }
    if (errors.length > 0) throw problem.validation(errors);
  }

  /**
   * 0.8.2: "Currencies accepted" names only currencies the kind can take for recurring payments
   * (`PROVIDER_CURRENCY_SUPPORT`): `422` at `/settings/currencies/{i}` (`currency-unsupported`).
   */
  private validateCurrencies(kind: ProviderKind, currencies: readonly string[] | undefined): void {
    if (!currencies) return;
    const support = PROVIDER_CURRENCY_SUPPORT[kind];
    if (support === 'any') return;
    const errors = currencies
      .map((c, i) =>
        support.includes(c)
          ? null
          : {
              pointer: `/settings/currencies/${i}`,
              code: 'currency-unsupported',
              message: `${kind} takes recurring payments in ${support.join(', ')} only.`,
            },
      )
      .filter((e): e is { pointer: string; code: string; message: string } => e !== null);
    if (errors.length > 0) throw problem.validation(errors);
  }

  /** `POST /v1/operator/payment-providers`: added DISABLED; test it, then enable it. */
  async add(body: PaymentProviderCreateBody, operator: OperatorContext, client: ClientInfo) {
    if (!this.addable(body.kind)) {
      throw new ApiProblem({
        code: 'provider-not-available',
        detail: `${body.kind} is not available. Razorpay, Cashfree, PayU, Paddle and Stripe can be added.`,
      });
    }
    this.validateCurrencies(body.kind, body.settings?.currencies);
    this.validateCredentials(body.kind, body.key_id ?? null, body.secrets, false);
    await this.assertCode(
      operator,
      body.code,
      'operator.billing.provider_added',
      client,
      body.label,
    );
    const id = uuidv7();
    const sealed = await sealSecrets(this.box, id, body.secrets);
    const hints = Object.fromEntries(
      Object.entries(body.secrets).map(([k, v]) => [k, lastFour(v)]),
    );
    const mode = modeOfKeyId(body.kind, body.key_id ?? null) ?? body.mode ?? 'test';
    await operatorTx(this.db, async (trx) => {
      await trx.$executeRaw`
        insert into identity.payment_provider
          (id, kind, label, mode, status, key_id, secret_ciphertext, secret_hints, settings, created_by, updated_by)
        values (${id}::uuid, ${body.kind}, ${body.label}, ${mode}, 'disabled', ${body.key_id ?? null},
                ${Buffer.from(sealed)}, ${JSON.stringify(hints)}::jsonb, ${JSON.stringify(body.settings ?? {})}::jsonb,
                ${operator.email}, ${operator.email})`;
      await this.audit.record(
        {
          action: 'operator.billing.provider_added',
          operatorId: operator.operatorId,
          subject: body.label,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: {
            provider_id: id,
            kind: body.kind,
            mode,
            key_id: body.key_id ?? null,
            secrets_last4: hints,
            currencies: acceptedCurrencies(body.kind, body.settings ?? {}),
          },
        },
        trx,
      );
    });
    return this.get(id);
  }

  /** `PATCH /v1/operator/payment-providers/{id}`: the label and settings; new keys need the authenticator code. */
  async update(
    id: string,
    body: PaymentProviderUpdateBody,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const current = await operatorTx(this.db, (trx) => this.row(trx, id));
    this.validateCurrencies(current.kind, body.settings?.currencies);
    // 0.8.2: a setting left out keeps its value (Rename sends the method, Currencies accepted its list)
    const settings = body.settings ? { ...current.settings, ...body.settings } : current.settings;
    // AUDIT B.102: the mode (test or live: which account and host the keys reach) is part of the keys: changing it asks
    // for the authenticator code, resets the connection test and disables the provider until it is tested again
    const nextMode =
      modeOfKeyId(current.kind, body.key_id ?? current.key_id) ?? body.mode ?? current.mode;
    const modeChange = nextMode !== current.mode;
    const keysChange =
      body.key_id !== undefined ||
      (body.secrets && Object.keys(body.secrets).length > 0) ||
      modeChange;
    if (keysChange) {
      this.validateCredentials(current.kind, body.key_id ?? current.key_id, body.secrets, true);
      await this.assertCode(
        operator,
        body.code,
        'operator.billing.provider_keys_changed',
        client,
        current.label,
      );
    }
    let sealed: Uint8Array | null = null;
    let hints = current.secret_hints;
    if (body.secrets && Object.keys(body.secrets).length > 0) {
      const old = current.secret_ciphertext
        ? await openSecrets(this.box, id, current.secret_ciphertext)
        : {};
      const merged = { ...old, ...body.secrets };
      sealed = await sealSecrets(this.box, id, merged);
      hints = {
        ...hints,
        ...Object.fromEntries(Object.entries(body.secrets).map(([k, v]) => [k, lastFour(v)])),
      };
    }
    const keyId = body.key_id ?? current.key_id;
    const mode = nextMode;
    await operatorTx(this.db, async (trx) => {
      await this.row(trx, id, true);
      await trx.$executeRaw`
        update identity.payment_provider
           set label = ${body.label ?? current.label}, mode = ${mode}, key_id = ${keyId},
               status = case when ${modeChange} then 'disabled' else status end,
               secret_ciphertext = coalesce(${sealed ? Buffer.from(sealed) : null}::bytea, secret_ciphertext),
               secret_hints = ${JSON.stringify(hints)}::jsonb,
               settings = ${JSON.stringify(settings)}::jsonb,
               last_test_ok = case when ${keysChange} then null else last_test_ok end,
               last_tested_at = case when ${keysChange} then null else last_tested_at end,
               last_test_error = case when ${keysChange} then null else last_test_error end,
               updated_at = now(), updated_by = ${operator.email}
         where id = ${id}::uuid`;
      await this.audit.record(
        {
          action: keysChange
            ? 'operator.billing.provider_keys_changed'
            : 'operator.billing.provider_updated',
          operatorId: operator.operatorId,
          subject: body.label ?? current.label,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: {
            provider_id: id,
            kind: current.kind,
            before: {
              label: current.label,
              key_id: current.key_id,
              mode: current.mode,
              status: current.status,
              secrets_last4: current.secret_hints,
              method: methodOf(current.settings),
              currencies: acceptedCurrencies(current.kind, current.settings),
              ...(current.kind === 'stripe'
                ? { stripe_tax: current.settings.stripe_tax === true }
                : {}),
            },
            after: {
              label: body.label ?? current.label,
              key_id: keyId,
              mode,
              status: modeChange ? 'disabled' : current.status,
              secrets_last4: hints,
              method: methodOf(settings),
              currencies: acceptedCurrencies(current.kind, settings),
              ...(current.kind === 'stripe' ? { stripe_tax: settings.stripe_tax === true } : {}),
            },
          },
        },
        trx,
      );
    });
    return this.get(id);
  }

  /** `POST /v1/operator/payment-providers/{id}/test`: a harmless authenticated call to the provider. */
  async test(id: string, operator: OperatorContext, client: ClientInfo) {
    const current = await operatorTx(this.db, (trx) => this.row(trx, id));
    const secrets = current.secret_ciphertext
      ? await openSecrets(this.box, id, current.secret_ciphertext)
      : {};
    const adapter = buildAdapter(
      current.kind,
      current.key_id,
      secrets,
      current.settings,
      this.config,
      current.mode,
    );
    const result = adapter
      ? await adapter.testConnection()
      : { ok: false as const, error: 'This provider cannot be used yet.' };
    // ED-89: a passing test may answer settings to keep (Paddle: the products of our plans it prepared); a new value
    // also moves updated_at, so the api builds the adapter again with it
    const learned = result.ok && result.settings ? result.settings : null;
    const changed =
      learned !== null &&
      Object.entries(learned).some(
        ([k, v]) => JSON.stringify(current.settings[k]) !== JSON.stringify(v),
      );
    await operatorTx(this.db, async (trx) => {
      await trx.$executeRaw`
        update identity.payment_provider
           set last_tested_at = now(), last_test_ok = ${result.ok},
               last_test_error = ${result.ok ? null : result.error.slice(0, 300)},
               settings = case when ${changed} then settings || ${JSON.stringify(learned ?? {})}::jsonb else settings end,
               updated_at = case when ${changed} then now() else updated_at end
         where id = ${id}::uuid`;
      await this.audit.record(
        {
          action: 'operator.billing.provider_tested',
          outcome: result.ok ? 'succeeded' : 'failed',
          operatorId: operator.operatorId,
          subject: current.label,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: {
            provider_id: id,
            kind: current.kind,
            ok: result.ok,
            ...(result.ok ? {} : { error: result.error }),
          },
        },
        trx,
      );
    });
    return this.get(id);
  }

  /** Enable (only after a passing connection test) or disable (no new checkouts; renewals continue). */
  async setStatus(
    id: string,
    status: 'enabled' | 'disabled',
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    await operatorTx(this.db, async (trx) => {
      const current = await this.row(trx, id, true);
      if (status === 'enabled' && current.last_test_ok !== true) {
        throw problem.conflict(
          'Test the connection first: only a provider whose last test passed can be enabled.',
        );
      }
      if (current.status === status) return;
      await trx.$executeRaw`
        update identity.payment_provider set status = ${status}, updated_at = now(), updated_by = ${operator.email}
         where id = ${id}::uuid`;
      await this.audit.record(
        {
          action:
            status === 'enabled'
              ? 'operator.billing.provider_enabled'
              : 'operator.billing.provider_disabled',
          operatorId: operator.operatorId,
          subject: current.label,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { provider_id: id, kind: current.kind },
        },
        trx,
      );
    });
    return this.get(id);
  }

  /** `DELETE /v1/operator/payment-providers/{id}`: only when nothing uses it (else `409 provider-in-use`). */
  async remove(id: string, operator: OperatorContext, client: ClientInfo): Promise<void> {
    await operatorTx(this.db, async (trx) => {
      const current = await this.row(trx, id, true);
      const usage = await this.usage(trx, id);
      if (usage.subscriptions + usage.mandates + usage.pending_payments > 0) {
        throw new ApiProblem({
          code: 'provider-in-use',
          detail: `${current.label} is still used by ${usage.subscriptions} subscription(s), ${usage.mandates} saved payment method(s) and ${usage.pending_payments} pending payment(s). Disable it instead: it then takes no new checkout, and the renewals already on it continue.`,
          extensions: { ...usage },
        });
      }
      await trx.$executeRaw`delete from identity.payment_route where provider_id = ${id}::uuid`;
      await trx.$executeRaw`
        update identity.payment_provider
           set status = 'disabled', secret_ciphertext = null, removed_at = now(), removed_by = ${operator.email},
               updated_at = now(), updated_by = ${operator.email}
         where id = ${id}::uuid`;
      await this.audit.record(
        {
          action: 'operator.billing.provider_removed',
          operatorId: operator.operatorId,
          subject: current.label,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { provider_id: id, kind: current.kind, key_id: current.key_id },
        },
        trx,
      );
    });
  }

  /** `GET /v1/operator/payment-routing`: the availability list's rules in order (ED-88). */
  async routing() {
    return operatorTx(this.db, async (trx) => {
      const rules = await trx.$queryRaw<
        Array<{
          position: number;
          provider_id: string;
          currency: string | null;
          country: string | null;
          label: string;
          status: string;
        }>
      >`
        select r.position, r.provider_id::text as provider_id, r.currency, r.country, p.label, p.status
          from identity.payment_route r join identity.payment_provider p on p.id = r.provider_id
         order by r.position`;
      const [updated] = await trx.$queryRaw<Array<{ at: Date | null; by: string | null }>>`
        select max(updated_at) as at, (array_agg(updated_by order by updated_at desc))[1] as by from identity.payment_route`;
      return {
        rules: rules.map((r) => ({
          position: r.position,
          provider_id: r.provider_id,
          provider_label: r.label,
          provider_status: r.status as 'enabled' | 'disabled',
          currency: r.currency,
          country: r.country,
        })),
        updated_at: updated?.at?.toISOString() ?? null,
        updated_by: updated?.by ?? null,
        // 0.7.2: the currencies with prices (the page warns about a rule for another one); ED-88: the console's
        // price list
        priced_currencies: await this.priceList.pricedCurrencies(),
      };
    });
  }

  /**
   * `POST /v1/operator/organisations/{id}/payments/{paymentId}/refund` (0.7.2): refunds a paid payment of the
   * organisation, in full or in part, through the provider that took it, with a GST credit note (`RefundService`).
   * Asks for the operator's authenticator code again (wrong codes count like failed sign-ins); the reason is required
   * and kept in the audit log. A repeat with the same `idempotency_key` answers the first refund (no new code is
   * checked, nothing is sent again, no second audit entry). The subscription is not changed.
   */
  async refund(
    tenantId: string,
    paymentId: string,
    body: PaymentRefundBody,
    operator: OperatorContext,
    client: ClientInfo,
  ) {
    const info = { ip: client.ip, userAgent: client.userAgent };
    const subject = await operatorTx(this.db, async (trx) => {
      const rows = await trx.$queryRaw<Array<{ name: string }>>`
        select coalesce(o.name, d.slug) as name from identity.tenant_directory d
          left join identity.tenant_overview o on o.tenant_id = d.tenant_id
         where d.tenant_id = ${tenantId}::uuid`;
      if (!rows[0]) throw problem.notFound('Organisation not found.');
      return rows[0].name;
    });
    const earlier = await this.refunds.peek(body.idempotency_key, tenantId, paymentId);
    if (!earlier) {
      await this.assertCode(
        operator,
        body.code,
        'operator.billing.payment_refunded',
        client,
        subject,
        tenantId,
      );
    }
    let out;
    try {
      out = await this.refunds.refund({
        tenantId,
        paymentId,
        amount: body.amount ?? null,
        reason: body.reason,
        idempotencyKey: body.idempotency_key,
        requestedBy: operator.email,
      });
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'payment-provider-error') {
        await this.audit.record({
          action: 'operator.billing.payment_refunded',
          outcome: 'failed',
          operatorId: operator.operatorId,
          subject,
          tenantId,
          client: info,
          detail: {
            payment_id: paymentId,
            amount: body.amount ?? null,
            reason: body.reason,
            error: err.detail ?? null,
          },
        });
      }
      throw err;
    }
    if (!out.replayed) {
      await this.audit.record({
        action: 'operator.billing.payment_refunded',
        operatorId: operator.operatorId,
        subject,
        tenantId,
        client: info,
        detail: {
          payment_id: paymentId,
          refund_id: out.refund.id,
          subscription_id: out.payment.subscription_id,
          provider: out.payment.provider,
          amount: out.refund.amount,
          currency: out.refund.currency,
          full: out.refund.amount === out.payment.amount,
          reason: out.refund.reason,
          status: out.refund.status,
          credit_note: out.refund.credit_note_number,
          refunded_total: out.payment.refunded_amount,
        },
      });
    }
    return { refund: out.refund, payment: out.payment, replayed: out.replayed };
  }

  /**
   * `PUT /v1/operator/payment-routing`: replaces the availability list (ED-88: every enabled provider of a matching
   * rule is offered to the customer, in this order; the first is preselected).
   */
  async setRouting(body: PaymentRoutingBody, operator: OperatorContext, client: ClientInfo) {
    await operatorTx(this.db, async (trx) => {
      const ids = [...new Set(body.rules.map((r) => r.provider_id))];
      if (ids.length > 0) {
        const found = await trx.$queryRaw<Array<{ id: string }>>`
          select id::text as id from identity.payment_provider
           where id = any(${ids}::uuid[]) and removed_at is null`;
        const known = new Set(found.map((f) => f.id));
        const errors = body.rules
          .map((r, i) =>
            known.has(r.provider_id)
              ? null
              : {
                  pointer: `/rules/${i}/provider_id`,
                  code: 'unknown',
                  message: 'No such payment provider.',
                },
          )
          .filter((e): e is { pointer: string; code: string; message: string } => e !== null);
        if (errors.length > 0) throw problem.validation(errors);
      }
      const before = await trx.$queryRaw<
        Array<{ provider_id: string; currency: string | null; country: string | null }>
      >`
        select provider_id::text as provider_id, currency, country from identity.payment_route order by position`;
      await trx.$executeRaw`delete from identity.payment_route`;
      let position = 1;
      for (const r of body.rules) {
        await trx.$executeRaw`
          insert into identity.payment_route (id, position, provider_id, currency, country, updated_by)
          values (${uuidv7()}::uuid, ${position++}, ${r.provider_id}::uuid, ${r.currency ?? null}, ${r.country ?? null},
                  ${operator.email})`;
      }
      await this.audit.record(
        {
          action: 'operator.billing.routing_updated',
          operatorId: operator.operatorId,
          subject: operator.email,
          tenantId: null,
          client: { ip: client.ip, userAgent: client.userAgent },
          detail: { before, after: body.rules },
        },
        trx,
      );
    });
    return this.routing();
  }
}
