import type { components } from '@axemtra/api-client';
import {
  TAX_ID_TYPES,
  addressFormat,
  normaliseTaxId,
  postalCodeRequired,
  type TaxIdType,
} from '@assettracker/schemas';
import { http, HttpResponse, type HttpHandler } from 'msw';
import {
  MOCK_BREACHED_PASSWORD,
  MOCK_PENDING_SIGNUP,
  MOCK_SIGNUP_LINK_PASSWORD,
  MOCK_SIGNUP_TOKENS,
  MOCK_SIGNUP_TOO_MANY,
} from './fixtures';
import { problem, requireSession } from './http';
import type { SwitchOrganisationResponse } from '@/lib/auth/types';
import { licenseData } from './license-handlers';
import { MOCK_RAZORPAY_KEY, mockSignature } from './razorpay';
import { markNewOrganisation } from './onboarding-handlers';
import { registry } from './registry-state';
import { findUser, loadState, onMockReset, updateState, type MockUser } from './state';
import { newId } from './state';
import { startSession } from './handlers';

/**
 * Mock of plans and self-service sign-up (ED-77, ED-78 and its amendment of 2026-12-09; openapi
 * `getOrganisationPlan`, `checkoutOrganisationPlan`, `getSignupStatus`, `signUp`,
 * `resendSignupVerification`, `verifySignup`, `createSignupOrganisation`, `joinSignupInvitation`,
 * `checkoutSignup`, and a signed-in person's `getNewOrganisationStep`, `createNewOrganisation`,
 * `joinNewOrganisationInvitation`). The two approval-request operations were removed in 0.6.2
 * (founder 2026-12-10). The mock organisation is on Pro, like the demo organisations of
 * the seed (ED-77: there is no exemption; Free has no site limits, which the demo data uses), unless
 * a test or the developer sets a plan in `localStorage['at-mock-plan']`:
 *
 *   { "plan": { "key": "free", "payment": "none", "assetsInUse": 232 } }   Free, 232 of 250 (the 90 % warning)
 *   { "plan": { "key": "free", "assetsInUse": 250 } }                       Free, at the limit: creates are refused
 *   { "plan": { "key": "pro", "payment": "invoiced", "contractEnd": "2027-12-31" } }
 *   { "plan": { "key": "pro" }, "prices": { "starter": "..." } }                 list prices (none are decided yet)
 *   { "signupClosed": true }                                                sign-up switched off
 *
 * Razorpay (ED-79, plan decision 33) instead of the fake provider's placeholder checkout:
 *
 *   { "plan": { "key": "pro", "provider": "razorpay" } }                    Pro paid by card, an active subscription
 *   { "plan": { "key": "pro", "provider": "razorpay", "subscription": "payment_failed" } }   the last renewal failed
 *   ... "subscription": "cancel_requested" | "cancelled" | "none"            cancelled at period end / ended / none
 *   { "plan": { "key": "free", "provider": "razorpay" } }                   Free: buying opens the mock checkout
 *   { "plan": { ..., "razorpayPrices": { "pro": { "monthly": null, "yearly": null } } } }   a plan without prices
 *   { "plan": { "key": "starter", "provider": "razorpay", "assetsInUse": 540, "softLimit": true } }  over the limit
 *   ... "subscription": "approval_required"                                  the renewal waits for "Approve your renewal"
 *   ... "subscription": "renewing"                                           a renewal charge is in progress
 *   ... "subscription": "cancelled_in_debit"                                 cancelled while it was under way (AUDIT B.102)
 *   { "invoices": "none" | "error" }                                         no invoices / not reachable
 *
 * Paddle, the Merchant of Record outside India (ED-89):
 *
 *   { "plan": { "key": "starter", "provider": "paddle", "currency": "USD", "payingCountry": "US" } }
 *                                     Starter billed by Paddle in USD (its invoices in the list, "Issued by Paddle")
 *   { "plan": { "key": "free", "provider": "paddle", "currency": "USD", "payingCountry": "US" } }
 *                                     Free: buying opens the mock Paddle overlay (src/mocks/razorpay.ts), then confirms
 *   ... "subscription": "payment_failed"                                     Paddle retries: "Update payment method"
 *   localStorage['at-mock-paddle'] = "pending"                               Paddle not confirmed yet (400 confirm)
 *   { "billing": "empty" }                                                   no billing details entered yet
 *
 * Plan quotas (ED-81): stored files and the audit retention of the plan.
 *
 *   { "plan": { "key": "free", "storageInUse": 1000000000 } }               Free, 0.93 of 1 GB (the 90 % warning)
 *   { "plan": { "key": "free", "storageInUse": 1073741824 } }               at the limit: uploads are refused (403)
 *   { "plan": { "key": "free", "storageInUse": 9400000000, "storageOverSince": "2026-11-20" } }   over the plan for a while
 *   { "plan": { "key": "free", "storageInUse": 9400000000, "storageOverSince": "2025-12-20", "storageCleanupOn": "2026-12-20" } }
 *                                                                         12 months over: the oldest files removed from that day (ED-94)
 *   { "plan": { "key": "free", "auditPending": true } }                   a shorter audit log announced (30 days)
 *   { "plan": { "key": "starter", "provider": "razorpay", "razorpayPrices": { "starter": { "monthly": 349900,
 *     "yearly": 3499000 } } } }                                             Starter paid by card at ₹3,499 a month
 *
 * With Razorpay, paid creations (sign-up's second Free organisation, Create an organisation) answer `202
 * payment_required` first; the stand-in checkout (src/mocks/razorpay.ts) "pays" and the same call then creates.
 * The prices are OUR catalogue (plan decision 34, ED-85: Starter INR 3,499 a month, Pro INR 10,999, before GST);
 * GST (18 %) is added for the mock organisation, which is in India (West Bengal). Our GST invoices (two invoices
 * and a credit note) and the billing details are MOCK DATA.
 *
 * `assetsInUse` stands for the active assets in use (the seeded registry has about 200), so the screens show a
 * Free plan near or at its own limit (250) whatever the registry holds; the limit is always the plan's. Sign-up
 * links open the step: `signup-valid` (creating signs in as the new organisation's owner),
 * `signup-invited` (an invitation into Oak Valley School first; Join signs in there), `signup-second`
 * (creating answers `403 second-free-organisation`), `signup-expired` `410`, anything else `404`. The
 * email `toomany@example.org` answers `429`. Signed in, the step lists the same invitation; the first
 * Free organisation created there succeeds and switches to it, a second answers `403
 * second-free-organisation`. Mock-only.
 */
type OrganisationPlan = components['schemas']['OrganisationPlan'];
type PlanOffer = components['schemas']['PlanOffer'];
type PlanKey = OrganisationPlan['plan']['key'];
type Payment = OrganisationPlan['payment'];

export interface MockPlan {
  key: PlanKey;
  payment?: Payment;
  /** Absolute asset limit override. */
  assetLimit?: number | null;
  /** The active assets in use the mock reports (instead of counting the registry). */
  assetsInUse?: number;
  contractStart?: string;
  contractEnd?: string;
  graceEndsOn?: string;
  /** Placeholder checkout off (the production default without a provider). */
  noCheckout?: boolean;
  /** The payment provider (default the fake one, as in development); `noCheckout` means none. */
  provider?: 'fake' | 'razorpay' | 'payu' | 'paddle' | 'cashfree' | 'stripe';
  /** Razorpay: how often the card plan is paid (default monthly). */
  interval?: Interval;
  /** Razorpay: the state of the card subscription (default `paid` on a card plan). */
  subscription?:
    | 'paid'
    | 'payment_failed'
    | 'cancel_requested'
    | 'cancelled'
    | 'approval_required'
    | 'renewing'
    | 'cancelled_in_debit'
    | 'none';
  /** Razorpay: mock prices in paise per plan and interval, overriding `MOCK_PRICES` (null: not set). */
  razorpayPrices?: Partial<Record<'starter' | 'pro', Partial<Record<Interval, number | null>>>>;
  /** Razorpay: over the asset limit while the soft limit runs (needs `assetsInUse` over the limit). */
  softLimit?: boolean;
  /** ED-81: bytes of stored files in use (default 48 MB). */
  storageInUse?: number;
  /** ED-81 (2026-12-10): the day the organisation went over its storage (needs `storageInUse` over the limit). */
  storageOverSince?: string;
  /** ED-94 (M6-TOPS-05): the day the storage clean-up removes the oldest files (needs `storageOverSince`). */
  storageCleanupOn?: string;
  /** ED-81: an operator's storage override in bytes (null: no limit). */
  storageLimit?: number | null;
  /** ED-81: a smaller plan's shorter audit retention announced (applied 30 days from today). */
  auditPending?: boolean;
  /** 0.7.1: the methods the provider takes for the first payment (default both; `["upi"]`: restricted). */
  paymentMethods?: Array<'card' | 'upi'>;
  /** 0.7.2: the provider needs the payer's mobile number for every payment (Cashfree, PayU): `phone_required`. */
  phoneRequired?: boolean;
  /** 0.7.1: the saved payment method of the subscription (default a card). */
  mandateMethod?: 'card' | 'upi';
  /**
   * 0.8.0 (ED-88): the providers offered at checkout, in order (default: the one provider of `provider`). Their
   * `methods` and `phone_required` decide the card / UPI choice and the mobile number once one is chosen.
   */
  providers?: MockProviderOption[];
  /** 0.8.0 (ED-88): the currency of the prices and of a new checkout (default INR). */
  currency?: string;
  /**
   * 0.8.2: why this currency (default: the billing details' country, or `default_country` without them), the paying
   * country (default the billing details', else IN) and its own currency (`fallback`: USD while unpriced).
   */
  currencyReason?: 'billing_country' | 'default_country' | 'fallback';
  payingCountry?: string;
  wantedCurrency?: string;
  /** 0.8.2: online payment works, but no provider takes `currency`: no checkout, "no way to pay in USD online yet". */
  noPaymentOption?: boolean;
  /**
   * 0.8.3 (ED-88 amendment): the next checkout is paid with a card issued in India (or from India) in another currency
   * than INR: refused with `409 payment-location-mismatch` and refunded; the plan then answers `location_refusal`.
   */
  refuseLocation?: 'card_issued_in_india' | 'located_in_india';
  /** 0.8.3: the refusal the plan answers (set by a refused checkout, or by a test). */
  locationRefused?: { reason: 'card_issued_in_india' | 'located_in_india'; at: string };
  /** 0.8.3: the subscription's saved card was issued in India and it is not in INR (`location_action`). */
  locationAction?: boolean;
}

/** A payment provider offered at checkout (`PaymentProviderOption`). */
export type MockProviderOption = components['schemas']['PaymentProviderOption'];

/** MOCK: the console's providers the scenarios offer (operator-payment-providers.ts has the same ids). */
export const MOCK_CHOICE_PROVIDERS: MockProviderOption[] = [
  {
    id: '0190a6b2-0000-7000-8000-00000000fa01',
    kind: 'razorpay',
    label: 'Razorpay',
    methods: ['card', 'upi'],
    phone_required: false,
  },
  {
    id: '0190a6b2-0000-7000-8000-00000000fa12',
    kind: 'cashfree',
    label: 'Cashfree Payments',
    methods: ['card', 'upi'],
    phone_required: true,
  },
  {
    id: '0190a6b2-0000-7000-8000-00000000fa13',
    kind: 'payu',
    label: 'PayU',
    methods: ['upi'],
    phone_required: true,
  },
];

