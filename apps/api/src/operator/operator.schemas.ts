import { isCountryCode } from '@assettracker/schemas';
import { z } from 'zod';
import { MIN_CANCEL_RETENTION_DAYS } from '../config/env.js';
import { OPERATOR_ACTIONS } from './operator-actions.js';

// ---- ED-85: payment providers and routing rules
const SECRET_VALUE = z.string().min(8).max(500);
const providerKind = z.enum(['razorpay', 'stripe', 'cashfree', 'payu', 'paddle', 'fake']);
const providerSettings = z
  .object({
    method: z.enum(['card', 'upi']).nullable().optional(),
    // ED-89 (Paddle): the tax category of the two products it prepares (must be enabled on the Paddle account)
    tax_category: z
      .enum(['saas', 'standard', 'digital-goods', 'software-programming-services'])
      .nullable()
      .optional(),
    // ED-99 (Stripe): Stripe Tax calculates and collects the customer's local tax for a payment outside INR
    stripe_tax: z.boolean().optional(),
    // 0.8.2: "Currencies accepted" (the kind's own list is checked by the service: 422 at /settings/currencies/{i})
    currencies: z
      .array(z.string().regex(/^[A-Z]{3}$/, 'an ISO 4217 code, for example INR'))
      .min(1)
      .max(30)
      .optional(),
  })
  .strict();
export const paymentProviderCreateSchema = z
  .object({
    kind: providerKind,
    label: z.string().trim().min(1).max(80),
    mode: z.enum(['test', 'live']).optional(),
    key_id: z.string().trim().min(1).max(200).nullable().optional(),
    secrets: z.record(z.string().regex(/^[a-z_]{1,40}$/), SECRET_VALUE),
    settings: providerSettings.optional(),
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
  })
  .strict();
export type PaymentProviderCreateBody = z.infer<typeof paymentProviderCreateSchema>;

export const paymentProviderUpdateSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    mode: z.enum(['test', 'live']).optional(),
    key_id: z.string().trim().min(1).max(200).optional(),
    secrets: z.record(z.string().regex(/^[a-z_]{1,40}$/), SECRET_VALUE).optional(),
    settings: providerSettings.optional(),
    code: z
      .string()
      .regex(/^\d{6}$/, 'a 6-digit code')
      .optional(),
  })
  .strict();
export type PaymentProviderUpdateBody = z.infer<typeof paymentProviderUpdateSchema>;

export const paymentRoutingSchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            provider_id: z.uuid(),
            currency: z
              .string()
              .regex(/^[A-Z]{3}$/)
              .nullable()
              .optional(),
            country: z
              .string()
              .regex(/^[A-Z]{2}$/)
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();
export type PaymentRoutingBody = z.infer<typeof paymentRoutingSchema>;

export const providerIdParam = z.object({ id: z.uuid() }).strict();

// ---- 0.7.2 (ED-85 phase 2): an operator refunds a paid payment from the console
export const paymentRefundParams = z.object({ id: z.uuid(), paymentId: z.uuid() }).strict();
export const paymentRefundSchema = z
  .object({
    /** Minor units (paise); absent: all that is left of the payment. */
    amount: z.number().int().min(1).max(100_000_000_000).optional(),
    reason: z.string().trim().min(3).max(500),
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
    /** Made by the console when the dialog opens: a repeat answers the first refund and never refunds twice. */
    idempotency_key: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  })
  .strict();
export type PaymentRefundBody = z.infer<typeof paymentRefundSchema>;

/** Request shapes of the operator console (contract tag Operator). */
export const operatorLoginSchema = z
  .object({
    email: z.string().trim().max(320).pipe(z.email()),
    password: z.string().min(1).max(1024),
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
  })
  .strict();
export type OperatorLoginBody = z.infer<typeof operatorLoginSchema>;

export const createOrganisationSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    owner_email: z.string().trim().max(320).pipe(z.email()),
    owner_name: z.string().trim().min(1).max(200).optional(),
    slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, '3-40 characters of a-z, 0-9 and -')
      .optional(),
    base_currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    /** ED-84: the creating browser's zone; a name not in the list gives Asia/Kolkata (never refused). */
    time_zone: z.string().max(100).optional(),
    /** ED-87: the language and regional format; not of the lists (or a language not switched on): en, en-IN. */
    language: z.string().max(35).optional(),
    locale: z.string().max(35).optional(),
    /** [ORG-INTL] ED-86: the organisation's country (the console sends the operator's browser's); else IN. */
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .refine(isCountryCode, 'not an ISO 3166-1 alpha-2 country code')
      .optional(),
  })
  .strict();
