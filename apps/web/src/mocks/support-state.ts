import type { components } from '@axemtra/api-client';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from './fixtures';
import { MOCK_ORGANISATIONS } from './operator-state';
import { PERMISSIONS } from './scope';
import { onMockReset, type MockSession } from './state';

/**
 * State of the mock support console (M6-TOPS-04, ED-82), shared by the tenant app (Settings > Support
 * access of Acme Schools) and the operator console: the grants, the support sessions and what each did,
 * and the support session this browser is in (what the `__Host-at_support` cookie would be). Mirrored to
 * `localStorage` so a full page load (the console opening the app) keeps it. Mock-only.
 */
type S = components['schemas'];
export type MockSupportGrant = S['SupportGrant'];
export type MockSupportSession = S['SupportSessionSummary'];
export type MockSupportActivity = S['SupportActivity'];

export interface MockSupportPrincipal {
  sessionId: string;
  level: MockSupportGrant['level'];
  reason: string;
  expiresAt: string;
  /** The tenant session the support session shadows (restored when it ends; absent = none). */
  previous?: MockSession;
}

export interface SupportMockState {
  /** Newest first. */
  grants: MockSupportGrant[];
  /** Newest first. */
  sessions: MockSupportSession[];
  /** By session id, newest first. */
  activity: Record<string, MockSupportActivity[]>;
  /** The support session this browser is in. */
  current?: MockSupportPrincipal;
}

const KEY = 'at-mock-support';

/** The support access is Acme Schools' (the organisation the tenant mock signs in to). */
export const SUPPORT_ORGANISATION = {
  id: MOCK_ORGANISATIONS.acme,
  name: 'Acme Schools',
} as const;

/** The Administrator a support session acts for (the grants are hers). */
export const SUPPORT_GRANTOR = {
  id: '0190a6b2-0000-7000-8000-000000000001',
  email: MOCK_ACCOUNTS.owner,
  display_name: 'Alice Owner',
} as const;

/** What a support session may never do, whatever the grant (the deny-list of ED-82). */
export const SUPPORT_DENIED_PERMISSIONS = [
  'apikey:manage',
  'audit:read',
  'export:run',
  'integration:manage',
  'license:reveal',
  'notification:manage',
  'organisation:manage',
  'user:manage',
  'webhook:manage',
] as const;

/** The permissions of a support session (the Administrator's, without the deny-list). */
export const SUPPORT_PERMISSIONS: readonly string[] = PERMISSIONS.filter(
  (p) => !(SUPPORT_DENIED_PERMISSIONS as readonly string[]).includes(p),
);

/** The longest a support session lasts (`SUPPORT_SESSION_MINUTES`). */
export const SUPPORT_SESSION_MINUTES = 60;

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function seed(): SupportMockState {
  // an earlier grant that expired; no support session yet (the operator console's tables stay as they were)
  return {
    grants: [
      {
        id: '0190a6b2-0000-7000-8000-00000000d001',
        level: 'read_only',
        duration: '24h',
        note: 'HD-2104: import of the spring laptops',
        granted_by: { id: SUPPORT_GRANTOR.id, display_name: SUPPORT_GRANTOR.display_name },
        granted_at: ago(3 * 24 * 60),
        expires_at: ago(2 * 24 * 60),
        ended_at: ago(2 * 24 * 60),
        end_reason: 'expired',
        ended_by: null,
        status: 'expired',
      },
    ],
    sessions: [],
    activity: {},
  };
}

let memory: SupportMockState | undefined;

export function supportState(): SupportMockState {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as SupportMockState;
      return memory;
    }
  } catch {
    // storage unavailable: memory only
  }
  memory ??= seed();
  return memory;
}

export function mutateSupport<T>(change: (state: SupportMockState) => T): T {
  const state = supportState();
  const result = change(state);
  memory = state;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage unavailable: memory only
  }
  return result;
}

export function resetSupportState(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetSupportState);

/** A grant's status now (a grant past its end is expired even before the scheduler records it). */
export function grantStatus(grant: MockSupportGrant): MockSupportGrant['status'] {
  if (grant.status !== 'active') return grant.status;
  return new Date(grant.expires_at).getTime() <= Date.now() ? 'expired' : 'active';
}

/** The grant in force, if any. */
export function activeGrant(state: SupportMockState = supportState()): MockSupportGrant | null {
  return state.grants.find((g) => grantStatus(g) === 'active') ?? null;
}

/** The support session this browser is in, while it lasts and its grant is in force. */
export function currentSupport(): MockSupportPrincipal | null {
  const state = supportState();
  const current = state.current;
  if (!current) return null;
  const session = state.sessions.find((s) => s.id === current.sessionId);
  if (!session || session.ended_at) return null;
  if (new Date(current.expiresAt).getTime() <= Date.now()) return null;
  if (!activeGrant(state)) return null;
  return current;
}

let counter = 0;
export function supportId(): string {
  counter += 1;
  const hex = (Date.now().toString(16) + counter.toString(16).padStart(4, '0')).slice(-12);
  return `0190a6b2-0000-7000-8000-${hex.padStart(12, '0')}`;
}

/** Records one entry of a support session's activity (what the organisation's audit log would hold). */
export function recordActivity(
  sessionId: string,
  entry: Partial<MockSupportActivity> & Pick<MockSupportActivity, 'action'>,
): void {
  mutateSupport((state) => {
    const list = (state.activity[sessionId] ??= []);
    list.unshift({
      id: supportId(),
      at: new Date().toISOString(),
      entity_type: 'support_session',
      entity_id: sessionId,
      method: null,
      path: null,
      status: null,
      refused: null,
      ...entry,
    });
  });
}

/** Operator display name and email used in the support principal. */
export const SUPPORT_OPERATOR = {
  name: MOCK_OPERATOR.displayName,
  email: MOCK_OPERATOR.email,
} as const;
