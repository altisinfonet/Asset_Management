/**
 * Accounts, codes and tokens of the mock API. Dependency-free on purpose: unit tests, the
 * Playwright specs and the dev UI all import this one file, so the demo credentials live in
 * exactly one place. Mock-only; none of this exists in the production bundle.
 */

export const MOCK_PASSWORD = 'correct horse battery staple';
/** The mock accepts this TOTP code for every account (and for enrolment). */
export const MOCK_TOTP_CODE = '123456';
export const MOCK_SECRET = 'JBSWY3DPEHPK3PXP';

export const MOCK_RECOVERY_CODES = ['RCVR-1111-AAAA', 'RCVR-2222-BBBB', 'RCVR-3333-CCCC'];
export const MOCK_NEW_RECOVERY_CODES = [
  'K7QD-4M2X',
  'P9TR-8WLC',
  'H3NB-6VZE',
  'X5JF-2YAG',
  'D8UM-7SKQ',
  'R4CW-9BTH',
  'L2EA-5NPV',
  'Z6GS-3DXJ',
  'T1OY-8FRM',
  'B9KI-4CQU',
];

/** What `POST /v1/auth/mfa/recovery-codes/regenerate` returns (distinct from the enrolment set). */
export const MOCK_REGENERATED_RECOVERY_CODES = [
  'W2PA-7HNX',
  'C8VK-3MZD',
  'F5QT-9RJB',
  'Y4LS-6GEU',
  'N7XD-2KAW',
  'J3BH-8TCP',
  'S9ZM-5VQF',
  'E6RG-4NYL',
  'U2WK-7DHX',
  'M8AT-3PSC',
];

export const MOCK_ACCOUNTS = {
  /** Owner, no MFA: login goes straight to the dashboard. */
  owner: 'alice@example.org',
  /** Owner with TOTP enrolled: login asks for a code (123456) or a recovery code. */
  mfaOwner: 'mfa@example.org',
  /** Owner with TOTP whose organisation enforces MFA: "Turn off" answers 403 `mfa-required-by-policy`. */
  mfaEnforced: 'enforced@example.org',
  /** Asset Manager: manages assets and the catalogue, but cannot see Users. */
  manager: 'manager@example.org',
  /** Read-only role: no Settings in the navigation, 403 screens on admin pages. */
  viewer: 'viewer@example.org',
  /** Answers 429 with `Retry-After: 90`. */
  locked: 'locked@example.org',
  /** Exists in two organisations: login answers `tenant_selection_required`. */
  multiTenant: 'multi@example.org',
  /** The organisation requires MFA: after login the session is limited until enrolment. */
  mfaRequired: 'needs-mfa@example.org',
  /**
   * Technician limited to Room 101 (M2-LOC-03): `location_scope` names the room, and the lists show
   * only what is inside it.
   */
  scopedTechnician: 'theo.scoped@example.org',
  /**
   * Administrator limited to Main building (M2-LOC-03): a location administrator without the org-only
   * permissions (no Users, roles, catalogue or notification rules), who must give every new record a
   * location inside the building.
   */
  scopedAdmin: 'lara.local@example.org',
  /**
   * Auditor (ED-51): reads everything and runs stocktakes, but cannot edit assets, so a stocktake is
   * completed with Ignore only; reads the standard reports and exports them (M5-RPT, ED-72).
   */
  auditor: 'audrey.auditor@example.org',
} as const;

export const MOCK_TENANTS = [
  { slug: 'acme-schools', name: 'Acme Schools' },
  { slug: 'globex-clinics', name: 'Globex Clinics' },
] as const;

/**
 * M4-TOPS-02 (ED-59): the organisations each email can be signed in to (Switch organisation). The
 * multi-organisation account has TOTP on its Globex login only, so switching there asks for the code
 * (123456) and switching back does not. Every other account has one organisation (no Switch entry).
 */
export const MOCK_ORGANISATION_LOGINS: Record<
  string,
  ReadonlyArray<{ slug: string; mfa: boolean }>
> = {
  [MOCK_ACCOUNTS.multiTenant]: [
    { slug: MOCK_TENANTS[0].slug, mfa: false },
    { slug: MOCK_TENANTS[1].slug, mfa: true },
  ],
};

export const MOCK_INVITATIONS = {
  valid: 'inv-valid',
  /** The organisation requires MFA, so accepting leads to the enrolment screen. */
  mfaRequired: 'inv-mfa',
  expired: 'inv-expired',
  /**
   * M4-TOPS-03: the first owner of a fresh organisation ("Riverside School"), invited by the operator
   * console. After accepting, the dashboard takes them to the set-up guide.
   */
  owner: 'inv-owner',
} as const;

/** The organisation of `MOCK_INVITATIONS.owner`: brand new, so its set-up guide is open. */
export const MOCK_FRESH_TENANT = 'Riverside School';

