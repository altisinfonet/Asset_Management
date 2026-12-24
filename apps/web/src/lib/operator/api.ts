import { browserCountry } from '@/lib/country';
import { browserTimeZone } from '@/lib/time-zone';
import {
  ApiError,
  createTypedClient,
  type components,
  type paths,
  type TypedClient,
} from '@axemtra/api-client';
import { toUiError, type UiError } from '@/lib/api';
import type { OperatorAuditFilters } from './audit-view';

/**
 * The operator console's own API wrapper (M4-TOPS-01, ED-58). Deliberately separate from the tenant
 * client in `lib/api.ts`:
 *
 *  - its own CSRF token memory: the operator session's `csrf_token`, never the tenant one;
 *  - no `reportUnauthorized` on a `401`: an operator session ending must not sign anybody out of
 *    the tenant app (the operator screens handle their own 401 by going back to the sign-in);
 *  - errors are still `UiError`s through the shared `toUiError`.
 */
export type Operator = components['schemas']['Operator'];
export type OperatorSession = components['schemas']['OperatorSession'];
export type OperatorOrganisation = components['schemas']['OperatorOrganisation'];
export type OperatorOrganisationList = components['schemas']['OperatorOrganisationList'];
/** The search, filters, sort and page of the organisation list (0.6.7). */
export type OperatorOrganisationQuery = NonNullable<
  paths['/v1/operator/organisations']['get']['parameters']['query']
>;
export type OperatorOrganisationCreate = components['schemas']['OperatorOrganisationCreate'];
export type OperatorAuditEvent = components['schemas']['OperatorAuditEvent'];
export type OperatorAuditEventList = components['schemas']['OperatorAuditEventList'];
export type OperatorPlanDetail = components['schemas']['OperatorPlanDetail'];
export type OperatorPlanUpdate = components['schemas']['OperatorPlanUpdate'];
/** 0.7.2: a paid payment of the organisation with its refunds, and a refund made from the console. */
export type OperatorPayment = components['schemas']['OperatorPayment'];
export type OperatorRefund = components['schemas']['OperatorRefund'];
export type OperatorRefundCreate = components['schemas']['OperatorRefundCreate'];
export type OperatorRefundResult = components['schemas']['OperatorRefundResult'];
/** ED-110: the newest demo data reset of the sales demo organisation. */
export type OperatorDemoReset = components['schemas']['OperatorDemoReset'];
export type OperatorFunnel = components['schemas']['OperatorFunnel'];
export type OperatorUnfinishedSignup = components['schemas']['OperatorUnfinishedSignup'];
export type OperatorUnfinishedSignupList = components['schemas']['OperatorUnfinishedSignupList'];

let operatorCsrf: string | undefined;

/** Remember the operator CSRF token (sign-in, `me`); cleared on sign-out. */
export function setOperatorCsrfToken(token: string | undefined): void {
  operatorCsrf = token;
}

export function getOperatorCsrfToken(): string | undefined {
  return operatorCsrf;
}

let failedRequestId: string | undefined;
let client: TypedClient | undefined;

function http(): TypedClient {
  client ??= createTypedClient({
    getCsrfToken: getOperatorCsrfToken,
    onResponse: ({ response }) => {
      failedRequestId = response.ok
        ? undefined
        : (response.headers.get('x-request-id') ?? undefined);
    },
  });
  return client;
}

/** The console's typed client, for the console's own feature modules (the support console, ED-82). */
export const operatorHttp = (): TypedClient => http();

/** Any thrown value of an operator call as a `UiError` (with the request id of the failed answer). */
export function toOperatorError(err: unknown): UiError {
  return toUiError(err, failedRequestId);
}