type Interval = 'monthly' | 'yearly';

/** OUR catalogue (plan decision 34, ED-85) in paise, before GST. */
const MOCK_PRICES: Record<'starter' | 'pro', Record<Interval, number>> = {
  starter: { monthly: 349900, yearly: 3499000 },
  pro: { monthly: 1099900, yearly: 10999000 },
};

/** GST for the mock organisation (in India, the supplier's state): CGST 9 % + SGST 9 %. */
const GST_RATE = 0.18;
const withGstInr = (amount: number) => amount + 2 * Math.round(amount * (GST_RATE / 2));
const withGst = withGstInr;

interface MockPlanState {
  plan?: MockPlan;
  signupClosed?: boolean;
  /** List prices a test sets (none are decided, F-23): `{ "prices": { "starter": "£4 a month" } }`. */
  prices?: Partial<Record<PlanKey, string>>;
  /** Sign-up links already used to create an organisation. */
  usedSignupTokens?: string[];
  /** The organisation a `signup-second` link was refused for. */
  secondName?: string;
  /** Signed in: a Free organisation was created from the app; the next one is refused. */
  inAppFreeUsed?: boolean;
  /** Signed in: the invitation was joined. */
  inAppJoined?: boolean;
  /**
   * 0.8.6 (AUDIT B.129): the signed-in person's acceptance of the Terms is of an older version (or none): creating or
   * joining asks for `accept_terms` (`422` at `/accept_terms` without it).
   */
  termsRequired?: boolean;
  /**
   * 0.8.7 (AUDIT B.131): the sign-up link's request holds no acceptance of the Terms in force (a sign-up from before
   * 0.8.5): its step asks, and creating or joining needs `accept_terms` (`422` at `/accept_terms` without it).
   */
  signupTermsRequired?: boolean;
  /** The password of the `signup-password` link was confirmed or set. */
  linkPasswordConfirmed?: boolean;
  /** The invoices answer no rows, or an error. */
  invoices?: 'none' | 'error';
  /** ED-85: the payments waiting for the provider's answer (by checkout id); a renewal keeps the plan. */
  pending?: Record<
    string,
    {
      plan: 'starter' | 'pro';
      interval: Interval;
      orderId: string;
      renewal?: boolean;
      /** PayU (hosted checkout): what the mock "PayU page" answered. */
      hosted?: 'paid' | 'pending' | 'failed';
      /** ED-89: a Paddle transaction (confirmed with the checkout id alone; the API fetches it from Paddle). */
      paddle?: boolean;
      method?: 'card' | 'upi';
    }
  >;
  /** 0.7.1: the method the last checkout was started with (the Playwright tests read it). */
  lastMethod?: 'card' | 'upi' | null;
  /** 0.8.0: the provider the last checkout or approval was started with (`provider_id`; null: the first). */
  lastProvider?: string | null;
  /** ED-85: the billing details entered (absent: the seed's; `"empty"`: none yet). */
  billing?: components['schemas']['BillingDetails'] | 'empty';
  /** Razorpay: how many mock subscriptions were created (their ids count up). */
  subscriptions?: number;
}

const KEY = 'at-mock-plan';
const SECOND_ORGANISATION = 'Hillside Primary';
const SIGNUP_EMAIL = 'ana.silva@example.org';
/** The open invitation of the mock: Oak Valley School invited the email. */
const OAK_INVITATION = {
  id: '0190a6b2-0000-7000-8000-00000000a0a1',
  organisation_name: 'Oak Valley School',
  role_name: 'Viewer',
  expires_at: '2026-12-16T09:00:00.000Z',
} as const;

/**
 * `POST /v1/auth/login` with the email and password of a sign-up not finished yet (ED-78, 2026-12-09):
 * "confirm your email", or the "Create your organisation" step and its token. Null for anything else
 * (the login handler then answers as usual: a wrong password stays the same 401).
 */
export function pendingSignupLogin(email: string, password: string): Response | null {
  if (load().signupClosed || password !== MOCK_PENDING_SIGNUP.password) return null;
  if (email === MOCK_PENDING_SIGNUP.unconfirmed) {
    return HttpResponse.json({
      status: 'signup_verification_required',
      signup: { email, email_verified: false },
    });
  }
  if (email !== MOCK_PENDING_SIGNUP.confirmed) return null;
  return HttpResponse.json(resumedSignup(email, 'Ana Silva'));
}

/**
 * The "Create your organisation" step of a verified sign-up, authorised by the resume token: a sign-in that resumed a
 * sign-up (ED-78) and a sign-up with Google or Microsoft (ED-98, `POST /v1/signup/federated`) answer it.
 */
export function resumedSignup(email: string, displayName: string) {
  return {
    status: 'signup_organisation_required' as const,
    signup: {
      email,
      email_verified: true,
      token: MOCK_SIGNUP_TOKENS.resume,
      token_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
      step: {
        email,
        display_name: displayName,
        organisation_name: null,
        approval_requested: false,
        checkout_available: !currentPlan().noCheckout,
        payment_methods: methodsOf(currentPlan()),
        phone_required: phoneRequiredOf(currentPlan()),
        payment_providers: providersOf(currentPlan()),
        finish_by: new Date(Date.now() + 6 * 86_400_000).toISOString(),
        password_confirmed: true,
        terms_acceptance_required: false,
        invitations: [],
      },
    },
  };
}

/** 0.8.6 (AUDIT B.129): `422` at `/accept_terms` when the person must agree again and did not. */
function termsProblem(body: Body | null) {
  if (load().termsRequired !== true || body?.accept_terms === true) return null;
  return problem(422, 'validation', 'Validation failed', {
    errors: [
      {
        pointer: '/accept_terms',
        message: 'Agree to the Terms of Service and the Privacy policy.',
        code: 'invalid_value',
      },
    ],
  });
}

/** 0.8.7 (AUDIT B.131): the same `422` for a sign-up link's step whose request holds no acceptance. */
function signupTermsProblem(body: Body | null) {
  if (load().signupTermsRequired !== true || body?.accept_terms === true) return null;
  return problem(422, 'validation', 'Validation failed', {
    errors: [
      {
        pointer: '/accept_terms',
        message: 'Agree to the Terms of Service and the Privacy policy.',
        code: 'invalid_value',
      },
    ],
  });
}

/** The step of the `signup-password` link once its password is confirmed. */
function linkStep() {
  return {
    email: SIGNUP_EMAIL,
    display_name: 'Ana Silva',
    organisation_name: null,
    approval_requested: false,
    checkout_available: !currentPlan().noCheckout,
    payment_methods: methodsOf(currentPlan()),
    phone_required: phoneRequiredOf(currentPlan()),
    payment_providers: providersOf(currentPlan()),
    finish_by: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    password_confirmed: true,
    terms_acceptance_required: false,
    invitations: [],
  };
}

function load(): MockPlanState {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    return raw ? (JSON.parse(raw) as MockPlanState) : {};
  } catch {
    return {};
  }
}

function save(state: MockPlanState): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable
  }
}

onMockReset(() => {
  try {
    globalThis.localStorage?.removeItem(KEY);
    globalThis.localStorage?.removeItem(MOCK_RAZORPAY_KEY);
  } catch {
    // ignore
  }
});

const GB = 1024 ** 3;

/** ED-81: the plan's quotas, as src/control-plane/plans.ts of the API. */
const QUOTAS: Record<PlanKey, PlanOffer['quotas']> = {
  free: {
    storage_bytes: GB,
    audit_retention_months: 1,
    concurrent_imports: 1,
    concurrent_exports: 3,
    import_rows: 5000,
  },
  starter: {
    storage_bytes: 10 * GB,
    audit_retention_months: 12,
    concurrent_imports: 2,
    concurrent_exports: 5,
    import_rows: 25000,
  },
  pro: {
    storage_bytes: 50 * GB,
    audit_retention_months: 36,
    concurrent_imports: 3,
    concurrent_exports: 8,
    import_rows: 100000,
  },
  enterprise: {
    storage_bytes: 250 * GB,
    audit_retention_months: 36,
    concurrent_imports: 4,
    concurrent_exports: 12,
    import_rows: 100000,
  },
};

/** ED-81: the stored files of the mock organisation and the plan's storage quota. */
/**
 * PayU in the mock (ED-85 phase 2): what the mock "PayU page" answered for a checkout, as the API's checkout return
 * would have recorded it (`paid`: the page's confirmation with the checkout id alone then succeeds).
 */
export function mockHostedResult(checkoutId: string, result: 'paid' | 'pending' | 'failed'): void {
  const state = load();
  const payment = state.pending?.[checkoutId];
  if (!payment) return;
  save({ ...state, pending: { ...state.pending, [checkoutId]: { ...payment, hosted: result } } });
}

export function storageOf(): { used: number; limit: number | null; plan: PlanKey } {
  const plan = currentPlan();
  return {
    used: plan.storageInUse ?? 48 * 1024 * 1024,
    limit: plan.storageLimit !== undefined ? plan.storageLimit : QUOTAS[plan.key].storage_bytes,
    plan: plan.key,
  };
}

/** ED-81: `403 storage-limit-reached` when an upload of `bytes` does not fit the plan, else null. */
export function storageRefusal(bytes: number): Response | null {
  const { used, limit, plan } = storageOf();
  if (limit === null || used + bytes <= limit) return null;
  const size = (n: number) =>
    n >= GB ? `${Math.round((n / GB) * 10) / 10} GB` : `${Math.round(n / 1024 / 1024)} MB`;
  return problem(403, 'storage-limit-reached', 'Storage limit reached', {
    detail: `Your plan includes ${size(limit)} of files. Delete files or upgrade.`,
    extensions: {
      limit_type: 'storage',
      limit,
      current: used,
      plan,
      upgrade_url: '/settings/plan',
    },
  });
}

/** ED-81: the audit retention the plan allows (the audit log settings read it). */
export function auditRetentionOf(): {
  plan: { key: PlanKey; name: string };
  maxMonths: number;
  inForce: number;
  pending: { months: number; purge_from: string } | null;
} {
  const plan = currentPlan();
  const max = QUOTAS[plan.key].audit_retention_months;
  const pending = plan.auditPending ? { months: max, purge_from: dayFrom(30) } : null;
  return {
    plan: { key: plan.key, name: DEFINITIONS[plan.key].name },
    maxMonths: max,
    inForce: pending ? 36 : max,
    pending,
  };
}

const DEFINITIONS: Record<
  PlanKey,
  {
    name: string;
    assets: number | null;
    licenses: number | null;
    api: number | null;
    /** Add-ons an operator may switch on (Pro: SAML). */
    addons: Array<'saml'>;
    /** Limits, price and terms are agreed with us (Enterprise). */
    byAgreement: boolean;
  }
