import { HttpException } from '@nestjs/common';

/**
 * Error format of the public API (M1-PLAT-02): RFC 9457 `application/problem+json` with a stable
 * machine `code`, the request id and, for validation failures, `errors[]`
 * (docs/engineering/openapi.yaml: schemas `Problem` and `FieldError`).
 */
export const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8';

/** Default base of the `type` URIs; overridable (PROBLEM_TYPE_BASE) for a self-hosted install. */
export const DEFAULT_PROBLEM_TYPE_BASE = 'https://api.assettracker.test/problems';

export interface FieldError {
  /** JSON pointer into the request body (`/asset_tag`), `query:<name>` or `path:<name>`. */
  pointer: string;
  message: string;
  code?: string;
}

export interface ProblemBody {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  request_id?: string;
  errors?: FieldError[];
  /** RFC 9457 extension members (for example `usage`: counts of what blocks a delete). */
  [extension: string]: unknown;
}

/** Every stable problem code with its status and title. Codes are API surface: never rename one. */
export const PROBLEM_CATALOG = {
  'bad-request': { status: 400, title: 'Bad request' },
  'invalid-cursor': { status: 400, title: 'Invalid cursor' },
  // Mobile sign-in (M3-AUTH-01, ED-44; OAuth 2.0 token endpoint semantics)
  'invalid-grant': { status: 400, title: 'Invalid grant' },
  'invalid-client': { status: 400, title: 'Invalid client' },
  // Sign in with Google / Microsoft (ED-98): the callback is not the one this browser started, or it expired
  'federated-state-invalid': { status: 400, title: 'Sign-in not started here' },
  'idempotency-key-invalid': { status: 400, title: 'Invalid Idempotency-Key' },
  'idempotency-key-required': { status: 400, title: 'Idempotency-Key required' },
  unauthorized: { status: 401, title: 'Authentication required' },
  // Auth contract (openapi x-problem-codes, M1-AUTH). `mfa-invalid-code` is 401 on the login
  // challenge and 422 when confirming an enrolment (the throw site passes `status: 422`).
  'invalid-credentials': { status: 401, title: 'Invalid credentials' },
  'mfa-invalid-code': { status: 401, title: 'Invalid verification code' },
  'mfa-challenge-expired': { status: 401, title: 'MFA challenge expired' },
  'session-expired': { status: 401, title: 'Session expired' },
  // Mobile bearer tokens (M3-AUTH-01, ED-44)
  'access-token-expired': { status: 401, title: 'Access token expired' },
  'device-signed-out': { status: 401, title: 'Device signed out' },
  'refresh-token-reused': { status: 401, title: 'Refresh token reused' },
  // ED-98: the provider's code or ID token did not verify; no account is linked to the provider identity
  'federated-token-invalid': { status: 401, title: 'Sign-in could not be verified' },
  'federated-not-linked': { status: 401, title: 'No account linked' },
  forbidden: { status: 403, title: 'Forbidden' },
  'csrf-invalid': { status: 403, title: 'CSRF token invalid' },
  'mfa-enrolment-required': { status: 403, title: 'MFA enrolment required' },
  'mfa-required-by-policy': { status: 403, title: 'MFA is required by policy' },
  'reauth-failed': { status: 403, title: 'Re-authentication failed' },
  // Plans and self-service sign-up (M6-BILL-02, M6-TOPS-01; ED-77, ED-78)
  'plan-limit-reached': { status: 403, title: 'Plan limit reached' },
  'plan-feature': { status: 403, title: 'Not included in the plan' },
  'checkout-unavailable': { status: 403, title: 'Checkout not available' },
  // Plan limits (M6-TOPS-03; ED-81): the plan's storage is full (only a new upload is refused)
  'storage-limit-reached': { status: 403, title: 'Storage limit reached' },
  // Razorpay payments (M6-BILL-01, ED-79): a payment or webhook signature that does not verify; the provider failed
  'payment-verification-failed': { status: 400, title: 'Payment could not be verified' },
  'payment-provider-error': { status: 502, title: 'Payment provider not reachable' },
  // ED-98: Google or Microsoft could not be reached (their token endpoint or keys)
  'federated-provider-error': { status: 502, title: 'Sign-in provider not reachable' },
  // Payment providers of the operator console (ED-85): one still in use cannot be removed; a kind not built yet
  'provider-in-use': { status: 409, title: 'Payment provider in use' },
  'settings-not-ready': { status: 409, title: 'Settings not ready' },
  'provider-not-available': { status: 422, title: 'Payment provider not available yet' },
  'signup-disabled': { status: 403, title: 'Sign-up is closed' },
  // ED-98: a sign-up with Google or Microsoft needs an email the provider verified
  'federated-email-unverified': { status: 403, title: 'Email not verified by the provider' },
  'second-free-organisation': {
    status: 403,
    title: 'A second Free organisation needs a paid plan',
  },
  // ED-78 (2026-12-09): the phone's sign-in with the email and password of a sign-up not finished yet
  'signup-unfinished': { status: 403, title: 'Sign-up not finished' },
  // ED-78 (2026-12-09): the link must confirm (or set) the sign-up's password before it becomes a login's
  'signup-password-required': { status: 403, title: 'Confirm the password first' },
  // The organisation is suspended or being deleted (M1-TEN-07, ED-58): every sign-in and request of it.
  'tenant-inactive': { status: 403, title: 'Workspace not active' },
  // The support console (M6-TOPS-04, ED-82): a support session's limits, its end, and an operator without a grant
  'support-read-only': { status: 403, title: 'Support session is read-only' },
  'support-not-allowed': { status: 403, title: 'Not allowed in a support session' },
  'support-session-ended': { status: 401, title: 'Support session ended' },
  'support-access-not-granted': { status: 403, title: 'Support access not granted' },
  'not-found': { status: 404, title: 'Not found' },
  'token-invalid': { status: 404, title: 'Token invalid' },
  'invitation-not-found': { status: 404, title: 'Invitation not found' },
  'method-not-allowed': { status: 405, title: 'Method not allowed' },
  conflict: { status: 409, title: 'Conflict' },
  'cannot-revoke-current': { status: 409, title: 'Cannot revoke the current session' },
  // Files (M2-FILE-01): the upload has not reached the store yet.
  'upload-missing': { status: 409, title: 'Upload not found' },
  'mfa-already-enrolled': { status: 409, title: 'MFA already enrolled' },
  // ED-98: the provider identity is linked to another login, or the login has another one of the provider
  'federated-already-linked': { status: 409, title: 'Already linked' },
  // 0.8.3 (ED-88 amendment, AUDIT B.114): the payment's evidence places the customer in India, the payment is not in
  // INR: refunded in full, nothing activated (`reason`: card_issued_in_india, located_in_india)
  'payment-location-mismatch': { status: 409, title: 'Billing country does not match the payment' },
  // "Delete my account" (M6-MOBL-02, ED-80): the only active Administrator cannot delete their account
  'last-administrator': { status: 409, title: 'Last administrator' },
  // Custody (M2 wave 1; openapi x-problem-codes)
  'asset-already-checked-out': { status: 409, title: 'Asset already checked out' },
  'asset-not-checked-out': { status: 409, title: 'Asset is not checked out' },
  'asset-not-deployable': { status: 409, title: 'Asset cannot be checked out in its state' },
  // Loaner pools (ED-20; openapi x-problem-codes)
  'no-loaner-available': { status: 409, title: 'No loaner available' },
  'loan-limit-reached': { status: 409, title: 'Loan limit reached' },
  'loaner-pool-inactive': { status: 409, title: 'Loaner pool is switched off' },
  // Stocktakes (M3-STK-01, ED-51)
  'stocktake-closed': { status: 409, title: 'Stocktake is closed' },
  // Login link and custody undo (M2-USR-03, M2-UX-02; ED-22, ED-23)
  'person-already-linked': { status: 409, title: 'Person already has a login account' },
  'login-already-linked': { status: 409, title: 'Login account already has a person' },
  'login-person-in-use': { status: 409, title: "The login's own person still holds assets" },
  'undo-expired': { status: 409, title: 'Too late to undo' },
  'undo-asset-changed': { status: 409, title: 'The asset changed since the action' },
  'undo-not-possible': { status: 409, title: 'This action cannot be undone' },
  // Accessories and consumables (M2 wave 2; openapi x-problem-codes)
  'insufficient-stock': { status: 409, title: 'Not enough stock' },
  // Archive refused while units are on the shelf (AT-034, ED-67)
  'stock-on-hand': { status: 409, title: 'Stock still on hand' },
  // Licences (M5-LIC, ED-66)
  'integration-connection-missing': { status: 409, title: 'The connection is gone' },
  'no-free-seat': { status: 409, title: 'No free licence seat' },
  // Imports (M2 wave 3; openapi x-problem-codes)
  'import-stale-dry-run': { status: 409, title: 'The dry run is out of date' },
  'import-wrong-state': { status: 409, title: 'The import is not in a state that allows this' },
  'import-quota-exceeded': { status: 429, title: 'Too many imports are running' },
  'export-quota-exceeded': { status: 429, title: 'Too many exports are waiting' },
  'idempotency-key-in-flight': {
    status: 409,
    title: 'Request with this Idempotency-Key in flight',
  },
  'precondition-failed': { status: 412, title: 'Precondition failed' },
  'payload-too-large': { status: 413, title: 'Payload too large' },
  'token-expired': { status: 410, title: 'Token expired' },
  'invitation-expired': { status: 410, title: 'Invitation expired' },
  // V1.1-6 (ED-109): the receiver's e-mailed link (`reason`: expired, used, ended, answered; `ask`: whom to ask)
  'receipt-link-closed': { status: 410, title: 'Link no longer works' },
  'unsupported-media-type': { status: 415, title: 'Unsupported media type' },
  validation: { status: 422, title: 'Validation failed' },
  'idempotency-key-reuse': {
    status: 422,
    title: 'Idempotency-Key reused with a different request',
  },
  'app-update-required': { status: 426, title: 'Update the app' },
  'precondition-required': { status: 428, title: 'Precondition required' },
  'too-many-requests': { status: 429, title: 'Too many requests' },
  'account-locked': { status: 429, title: 'Account locked' },
  internal: { status: 500, title: 'Internal server error' },
  unavailable: { status: 503, title: 'Service unavailable' },
} as const;

