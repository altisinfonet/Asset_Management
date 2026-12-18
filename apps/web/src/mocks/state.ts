import { MOCK_ACCOUNTS, MOCK_PASSWORD, MOCK_RECOVERY_CODES, MOCK_TENANTS } from './fixtures';

/**
 * In-memory state of the mock API, mirrored to `localStorage` so a full page load (which the
 * Playwright specs and a hard refresh both do) keeps the mock session, like an HttpOnly cookie
 * would. Mock-only: never part of the production bundle.
 */

export interface MockUser {
  id: string;
  email: string;
  display_name: string;
  role: string;
  permissions: string[];
  /** TOTP enrolled. */
  mfa: boolean;
  /** The tenant requires MFA and this user has not enrolled: the session starts limited. */
  mfaRequired?: boolean;
  /** Tenant policy enforces MFA for this (enrolled) user: `DELETE /v1/auth/mfa` is refused. */
  mfaPolicy?: boolean;
  tenantName: string;
}

export interface MockSession {
  id: string;
  email: string;
  csrf: string;
  mfaVerified: boolean;
  /** Authenticated, but blocked from everything except MFA enrolment and logout. */
  limited: boolean;
  createdAt: string;
  /** M4-TOPS-02: the organisation the session is in (slug of MOCK_TENANTS); absent = the first one. */
  tenantSlug?: string;
}

export interface MockState {
  session?: MockSession;
  /** Password overrides (reset, invitation accept). */
  passwords: Record<string, string>;
  /** Accounts created by accepting an invitation. */
  users: Record<string, MockUser>;
  mfaEnrolled: string[];
  /** Accounts whose MFA was turned off through the API (overrides a seeded or enrolled factor). */
  mfaDisabled: string[];
  /** The current recovery-code set after an enrolment or a regeneration (default: the seed codes). */
  recoveryCodes?: string[];
  /** Failed re-authentications since the last success (the real API shares the login lockout). */
  reauthFailures: number;
  usedTokens: string[];
  usedRecoveryCodes: string[];
  revokedSessions: string[];
  challenges: Record<string, string>;
  pendingEnrolment: boolean;
  /**
   * The organisation is suspended (operator console, ED-58): like the real API, a right password and every
   * request of a session answer `403 tenant-inactive` (the session is kept). Set by the e2e tests.
   */
  suspended?: boolean;
  /** ED-84: the personal time zone of an account (`PATCH /v1/auth/me`), by email; missing or null = the organisation's. */
  timezones?: Record<string, string | null>;
  /** ED-98: the Google / Microsoft accounts linked in Account > Security, by the signed-in email. */
  federatedLinks?: Record<
    string,
    Array<{
      provider: 'google' | 'microsoft';
      email: string | null;
      linked_via: 'account' | 'verified_email' | 'signup';
      linked_at: string;
    }>
  >;
  /** ED-80: accounts that deleted themselves ("Delete my account"): they cannot sign in any more. */
  deletedAccounts?: string[];
}

const KEY = 'at-mock-state';

const ACME = MOCK_TENANTS[0].name;
/** The read permissions of every built-in role (mirrors `READ` in apps/api/src/auth/permissions.ts). */
const VIEWER_PERMISSIONS = [
  'asset:read',
  'catalog:read',
  'location:read',
  'person:read',
  'accessory:read',
  'consumable:read',
  'loaner:read',
  'repair:read',
  'import:read',
  'attachment:read',
  'company:read',
  'search:read',
  'department:read',
  // M5-LIC (ED-66): every built-in role reads licences (never their keys)
  'license:read',
];