> = {
  free: { name: 'Free', assets: 250, licenses: 25, api: 60, addons: [], byAgreement: false },
  starter: {
    name: 'Starter',
    assets: 500,
    licenses: null,
    api: 120,
    addons: [],
    byAgreement: false,
  },
  pro: {
    name: 'Pro',
    assets: 2500,
    licenses: null,
    api: 600,
    addons: ['saml'],
    byAgreement: false,
  },
  enterprise: {
    name: 'Enterprise',
    assets: 10000,
    licenses: null,
    api: null,
    addons: ['saml'],
    byAgreement: true,
  },
};

const CORE = [
  'Register, custom fields, locations, check-out, labels and the phone app',
  'Stocktakes, loans and repairs',
  'CSV import and the Snipe-IT importer',
  'Reports and the audit log',
  'REST API and webhooks',
  'Unlimited users',
];

function includes(key: PlanKey): string[] {
  const d = DEFINITIONS[key];
  return [
    d.assets === null
      ? 'Everything, without limits, until the Cloud launch'
      : `Up to ${d.assets.toLocaleString('en-GB')} active assets`,
    ...CORE,
    ...(key === 'free' ? ['Up to 25 software licences'] : []),
    ...(key === 'starter' || key === 'pro' || key === 'enterprise'
      ? ['Limit a person to a site (location scoping)']
      : []),
  ];
}

function featuresOf(key: PlanKey): OrganisationPlan['features'] {
  return {
    location_scoping: key !== 'free',
    saml: key === 'enterprise',
    chat_alerts: key !== 'free',
  };
}

/** Active assets of the mock registry: not archived, not disposed, not in a retired status. */
export function activeAssets(): number {
  const data = registry();
  const retired = new Set(
    data.statusLabels.filter((s) => s.state_type === 'archived').map((s) => s.id),
  );
  return data.assets.filter(
    (a) =>
      !a.archived_at &&
      !(a as { disposed_on?: string | null }).disposed_on &&
      !retired.has(a.status_id),
  ).length;
}

function currentPlan(): MockPlan {
  return load().plan ?? { key: 'pro', payment: 'none' };
}

function assetLimit(plan: MockPlan): number | null {
  if (plan.assetLimit !== undefined) return plan.assetLimit;
  return DEFINITIONS[plan.key].assets;
}

/** The active assets in use: `assetsInUse` when set, else the registry's count. */
function inUse(plan: MockPlan): number {
  return plan.assetsInUse ?? activeAssets();
}

export function planView(): OrganisationPlan {
  const plan = currentPlan();
  const def = DEFINITIONS[plan.key];
  const active = inUse(plan);
  const users = registry().users.filter(
    (u) => !(u as { archived_at?: string | null }).archived_at,
  ).length;
  const licenses = licenseData().licenses.filter((l) => !l.archived_at).length;
  const limit = assetLimit(plan);
  const payment = plan.payment ?? (plan.key === 'free' ? 'none' : 'card');
  const warnings: OrganisationPlan['warnings'] = [];
  if (limit !== null) {
    if (active >= limit) warnings.push('assets_at_limit');
    else if (active >= limit * 0.9) warnings.push('assets_near_limit');
  }
  if (def.licenses !== null) {
    if (licenses >= def.licenses) warnings.push('licenses_at_limit');
    else if (licenses >= def.licenses * 0.9) warnings.push('licenses_near_limit');
  }
  const storage = storageOf();
  if (storage.limit !== null) {
    if (storage.used > storage.limit && plan.storageOverSince) warnings.push('storage_over_limit');
    else if (storage.used >= storage.limit) warnings.push('storage_at_limit');
    else if (storage.used >= Math.ceil(storage.limit * 0.9)) warnings.push('storage_near_limit');
  }
  const retention = auditRetentionOf();
  if (retention.pending) warnings.push('audit_retention_reducing');
  const checkout = !plan.noCheckout && !plan.noPaymentOption && payment !== 'invoiced';
  // 0.8.2: no provider takes the currency: none, as the API answers (the prices are still shown)
  const provider = plan.noPaymentOption ? 'none' : providerOf(plan);
  // 0.8.2: why this currency, and the tax sentence under the prices
  const currency = plan.currency ?? 'INR';
  const billing = billingOf();
  const pricing = {
    currency_reason: plan.currencyReason ?? (billing ? 'billing_country' : 'default_country'),
    paying_country: plan.payingCountry ?? billing?.country ?? 'IN',
    wanted_currency: plan.wantedCurrency ?? (plan.currencyReason === 'fallback' ? 'USD' : currency),
    tax_note: currency === 'INR' ? 'gst' : 'before_tax',
    no_payment_option: plan.noPaymentOption === true && payment !== 'invoiced',
  } as const;
  const razorpay =
    provider === 'razorpay' ||
    provider === 'payu' ||
    provider === 'paddle' ||
    provider === 'stripe' ||
    provider === 'cashfree' ||
    plan.noPaymentOption === true;
  const subscription = razorpay && payment === 'card' ? cardSubscription(plan) : null;
  let contract: OrganisationPlan['contract'] =
    plan.contractStart || plan.contractEnd
      ? {
          start: plan.contractStart ?? null,
          end: plan.contractEnd ?? null,
          grace_ends_on: plan.graceEndsOn ?? null,
        }
      : null;
  if (
    subscription &&
    (subscription.payment_state === 'payment_failed' || subscription.payment_state === 'cancelled')
  ) {
    // a failed renewal or an ended subscription: the plan keeps working through the grace (7 days)
    contract = {
      start: null,
      end: dayFrom(0),
      grace_ends_on: subscription.grace_ends_on ?? dayFrom(GRACE_DAYS),
    };
    warnings.push('in_grace');
  }
  let softLimit: OrganisationPlan['soft_limit'] = null;
  if (razorpay && plan.softLimit && limit !== null && active > limit && subscription) {
    softLimit = {
      assets_ceiling: Math.floor(limit * 1.2),
      over_since: new Date(Date.now() - 5 * DAY).toISOString(),
      ends_at: new Date(Date.now() + 25 * DAY).toISOString(),
    };
    const at = warnings.indexOf('assets_at_limit');
    if (at >= 0) warnings.splice(at, 1, 'assets_over_limit');
  }
  return {
    plan: { key: plan.key, name: def.name },
    payment,
    managed_by_account_manager: payment === 'invoiced',
    checkout_available: checkout,
    checkout_placeholder: checkout && !razorpay,
    payment_provider: provider,
    payment_methods: checkout ? methodsOf(plan) : [],
    phone_required: checkout && phoneRequiredOf(plan),
    payment_providers: checkout ? providersOf(plan) : [],
    currency,
    ...pricing,
    subscription,
    soft_limit: softLimit,
    location_refusal: plan.locationRefused
      ? { ...plan.locationRefused, currency: plan.currency ?? 'INR' }
      : null,
    storage_over_since:
      storage.limit !== null && storage.used > storage.limit && plan.storageOverSince
        ? `${plan.storageOverSince}T06:00:00.000Z`
        : null,
    storage_cleanup_on:
      storage.limit !== null && storage.used > storage.limit && plan.storageOverSince
        ? (plan.storageCleanupOn ?? null)
        : null,
    limits: { assets: limit, users: null, licenses: def.licenses, storage_bytes: storage.limit },
    usage: { active_assets: active, users, licenses, storage_bytes: storage.used },
    quotas: { ...QUOTAS[plan.key], storage_bytes: storage.limit },
    audit_retention: {
      max_months: retention.maxMonths,
      in_force_months: retention.inForce,
      pending: retention.pending,
    },
    warnings,
    modules: {
      registry: true,
      custody: true,
      stocktake: true,
      maintenance: true,
      imports: true,
      reports: true,
      api_access: true,
      integrations: true,
      audit_log: true,
    },
    features: featuresOf(plan.key),
    addons: [],
    api_requests_per_minute: def.api,
    contract,
    includes: includes(plan.key),
    offers: (['free', 'starter', 'pro', 'enterprise'] as const).map((key) => ({
      key,
      name: DEFINITIONS[key].name,
      // prices are not decided (F-23): none is shown, unless a test sets one (`prices`)
      price: load().prices?.[key] ?? null,
      limits: {
        assets: DEFINITIONS[key].assets,
        users: null,
        licenses: DEFINITIONS[key].licenses,
        storage_bytes: QUOTAS[key].storage_bytes,
      },
      quotas: { ...QUOTAS[key] },
      includes: includes(key),
      features: featuresOf(key),
      addons_allowed: [...DEFINITIONS[key].addons],
      api_requests_per_minute: DEFINITIONS[key].api,
      by_agreement: DEFINITIONS[key].byAgreement,
      checkout: key === 'starter' || key === 'pro',
      prices: razorpay && (key === 'starter' || key === 'pro') ? pricesOf(plan, key) : null,
    })),
  };
}

const DAY = 86_400_000;
const GRACE_DAYS = 7;

/** A day from today (`YYYY-MM-DD`). */
function dayFrom(days: number): string {
  return new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
}

/** A real provider (Razorpay, or PayU's hosted checkout): prices, a provider checkout, a subscription. */
const isOnline = (provider: OrganisationPlan['payment_provider']) =>
  provider === 'razorpay' ||
  provider === 'payu' ||
  provider === 'paddle' ||
  provider === 'stripe' ||
  provider === 'cashfree';
/** 0.7.1: the methods the customer may choose before the payment page (none without a checkout). */
function methodsOf(plan: MockPlan): Array<'card' | 'upi'> {
  if (plan.noCheckout) return [];
  // ED-89: Paddle's own checkout offers its methods (no choice in our page)
  if ((plan.provider === 'paddle' || plan.provider === 'stripe') && !plan.providers) return [];
  const methods = plan.providers?.[0]
    ? [...plan.providers[0].methods]
    : (plan.paymentMethods ?? ['card', 'upi']);
  return forCurrency(methods, plan);
}

/** 0.8.2: UPI AutoPay only for a payment in INR (as the API answers `payment_methods`). */
function forCurrency(methods: Array<'card' | 'upi'>, plan: MockPlan): Array<'card' | 'upi'> {
  return (plan.currency ?? 'INR') === 'INR' ? methods : methods.filter((m) => m !== 'upi');
}

/** 0.7.2: `phone_required` of the plan and the sign-up step. */
function phoneRequiredOf(plan: MockPlan): boolean {
  if (plan.noCheckout) return false;
  if (plan.providers?.[0]) return plan.providers[0].phone_required;
  return plan.phoneRequired === true;
}

/** 0.8.0 (ED-88): the providers offered (the scenario's list, else the one provider of the mock). */
function providersOf(plan: MockPlan): MockProviderOption[] {
  if (plan.noCheckout) return [];
  if (plan.providers)
    return plan.providers
      .map((p) => ({ ...p, methods: forCurrency([...p.methods], plan) }))
      .filter((p) => p.methods.length > 0);
  const kind = providerOf(plan);
  if (kind === 'none') return [];
  return [
    {
      id: kind === 'fake' ? null : MOCK_PROVIDER_ID,
      kind,
      label:
        kind === 'fake'
          ? 'Test payment provider'
          : kind === 'payu'
            ? 'PayU'
            : kind === 'paddle'
              ? 'Paddle'
              : kind === 'stripe'
                ? 'Stripe'
                : kind === 'cashfree'
                  ? 'Cashfree Payments'
                  : 'Razorpay',
      methods: methodsOf(plan),
      phone_required: phoneRequiredOf(plan),
    },
  ];
}