/** M6-MOBL-02 (ED-80): the links of the account deletion mails (`/account-deletion/confirm|cancel?token=`). */
export const MOCK_DELETION_TOKENS = {
  /** Globex's login of the multi-organisation account: asks for its code (123456), then deletes it. */
  confirm: 'del-confirm',
  confirmExpired: 'del-confirm-expired',
  confirmLastAdmin: 'del-confirm-last-admin',
  cancel: 'del-cancel',
  cancelExpired: 'del-cancel-expired',
} as const;

export const MOCK_RESET_TOKENS = {
  valid: 'reset-valid',
  expired: 'reset-expired',
} as const;

/** A password the mock rejects as breached (server-side validation example). */
export const MOCK_BREACHED_PASSWORD = 'password1234';

/** A password the mock rejects as a short repeated pattern (AT-015, the API's `repetitive` field code). */
export const MOCK_REPETITIVE_PASSWORD = 'Aa1!Aa1!Aa1!';

/**
 * The operator console's account (M4-TOPS-01): our own staff, never a tenant login. The mock accepts
 * `code` as the authenticator code; `lockedEmail` answers 429 with `Retry-After: 90`.
 */
export const MOCK_OPERATOR = {
  email: 'operator@assettracker.test',
  password: 'operator console passphrase',
  code: '123456',
  displayName: 'Olivia Operator',
  lockedEmail: 'locked.operator@assettracker.test',
} as const;

/**
 * The Snipe-IT importer (M5-SNIPE, ED-71): the API token the mock Snipe-IT accepts (at any https address
 * that is not on a private network), and one whose run fails once half way through reading (a timeout)
 * so Resume can be tried. Any other token is refused (`unauthorized`).
 */
export const MOCK_SNIPE_TOKEN = 'DEMO-SNIPE-TOKEN';
export const MOCK_SNIPE_FLAKY_TOKEN = 'DEMO-SNIPE-FLAKY';
/** A source that sends more than one import may hold (security review 2026-12-16): the run fails at the limit. */
export const MOCK_SNIPE_FLOOD_TOKEN = 'DEMO-SNIPE-FLOOD';

/**
 * M5-HOOK (ED-74): the seeded webhook endpoints (stable ids, so specs can open them): Helpdesk sync
 * (active) and Old CRM (paused after failures); the dead delivery of the helpdesk endpoint, its
 * successful replay and the one waiting for a retry.
 */
export const MOCK_WEBHOOK_IDS = {
  helpdesk: '0190a6b2-00ee-7000-8000-000000000001',
  crm: '0190a6b2-00ee-7000-8000-000000000002',
  dead: '0190a6b2-00ef-7000-8000-000000000001',
  replay: '0190a6b2-00ef-7000-8000-000000000002',
  retrying: '0190a6b2-00ef-7000-8000-000000000003',
} as const;

/** M5-API-01 (ED-75): the seeded API keys of the mock (`api-key-handlers.ts`). */
export const MOCK_API_KEY_IDS = {
  helpdesk: '0190a6b2-00f1-7000-8000-000000000001',
  kiosk: '0190a6b2-00f1-7000-8000-000000000002',
  revoked: '0190a6b2-00f1-7000-8000-000000000003',
  disabled: '0190a6b2-00f1-7000-8000-000000000004',
  limited: '0190a6b2-00f1-7000-8000-000000000005',
} as const;

/**
 * Self-service sign-up links of the mock (ED-78): `valid` creates the organisation and signs its owner in,
 * `second` answers `403 second-free-organisation` (the email already has a Free organisation), `expired`
 * `410`; anything else is `404`.
 */
export const MOCK_SIGNUP_TOKENS = {
  valid: 'signup-valid',
  second: 'signup-second',
  invited: 'signup-invited',
  expired: 'signup-expired',
  /**
   * A link whose password nobody confirmed yet (2026-12-09): the page asks for it first; the right one is
   * {@link MOCK_SIGNUP_LINK_PASSWORD}, or a new one can be set.
   */
  password: 'signup-password',
  /** The token of a sign-in that resumed a confirmed sign-up (`MOCK_PENDING_SIGNUP.confirmed`). */
  resume: 'rs.mock-resume-token',
} as const;

/**
 * Sign-ups not finished yet (ED-78, 2026-12-09): signing in with one of these emails and
 * {@link MOCK_PENDING_SIGNUP.password} answers "confirm your email" (`unconfirmed`) or the "Create
 * your organisation" step with the token {@link MOCK_SIGNUP_TOKENS.resume} (`confirmed`).
 */
export const MOCK_PENDING_SIGNUP = {
  unconfirmed: 'unconfirmed@example.org',
  confirmed: 'unfinished@example.org',
  password: 'Unfinished sign-up passphrase',
} as const;

/** The password chosen at sign-up behind {@link MOCK_SIGNUP_TOKENS.password}. */
export const MOCK_SIGNUP_LINK_PASSWORD = 'The passphrase I chose';

/** A sign-up of this email answers `429` (too many sign-ups today). */
export const MOCK_SIGNUP_TOO_MANY = 'toomany@example.org';
