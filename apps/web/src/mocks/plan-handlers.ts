import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import {
  MOCK_BREACHED_PASSWORD,
  MOCK_FRESH_TENANT,
  MOCK_SIGNUP_TOKENS,
  MOCK_SIGNUP_TOO_MANY,
} from './fixtures';
import { problem, requireSession } from './http';
import { licenseData } from './license-handlers';
import { registry } from './registry-state';
import { onMockReset, updateState, type MockUser } from './state';
import { newId } from './state';
import { startSession } from './handlers';

/**
 * Mock of plans and self-service sign-up (ED-77, ED-78; openapi `getOrganisationPlan`,
 * `checkoutOrganisationPlan`, `getSignupStatus`, `signUp`, `resendSignupVerification`, `verifySignup`,
 * `requestSignupApproval`, `checkoutSignup`). Every organisation is on Beta (no limit, no warning) unless
 * a test or the developer sets a plan in `localStorage['at-mock-plan']`:
 *
 *   { "plan": { "key": "free", "payment": "none", "assetHeadroom": 5 } }   Free, 5 assets below the limit
 *   { "plan": { "key": "free", "assetHeadroom": 0 } }                       Free, at the limit: creates are refused
 *   { "plan": { "key": "pro", "payment": "invoiced", "contractEnd": "2027-12-31" } }
 *   { "signupClosed": true }                                                sign-up switched off
 *
 * `assetHeadroom` sets the asset limit to the active assets in use plus that many (the seeded registry has
 * about 200), so the screens show a Free plan near or at its limit whatever the registry holds. Sign-up
 * links: `signup-valid` creates the organisation (signs in as its owner), `signup-second` answers
 * `403 second-free-organisation`, `signup-expired` `410`, anything else `404`. The email
 * `toomany@example.org` answers `429`. Mock-only.
 */
type OrganisationPlan = components['schemas']['OrganisationPlan'];
type PlanKey = OrganisationPlan['plan']['key'];
type Payment = OrganisationPlan['payment'];

export interface MockPlan {
  key: PlanKey;
  payment?: Payment;
  /** Absolute asset limit override. */
  assetLimit?: number | null;
  /** Asset limit = active assets in use + this. */
  assetHeadroom?: number;
  contractStart?: string;
  contractEnd?: string;
  graceEndsOn?: string;
  /** Placeholder checkout off (the production default without a provider). */
  noCheckout?: boolean;
}

interface MockPlanState {
  plan?: MockPlan;
  signupClosed?: boolean;
  /** Sign-up links already used to create an organisation. */
  usedSignupTokens?: string[];
  approvalRequested?: boolean;
}

const KEY = 'at-mock-plan';
const SECOND_ORGANISATION = 'Hillside Primary';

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
  } catch {
    // ignore
  }
});

const DEFINITIONS: Record<
  PlanKey,
  {
    name: string;
    price: string;
    assets: number | null;
    licenses: number | null;
    api: number | null;
  }
> = {
  free: { name: 'Free', price: '$0', assets: 250, licenses: 25, api: 60 },
  starter: {
    name: 'Starter',
    price: '$49 a month, billed yearly',
    assets: 500,
    licenses: null,
    api: 120,
  },
  pro: {
    name: 'Pro',
    price: '$149 a month, billed yearly',
    assets: 2500,
    licenses: null,
    api: 600,
  },
  enterprise: { name: 'Enterprise', price: 'Custom', assets: 10000, licenses: null, api: 600 },
  beta: { name: 'Beta', price: 'Free during the beta', assets: null, licenses: null, api: null },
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
  return load().plan ?? { key: 'beta', payment: 'none' };
}

function assetLimit(plan: MockPlan, active: number): number | null {
  if (plan.assetHeadroom !== undefined) return active + plan.assetHeadroom;
  if (plan.assetLimit !== undefined) return plan.assetLimit;
  return DEFINITIONS[plan.key].assets;
}

