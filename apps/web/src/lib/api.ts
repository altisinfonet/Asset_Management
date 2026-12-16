import {
  ApiError,
  createTypedClient,
  ETagStore,
  ifMatch,
  type TypedClient,
} from '@assettracker/api-client';
import type { TranslationKey } from '@/i18n/messages/en';
import { getCsrfToken } from '@/lib/auth/http';
import {
  reportMfaEnrolmentRequired,
  reportPlanLimit,
  reportTenantInactive,
  reportUnauthorized,
} from '@/lib/auth/session-events';

export { ETagStore, ifMatch };

/** The per-request middleware type of the generated client (openapi-fetch's `Middleware`). */
type Middleware = Parameters<TypedClient['use']>[0];

/**
 * Takes the `Idempotency-Key` off one request. The client adds a key to every write outside
 * `/v1/auth/`, but the operations whose answer holds a secret or a connection result (marked
 * `@NoIdempotencyKey()` in the API: API key create, webhook create and rotate-secret, the Snipe-IT
 * connection test) refuse one with `400 idempotency-key-invalid`. Every call to them passes this.
 * The mock API refuses the key on the same operations (src/mocks/no-idempotency-key.ts), and a test
 * checks that list against the API's controllers.
 */
export const withoutIdempotencyKey: Middleware = {
  onRequest({ request }) {
    request.headers.delete('idempotency-key');
  },
};

/**
 * Thin web wrapper around `@assettracker/api-client`.
 *
 *  - same-origin only: the base URL is empty, so no API URL is baked into the bundle (CloudFront
 *    and Caddy route `/v1` to the API; the dev server proxies it);
 *  - records ETags per resource so writes can send `If-Match` (optimistic concurrency);
 *  - turns every failure into a typed `UiError` (RFC 9457 problem+json) carrying the request id,
 *    which error toasts display so support can find the request.
 */

/** RFC 9457 problem details as returned by the API (`request_id` is also in `X-Request-Id`). */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  request_id?: string;
  errors?: Array<{ pointer: string; message: string; code?: string }>;
  /** On a `409` that refuses to delete or change something still in use: what references it. */
  usage?: Record<string, number>;
  /** Extension members of `403 plan-limit-reached` / `plan-feature` (ED-77). */
  limit_type?: string;
  limit?: number;
  current?: number;
  plan?: string;
  feature?: string;
  /** 0.8.3: `409 payment-location-mismatch`: why the payment was refused. */
  reason?: string;
}

export type ApiErrorKind =
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'stale'
  | 'precondition_required'
  | 'rate_limited'
  | 'validation'
  | 'server'
  | 'unknown';

export interface FieldError {
  pointer: string;
  message: string;
  /** Machine code of the complaint (`duplicate`, `not-found`, `wrong-owner`, `type-not-allowed` ...). */
  code?: string;
}

export interface UiError {
  kind: ApiErrorKind;
  status?: number;
  /** Stable machine code from the API (`code` in the problem body). */
  code?: string;
  /** Catalogue key for a user-safe message. */
  messageKey: TranslationKey;
  requestId?: string;
  /** The problem's human-readable `detail` (for example "Used by 3 assets"), when it sent one. */
  detail?: string;
  /** Counts of what still references the record, from a `409` (`usage` in the problem), e.g. `{ assets: 12 }`. */
  usage?: Record<string, number>;
  /** What the plan refused (`403 plan-limit-reached`, `storage-limit-reached` or `plan-feature`, ED-77, ED-81). */
  planLimit?: PlanLimitInfo;
  /** 0.8.3: `409 payment-location-mismatch`: why the payment was refused (`card_issued_in_india`, `located_in_india`). */
  locationRefusal?: string;
  fieldErrors: FieldError[];
}

/** The plan's refusal: which limit and how much it allows, or which feature it lacks. */
export interface PlanLimitInfo {
  code: 'plan-limit-reached' | 'plan-feature' | 'storage-limit-reached';
  limitType?: 'assets' | 'users' | 'licenses' | 'storage';
  limit?: number;
  current?: number;
  plan?: string;
  feature?: string;
}

/** Problem codes of the plan (ED-77): a limit reached, or a module or feature not in the plan. */
export const PLAN_LIMIT_REACHED = 'plan-limit-reached';
export const PLAN_FEATURE = 'plan-feature';
/** ED-81: the plan's storage for files is full (only a new upload is refused). */
export const STORAGE_LIMIT_REACHED = 'storage-limit-reached';

function planLimitOf(problem: ProblemDetails | undefined): PlanLimitInfo | undefined {
  if (
    problem?.code !== PLAN_LIMIT_REACHED &&
    problem?.code !== PLAN_FEATURE &&
    problem?.code !== STORAGE_LIMIT_REACHED
  )
    return undefined;
  const limitType =
    problem.limit_type === 'assets' ||
    problem.limit_type === 'users' ||
    problem.limit_type === 'licenses' ||
    problem.limit_type === 'storage'
      ? problem.limit_type
      : problem.code === STORAGE_LIMIT_REACHED
        ? 'storage'
        : undefined;
  return {
    code: problem.code,
    ...(limitType ? { limitType } : {}),
    ...(typeof problem.limit === 'number' ? { limit: problem.limit } : {}),
    ...(typeof problem.current === 'number' ? { current: problem.current } : {}),
    ...(typeof problem.plan === 'string' ? { plan: problem.plan } : {}),
    ...(typeof problem.feature === 'string' ? { feature: problem.feature } : {}),
  };
}