/**
 * 0.8.0: the provider a request chose (`provider_id`), checked as the API does: one of those offered, else `422` at
 * `/provider_id`; absent: the first.
 */
function chosenProviderOf(
  body: Body | null,
): { provider: MockProviderOption | undefined } | { problem: Response } {
  const offered = providersOf(currentPlan());
  const id = body?.provider_id;
  if (id === undefined || id === null) return { provider: offered[0] };
  const found = offered.find((p) => p.id === id);
  if (found) return { provider: found };
  return {
    problem: problem(422, 'validation', 'Validation failed', {
      detail: 'This payment provider is not offered for this payment.',
      errors: [
        {
          pointer: '/provider_id',
          code: 'provider-unavailable',
          message:
            'This payment provider is not offered for this payment: choose one of payment_providers, or leave provider_id out.',
        },
      ],
    }),
  };
}

/**
 * 0.7.1: the method a checkout was started with, checked as the API does: one the provider takes (`422` at
 * `/method`), and a card only with a mobile number (the request's `phone`, else the billing details'; `422` at
 * `/phone`). Remembered for the Playwright tests.
 */
function methodProblem(body: Body | null, billingPhone: string | null): Response | null {
  const chosen = chosenProviderOf(body);
  if ('problem' in chosen) return chosen.problem;
  save({
    ...load(),
    lastProvider: typeof body?.provider_id === 'string' ? body.provider_id : null,
  });
  const methods = chosen.provider ? chosen.provider.methods : methodsOf(currentPlan());
  const phoneNeeded = chosen.provider
    ? chosen.provider.phone_required
    : phoneRequiredOf(currentPlan());
  const given = typeof body?.phone === 'string' && body.phone;
  if (phoneNeeded && !given && !billingPhone) {
    // 0.7.2: Cashfree and PayU need the number whatever the method
    return problem(422, 'validation', 'Validation failed', {
      detail: 'A mobile number is needed for this payment.',
      errors: [
        {
          pointer: '/phone',
          code: 'phone-required',
          message:
            "This payment provider needs the payer's mobile number for every payment (its notifications and the saved payment method): add one with the country code (phone, or Billing details).",
        },
      ],
    });
  }
  const method = body?.method;
  if (method === undefined || method === null) {
    save({ ...load(), lastMethod: null });
    return null;
  }
  if (method !== 'card' && method !== 'upi') {
    return problem(422, 'validation', 'Validation failed', {
      errors: [{ pointer: '/method', message: 'Choose card or upi.', code: 'enum' }],
    });
  }
  const currency = currentPlan().currency ?? 'INR';
  if (method === 'upi' && currency !== 'INR') {
    // 0.8.2: UPI AutoPay takes INR only
    return problem(422, 'validation', 'Validation failed', {
      detail: 'This payment method is not offered for this payment.',
      errors: [
        {
          pointer: '/method',
          code: 'method-unavailable',
          message: `UPI AutoPay takes payments in INR only and this payment is in ${currency}: choose card, or leave method out.`,
        },
      ],
    });
  }
  if (!methods.includes(method)) {
    return problem(422, 'validation', 'Validation failed', {
      detail: 'This payment method is not offered for this payment.',
      errors: [
        {
          pointer: '/method',
          code: 'method-unavailable',
          message: 'This payment provider takes the first payment by UPI AutoPay only.',
        },
      ],
    });
  }
  if (method === 'card' && !(typeof body?.phone === 'string' && body.phone) && !billingPhone) {
    return problem(422, 'validation', 'Validation failed', {
      detail: 'A mobile number is needed to pay by card.',
      errors: [
        {
          pointer: '/phone',
          code: 'phone-required',
          message:
            "Paying by card sets up a card e-mandate, which needs the payer's mobile number: add one (Billing details, or phone) or choose UPI AutoPay.",
        },
      ],
    });
  }
  save({ ...load(), lastMethod: method });
  return null;
}

function providerOf(plan: MockPlan): OrganisationPlan['payment_provider'] {
  if (plan.noCheckout) return 'none';
  return plan.provider ?? 'fake';
}

/** MOCK DATA: the Razorpay prices of a card plan (see `MOCK_PRICES`). */
function pricesOf(plan: MockPlan, key: 'starter' | 'pro'): NonNullable<PlanOffer['prices']> {
  const price = (interval: Interval) => {
    const set = plan.razorpayPrices?.[key];
    const amount = set && interval in set ? set[interval] : MOCK_PRICES[key][interval];
    return amount === null || amount === undefined
      ? null
      : { amount, currency: plan.currency ?? 'INR' };
  };
  return { monthly: price('monthly'), yearly: price('yearly') };
}

/** The mock subscription id of the organisation's current card plan (ours: `sub_` + 32 hex digits). */
const CURRENT_SUBSCRIPTION = 'sub_0193c1a01a2b7c3d8e4f5a6b7c8d9e01';
/** MOCK: the provider account of the console that takes the payments (operator-payment-providers.ts). */
const MOCK_PROVIDER_ID = '0190a6b2-0000-7000-8000-00000000fa01';
/** MOCK: the console's Paddle account (operator-payment-providers.ts has the same id). */
export const MOCK_PADDLE_PROVIDER_ID = '0190a6b2-0000-7000-8000-00000000fa14';
/** MOCK: Paddle's page to update the payment method after a failed renewal (an example link). */
const MOCK_PADDLE_UPDATE_URL =
  'https://sandbox-buy.paddle.com/subscription/update?token=EXAMPLEonly';
/** MOCK: Stripe's hosted invoice page to pay a failed renewal (an example link). */
const MOCK_STRIPE_UPDATE_URL = 'https://invoice.stripe.com/i/EXAMPLEonly';

/**
 * ED-89: the card subscription as the API answers it; one billed by Paddle (the Merchant of Record) is renewed and
 * retried by Paddle: nothing to approve, the update link after a failed renewal, no next charge of ours.
 */
function cardSubscription(plan: MockPlan): OrganisationPlan['subscription'] {
  const sub = ourCardSubscription(plan);
  if (sub && plan.provider === 'stripe') {
    // ED-99: Stripe renews and retries; we are the seller (our invoices), Stripe's hosted page after a failed renewal
    return {
      ...sub,
      provider: 'stripe',
      merchant_of_record: null,
      renewed_by: 'stripe',
      approval_required: false,
      next_charge_on: null,
      payment_methods: [],
      payment_providers: [],
      payment_method: sub.payment_method ? 'Visa ending 4242' : null,
      update_payment_url: sub.payment_state === 'payment_failed' ? MOCK_STRIPE_UPDATE_URL : null,
    };
  }
  if (!sub || plan.provider !== 'paddle') return sub;
  return {
    ...sub,
    provider: 'paddle',
    merchant_of_record: 'paddle',
    renewed_by: 'paddle',
    approval_required: false,
    next_charge_on: null,
    payment_methods: [],
    payment_providers: [],
    payment_method: sub.payment_method ? 'Visa ending 4242' : null,
    update_payment_url: sub.payment_state === 'payment_failed' ? MOCK_PADDLE_UPDATE_URL : null,
  };
}

function ourCardSubscription(plan: MockPlan): OrganisationPlan['subscription'] {
  const state = plan.subscription ?? 'paid';
  if (state === 'none' || (plan.key !== 'starter' && plan.key !== 'pro')) return null;
  const interval = plan.interval ?? 'monthly';
  const price = pricesOf(plan, plan.key)[interval]?.amount ?? MOCK_PRICES[plan.key][interval];
  const months = interval === 'yearly' ? 12 : 1;
  // 0.8.2: a subscription in another currency pays no GST
  const withGst = (amount: number) =>
    (plan.currency ?? 'INR') === 'INR' ? withGstInr(amount) : amount;
  const base = {
    provider: plan.provider === 'payu' ? ('payu' as const) : ('razorpay' as const),
    subscription_id: CURRENT_SUBSCRIPTION,
    plan: plan.key,
    interval,
    update_payment_url: null,
    currency: plan.currency ?? 'INR',
    current_period_start: dayFrom(14 - months * 30),
    payment_method:
      plan.mandateMethod === 'upi' ? 'UPI AutoPay (success@razorpay)' : 'Visa ending 1111',
    payment_methods: methodsOf(plan),
    payment_providers: providersOf(plan),
    renewal_in_progress: false,
    grace_ends_on: null,
    renewal_debit: null,
    location_action: plan.locationAction ? ('card_issued_in_india' as const) : null,
    merchant_of_record: null,
    renewed_by: null,
  };
  switch (state) {
    case 'payment_failed':
      return {
        ...base,
        status: 'grace',
        payment_state: 'payment_failed',
        current_period_start: dayFrom(-months * 30),
        current_period_end: dayFrom(0),
        renews_on: dayFrom(0),
        cancel_at_period_end: false,
        approval_required: true,
        next_charge_on: null,
        grace_ends_on: dayFrom(GRACE_DAYS),
        renewal_amount: withGst(price),
      };
    case 'approval_required':
      return {
        ...base,
        status: 'pending_approval',
        payment_state: 'approval_required',
        current_period_end: dayFrom(5),
        current_period_start: dayFrom(5 - months * 30),
        renews_on: dayFrom(5),
        cancel_at_period_end: false,
        approval_required: true,
        next_charge_on: dayFrom(-2),
        renewal_amount: withGst(price),
      };
    case 'renewing':
      return {
        ...base,
        status: 'active',
        payment_state: 'paid',
        current_period_end: dayFrom(2),
        current_period_start: dayFrom(2 - months * 30),
        renews_on: dayFrom(2),
        cancel_at_period_end: false,
        approval_required: false,
        renewal_in_progress: true,
        next_charge_on: dayFrom(0),
        renewal_amount: withGst(price),
      };
    case 'cancelled_in_debit':
      // AUDIT B.102: cancelled while the renewal debit was under way: PayU stops it, Razorpay's is refunded when it comes
      return {
        ...base,
        status: 'active',
        payment_state: 'paid',
        current_period_end: dayFrom(2),
        current_period_start: dayFrom(2 - months * 30),
        renews_on: null,
        cancel_at_period_end: true,
        approval_required: false,
        renewal_in_progress: plan.provider !== 'payu',
        next_charge_on: null,
        renewal_amount: plan.provider === 'payu' ? null : withGst(price),
        renewal_debit: plan.provider === 'payu' ? 'stopped' : 'refund_when_debited',
      };
    case 'cancel_requested':
      return {
        ...base,
        status: 'active',
        payment_state: 'paid',
        current_period_end: dayFrom(14),
        renews_on: null,
        cancel_at_period_end: true,
        approval_required: false,
        next_charge_on: null,
        renewal_amount: null,
      };
    case 'cancelled':
      return {
        ...base,
        status: 'cancelled',
        payment_state: 'cancelled',
        current_period_end: dayFrom(0),
        renews_on: null,
        cancel_at_period_end: true,
        approval_required: false,
        next_charge_on: null,
        renewal_amount: null,
        payment_method: null,
        payment_methods: [],
        payment_providers: [],
      };
    default:
      return {
        ...base,
        status: 'active',
        payment_state: 'paid',
        current_period_end: dayFrom(14),
        renews_on: dayFrom(14),
        cancel_at_period_end: false,
        approval_required: false,
        next_charge_on: dayFrom(12),
        renewal_amount: withGst(price),
      };
  }
}