export function planView(): OrganisationPlan {
  const plan = currentPlan();
  const def = DEFINITIONS[plan.key];
  const active = activeAssets();
  const users = registry().users.filter(
    (u) => !(u as { archived_at?: string | null }).archived_at,
  ).length;
  const licenses = licenseData().licenses.filter((l) => !l.archived_at).length;
  const limit = assetLimit(plan, active);
  const payment = plan.payment ?? (plan.key === 'free' || plan.key === 'beta' ? 'none' : 'card');
  const warnings: OrganisationPlan['warnings'] = [];
  if (limit !== null) {
    if (active >= limit) warnings.push('assets_at_limit');
    else if (active >= limit * 0.9) warnings.push('assets_near_limit');
  }
  if (def.licenses !== null) {
    if (licenses >= def.licenses) warnings.push('licenses_at_limit');
    else if (licenses >= def.licenses * 0.9) warnings.push('licenses_near_limit');
  }
  const checkout = !plan.noCheckout && payment !== 'invoiced';
  const all = plan.key !== 'free';
  return {
    plan: { key: plan.key, name: def.name },
    payment,
    managed_by_account_manager: payment === 'invoiced',
    checkout_available: checkout,
    checkout_placeholder: checkout,
    limits: { assets: limit, users: null, licenses: def.licenses },
    usage: { active_assets: active, users, licenses },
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
    features: { location_scoping: all, saml: plan.key === 'enterprise' || plan.key === 'beta' },
    addons: [],
    api_requests_per_minute: def.api,
    contract:
      plan.contractStart || plan.contractEnd
        ? {
            start: plan.contractStart ?? null,
            end: plan.contractEnd ?? null,
            grace_ends_on: plan.graceEndsOn ?? null,
          }
        : null,
    includes: includes(plan.key),
    offers: (['free', 'starter', 'pro', 'enterprise'] as const).map((key) => ({
      key,
      name: DEFINITIONS[key].name,
      price_hint: DEFINITIONS[key].price,
      limits: { assets: DEFINITIONS[key].assets, users: null, licenses: DEFINITIONS[key].licenses },
      includes: includes(key),
      checkout: key === 'starter' || key === 'pro',
    })),
  };
}

/** `403 plan-limit-reached` when the plan allows no more active assets, else null. */
function assetRefusal(adding: number): Response | null {
  const plan = currentPlan();
  const active = activeAssets();
  const limit = assetLimit(plan, active);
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

/** The organisation of a sign-up link exists: its owner is signed in (the set-up guide opens). */
function createOrganisation(token: string) {
  const state = load();
  save({ ...state, usedSignupTokens: [...(state.usedSignupTokens ?? []), token] });
  const user: MockUser = {
    id: newId('user'),
    email: 'new.owner@example.org',
    display_name: 'Ana Silva',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: false,
    tenantName: MOCK_FRESH_TENANT,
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
    (token !== MOCK_SIGNUP_TOKENS.valid && token !== MOCK_SIGNUP_TOKENS.second)
  ) {
    return problem(404, 'token-invalid', 'Token invalid', { detail: 'The link is not valid.' });
  }
  return null;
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
    if (plan.key === key) return problem(409, 'conflict', 'Already on this plan');
    const state = load();
    save({ ...state, plan: { key, payment: 'card' } });
    return HttpResponse.json(planView());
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
    if (!String(body.organisation_name ?? '').trim())
      errors.push({
        pointer: '/organisation_name',
        message: 'Enter the name of your organisation.',
        code: 'required',
      });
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
    if (body?.token === MOCK_SIGNUP_TOKENS.second) {
      return problem(403, 'second-free-organisation', 'A second Free organisation', {
        detail: 'This email already created a Free organisation.',
        extensions: {
          email: 'ana.silva@example.org',
          organisation_name: SECOND_ORGANISATION,
          approval_requested: load().approvalRequested ?? false,
          checkout_available: !currentPlan().noCheckout,
        },
      });
    }
    return createOrganisation(String(body?.token));
  }),

  http.post('/v1/signup/approval-request', async ({ request }) => {
    const refused = closed();
    if (refused) return refused;
    const body = await readBody(request);
    const bad = tokenProblem(body?.token);
    if (bad) return bad;
    save({ ...load(), approvalRequested: true });
    return HttpResponse.json(
      { status: 'approval_requested', email: 'ana.silva@example.org' },
      { status: 202 },
    );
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
    return createOrganisation(String(body.token));
  }),
];