export const operatorApi = {
  async me(signal?: AbortSignal): Promise<OperatorSession> {
    const { data } = await http().GET('/v1/operator/auth/me', { signal });
    const session = data as OperatorSession;
    setOperatorCsrfToken(session.csrf_token);
    return session;
  },

  async login(body: { email: string; password: string; code: string }): Promise<OperatorSession> {
    const { data } = await http().POST('/v1/operator/auth/login', { body });
    const session = data as OperatorSession;
    setOperatorCsrfToken(session.csrf_token);
    return session;
  },

  async logout(): Promise<void> {
    try {
      await http().POST('/v1/operator/auth/logout');
    } finally {
      setOperatorCsrfToken(undefined);
    }
  },

  /**
   * The organisations by name, slug or owner email, newest first: the first 200 (the audit log's
   * organisation filter). The Organisations screen pages through them with {@link organisationList}.
   */
  async organisations(q?: string, signal?: AbortSignal): Promise<OperatorOrganisation[]> {
    const term = q?.trim();
    return (
      await operatorApi.organisationList({ limit: 200, ...(term ? { q: term } : {}) }, signal)
    ).data;
  },

  /** One page of the organisations, searched, filtered and sorted on the server (0.6.7). */
  async organisationList(
    query: OperatorOrganisationQuery = {},
    signal?: AbortSignal,
  ): Promise<OperatorOrganisationList> {
    const { data } = await http().GET('/v1/operator/organisations', {
      params: { query },
      signal,
    });
    return data as OperatorOrganisationList;
  },

  async createOrganisation(body: OperatorOrganisationCreate): Promise<OperatorOrganisation> {
    // ED-84: the organisation starts on the operator's browser zone unless the caller chose one; ED-86: its country
    const zone = browserTimeZone();
    const country = browserCountry();
    const { data } = await http().POST('/v1/operator/organisations', {
      body: { ...(zone ? { time_zone: zone } : {}), ...(country ? { country } : {}), ...body },
    });
    return data as OperatorOrganisation;
  },

  async resendInvitation(id: string): Promise<void> {
    await http().POST('/v1/operator/organisations/{id}/resend-invitation', {
      params: { path: { id } },
    });
  },

  async suspend(id: string, reason?: string): Promise<OperatorOrganisation> {
    const { data } = await http().POST('/v1/operator/organisations/{id}/suspend', {
      params: { path: { id } },
      body: reason ? { reason } : {},
    });
    return data as OperatorOrganisation;
  },

  async reactivate(id: string, reason?: string): Promise<OperatorOrganisation> {
    const { data } = await http().POST('/v1/operator/organisations/{id}/reactivate', {
      params: { path: { id } },
      body: reason ? { reason } : {},
    });
    return data as OperatorOrganisation;
  },

  /** Cancel organisation... (M6-TOPS-02, ED-94): refused like a suspension, purged after the window. */
  async cancel(id: string, reason: string, retentionDays?: number): Promise<OperatorOrganisation> {
    const { data } = await http().POST('/v1/operator/organisations/{id}/cancel', {
      params: { path: { id } },
      body: retentionDays ? { reason, retention_days: retentionDays } : { reason },
    });
    return data as OperatorOrganisation;
  },

  /** Undo cancel...: the purge is called off, the organisation goes back to its earlier status. */
  async undoCancel(id: string, reason?: string): Promise<OperatorOrganisation> {
    const { data } = await http().POST('/v1/operator/organisations/{id}/undo-cancel', {
      params: { path: { id } },
      body: reason ? { reason } : {},
    });
    return data as OperatorOrganisation;
  },

  /** Legal hold... (ED-94): nothing of the organisation is purged or cleaned up while it is on hold. */
  async legalHold(id: string, hold: boolean, reason?: string): Promise<OperatorOrganisation> {
    const { data } = await http().PUT('/v1/operator/organisations/{id}/legal-hold', {
      params: { path: { id } },
      body: reason ? { hold, reason } : { hold },
    });
    return data as OperatorOrganisation;
  },

  /** ED-110: queue the reset of the sales demo organisation; the scheduler runs it. */
  async requestDemoReset(id: string): Promise<OperatorDemoReset> {
    const { data } = await http().POST('/v1/operator/organisations/{id}/demo-reset', {
      params: { path: { id } },
    });
    return data as OperatorDemoReset;
  },

  async demoResetStatus(id: string, signal?: AbortSignal): Promise<OperatorDemoReset> {
    const { data } = await http().GET('/v1/operator/organisations/{id}/demo-reset', {
      params: { path: { id } },
      signal,
    });
    return data as OperatorDemoReset;
  },

  /** The Plan action (M6-BILL-05, ED-77): the organisation's plan settings. */
  async plan(id: string, signal?: AbortSignal): Promise<OperatorPlanDetail> {
    const { data } = await http().GET('/v1/operator/organisations/{id}/plan', {
      params: { path: { id } },
      signal,
    });
    return data as OperatorPlanDetail;
  },

  async setPlan(id: string, body: OperatorPlanUpdate): Promise<OperatorPlanDetail> {
    const { data } = await http().PUT('/v1/operator/organisations/{id}/plan', {
      params: { path: { id } },
      body,
    });
    return data as OperatorPlanDetail;
  },

  /**
   * 0.7.2: Refund... a paid payment through the provider that took it (with the GST credit note); needs the
   * authenticator code again. `idempotency_key`: one per dialog, so a retry never refunds twice.
   */
  async refundPayment(
    id: string,
    paymentId: string,
    body: OperatorRefundCreate,
  ): Promise<OperatorRefundResult> {
    const { data } = await http().POST(
      '/v1/operator/organisations/{id}/payments/{paymentId}/refund',
      {
        params: { path: { id, paymentId } },
        body,
      },
    );
    return data as OperatorRefundResult;
  },

  /** ED-81: Razorpay payments for a sign-up whose organisation was never created. */
  async unfinishedSignups(signal?: AbortSignal): Promise<OperatorUnfinishedSignupList> {
    const { data } = await http().GET('/v1/operator/unfinished-signups', { signal });
    return data as OperatorUnfinishedSignupList;
  },

  /** ED-81: the refund of a swept sign-up was made by hand on the Razorpay dashboard. */
  async resolveUnfinishedSignup(id: string, note?: string): Promise<OperatorUnfinishedSignupList> {
    const { data } = await http().POST('/v1/operator/unfinished-signups/{id}/resolve', {
      params: { path: { id } },
      body: note ? { note } : {},
    });
    return data as OperatorUnfinishedSignupList;
  },

  async funnel(days = 30, signal?: AbortSignal): Promise<OperatorFunnel> {
    const { data } = await http().GET('/v1/operator/funnel', {
      params: { query: { days } },
      signal,
    });
    return data as OperatorFunnel;
  },

  async auditEvents(
    query: OperatorAuditFilters & {
      cursor?: string;
      limit?: number;
      group?: 'support_session';
    } = {},
    signal?: AbortSignal,
  ): Promise<OperatorAuditEventList> {
    const { data } = await http().GET('/v1/operator/audit-events', {
      params: { query },
      signal,
    });
    return data as OperatorAuditEventList;
  },

  /** The operator accounts, for the audit log's operator filter. */
  async operators(signal?: AbortSignal): Promise<Operator[]> {
    const { data } = await http().GET('/v1/operator/operators', { signal });
    return (data as { data: Operator[] }).data;
  },

  /** The filtered audit log as a CSV file, saved by the browser (a plain GET: the operator cookie is all it needs). */
  async exportAuditEvents(query: OperatorAuditFilters): Promise<void> {
    const qs = new URLSearchParams(query as Record<string, string>).toString();
    await download(`/v1/operator/audit-events/export?${qs}`, 'operator-audit.csv');
  },
};

/** A file download outside the typed client (it expects JSON); a failure throws like the typed calls. */
async function download(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(new URL(path, window.location.origin), {
    credentials: 'same-origin',
    headers: { accept: 'text/csv' },
  });
  if (!response.ok) {
    failedRequestId = response.headers.get('x-request-id') ?? undefined;
    let body: Record<string, unknown> = {};
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      // not a problem document
    }
    throw new ApiError(`GET ${path} failed with ${response.status}`, response.status, body);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