/**
 * The answer a checkout starts with (ED-85): our payment, waiting for the provider's answer, with the provider's
 * order and customer and `recurring` (the payment also saves the payment method the renewals charge).
 */
function providerCheckout(
  key: 'starter' | 'pro',
  interval: Interval,
  email: string | null,
  name: string | null,
  renewal = false,
): NonNullable<OrganisationPlan['checkout']> {
  const state = load();
  const n = (state.subscriptions ?? 1) + 1;
  const checkoutId = `0193c1a0-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const orderId = `order_EXAMPLEonly${String(n).padStart(4, '0')}`;
  save({
    ...state,
    subscriptions: n,
    pending: {
      ...(state.pending ?? {}),
      [checkoutId]: {
        plan: key,
        interval,
        orderId,
        ...(renewal ? { renewal } : {}),
        ...(state.lastMethod ? { method: state.lastMethod } : {}),
      },
    },
  });
  const price = pricesOf(currentPlan(), key)[interval]?.amount ?? MOCK_PRICES[key][interval];
  if (currentPlan().provider === 'paddle') {
    // ED-89: a Paddle transaction at our price (Paddle adds the local tax); MOCK values only
    const txn = `txn_examplemock${String(n).padStart(11, '0')}`;
    save({
      ...load(),
      pending: {
        ...(load().pending ?? {}),
        [checkoutId]: { plan: key, interval, orderId: txn, paddle: true },
      },
    });
    return {
      provider: 'paddle',
      provider_id: MOCK_PADDLE_PROVIDER_ID,
      // MOCK: an example client-side token; the real one comes from the operator console
      key_id: 'test_EXAMPLEonlyClientToken',
      checkout_id: checkoutId,
      order_id: txn,
      customer_id: null,
      recurring: true,
      form: null,
      environment: 'sandbox',
      amount: price,
      currency: currentPlan().currency ?? 'USD',
      subscription_id: `sub_0193c1a0${String(n).padStart(24, '0')}`,
      plan: key,
      interval,
      name: 'Axemtra',
      description: `${DEFINITIONS[key].name} plan, ${interval}`,
      prefill: { name, email, contact: null },
      notes: { checkout_id: checkoutId, plan: key, interval },
    };
  }
  if (currentPlan().provider === 'stripe') {
    // ED-99: a Stripe Checkout Session at our price the browser is sent to; MOCK values only
    const session = `cs_test_EXAMPLEonly${String(n).padStart(8, '0')}`;
    save({
      ...load(),
      pending: {
        ...(load().pending ?? {}),
        [checkoutId]: { plan: key, interval, orderId: session },
      },
    });
    return {
      provider: 'stripe',
      provider_id: MOCK_PROVIDER_ID,
      // MOCK: an example publishable key; the real one comes from the operator console
      key_id: 'pk_test_EXAMPLEonly',
      checkout_id: checkoutId,
      order_id: session,
      customer_id: null,
      recurring: true,
      form: null,
      redirect_url: `https://checkout.stripe.com/c/pay/${session}`,
      environment: 'sandbox',
      amount: price,
      currency: currentPlan().currency ?? 'USD',
      subscription_id: `sub_0193c1a0${String(n).padStart(24, '0')}`,
      plan: key,
      interval,
      name: 'Axemtra',
      description: `${DEFINITIONS[key].name} plan, ${interval}`,
      prefill: { name, email, contact: null },
      notes: { checkout_id: checkoutId, plan: key, interval },
    };
  }
  if (currentPlan().provider === 'cashfree') {
    // Cashfree (ED-85): a subscription session its SDK opens in a new tab; MOCK values only (AUDIT B.119 uses it to
    // open the real SDK path under the CSP, e2e/csp.spec.ts)
    const subscription = `sub_EXAMPLEonly${String(n).padStart(4, '0')}`;
    save({
      ...load(),
      pending: {
        ...(load().pending ?? {}),
        [checkoutId]: { plan: key, interval, orderId: subscription },
      },
    });
    return {
      provider: 'cashfree',
      provider_id: MOCK_PROVIDER_ID,
      key_id: 'EXAMPLEonlyAppId',
      checkout_id: checkoutId,
      order_id: subscription,
      session_id: `sub_session_EXAMPLEonly${String(n).padStart(4, '0')}`,
      customer_id: null,
      recurring: true,
      form: null,
      environment: 'sandbox',
      amount: withGst(price),
      currency: 'INR',
      subscription_id: `sub_0193c1a0${String(n).padStart(24, '0')}`,
      plan: key,
      interval,
      name: 'Axemtra',
      description: `${DEFINITIONS[key].name} plan, ${interval}`,
      prefill: { name, email, contact: billingOf()?.phone ?? null },
      notes: { checkout_id: checkoutId, plan: key, interval },
    };
  }
  if (currentPlan().provider === 'payu') {
    // PayU (ED-85 phase 2): a hosted checkout by a form POST; MOCK values only (the real hash is made by the API)
    const txnid = `atEXAMPLEonly${String(n).padStart(4, '0')}`;
    save({
      ...load(),
      pending: {
        ...(load().pending ?? {}),
        [checkoutId]: { plan: key, interval, orderId: txnid, ...(renewal ? { renewal } : {}) },
      },
    });
    const amount = withGst(price);
    return {
      provider: 'payu',
      provider_id: MOCK_PROVIDER_ID,
      key_id: 'EXAMPL',
      checkout_id: checkoutId,
      order_id: txnid,
      customer_id: null,
      recurring: true,
      form: {
        action: 'https://test.payu.in/_payment',
        method: 'POST',
        fields: {
          key: 'EXAMPL',
          txnid,
          amount: `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`,
          productinfo: `${DEFINITIONS[key].name} plan ${interval}`,
          firstname: name ?? 'Customer',
          email: email ?? '',
          udf1: checkoutId,
          surl: `/v1/billing/checkout-return/${checkoutId}`,
          furl: `/v1/billing/checkout-return/${checkoutId}`,
          hash: 'EXAMPLEonly',
        },
      },
      amount,
      currency: 'INR',
      subscription_id: renewal
        ? CURRENT_SUBSCRIPTION
        : `sub_0193c1a0${String(n).padStart(24, '0')}`,
      plan: key,
      interval,
      name: 'Axemtra',
      description: `${DEFINITIONS[key].name} plan, ${interval}${renewal ? ' (renewal)' : ''}`,
      prefill: { name, email, contact: billingOf()?.phone ?? null },
      notes: { checkout_id: checkoutId, plan: key, interval },
    };
  }
  return {
    provider: 'razorpay',
    provider_id: MOCK_PROVIDER_ID,
    // MOCK: an example key id; the real one comes from the operator console, never from the code
    key_id: 'rzp_live_EXAMPLEonlyKeyId',
    checkout_id: checkoutId,
    order_id: orderId,
    customer_id: 'cust_EXAMPLEonly0001',
    recurring: true,
    amount: withGst(price),
    currency: 'INR',
    subscription_id: renewal ? CURRENT_SUBSCRIPTION : `sub_0193c1a0${String(n).padStart(24, '0')}`,
    plan: key,
    interval,
    name: 'Axemtra',
    description: `${DEFINITIONS[key].name} plan, ${interval}${renewal ? ' (renewal)' : ''}`,
    prefill: { name, email, contact: billingOf()?.phone ?? null },
    notes: { checkout_id: checkoutId, plan: key, interval },
  };
}

/** The price check of a Razorpay checkout: `403` when the plan and interval have no price. */
function unpriced(key: 'starter' | 'pro', interval: Interval): Response | null {
  if (pricesOf(currentPlan(), key)[interval]) return null;
  return problem(403, 'checkout-unavailable', 'Checkout not available', {
    detail: 'Prices are not set yet, so this plan cannot be bought online yet.',
  });
}

/** MOCK: `localStorage['at-mock-paddle'] = "pending"`: Paddle has not completed the transaction yet. */
export const MOCK_PADDLE_KEY = 'at-mock-paddle';
function paddlePending(): boolean {
  try {
    return globalThis.localStorage?.getItem(MOCK_PADDLE_KEY) === 'pending';
  } catch {
    return false;
  }
}

/** Verifies the provider's answer of a payment (ED-85); the pending payment it paid for, or the `400`. */
function verified(
  body: Body | null,
):
  | { plan: 'starter' | 'pro'; interval: Interval; renewal: boolean; method?: 'card' | 'upi' }
  | Response {
  const pending = load().pending ?? {};
  const checkoutId =
    typeof body?.checkout_id === 'string'
      ? body.checkout_id
      : Object.keys(pending).find((id) => pending[id]!.orderId === body?.razorpay_order_id);
  const payment = checkoutId ? pending[checkoutId] : undefined;
  // PayU: the API verified PayU's answer on the way back; the page confirms with the checkout id alone
  // ED-89: Paddle too (the API fetches the transaction), unless the mock says Paddle has not finished it
  const hostedPaid =
    (payment?.hosted === 'paid' || (payment?.paddle === true && !paddlePending())) &&
    body?.razorpay_payment_id === undefined;
  if (
    !payment ||
    (!hostedPaid &&
      (typeof body?.razorpay_payment_id !== 'string' ||
        (body.razorpay_order_id !== undefined && body.razorpay_order_id !== payment.orderId) ||
        body.razorpay_signature !== mockSignature(payment.orderId)))
  ) {
    return problem(400, 'payment-verification-failed', 'Payment could not be verified', {
      detail:
        'The payment could not be verified, so nothing was changed. If money was taken, it is refunded or we will sort it out: contact us.',
    });
  }
  const state = load();
  const rest = { ...(state.pending ?? {}) };
  delete rest[checkoutId!];
  save({ ...state, pending: rest });
  return {
    plan: payment.plan,
    interval: payment.interval,
    renewal: payment.renewal === true,
    ...(payment.method ? { method: payment.method } : {}),
  };
}

function intervalOf(body: Body | null): Interval | Response {
  const interval = body?.interval ?? 'monthly';
  if (interval === 'monthly' || interval === 'yearly') return interval;
  return problem(422, 'validation', 'Validation failed', {
    errors: [{ pointer: '/interval', message: 'Choose monthly or yearly.', code: 'enum' }],
  });
}

