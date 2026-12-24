import type { components } from '@axemtra/api-client';
import { MOCK_OPERATOR, MOCK_TENANTS } from './fixtures';
import { onMockReset } from './state';

/**
 * State of the mock operator console (M4-TOPS-01): the operator session (what the
 * `__Host-at_operator` cookie would be), the organisations and the operator audit log. Kept apart
 * from the tenant mock state (`at-mock-state`) so the two sessions never touch each other, and
 * mirrored to `localStorage` so a full page load keeps it. Mock-only.
 */
export type OperatorAuditEvent = components['schemas']['OperatorAuditEvent'];

export interface MockOperatorOrganisation {
  id: string;
  name: string;
  slug: string;
  status: 'active' | 'suspended' | 'pending_deletion';
  active_assets: number;
  users: number;
  owner_email: string | null;
  owner_status: 'invited' | 'active' | 'disabled' | null;
  base_currency: string;
  created_at: string;
  /** [ORG-INTL] ED-86: the organisation's country (null: not counted yet) and the paying country (none entered). */
  country?: string | null;
  paying_country?: string | null;
  /** M4-TOPS-03 (ED-60): activation timestamps and the set-up guide (absent: none yet, guide open). */
  activation?: {
    first_asset_at: string | null;
    hundred_assets_at: string | null;
    first_label_printed_at: string | null;
  };
  setup_guide?: {
    status: 'open' | 'completed' | 'dismissed' | 'not_offered' | null;
    started_at: string | null;
    completed_at: string | null;
    dismissed_at: string | null;
  };
  /** ED-110: which demo organisation it is (absent: an ordinary one). */
  demo?: components['schemas']['OperatorOrganisation']['demo'];
  /** M6-TOPS-02 (ED-94): the cancellation and the legal hold (absent: none). */
  cancellation?: components['schemas']['OperatorOrganisation']['cancellation'];
  legal_hold?: components['schemas']['OperatorOrganisation']['legal_hold'];
}

/** M6-BILL-05 (ED-77): the plan an operator set (absent: Free). */
export type MockOperatorPlan = Omit<
  components['schemas']['OperatorPlanDetail'],
  | 'effective'
  | 'organisation_id'
  | 'usage'
  | 'storage_limit_bytes'
  | 'audit_retention_months'
  | 'payments'
> & {
  /** 0.7.2: the paid payments and their refunds (absent: none). */
  payments?: components['schemas']['OperatorPayment'][];
  /** ED-81: the operator's storage and audit-retention overrides (absent: the plan's own). */
  storage_limit_bytes?: number | null;
  audit_retention_months?: number | null;
};

/**
 * ED-82: a support access grant of an organisation other than Acme Schools (whose grant is the support
 * mock's, `support-state.ts`), as the operator console reads it. MOCK DATA, so the Organisations
 * filter "Support access: Granted" has a match; a support session can only be started in Acme.
 */
export type MockOperatorSupportGrant = components['schemas']['OperatorSupportGrant'];

/** ED-81: a Razorpay subscription paid for a sign-up whose organisation was never created. */
export type MockUnfinishedSignup = components['schemas']['OperatorUnfinishedSignup'];

export interface OperatorMockState {
  session?: { id: string; csrf: string; createdAt: string };
  organisations: MockOperatorOrganisation[];
  /** Plans by organisation id (ED-77). */
  plans?: Record<string, MockOperatorPlan>;
  /** ED-81: paid but unfinished sign-ups (absent: the seed's). */
  unfinished?: MockUnfinishedSignup[];
  /** ED-82: support access grants of organisations other than Acme (absent: none). */
  supportGrants?: MockOperatorSupportGrant[];
  /** ED-110: the newest demo data reset of the sales demo (absent: none). `reads`: status reads while running. */
  demoReset?: { requested_at: string; finished_at: string | null; reads: number };
  /** Newest first. */
  audit: OperatorAuditEvent[];
}

const KEY = 'at-mock-operator';