export type ProblemCode = keyof typeof PROBLEM_CATALOG;

export interface ProblemInit {
  code: ProblemCode;
  /** Overrides the catalogue status for the few codes documented with two (`mfa-invalid-code`: 401 / 422). */
  status?: number;
  detail?: string;
  errors?: FieldError[];
  /** RFC 9457 extension members rendered next to the standard ones (never override them). */
  extensions?: Record<string, unknown>;
  /** Extra response headers (`Retry-After`, `WWW-Authenticate`, ...). */
  headers?: Record<string, string>;
}

/**
 * Throw this from any controller, pipe, guard or service to answer with a problem document. It
 * extends HttpException so Nest's own machinery (interceptors, `@Catch(HttpException)`) still sees
 * a normal HTTP error; the global filter renders it.
 */
export class ApiProblem extends HttpException {
  readonly code: ProblemCode;
  readonly detail?: string;
  readonly errors?: FieldError[];
  readonly extensions?: Record<string, unknown>;
  readonly extraHeaders: Record<string, string>;

  constructor(init: ProblemInit) {
    const { status: catalogStatus, title } = PROBLEM_CATALOG[init.code];
    const status = init.status ?? catalogStatus;
    super({ code: init.code, title, detail: init.detail, errors: init.errors }, status);
    this.code = init.code;
    this.detail = init.detail;
    this.errors = init.errors;
    this.extensions = init.extensions;
    this.extraHeaders = init.headers ?? {};
    this.message = init.detail ?? title;
  }
}