/** MOCK DATA: the seeded billing details (an organisation in West Bengal, India). */
const SEED_BILLING: components['schemas']['BillingDetails'] = {
  legal_name: 'Oak Valley School Trust',
  address_line1: '12 Park Street',
  address_line2: 'Second floor',
  city: 'Kolkata',
  postal_code: '700016',
  state_code: '19',
  country: 'IN',
  gstin: '19AAACR5055K1Z4',
  // ED-86: India's state and GSTIN, also as the region and the tax ID with its kind
  region: '19',
  tax_id_type: 'in_gstin',
  tax_id: '19AAACR5055K1Z4',
  email: 'accounts@oakvalley.example.org',
  phone: '+919000090000',
  updated_at: new Date(Date.now() - 40 * DAY).toISOString(),
};
const EMPTY_BILLING: components['schemas']['BillingDetails'] = {
  legal_name: null,
  address_line1: null,
  address_line2: null,
  city: null,
  postal_code: null,
  state_code: null,
  country: 'IN',
  gstin: null,
  region: null,
  tax_id_type: null,
  tax_id: null,
  email: null,
  phone: null,
  updated_at: null,
};

function billingOf(): components['schemas']['BillingDetails'] | null {
  const billing = load().billing;
  if (billing === 'empty') return null;
  return billing ?? SEED_BILLING;
}