export const MOCK_OPERATOR_ID = '0190a6b2-0000-7000-8000-00000000f001';
export const MOCK_OPERATOR_IP = '203.0.113.10';
export const MOCK_OPERATOR_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
/** The seeded support session in Acme (20 requests). */
export const MOCK_SUPPORT_SESSION = '0190a6b2-0000-7000-8000-00000000c0a2';
const MOCK_SUPPORT_ASSET = '0190a6b2-0000-7000-8000-0000000a5e01';

/** Ids of the seeded organisations (Acme is the tenant the tenant mock signs in to). */
export const MOCK_ORGANISATIONS = {
  acme: '0190a6b2-0000-7000-8000-0000000000aa',
  globex: '0190a6b2-0000-7000-8000-0000000000bb',
  initech: '0190a6b2-0000-7000-8000-0000000000cc',
  // 0.6.7: more organisations so every filter of the Organisations list has a match
  hooli: '0190a6b2-0000-7000-8000-0000000000dd',
  stark: '0190a6b2-0000-7000-8000-0000000000ee',
  vandelay: '0190a6b2-0000-7000-8000-0000000000ff',
  // ED-110: the organisation shown to prospective customers
  salesDemo: '0190a6b2-0000-7000-8000-000000000110',
} as const;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** The plan of an organisation an operator manages (invoiced, with a contract). */
function invoiced(planKey: 'starter' | 'enterprise', contractEnd: string): MockOperatorPlan {
  return {
    plan_key: planKey,
    payment: 'invoiced',
    asset_limit: null,
    user_limit: null,
    addons: [],
    contract_start: null,
    contract_end: contractEnd,
    grace_days: null,
    note: 'PO-EXAMPLE-0001',
    signup_email: null,
    updated_at: daysAgo(60),
    updated_by: 'operator@assettracker.test',
    subscription: null,
  };
}

export function extraSupportGrants(): MockOperatorSupportGrant[] {
  const now = Date.now();
  return (operatorState().supportGrants ?? []).filter(
    (g) => new Date(g.expires_at).getTime() > now,
  );
}

