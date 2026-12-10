import type { components } from '@assettracker/api-client';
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
}

/** M6-BILL-05 (ED-77): the plan an operator set (absent: Free). */
export type MockOperatorPlan = Omit<
  components['schemas']['OperatorPlanDetail'],
  'effective' | 'organisation_id' | 'usage' | 'storage_limit_bytes' | 'audit_retention_months'
> & {
  /** ED-81: the operator's storage and audit-retention overrides (absent: the plan's own). */
  storage_limit_bytes?: number | null;
  audit_retention_months?: number | null;
};

/** ED-81: a Razorpay subscription paid for a sign-up whose organisation was never created. */
export type MockUnfinishedSignup = components['schemas']['OperatorUnfinishedSignup'];

export type MockSignupWaiting = components['schemas']['OperatorSignupWaiting'];

export interface OperatorMockState {
  session?: { id: string; csrf: string; createdAt: string };
  organisations: MockOperatorOrganisation[];
  /** Plans by organisation id (ED-77). */
  plans?: Record<string, MockOperatorPlan>;
  /** Sign-ups waiting for a second Free organisation (ED-78). */
  waiting?: MockSignupWaiting[];
  /** Emails approved for a second Free organisation. */
  approvals?: string[];
  /** ED-81: paid but unfinished sign-ups (absent: the seed's). */
  unfinished?: MockUnfinishedSignup[];
  /** Newest first. */
  audit: OperatorAuditEvent[];
}

const KEY = 'at-mock-operator';

export const MOCK_OPERATOR_ID = '0190a6b2-0000-7000-8000-00000000f001';
export const MOCK_OPERATOR_IP = '203.0.113.10';

/** Ids of the seeded organisations (Acme is the tenant the tenant mock signs in to). */
export const MOCK_ORGANISATIONS = {
  acme: '0190a6b2-0000-7000-8000-0000000000aa',
  globex: '0190a6b2-0000-7000-8000-0000000000bb',
  initech: '0190a6b2-0000-7000-8000-0000000000cc',
} as const;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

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
  ];
  const event = (
    n: number,
    at: string,
    action: string,
    organisation: MockOperatorOrganisation | null,
    detail: Record<string, unknown> = {},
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
    detail,
  });
  const [initech, globex] = organisations;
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
        },
      },
    },
    audit: [
      event(3, daysAgo(2), 'operator.organisation.create', initech!, {
        name: initech!.name,
        slug: initech!.slug,
        owner_email: initech!.owner_email,
      }),
      event(2, daysAgo(5), 'operator.organisation.suspend', globex!, { reason: 'Unpaid invoice' }),
      event(1, daysAgo(5.01), 'operator.login', null),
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