/** MOCK DATA: our GST invoices of the current subscription (two invoices) and a credit note (a refund). */
function mockInvoices(): Array<components['schemas']['PlanInvoice']> {
  const plan = currentPlan();
  const sub = cardSubscription(plan);
  if (!sub || load().invoices === 'none') return [];
  if (sub.merchant_of_record === 'paddle') return paddleInvoices(plan, sub);
  const taxable =
    pricesOf(plan, sub.plan)[sub.interval]?.amount ?? MOCK_PRICES[sub.plan][sub.interval];
  const half = Math.round(taxable * (GST_RATE / 2));
  const months = sub.interval === 'yearly' ? 12 : 1;
  const name = `Axemtra ${DEFINITIONS[sub.plan].name} plan, ${sub.interval}`;
  const row = (
    n: number,
    kind: 'invoice' | 'credit_note',
    issuedDaysAgo: number,
    original: string | null = null,
  ): components['schemas']['PlanInvoice'] => {
    const issued = new Date(Date.now() - issuedDaysAgo * DAY);
    const start = issued.toISOString().slice(0, 10);
    const end = new Date(issued.getTime() + (months * 30 - 1) * DAY).toISOString().slice(0, 10);
    const id = `0193c1a0-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
    return {
      id,
      number:
        kind === 'invoice'
          ? `AT/2627/${String(n).padStart(5, '0')}`
          : // credit notes have their own series (BILLING_CREDIT_NOTE_PREFIX); the mock has one
            'CN/2627/00001',
      kind,
      subscription_id: sub.subscription_id,
      status: kind === 'invoice' ? 'paid' : 'credited',
      amount: taxable + 2 * half,
      amount_paid: kind === 'invoice' ? taxable + 2 * half : null,
      amount_taxable: taxable,
      cgst: half,
      sgst: half,
      igst: 0,
      tax_rate_percent: 18,
      place_of_supply: 'West Bengal (19)',
      supply_type: 'intra_state',
      currency: 'INR',
      description:
        kind === 'invoice'
          ? `${name} (${start} to ${end})`
          : `Refund of ${name} (${start} to ${end})`,
      issued_on: start,
      issued_at: issued.toISOString(),
      paid_at: kind === 'invoice' ? issued.toISOString() : null,
      period_start: start,
      period_end: end,
      original_invoice_id: original,
      url: `/v1/plan/invoices/${id}/pdf`,
      issuer: 'asset_tracker',
      foreign_tax: null,
    };
  };
  const first = row(1, 'invoice', months * 30 + 16);
  const rows = [row(2, 'invoice', 16), row(3, 'credit_note', months * 30 + 10, first.id), first];
  if (sub.provider !== 'stripe') return rows;
  // ED-99: Stripe sells nothing: OUR invoices, an export of services (no GST) in the payment's currency, with the
  // tax Stripe Tax added for the customer's country shown apart (MOCK: 19 % German VAT)
  return rows.map((r) => ({
    ...r,
    amount: r.amount_taxable,
    amount_paid: r.amount_paid === null ? null : r.amount_taxable,
    cgst: 0,
    sgst: 0,
    tax_rate_percent: 0,
    place_of_supply: 'Outside India',
    supply_type: 'export',
    currency: sub.currency,
    foreign_tax: { amount: Math.round(r.amount_taxable * 0.19), label: 'VAT 19% (DE)' },
  }));
}

/**
 * ED-89: MOCK DATA: Paddle's invoices of a subscription it bills (its numbers, its total with a 20 % local tax on our
 * price before tax; for us an export to the Merchant of Record), newest first.
 */
function paddleInvoices(
  plan: MockPlan,
  sub: NonNullable<OrganisationPlan['subscription']>,
): Array<components['schemas']['PlanInvoice']> {
  const taxable =
    pricesOf(plan, sub.plan)[sub.interval]?.amount ?? MOCK_PRICES[sub.plan][sub.interval];
  const months = sub.interval === 'yearly' ? 12 : 1;
  const row = (n: number, issuedDaysAgo: number): components['schemas']['PlanInvoice'] => {
    const issued = new Date(Date.now() - issuedDaysAgo * DAY);
    const start = issued.toISOString().slice(0, 10);
    const end = new Date(issued.getTime() + months * 30 * DAY).toISOString().slice(0, 10);
    const id = `0193c1a0-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`;
    const total = taxable + Math.round(taxable * 0.2);
    return {
      id,
      number: `2026-${String(10 + n).padStart(5, '0')}`,
      kind: 'invoice',
      subscription_id: sub.subscription_id,
      status: 'paid',
      amount: total,
      amount_paid: total,
      amount_taxable: taxable,
      cgst: 0,
      sgst: 0,
      igst: 0,
      tax_rate_percent: 0,
      place_of_supply: plan.payingCountry ?? 'US',
      supply_type: 'export',
      currency: sub.currency ?? plan.currency ?? 'USD',
      description: `${DEFINITIONS[sub.plan].name} plan, ${sub.interval} (${start} to ${end})`,
      issued_on: start,
      issued_at: issued.toISOString(),
      paid_at: issued.toISOString(),
      period_start: start,
      period_end: end,
      original_invoice_id: null,
      url: `/v1/plan/invoices/${id}/pdf`,
      issuer: 'paddle',
      foreign_tax: null,
    };
  };
  return [row(2, 16), row(1, months * 30 + 16)];
}

/** MOCK: a tiny one-page PDF standing in for an invoice. */
function mockPdf(title: string): Uint8Array {
  const text = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 60>>stream\nBT /F1 18 Tf 72 760 Td (${title.replace(/[()\\]/g, '')}) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

type BillingField = keyof Omit<components['schemas']['BillingDetails'], 'updated_at'>;
const GST_STATE_CODES = new Set([
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '19',
  '20',
  '21',
  '22',
  '23',
  '24',
  '26',
  '27',
  '29',
  '30',
  '31',
  '32',
  '33',
  '34',
  '35',
  '36',
  '37',
  '38',
  '97',
]);

/** A GSTIN's shape and check character (mod-36), as apps/api/src/billing/gst.ts checks it. */
function gstinValid(gstin: string): boolean {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return false;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = chars.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return gstin[14] === chars[(36 - (sum % 36)) % 36];
}

/** The billing details' checks of the API (apps/api/src/billing/billing.controller.ts). */
function billingErrors(body: Body): Array<{ pointer: string; message: string; code: string }> {
  const errors: Array<{ pointer: string; message: string; code: string }> = [];
  const text = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
  for (const k of ['legal_name', 'address_line1', 'city']) {
    if (!text(k)) errors.push({ pointer: `/${k}`, message: 'Required.', code: 'required' });
  }
  const country = text('country') || 'IN';
  if (!/^[A-Z]{2}$/.test(country))
    errors.push({ pointer: '/country', message: 'Two letters.', code: 'invalid' });
  const state = text('state_code');
  if (state && !GST_STATE_CODES.has(state))
    errors.push({ pointer: '/state_code', message: 'Not a GST state code.', code: 'invalid' });
  if (country === 'IN' && !state)
    errors.push({
      pointer: '/state_code',
      message: 'Choose the state (the place of supply).',
      code: 'custom',
    });
  const gstin = text('gstin').toUpperCase();
  if (gstin) {
    if (!gstinValid(gstin))
      errors.push({
        pointer: '/gstin',
        message: 'Not a valid GSTIN (15 characters with the right check character).',
        code: 'custom',
      });
    else if (country !== 'IN')
      errors.push({
        pointer: '/gstin',
        message: 'A GSTIN is for a customer in India.',
        code: 'custom',
      });
    else if (state && gstin.slice(0, 2) !== state)
      errors.push({
        pointer: '/gstin',
        message: 'The GSTIN starts with another state code than the state chosen.',
        code: 'custom',
      });
  }
  // [ORG-INTL] ED-86: outside India the region, the postal code and a tax ID of the country (billing-details.ts)
  if (country !== 'IN') {
    const format = addressFormat(country);
    const region = text('region');
    if (format.regions && !(region.toUpperCase() in format.regions))
      errors.push({
        pointer: '/region',
        message: `Choose the ${format.regionLabel}.`,
        code: 'custom',
      });
    const postal = text('postal_code');
    if (postalCodeRequired(country) && !postal)
      errors.push({
        pointer: '/postal_code',
        message: 'Enter the postal code: addresses in this country have one.',
        code: 'custom',
      });
    else if (postal && format.postalPattern && !format.postalPattern.test(postal))
      errors.push({
        pointer: '/postal_code',
        message: `Not a postal code of this country (for example ${format.postalExample}).`,
        code: 'custom',
      });
  }
  const taxType = text('tax_id_type');
  if (taxType) {
    const checked = (TAX_ID_TYPES as readonly string[]).includes(taxType)
      ? normaliseTaxId(taxType as TaxIdType, text('tax_id'), country)
      : ({ problem: 'country' } as const);
    if ('problem' in checked)
      errors.push({
        pointer: checked.problem === 'country' ? '/tax_id_type' : '/tax_id',
        message:
          checked.problem === 'country'
            ? 'This kind of tax ID is not for the country of the billing details.'
            : 'Not a valid tax ID of this kind.',
        code: 'custom',
      });
  }
  const email = text('email');
  if (email && !EMAIL.test(email))
    errors.push({ pointer: '/email', message: 'Invalid email address', code: 'invalid' });
  const phone = text('phone');
  if (phone && !/^\+?[0-9]{8,15}$/.test(phone))
    errors.push({
      pointer: '/phone',
      message: 'a mobile number: digits, optionally with + and the country code',
      code: 'invalid',
    });
  return errors;
}

/** `403 plan-limit-reached` when the plan allows no more active assets, else null. */
function assetRefusal(adding: number): Response | null {
  const plan = currentPlan();
  const active = inUse(plan);
  const limit = assetLimit(plan);
  if (limit === null || active + adding <= limit) return null;
  return problem(403, 'plan-limit-reached', 'Plan limit reached', {
    detail: `Your plan allows ${limit} active assets. Retire assets or upgrade.`,
    extensions: {
      limit_type: 'assets',
      limit,
      current: active,
      plan: plan.key,
      upgrade_url: '/settings/plan',
    },
  });
}

type Body = Record<string, unknown>;
async function readBody(request: Request): Promise<Body | null> {
  try {
    const body = (await request.json()) as unknown;
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Body)
      : null;
  } catch {
    return null;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function closed(): Response | null {
  return load().signupClosed
    ? problem(403, 'signup-disabled', 'Sign-up is closed', {
        detail: 'Self-service sign-up is switched off on this server.',
      })
    : null;
}

/** The organisation of a sign-up link exists (or was joined): its owner is signed in (the set-up guide opens). */
function createOrganisation(
  token: string,
  organisationName: string,
  joined = false,
  timeZone?: unknown,
  country?: unknown,
) {
  const state = load();
  if (!joined) markNewOrganisation(organisationName, timeZone, country);
  save({ ...state, usedSignupTokens: [...(state.usedSignupTokens ?? []), token] });
  const user: MockUser = {
    id: newId('user'),
    email: 'new.owner@example.org',
    display_name: 'Ana Silva',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: false,
    tenantName: organisationName,
  };
  updateState((s) => {
    s.users[user.email] = user;
  });
  return HttpResponse.json(startSession(user, false), { status: 201 });
}

function tokenProblem(token: unknown): Response | null {
  if (token === MOCK_SIGNUP_TOKENS.expired) {
    return problem(410, 'token-expired', 'Token expired', { detail: 'The link expired.' });
  }
  const used = load().usedSignupTokens ?? [];
  if (
    typeof token !== 'string' ||
    used.includes(token) ||
    (token !== MOCK_SIGNUP_TOKENS.valid &&
      token !== MOCK_SIGNUP_TOKENS.second &&
      token !== MOCK_SIGNUP_TOKENS.invited &&
      token !== MOCK_SIGNUP_TOKENS.password &&
      token !== MOCK_SIGNUP_TOKENS.resume)
  ) {
    return problem(404, 'token-invalid', 'Token invalid', { detail: 'The link is not valid.' });
  }
  return null;
}

function nameOf(body: Body | null, fallback?: string): string | Response {
  const name = typeof body?.organisation_name === 'string' ? body.organisation_name.trim() : '';
  if (name) return name;
  if (fallback) return fallback;
  return problem(422, 'validation', 'Validation failed', {
    errors: [
      {
        pointer: '/organisation_name',
        message: 'Enter the name of your organisation.',
        code: 'required',
      },
    ],
  });
}

function secondFree(organisation: string): Response {
  return problem(403, 'second-free-organisation', 'A second Free organisation', {
    detail: 'This email already created a Free organisation.',
    extensions: {
      email: SIGNUP_EMAIL,
      organisation_name: organisation,
      approval_requested: false,
      checkout_available: !currentPlan().noCheckout,
    },
  });
}

/**
 * A paid creation with Razorpay (ED-79): without the payment's values `202 payment_required`; with values that
 * do not verify `400`; null once paid (the caller creates the organisation).
 */
function paymentOf(
  body: Body | null,
  plan: unknown,
  email: string,
  name: string | null,
): Response | null {
  const key = plan === 'pro' ? 'pro' : 'starter';
  const interval = intervalOf(body);
  if (typeof interval !== 'string') return interval;
  if (typeof body?.razorpay_payment_id !== 'string') {
    const noPrice = unpriced(key, interval);
    if (noPrice) return noPrice;
    return HttpResponse.json(
      { status: 'payment_required', checkout: providerCheckout(key, interval, email, name) },
      { status: 202 },
    );
  }
  const paid = verified(body);
  return paid instanceof Response ? paid : null;
}

/** Signed in: the session moves to the new (or joined) organisation, like a switch. */
function switchTo(email: string, organisationName: string, status = 200): Response {
  const csrf = newId('csrf');
  const current = findUser(email);
  updateState((state) => {
    if (current) state.users[email] = { ...current, tenantName: organisationName };
    state.session = {
      id: newId('sess'),
      email,
      csrf,
      mfaVerified: false,
      limited: false,
      createdAt: new Date().toISOString(),
    };
  });
  const user = findUser(email)!;
  const slug = organisationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return HttpResponse.json<SwitchOrganisationResponse>(
    {
      status: 'authenticated',
      csrf_token: csrf,
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        status: 'active',
        role_assignments: [],
        mfa_enabled: false,
      },
      tenant: { slug, name: organisationName },
    },
    { status },
  );
}

export const planHandlers: HttpHandler[] = [
  http.get('/v1/plan', ({ request }) => {
    const guard = requireSession(request);
    if (!guard.ok) return guard.response;
    return HttpResponse.json(planView());
  }),

  http.post('/v1/plan/checkout', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    const key = body?.plan;
    if (key !== 'starter' && key !== 'pro') {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/plan', message: 'Choose starter or pro.', code: 'enum' }],
      });
    }
    const plan = currentPlan();
    if (plan.noCheckout || plan.payment === 'invoiced') {
      return problem(403, 'checkout-unavailable', 'Checkout unavailable', {
        detail: 'Online checkout is not available for this organisation.',
      });
    }
    const badMethod = methodProblem(body, billingOf()?.phone ?? null);
    if (badMethod) return badMethod;
    if (plan.refuseLocation) {
      // 0.8.3: paid with a card issued in India in another currency: refunded in full, nothing changes
      const reason = plan.refuseLocation;
      const { refuseLocation: _done, ...rest } = plan;
      save({
        ...load(),
        plan: { ...rest, locationRefused: { reason, at: new Date().toISOString() } },
      });
      return problem(
        409,
        'payment-location-mismatch',
        'Billing country does not match the payment',
        {
          detail:
            'Your card was issued in India, so this plan is billed in India in rupees with GST. The payment was refunded in full.',
          extensions: { reason, currency: plan.currency ?? 'INR' },
        },
      );
    }
    if (isOnline(providerOf(plan))) {
      // ED-79: nothing changes yet; the page opens Razorpay Checkout with `checkout`
      const interval = intervalOf(body);
      if (typeof interval !== 'string') return interval;
      const noPrice = unpriced(key, interval);
      if (noPrice) return noPrice;
      const sub = cardSubscription(plan);
      if (plan.key === key && sub?.payment_state === 'paid' && sub.interval === interval) {
        return problem(409, 'conflict', 'Already on this plan', {
          detail: 'Your organisation already pays for this plan.',
        });
      }
      if (
        plan.provider === 'paddle' &&
        sub?.merchant_of_record === 'paddle' &&
        sub.status === 'active' &&
        !sub.cancel_at_period_end
      ) {
        // ED-89: the same Paddle subscription gets the other plan (Paddle prorates with the next renewal)
        save({ ...load(), plan: { ...plan, key, interval, subscription: 'paid' } });
        return HttpResponse.json(planView());
      }
      const session = loadState().session;
      const user = session ? findUser(session.email) : undefined;
      return HttpResponse.json({
        ...planView(),
        checkout: providerCheckout(
          key,
          interval,
          session?.email ?? null,
          user?.display_name ?? null,
        ),
      });
    }
    if (plan.key === key) return problem(409, 'conflict', 'Already on this plan');
    const state = load();
    save({
      ...state,
      plan: {
        key,
        payment: 'card',
        ...(plan.paymentMethods ? { paymentMethods: plan.paymentMethods } : {}),
      },
    });
    return HttpResponse.json(planView());
  }),

  // ED-79: Razorpay's three values after a payment; the plan changes once they verify
  http.post('/v1/plan/checkout/confirm', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const plan = currentPlan();
    if (!isOnline(providerOf(plan))) {
      return problem(403, 'checkout-unavailable', 'Checkout not available', {
        detail: 'Online checkout with Razorpay is not available for this organisation.',
      });
    }
    const paid = verified(await readBody(request));
    if (paid instanceof Response) return paid;
    if (paid.renewal) {
      // ED-85: an approved renewal (or Pay now): the same plan, paid for another period
      save({
        ...load(),
        plan: {
          ...plan,
          subscription: 'paid',
          ...(paid.method ? { mandateMethod: paid.method } : {}),
        },
      });
      return HttpResponse.json(planView());
    }
    if (plan.provider === 'paddle' || plan.provider === 'stripe') {
      // ED-89: a Paddle subscription (ED-99: a Stripe one): the plan, in the currency of the checkout
      save({
        ...load(),
        plan: {
          ...plan,
          key: paid.plan,
          payment: 'card',
          interval: paid.interval,
          subscription: 'paid',
        },
      });
      return HttpResponse.json(planView());
    }
    const { assetsInUse, razorpayPrices, softLimit, paymentMethods } = plan;
    save({
      ...load(),
      plan: {
        key: paid.plan,
        payment: 'card',
        provider: 'razorpay',
        interval: paid.interval,
        subscription: 'paid',
        ...(assetsInUse === undefined ? {} : { assetsInUse }),
        ...(razorpayPrices ? { razorpayPrices } : {}),
        ...(softLimit ? { softLimit } : {}),
        ...(paymentMethods ? { paymentMethods } : {}),
        ...(paid.method ? { mandateMethod: paid.method } : {}),
      },
    });
    return HttpResponse.json(planView());
  }),

  http.post('/v1/plan/subscription/cancel', ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const plan = currentPlan();
    if (!isOnline(providerOf(plan))) {
      return problem(404, 'not-found', 'Not found', { detail: 'There is no card subscription.' });
    }
    const sub = cardSubscription(plan);
    if (!sub || sub.cancel_at_period_end || sub.payment_state === 'cancelled') {
      return problem(409, 'conflict', 'Nothing to cancel', {
        detail: 'The subscription is already cancelled.',
      });
    }
    // a renewal debit under way is stopped or refunded when it comes (AUDIT B.102)
    const next = sub.renewal_in_progress ? 'cancelled_in_debit' : 'cancel_requested';
    save({ ...load(), plan: { ...plan, subscription: next } });
    return HttpResponse.json(planView());
  }),

  // ED-85: "Approve your renewal" and "Pay now"
  http.post('/v1/plan/subscription/approve-renewal', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const plan = currentPlan();
    const sub = isOnline(providerOf(plan)) ? cardSubscription(plan) : null;
    if (!sub || !sub.approval_required || (plan.key !== 'starter' && plan.key !== 'pro')) {
      return problem(409, 'conflict', 'Nothing to approve', {
        detail: 'No renewal waits for approval.',
      });
    }
    const badMethod = methodProblem(await readBody(request), billingOf()?.phone ?? null);
    if (badMethod) return badMethod;
    const session = loadState().session;
    const user = session ? findUser(session.email) : undefined;
    return HttpResponse.json({
      ...planView(),
      checkout: providerCheckout(
        plan.key,
        sub.interval,
        session?.email ?? null,
        user?.display_name ?? null,
        true,
      ),
    });
  }),

  http.get('/v1/plan/billing-details', ({ request }) => {
    const guard = requireSession(request, { permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    return HttpResponse.json(billingOf() ?? EMPTY_BILLING);
  }),

  http.put('/v1/plan/billing-details', async ({ request }) => {
    const guard = requireSession(request, { mutation: true, permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Malformed JSON');
    const errors = billingErrors(body);
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    const value = (k: BillingField) => {
      const v = typeof body[k] === 'string' ? (body[k] as string).trim() : '';
      return v === '' ? null : k === 'gstin' ? v.toUpperCase() : v;
    };
    const country = value('country') ?? 'IN';
    const india = country === 'IN';
    const taxType = value('tax_id_type') as TaxIdType | null;
    const taxChecked = taxType ? normaliseTaxId(taxType, value('tax_id') ?? '', country) : null;
    const taxId = taxChecked && 'value' in taxChecked ? taxChecked.value : null;
    const gstin = value('gstin') ?? (taxType === 'in_gstin' ? taxId : null);
    const stateCode = india ? (value('state_code') ?? value('region')) : value('state_code');
    const region = value('region');
    const saved: components['schemas']['BillingDetails'] = {
      legal_name: value('legal_name'),
      address_line1: value('address_line1'),
      address_line2: value('address_line2'),
      city: value('city'),
      postal_code: value('postal_code'),
      state_code: stateCode,
      country,
      gstin,
      // ED-86: as the API answers them (India: the GST state and the GSTIN)
      region: india
        ? stateCode
        : addressFormat(country).regions && region
          ? region.toUpperCase()
          : region,
      tax_id_type: gstin ? 'in_gstin' : taxType,
      tax_id: gstin ?? taxId,
      email: value('email'),
      phone: value('phone'),
      updated_at: new Date().toISOString(),
    };
    save({ ...load(), billing: saved });
    return HttpResponse.json(saved);
  }),

  http.get('/v1/plan/invoices', ({ request }) => {
    const guard = requireSession(request, { permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    if (!isOnline(providerOf(currentPlan()))) return HttpResponse.json({ data: [] });
    if (load().invoices === 'error') {
      return problem(500, 'internal', 'Something went wrong', {
        detail: 'The invoices could not be read. Try again in a moment.',
      });
    }
    return HttpResponse.json({ data: mockInvoices() });
  }),

  http.get('/v1/plan/invoices/:id/pdf', ({ request, params }) => {
    const guard = requireSession(request, { permission: 'organisation:manage' });
    if (!guard.ok) return guard.response;
    const invoice = mockInvoices().find((i) => i.id === params.id);
    if (!invoice) return problem(404, 'not-found', 'Not found', { detail: 'No such invoice.' });
    return new HttpResponse(mockPdf(invoice.number), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${invoice.number.replace(/[^A-Za-z0-9-]/g, '-')}.pdf"`,
      },
    });
  }),

  // ED-77: at the limit, adding active assets is refused before the registry sees the request
  http.post('/v1/assets', () => assetRefusal(1) ?? undefined),

  // ---- public sign-up (ED-78)
  http.get('/v1/signup', () => {
    if (load().signupClosed) return HttpResponse.json({ enabled: false, form_token: null });
    return HttpResponse.json({ enabled: true, form_token: `ft_mock_${Date.now()}` });
  }),

  http.post('/v1/signup', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    if (!body) return problem(400, 'bad-request', 'Malformed body');
    const errors: Array<{ pointer: string; message: string; code: string }> = [];
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!String(body.display_name ?? '').trim())
      errors.push({ pointer: '/display_name', message: 'Enter your name.', code: 'required' });
    if (!EMAIL.test(email))
      errors.push({ pointer: '/email', message: 'Enter a valid email address.', code: 'format' });
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 12)
      errors.push({
        pointer: '/password',
        message: 'Password must be at least 12 characters.',
        code: 'too-short',
      });
    else if (password === MOCK_BREACHED_PASSWORD)
      errors.push({
        pointer: '/password',
        message: 'This password has appeared in a data breach. Choose another one.',
        code: 'breached',
      });
    // 0.8.5 (F-6): the Terms of Service and the Privacy policy must be accepted
    if (body.accept_terms !== true)
      errors.push({
        pointer: '/accept_terms',
        message: 'Agree to the Terms of Service and the Privacy policy to sign up.',
        code: 'invalid',
      });
    if (errors.length > 0) return problem(422, 'validation', 'Validation failed', { errors });
    if (email === MOCK_SIGNUP_TOO_MANY) {
      return problem(429, 'too-many-requests', 'Too many requests', {
        headers: { 'Retry-After': '3600' },
      });
    }
    return HttpResponse.json({ status: 'verification_sent', email }, { status: 202 });
  }),

  http.post('/v1/signup/resend', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/email', message: 'Enter a valid email address.', code: 'format' }],
      });
    }
    if (email === MOCK_SIGNUP_TOO_MANY) return problem(429, 'too-many-requests', 'Too many');
    return HttpResponse.json({ status: 'verification_sent', email }, { status: 202 });
  }),

  http.post('/v1/signup/verify', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    const state = load();
    const second = body?.token === MOCK_SIGNUP_TOKENS.second;
    return HttpResponse.json({
      email: SIGNUP_EMAIL,
      display_name: 'Ana Silva',
      organisation_name: second ? (state.secondName ?? null) : null,
      approval_requested: false,
      checkout_available: !currentPlan().noCheckout,
      payment_methods: methodsOf(currentPlan()),
      phone_required: phoneRequiredOf(currentPlan()),
      payment_providers: providersOf(currentPlan()),
      finish_by: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      password_confirmed:
        body?.token !== MOCK_SIGNUP_TOKENS.password || (state.linkPasswordConfirmed ?? false),
      terms_acceptance_required: state.signupTermsRequired === true,
      invitations: body?.token === MOCK_SIGNUP_TOKENS.invited ? [OAK_INVITATION] : [],
    });
  }),

  // 2026-12-09: the holder of the link confirms the password chosen at sign-up, or sets a new one
  http.post('/v1/signup/password', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    if (body?.password !== MOCK_SIGNUP_LINK_PASSWORD) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/password', message: 'Not the password chosen.', code: 'incorrect' }],
      });
    }
    save({ ...load(), linkPasswordConfirmed: true });
    return HttpResponse.json(linkStep());
  }),

  http.post('/v1/signup/password/new', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < 12 || password === MOCK_BREACHED_PASSWORD) {
      return problem(422, 'validation', 'Validation failed', {
        errors: [
          {
            pointer: '/password',
            message: 'Use at least 12 characters.',
            code: password.length < 12 ? 'too-short' : 'breached',
          },
        ],
      });
    }
    save({ ...load(), linkPasswordConfirmed: true });
    return HttpResponse.json(linkStep());
  }),

  http.post('/v1/signup/organisation', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    const name = nameOf(body);
    if (typeof name !== 'string') return name;
    const terms = signupTermsProblem(body);
    if (terms) return terms;
    if (body?.token === MOCK_SIGNUP_TOKENS.second) {
      save({ ...load(), secondName: name });
      return secondFree(name);
    }
    return createOrganisation(String(body?.token), name, false, body?.time_zone, body?.country);
  }),

  http.post('/v1/signup/join', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    if (body?.token !== MOCK_SIGNUP_TOKENS.invited || body.invitation_id !== OAK_INVITATION.id) {
      return problem(404, 'not-found', 'Not found', {
        detail: 'That invitation is not open any more.',
      });
    }
    const terms = signupTermsProblem(body);
    if (terms) return terms;
    return createOrganisation(String(body.token), OAK_INVITATION.organisation_name, true);
  }),

  http.post('/v1/signup/checkout', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    if (currentPlan().noCheckout) {
      return problem(403, 'checkout-unavailable', 'Checkout unavailable');
    }
    if (body?.plan !== 'starter' && body?.plan !== 'pro') {
      return problem(422, 'validation', 'Validation failed', {
        errors: [{ pointer: '/plan', message: 'Choose starter or pro.', code: 'enum' }],
      });
    }
    const name = nameOf(body, load().secondName ?? SECOND_ORGANISATION);
    if (typeof name !== 'string') return name;
    const terms = signupTermsProblem(body);
    if (terms) return terms;
    if (typeof body?.razorpay_payment_id !== 'string') {
      const badMethod = methodProblem(body, null);
      if (badMethod) return badMethod;
    }
    if (isOnline(providerOf(currentPlan()))) {
      // ED-79: 202 first (nothing created); the same call with the payment's three values creates
      const paid = paymentOf(body, body.plan, SIGNUP_EMAIL, 'Ana Silva');
      if (paid) return paid;
    }
    return createOrganisation(String(body.token), name, false, body.time_zone, body.country);
  }),

  // ---- a signed-in person's Create an organisation (ED-78, 2026-12-09)
  http.get('/v1/auth/new-organisation', ({ request }) => {
    const guard = requireSession(request);
    if (!guard.ok) return guard.response;
    const refused = closed();
    if (refused) return refused;
    const state = load();
    const session = loadState().session!;
    const user = findUser(session.email);
    return HttpResponse.json({
      email: session.email,
      display_name: user?.display_name ?? session.email,
      organisation_name: null,
      approval_requested: false,
      checkout_available: !currentPlan().noCheckout,
      payment_methods: methodsOf(currentPlan()),
      phone_required: phoneRequiredOf(currentPlan()),
      payment_providers: providersOf(currentPlan()),
      finish_by: null,
      password_confirmed: true,
      terms_acceptance_required: state.termsRequired === true,
      invitations: state.inAppJoined ? [] : [OAK_INVITATION],
    });
  }),

  http.post('/v1/auth/new-organisation', async ({ request }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const name = nameOf(body);
    if (typeof name !== 'string') return name;
    const termsMissing = termsProblem(body);
    if (termsMissing) return termsMissing;
    const plan = body?.plan ?? 'free';
    if (
      plan !== 'free' &&
      !currentPlan().noCheckout &&
      typeof body?.razorpay_payment_id !== 'string'
    ) {
      const badMethod = methodProblem(body, null);
      if (badMethod) return badMethod;
    }
    const state = load();
    if (plan === 'free') {
      if (state.inAppFreeUsed) return secondFree(name);
      save({ ...state, inAppFreeUsed: true });
    } else if (currentPlan().noCheckout) {
      return problem(403, 'checkout-unavailable', 'Checkout unavailable');
    } else if (isOnline(providerOf(currentPlan()))) {
      // ED-79: 202 first (nothing created); the same call with the payment's three values creates
      const email = loadState().session!.email;
      const paid = paymentOf(body, plan, email, findUser(email)?.display_name ?? null);
      if (paid) return paid;
    }
    markNewOrganisation(name, body?.time_zone, body?.country);
    return switchTo(loadState().session!.email, name, 201);
  }),

  http.post('/v1/auth/new-organisation/join', async ({ request }) => {
    const guard = requireSession(request, { mutation: true });
    if (!guard.ok) return guard.response;
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    if (load().inAppJoined || body?.invitation_id !== OAK_INVITATION.id) {
      return problem(404, 'not-found', 'Not found', {
        detail: 'That invitation is not open any more.',
      });
    }
    const termsMissing = termsProblem(body);
    if (termsMissing) return termsMissing;
    save({ ...load(), inAppJoined: true });
    return switchTo(loadState().session!.email, OAK_INVITATION.organisation_name);
  }),
];