export type CreateOrganisationBody = z.infer<typeof createOrganisationSchema>;

export const statusChangeSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict()
  .optional()
  .transform((v) => v ?? {});
export type StatusChangeBody = z.infer<typeof statusChangeSchema>;

/** M6-TOPS-02 (ED-94): Cancel organisation. A reason is required (the operator audit and the record of why). */
export const cancelOrganisationSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
    retention_days: z.number().int().min(MIN_CANCEL_RETENTION_DAYS).max(365).optional(),
  })
  .strict();
export type CancelOrganisationBody = z.infer<typeof cancelOrganisationSchema>;

/** M6-TOPS-02 (ED-94): a legal hold on (with its reason) or off. */
export const legalHoldSchema = z
  .object({
    hold: z.boolean(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => !v.hold || v.reason !== undefined, {
    message: 'A legal hold needs a reason.',
    path: ['reason'],
  });
export type LegalHoldBody = z.infer<typeof legalHoldSchema>;

export const organisationIdParam = z.object({ id: z.uuid() });

/** A comma-separated list (`status=active,suspended`; a repeated parameter works too) of known values. */
const csvOf = <const T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) =>
      v === undefined
        ? undefined
        : (Array.isArray(v) ? v.join(',') : String(v))
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    z.array(z.enum(values)).min(1).max(values.length).optional(),
  );

/** [ORG-INTL] A comma-separated list of ISO 3166-1 alpha-2 codes (at most 50), optionally with `none`. */
const countryList = (withNone: boolean) =>
  z.preprocess(
    (v) =>
      v === undefined
        ? undefined
        : (Array.isArray(v) ? v.join(',') : String(v))
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    z
      .array(
        z
          .string()
          .refine(
            (c) => isCountryCode(c) || (withNone && c === 'none'),
            withNone
              ? 'an ISO 3166-1 alpha-2 country code in capitals, or none'
              : 'an ISO 3166-1 alpha-2 country code in capitals',
          ),
      )
      .min(1)
      .max(50)
      .optional(),
  );

export const ORGANISATION_SORTS = [
  'created_at',
  '-created_at',
  'name',
  '-name',
  'active_assets',
  '-active_assets',
  'users',
  '-users',
  // M6-TOPS-03 (ED-96): the usage of the last 24 hours and 7 days (`errors` = 5xx answers, `p95` in ms)
  'requests_24h',
  '-requests_24h',
  'errors_24h',
  '-errors_24h',
  'p95_24h',
  '-p95_24h',
  'requests_7d',
  '-requests_7d',
  'errors_7d',
  '-errors_7d',
  'p95_7d',
  '-p95_7d',
] as const;

/** M6-TOPS-03 (ED-96): the usage filter of the organisation list. */
export const USAGE_FILTERS = [
  'server_errors',
  'client_errors',
  'throttled',
  'active',
  'idle',
] as const;

/** `GET /v1/operator/organisations` (0.6.7, founder 2026-12-11): search, filters, sort, pages. */
export const organisationListQuery = z
  .object({
    q: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    include_total: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    status: csvOf(['active', 'suspended', 'pending_deletion']),
    plan: csvOf(['free', 'starter', 'pro', 'enterprise']),
    lapsed: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    payment: csvOf(['card', 'invoiced', 'none']),
    owner: csvOf(['pending', 'joined']),
    setup_guide: csvOf(['not_offered', 'open', 'completed', 'dismissed']),
    // [ORG-INTL] ED-86: the organisation's country and the paying country (`none`: no billing details yet)
    country: countryList(false),
    paying_country: countryList(true),
    support: z.enum(['granted', 'none']).optional(),
    // M6-TOPS-03 (ED-96): by the usage of the last 24 hours (`idle`: no request in 7 days)
    usage: csvOf(USAGE_FILTERS),
    created_from: z.iso.date().optional(),
    created_to: z.iso.date().optional(),
    sort: z.enum(ORGANISATION_SORTS).default('-created_at'),
  })
  .refine((q) => !q.created_from || !q.created_to || q.created_from <= q.created_to, {
    path: ['created_to'],
    message: 'must not be before created_from',
  });
export type OrganisationListQuery = z.output<typeof organisationListQuery>;