const KIND_BY_STATUS: Record<number, [ApiErrorKind, TranslationKey]> = {
  401: ['unauthorized', 'error.unauthorized'],
  403: ['forbidden', 'error.forbidden'],
  404: ['not_found', 'error.notFound'],
  409: ['conflict', 'error.conflict'],
  412: ['stale', 'error.stale'],
  422: ['validation', 'error.validation'],
  400: ['validation', 'error.validation'],
  428: ['precondition_required', 'error.preconditionRequired'],
  429: ['rate_limited', 'error.rateLimited'],
};

/**
 * Problem code of the `403` a suspended (or deleted) organisation answers to its sign-in and to every
 * request of its sessions (ED-58, B.60). It has its own sentence: "This workspace is not active.".
 */
export const TENANT_INACTIVE = 'tenant-inactive';

function isProblem(body: unknown): body is ProblemDetails {
  return typeof body === 'object' && body !== null;
}

/** Keeps only positive integer counts of a problem's `usage` member. */
function usageOf(value: unknown): Record<string, number> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const entries = Object.entries(value).filter(
    (e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0,
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Map any thrown value from an API call to a `UiError`. Never throws. */
export function toUiError(err: unknown, headerRequestId?: string): UiError {
  if (err instanceof ApiError) {
    const [kind, messageKey] =
      KIND_BY_STATUS[err.status] ??
      (err.status >= 500
        ? (['server', 'error.server'] as const)
        : (['unknown', 'error.unknown'] as const));
    const problem = isProblem(err.body) ? err.body : undefined;
    return {
      kind,
      status: err.status,
      code: problem?.code,
      messageKey:
        err.status === 403 && problem?.code === TENANT_INACTIVE
          ? 'error.tenantInactive'
          : err.status === 403 && problem?.code === 'support-read-only'
            ? 'support.error.readOnly'
            : err.status === 403 && problem?.code === 'support-not-allowed'
              ? 'support.error.notAllowed'
              : messageKey,
      requestId: problem?.request_id ?? headerRequestId,
      detail: typeof problem?.detail === 'string' ? problem.detail : undefined,
      usage: usageOf(problem?.usage),
      ...(planLimitOf(problem) ? { planLimit: planLimitOf(problem) } : {}),
      ...(problem?.code === 'payment-location-mismatch'
        ? {
            locationRefusal:
              typeof problem.reason === 'string' ? problem.reason : 'located_in_india',
          }
        : {}),
      fieldErrors: Array.isArray(problem?.errors) ? problem.errors : [],
    };
  }
  // fetch() rejects with a TypeError when the network or the server is unreachable.
  if (err instanceof TypeError) {
    return { kind: 'network', messageKey: 'error.network', fieldErrors: [] };
  }
  return { kind: 'unknown', messageKey: 'error.unknown', fieldErrors: [] };
}

export interface WebApi {
  /** The typed REST client generated from docs/engineering/openapi.yaml. */
  http: TypedClient;
  etags: ETagStore;
  /** Convert a thrown value to a `UiError`, filling the request id from the last failed response. */
  toUiError: (err: unknown) => UiError;
}

/**
 * Endpoints whose `401` is an expected answer (wrong password, session bootstrap, sign-out), not
 * an ended session, so it is not broadcast to the auth provider.
 */
const EXPECTED_401 = /^\/v1\/auth\/(login|logout|me|mfa\/verify|password\/|invitations)/;

export function createWebApi(fetchImpl?: typeof fetch): WebApi {
  const etags = new ETagStore();
  return {
    http: createTypedClient({
      fetch: fetchImpl,
      etags,
      getCsrfToken,
      onResponse: ({ pathname, response, problemCode }) => {
        // An ended session answers 401 anywhere; the auth provider reacts.
        if (response.status === 401 && !EXPECTED_401.test(pathname)) reportUnauthorized();
        // A limited session (tenant requires MFA, user not enrolled) answers 403 everywhere else.
        if (response.status === 403 && problemCode === 'mfa-enrolment-required') {
          reportMfaEnrolmentRequired();
        }
        // The organisation was suspended while the app was open (ED-58): the session is kept, but nothing works.
        if (response.status === 403 && problemCode === TENANT_INACTIVE) reportTenantInactive();
        // ED-77: the plan allows no more; the banner reads the plan again and says what to do.
        if (
          response.status === 403 &&
          (problemCode === PLAN_LIMIT_REACHED || problemCode === STORAGE_LIMIT_REACHED)
        )
          reportPlanLimit();
      },
    }),
    etags,
    toUiError: (err) => toUiError(err, etags.failedRequestId),
  };
}

let singleton: WebApi | undefined;

/** The app-wide API instance (created lazily so importing this module never touches the network). */
export function getApi(): WebApi {
  singleton ??= createWebApi();
  return singleton;
}