/** Shorthands used across the API. */
export const problem = {
  badRequest: (detail: string, errors?: FieldError[]) =>
    new ApiProblem({ code: 'bad-request', detail, errors }),
  validation: (errors: FieldError[], detail = 'The request body failed validation.') =>
    new ApiProblem({ code: 'validation', detail, errors }),
  notFound: (detail = 'The resource does not exist.') =>
    new ApiProblem({ code: 'not-found', detail }),
  conflict: (detail: string) => new ApiProblem({ code: 'conflict', detail }),
  unauthorized: (detail = 'Authentication is required.', scheme = 'Bearer') =>
    new ApiProblem({ code: 'unauthorized', detail, headers: { 'WWW-Authenticate': scheme } }),
  forbidden: (detail = 'You do not have permission to do this.') =>
    new ApiProblem({ code: 'forbidden', detail }),
  preconditionFailed: (detail: string) => new ApiProblem({ code: 'precondition-failed', detail }),
  preconditionRequired: (detail: string) =>
    new ApiProblem({ code: 'precondition-required', detail }),
};

/** Problem `code` for a status the framework produced on its own (404 route, 413 body, ...). */
export function codeForStatus(status: number): ProblemCode {
  switch (status) {
    case 400:
      return 'bad-request';
    case 401:
      return 'unauthorized';
    case 403:
      return 'forbidden';
    case 404:
      return 'not-found';
    case 405:
      return 'method-not-allowed';
    case 409:
      return 'conflict';
    case 412:
      return 'precondition-failed';
    case 413:
      return 'payload-too-large';
    case 415:
      return 'unsupported-media-type';
    case 422:
      return 'validation';
    case 428:
      return 'precondition-required';
    case 429:
      return 'too-many-requests';
    case 503:
      return 'unavailable';
    default:
      return status >= 500 ? 'internal' : 'bad-request';
  }
}

/** Builds the response document. `base` is the `type` URI prefix without a trailing slash. */
export function toProblemBody(
  code: ProblemCode,
  opts: {
    base?: string;
    detail?: string;
    errors?: FieldError[];
    requestId?: string;
    instance?: string;
    status?: number;
    title?: string;
    extensions?: Record<string, unknown>;
  } = {},
): ProblemBody {
  const entry = PROBLEM_CATALOG[code];
  return {
    ...(opts.extensions ?? {}),
    type: `${(opts.base ?? DEFAULT_PROBLEM_TYPE_BASE).replace(/\/+$/, '')}/${code}`,
    title: opts.title ?? entry.title,
    status: opts.status ?? entry.status,
    code,
    ...(opts.detail ? { detail: opts.detail } : {}),
    ...(opts.instance ? { instance: opts.instance } : {}),
    ...(opts.requestId ? { request_id: opts.requestId } : {}),
    ...(opts.errors && opts.errors.length > 0 ? { errors: opts.errors } : {}),
  };
}