export const SEED_USERS: Record<string, MockUser> = {
  [MOCK_ACCOUNTS.owner]: {
    id: '0190a6b2-0000-7000-8000-000000000001',
    email: MOCK_ACCOUNTS.owner,
    display_name: 'Alice Owner',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.mfaOwner]: {
    id: '0190a6b2-0000-7000-8000-000000000002',
    email: MOCK_ACCOUNTS.mfaOwner,
    display_name: 'Marco Secure',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: true,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.mfaEnforced]: {
    id: '0190a6b2-0000-7000-8000-000000000008',
    email: MOCK_ACCOUNTS.mfaEnforced,
    display_name: 'Enzo Enforced',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: true,
    mfaPolicy: true,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.viewer]: {
    id: '0190a6b2-0000-7000-8000-000000000003',
    email: MOCK_ACCOUNTS.viewer,
    display_name: 'Vera Viewer',
    role: 'viewer',
    permissions: VIEWER_PERMISSIONS,
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.manager]: {
    id: '0190a6b2-0000-7000-8000-000000000007',
    email: MOCK_ACCOUNTS.manager,
    display_name: 'Sam Lee',
    role: 'asset_manager',
    permissions: [
      ...VIEWER_PERMISSIONS,
      'asset:*',
      'catalog:manage',
      'location:manage',
      'person:manage',
      'accessory:manage',
      'accessory:checkout',
      'consumable:manage',
      'consumable:adjust',
      'repair:manage',
      'loaner:manage',
      'loaner:checkout',
      'import:run',
      'view:share',
      'export:run',
      'department:manage',
      'license:manage',
      'license:reveal',
      'attachment:write',
      'audit:read',
      'role:read',
      'user:read',
      'stocktake:read',
      'stocktake:manage',
      // M5-RPT (ED-72): the standard reports
      'report:read',
    ],
    mfa: false,
    tenantName: ACME,
  },
  // ED-51: the built-in Auditor role (stocktakes, but no asset edits); M5-RPT (ED-72): reads the
  // standard reports and exports them
  [MOCK_ACCOUNTS.auditor]: {
    id: '0190a6b2-0000-7000-8000-000000000013',
    email: MOCK_ACCOUNTS.auditor,
    display_name: 'Audrey Auditor',
    role: 'auditor',
    permissions: [
      ...VIEWER_PERMISSIONS,
      'audit:read',
      'user:read',
      'role:read',
      'stocktake:read',
      'stocktake:manage',
      'report:read',
      'export:run',
    ],
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.locked]: {
    id: '0190a6b2-0000-7000-8000-000000000004',
    email: MOCK_ACCOUNTS.locked,
    display_name: 'Locked Out',
    role: 'viewer',
    permissions: VIEWER_PERMISSIONS,
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.multiTenant]: {
    id: '0190a6b2-0000-7000-8000-000000000005',
    email: MOCK_ACCOUNTS.multiTenant,
    display_name: 'Maya Multi',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.mfaRequired]: {
    id: '0190a6b2-0000-7000-8000-000000000006',
    email: MOCK_ACCOUNTS.mfaRequired,
    display_name: 'Nina Newadmin',
    role: 'tenant_admin',
    permissions: ['*'],
    mfa: false,
    mfaRequired: true,
    tenantName: ACME,
  },
  // M2-LOC-03: the registry gives this account one location-scoped assignment (Room 101); the
  // effective permissions and the scope come from there (see `withScope` in scope.ts)
  [MOCK_ACCOUNTS.scopedTechnician]: {
    id: '0190a6b2-0000-7000-8000-000000000011',
    email: MOCK_ACCOUNTS.scopedTechnician,
    display_name: 'Theo Scoped',
    role: 'technician',
    permissions: VIEWER_PERMISSIONS,
    mfa: false,
    tenantName: ACME,
  },
  [MOCK_ACCOUNTS.scopedAdmin]: {
    id: '0190a6b2-0000-7000-8000-000000000012',
    email: MOCK_ACCOUNTS.scopedAdmin,
    display_name: 'Lara Local',
    role: 'tenant_admin',
    permissions: VIEWER_PERMISSIONS,
    mfa: false,
    tenantName: ACME,
  },
};

function fresh(): MockState {
  return {
    passwords: {},
    users: {},
    mfaEnrolled: [],
    mfaDisabled: [],
    reauthFailures: 0,
    usedTokens: [],
    usedRecoveryCodes: [],
    revokedSessions: [],
    challenges: {},
    pendingEnrolment: false,
  };
}

let memory: MockState | undefined;

export function loadState(): MockState {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = { ...fresh(), ...(JSON.parse(raw) as Partial<MockState>) };
      return memory;
    }
  } catch {
    // storage unavailable: fall back to memory
  }
  memory ??= fresh();
  return memory;
}

export function saveState(state: MockState): void {
  memory = state;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable: memory only
  }
}

export function updateState(change: (state: MockState) => void): MockState {
  const state = loadState();
  change(state);
  saveState(state);
  return state;
}

const resetHooks = new Set<() => void>();

/** Other mock stores (the registry) register here so one reset clears everything. */
export function onMockReset(hook: () => void): void {
  resetHooks.add(hook);
}

/** Back to the seed data (unit tests call this between cases). */
export function resetMockState(): void {
  memory = undefined;
  for (const hook of resetHooks) hook();
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

export function findUser(email: string): MockUser | undefined {
  const state = loadState();
  const key = email.trim().toLowerCase();
  const base = state.users[key] ?? SEED_USERS[key];
  if (!base || state.deletedAccounts?.includes(key)) return undefined;
  const mfa = !state.mfaDisabled.includes(key) && (base.mfa || state.mfaEnrolled.includes(key));
  return { ...base, mfa };
}

export function passwordFor(email: string): string | undefined {
  const key = email.trim().toLowerCase();
  const state = loadState();
  if (state.passwords[key]) return state.passwords[key];
  return SEED_USERS[key] ? MOCK_PASSWORD : undefined;
}

export function availableRecoveryCodes(): string[] {
  const { usedRecoveryCodes: used, recoveryCodes } = loadState();
  return (recoveryCodes ?? MOCK_RECOVERY_CODES).filter((code) => !used.includes(code));
}

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}