function seed(): OperatorMockState {
  const organisations: MockOperatorOrganisation[] = [
    {
      id: MOCK_ORGANISATIONS.initech,
      name: 'Initech Labs',
      slug: 'initech-labs',
      status: 'active',
      active_assets: 0,
      users: 1,
      owner_email: 'peter@initech.example',
      country: 'US',
      paying_country: null,
      owner_status: 'invited',
      base_currency: 'USD',
      created_at: daysAgo(2),
    },
    {
      id: MOCK_ORGANISATIONS.globex,
      name: MOCK_TENANTS[1].name,
      slug: MOCK_TENANTS[1].slug,
      status: 'suspended',
      active_assets: 48,
      users: 5,
      owner_email: 'hank@globex.example',
      country: 'DE',
      paying_country: 'DE',
      owner_status: 'active',
      base_currency: 'EUR',
      created_at: daysAgo(40),
      activation: {
        first_asset_at: daysAgo(38),
        hundred_assets_at: null,
        first_label_printed_at: daysAgo(30),
      },
      setup_guide: {
        status: 'completed',
        started_at: daysAgo(39),
        completed_at: daysAgo(30),
        dismissed_at: null,
      },
    },
    {
      id: MOCK_ORGANISATIONS.acme,
      name: MOCK_TENANTS[0].name,
      slug: MOCK_TENANTS[0].slug,
      status: 'active',
      active_assets: 212,
      users: 14,
      owner_email: 'alice@example.org',
      country: 'IN',
      paying_country: 'IN',
      owner_status: 'active',
      base_currency: 'USD',
      created_at: daysAgo(90),
      activation: {
        first_asset_at: daysAgo(88),
        hundred_assets_at: daysAgo(80),
        first_label_printed_at: daysAgo(85),
      },
      setup_guide: {
        status: 'not_offered',
        started_at: null,
        completed_at: null,
        dismissed_at: null,
      },
    },
    {
      // Enterprise by agreement whose contract ended long ago: lapsed (the Free limits apply)
      id: MOCK_ORGANISATIONS.hooli,
      name: 'Hooli Systems',
      slug: 'hooli-systems',
      status: 'active',
      active_assets: 640,
      users: 52,
      owner_email: 'gavin@hooli.example',
      country: 'US',
      paying_country: 'US',
      owner_status: 'active',
      base_currency: 'USD',
      created_at: daysAgo(400),
      activation: {
        first_asset_at: daysAgo(398),
        hundred_assets_at: daysAgo(390),
        first_label_printed_at: daysAgo(395),
      },
      setup_guide: {
        status: 'dismissed',
        started_at: daysAgo(400),
        completed_at: null,
        dismissed_at: daysAgo(399),
      },
    },
    {
      // created by the CLI long ago: no owner was ever invited
      id: MOCK_ORGANISATIONS.vandelay,
      name: 'Vandelay Imports',
      slug: 'vandelay-imports',
      status: 'active',
      active_assets: 3,
      users: 0,
      owner_email: null,
      owner_status: null,
      country: null,
      paying_country: null,
      base_currency: 'USD',
      created_at: daysAgo(500),
      setup_guide: {
        status: 'not_offered',
        started_at: null,
        completed_at: null,
        dismissed_at: null,
      },
    },
    {
      // the owner accepted, then was disabled; the contract of its Starter plan runs
      id: MOCK_ORGANISATIONS.stark,
      name: 'Stark Logistics',
      slug: 'stark-logistics',
      status: 'active',
      active_assets: 330,
      users: 18,
      owner_email: 'pepper@stark.example',
      country: 'IN',
      paying_country: 'GB',
      owner_status: 'disabled',
      base_currency: 'USD',
      created_at: daysAgo(75),
      activation: {
        first_asset_at: daysAgo(74),
        hundred_assets_at: daysAgo(60),
        first_label_printed_at: daysAgo(70),
      },
      setup_guide: {
        status: 'completed',
        started_at: daysAgo(75),
        completed_at: daysAgo(70),
        dismissed_at: null,
      },
    },
    {
      // ED-110: the sales demo organisation: the only one whose demo data can be reset here
      id: MOCK_ORGANISATIONS.salesDemo,
      name: 'Axemtra Sales Demo',
      slug: 'axemtra-sales-demo',
      status: 'active',
      demo: 'sales_demo',
      active_assets: 210,
      users: 6,
      owner_email: 'demo-owner@axemtra.example',
      country: 'AE',
      paying_country: 'AE',
      owner_status: 'active',
      base_currency: 'USD',
      created_at: daysAgo(20),
      setup_guide: {
        status: 'not_offered',
        started_at: null,
        completed_at: null,
        dismissed_at: null,
      },
    },
  ];
  const event = (
    n: number,
    at: string,
    action: OperatorAuditEvent['action'],
    organisation: MockOperatorOrganisation | null,
    detail: Record<string, unknown> = {},
    more: Partial<OperatorAuditEvent> = {},
  ): OperatorAuditEvent => ({
    id: `0190a6b2-0000-7000-8000-00000000e${String(n).padStart(3, '0')}`,
    at,
    operator_id: MOCK_OPERATOR_ID,
    operator_email: MOCK_OPERATOR.email,
    action,
    outcome: 'succeeded',
    organisation_id: organisation?.id ?? null,
    organisation_name: organisation?.name ?? null,
    ip: MOCK_OPERATOR_IP,
    user_agent: MOCK_OPERATOR_UA,
    request_id: `req-mock-${String(n).padStart(3, '0')}`,
    detail,
    group: null,
    ...more,
  });
  const [initech, globex, acme] = organisations;
  // A support session in Acme yesterday (ED-82): its start, 20 requests a few seconds apart (one change refused,
  // read-only) and its end. Mock ids only.
  const sessionAt = Date.now() - 86_400_000;
  const tick = (seconds: number) => new Date(sessionAt + seconds * 1000).toISOString();
  const support: OperatorAuditEvent[] = [];
  const PATHS = [
    '/v1/auth/me',
    '/v1/assets',
    `/v1/assets/${MOCK_SUPPORT_ASSET}`,
    `/v1/assets/${MOCK_SUPPORT_ASSET}/history`,
    '/v1/labels/templates',
    '/v1/locations',
    '/v1/people',
    '/v1/assets',
    `/v1/assets/${MOCK_SUPPORT_ASSET}`,
    '/v1/settings/organisation',
  ];
  support.push(
    event(100, tick(0), 'operator.support.session_started', acme!, {
      session_id: MOCK_SUPPORT_SESSION,
      grant_id: '0190a6b2-0000-7000-8000-00000000c0a1',
      level: 'read_only',
      reason: 'HD-2291: labels print blank',
      expires_at: tick(3600),
    }),
  );
  for (let i = 0; i < 20; i += 1) {
    const refused = i === 12;
    support.push(
      event(
        101 + i,
        tick(10 + i * 6),
        'operator.support.request',
        acme!,
        {
          session_id: MOCK_SUPPORT_SESSION,
          method: refused ? 'PATCH' : 'GET',
          path: PATHS[i % PATHS.length],
          status: refused ? 403 : 200,
          ...(refused ? { refused: 'support-read-only' } : {}),
        },
        refused ? { outcome: 'failed' } : {},
      ),
    );
  }
  support.push(
    event(121, tick(150), 'operator.support.session_ended', acme!, {
      session_id: MOCK_SUPPORT_SESSION,
      end_reason: 'ended',
    }),
  );
  return {
    organisations,
    // ED-79: Acme pays Pro by card through Razorpay (mock ids, never real ones)
    plans: {
      [MOCK_ORGANISATIONS.acme]: {
        plan_key: 'pro',
        payment: 'card',
        asset_limit: null,
        user_limit: null,
        addons: [],
        contract_start: null,
        contract_end: null,
        grace_days: null,
        note: null,
        signup_email: 'alice@example.org',
        updated_at: daysAgo(30),
        updated_by: null,
        subscription: {
          provider: 'razorpay',
          subscription_id: 'sub_EXAMPLEonly0001',
          status: 'active',
          plan: 'pro',
          interval: 'monthly',
          verified_at: daysAgo(30),
          current_period_end: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
          cancel_at_period_end: false,
          payment_failed_at: null,
          created_at: daysAgo(30),
          // ED-85: paid through the live Razorpay provider of the console (MOCK_PAYMENT_PROVIDERS)
          provider_id: '0190a6b2-0000-7000-8000-00000000fa01',
          provider_label: 'Razorpay India (live)',
          next_charge_at: new Date(Date.now() + 12 * 86_400_000).toISOString(),
          grace_ends_at: null,
          payment_method: 'Visa ending 1111',
        },
        // 0.7.2: two paid payments (mock ids); the first was partly refunded
        payments: [
          {
            id: '0190a6b2-0000-7000-8000-00000000fb02',
            kind: 'renewal',
            subscription_id: 'sub_0190a6b200007000800000000000fb00',
            plan: 'pro',
            interval: 'monthly',
            provider: 'razorpay',
            provider_label: 'Razorpay India (live)',
            currency: 'INR',
            amount: 1_297_882,
            refunded_amount: 0,
            refundable_amount: 1_297_882,
            paid_at: daysAgo(16),
            invoice_number: 'AT/2627/00042',
            refunds: [],
            status: 'paid',
            location: {
              billing_country: 'IN',
              ip_country: 'IN',
              card_country: 'IN',
              card_international: false,
              decided: 'india',
              basis: 'card_india',
              mismatch: false,
            },
          },
          {
            id: '0190a6b2-0000-7000-8000-00000000fb01',
            kind: 'first',
            subscription_id: 'sub_0190a6b200007000800000000000fb00',
            plan: 'pro',
            interval: 'monthly',
            provider: 'razorpay',
            provider_label: 'Razorpay India (live)',
            currency: 'INR',
            amount: 1_297_882,
            refunded_amount: 100_000,
            refundable_amount: 1_197_882,
            paid_at: daysAgo(46),
            invoice_number: 'AT/2627/00017',
            status: 'paid',
            location: null,
            refunds: [
              {
                id: '0190a6b2-0000-7000-8000-00000000fc01',
                amount: 100_000,
                currency: 'INR',
                status: 'processed',
                reason: 'Charged for an extra seat by mistake.',
                requested_by: 'operator@assettracker.test',
                created_at: daysAgo(40),
                processed_at: daysAgo(40),
                failure_reason: null,
                credit_note_number: 'CN/2627/00003',
              },
            ],
          },
          // 0.8.3: refused for the customer's location (USD with a card issued in India) and refunded in full
          {
            id: '0190a6b2-0000-7000-8000-00000000fb03',
            kind: 'first',
            subscription_id: 'sub_0190a6b200007000800000000000fb03',
            plan: 'pro',
            interval: 'monthly',
            provider: 'razorpay',
            provider_label: 'Razorpay India (live)',
            currency: 'USD',
            amount: 30_000,
            refunded_amount: 30_000,
            refundable_amount: 0,
            paid_at: daysAgo(60),
            invoice_number: null,
            refunds: [],
            status: 'refused',
            location: {
              billing_country: 'US',
              ip_country: 'US',
              card_country: 'IN',
              card_international: false,
              decided: 'india',
              basis: 'card_india',
              mismatch: true,
            },
          },
        ],
      },
      [MOCK_ORGANISATIONS.hooli]: invoiced('enterprise', dayIn(-120)),
      [MOCK_ORGANISATIONS.stark]: invoiced('starter', dayIn(200)),
    },
    // ED-82: Stark Logistics' Administrator granted support access (read only, three more days)
    supportGrants: [
      {
        organisation_id: MOCK_ORGANISATIONS.stark,
        grant_id: '0190a6b2-0000-7000-8000-00000000a0e1',
        level: 'read_only',
        granted_at: daysAgo(1),
        expires_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        note: 'Ticket SR-EXAMPLE-0042',
      },
    ],
    audit: [
      ...support.reverse(),
      event(
        6,
        daysAgo(1.5),
        'operator.organisation.contract_reminder',
        globex!,
        {
          plan_key: 'pro',
          contract_end: daysAgo(-30).slice(0, 10),
          days_left: 30,
        },
        { operator_id: null, operator_email: 'scheduler', ip: null, user_agent: null },
      ),
      event(5, daysAgo(2), 'operator.organisation.create', initech!, {
        name: initech!.name,
        slug: initech!.slug,
        owner_email: initech!.owner_email,
      }),
      event(4, daysAgo(3), 'operator.organisation.plan_set', globex!, {
        before: {
          plan_key: 'starter',
          payment: 'card',
          asset_limit: null,
          user_limit: null,
          addons: [],
          contract_end: null,
          note: null,
        },
        after: {
          plan_key: 'pro',
          payment: 'invoiced',
          asset_limit: 4000,
          user_limit: null,
          addons: ['saml'],
          contract_end: daysAgo(-30).slice(0, 10),
          note: 'PO 2026-118',
        },
      }),
      event(2, daysAgo(5), 'operator.organisation.suspend', globex!, { reason: 'Unpaid invoice' }),
      event(1, daysAgo(5.01), 'operator.login', null, {
        session_id: '0190a6b2-0000-7000-8000-00000000d001',
      }),
      event(
        0,
        daysAgo(5.02),
        'operator.login',
        null,
        { reason: 'invalid-code' },
        { outcome: 'failed', ip: '198.51.100.7' },
      ),
    ],
  };
}

let memory: OperatorMockState | undefined;

export function operatorState(): OperatorMockState {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as OperatorMockState;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: fall back to the seed
  }
  memory = seed();
  return memory;
}

/** Apply `change` and persist the result. */
export function mutateOperator<T>(change: (state: OperatorMockState) => T): T {
  const state = operatorState();
  const result = change(state);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable: memory only
  }
  return result;
}

export function resetOperatorState(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetOperatorState);