/** `GET /v1/operator/organisations/{id}/usage` (M6-TOPS-03, ED-96). */
export const organisationUsageQuery = z.object({
  range: z.enum(['24h', '7d', '30d', '90d', '13m']).default('7d'),
});
export type OrganisationUsageQuery = z.output<typeof organisationUsageQuery>;

/** `GET /v1/operator/support-requests` (M6-TOPS-06 follow-up, ED-83): filters and pages, newest first. */
export const supportRequestListQuery = z
  .object({
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    organisation_id: z.uuid().optional(),
    category: csvOf(['question', 'problem', 'billing', 'other']),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'must not be before from',
  });
export type SupportRequestListQuery = z.output<typeof supportRequestListQuery>;

/** The filters of the operator audit log (list and CSV export; 0.6.7 adds all but `organisation_id`). */
const auditFilters = {
  organisation_id: z.uuid().optional(),
  operator_id: z.uuid().optional(),
  action: z.enum(OPERATOR_ACTIONS).optional(),
  outcome: z.enum(['succeeded', 'failed']).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  support_session_id: z.uuid().optional(),
};
export const auditExportQuery = z.object(auditFilters);
export type AuditFilters = z.infer<typeof auditExportQuery>;

export const auditListQuery = z.object({
  cursor: z.string().max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  ...auditFilters,
  group: z.enum(['support_session']).optional(),
});
export type AuditListQuery = z.infer<typeof auditListQuery>;

// M6-BILL-05 (ED-77): the Plan action
const isoDay = z.iso.date();
export const planUpdateSchema = z
  .object({
    plan_key: z.enum(['free', 'starter', 'pro', 'enterprise']),
    payment: z.enum(['card', 'invoiced', 'none']),
    asset_limit: z.number().int().min(0).max(10_000_000).nullable().optional(),
    user_limit: z.number().int().min(1).max(1_000_000).nullable().optional(),
    addons: z
      .array(z.enum(['saml']))
      .max(1)
      .optional(),
    contract_start: isoDay.nullable().optional(),
    contract_end: isoDay.nullable().optional(),
    grace_days: z.number().int().min(0).max(365).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    // M6-TOPS-03 (ED-81): the storage and audit-retention quotas agreed for this organisation (null = the plan's)
    storage_limit_bytes: z.number().int().min(0).max(109_951_162_777_600).nullable().optional(),
    audit_retention_months: z.number().int().min(1).max(120).nullable().optional(),
  })
  .strict();
export type PlanUpdateBody = z.infer<typeof planUpdateSchema>;

// ED-81: an operator marks the refund of a paid but unfinished sign-up as done
export const unfinishedResolveSchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .strict()
  .optional()
  .transform((v) => v ?? {});
export type UnfinishedResolveBody = z.infer<typeof unfinishedResolveSchema>;

export const funnelQuery = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
});

/** ED-87: `PATCH /v1/operator/languages/{code}`: switch a language on or off, mark it beta (both optional). */
export const operatorLanguageUpdateSchema = z
  .object({ available: z.boolean().optional(), beta: z.boolean().optional() })
  .strict();
export type OperatorLanguageUpdateBody = z.infer<typeof operatorLanguageUpdateSchema>;
export const languageCodeParam = z.object({ code: z.string().regex(/^[a-z]{2,3}$/) }).strict();
// ---- plan decision 37 (ED-88): the price list per currency and the currency of a paying country
const PRICE = z.number().int().min(1).max(100_000_000_000).nullable();
export const currencyParam = z.object({ currency: z.string().regex(/^[A-Z]{3}$/) }).strict();
export const currencyPricesSchema = z
  .object({
    /** Minor units BEFORE tax; `null`: no price (that plan and period cannot be bought in this currency). */
    prices: z
      .object({
        starter: z.object({ monthly: PRICE, yearly: PRICE }).strict(),
        pro: z.object({ monthly: PRICE, yearly: PRICE }).strict(),
      })
      .strict(),
    code: z.string().regex(/^\d{6}$/, 'a 6-digit code'),
  })
  .strict();
export type CurrencyPricesBody = z.infer<typeof currencyPricesSchema>;
export const countryCurrenciesSchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            country: z.string().regex(/^[A-Z]{2}$/),
            currency: z.string().regex(/^[A-Z]{3}$/),
          })
          .strict(),
      )
      .max(250),
  })
  .strict();
export type CountryCurrenciesBody = z.infer<typeof countryCurrenciesSchema>;
