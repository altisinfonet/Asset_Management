import {
  createErrorReporter,
  type CaptureContext,
  type ErrorReporter,
  type ErrorReporterOptions,
} from '@assettracker/schemas';
import { currentRequestContext } from '../context/request-context.js';

/**
 * Error tracking of the api, worker, scheduler and migrate roles (M6-MON-01): GlitchTip through the Sentry event
 * protocol (`@assettracker/schemas` error-reporting). OFF unless `SENTRY_DSN` is set; one reporter per process.
 *
 * What is sent: the error's type, its scrubbed message and stack, the role, release and environment, and tags the
 * caller gives (request id, method, route PATTERN, queue, tenant id). Never a person: no user, email, IP, request
 * body, headers, cookies or query string (the shared reporter scrubs every string again).
 */
let reporter: ErrorReporter = createErrorReporter({ platform: 'node' });

export interface ErrorReportingOptions {
  dsn?: string;
  environment: string;
  release: string;
  role: string;
  /** Tests only. */
  fetch?: ErrorReporterOptions['fetch'];
}

/** Starts (or, without a DSN, leaves off) the process's reporter. Returns whether it is on. */
export function initErrorReporting(options: ErrorReportingOptions): boolean {
  reporter = createErrorReporter({
    dsn: options.dsn,
    platform: 'node',
    release: options.release,
    environment: options.environment,
    serverName: options.role,
    tags: { role: options.role },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return reporter.enabled;
}

/**
 * Reports an unexpected error. The ambient request or job context adds its request id and tenant id when the
 * caller did not. Never throws.
 */
export function captureError(err: unknown, ctx: CaptureContext = {}): string | null {
  if (!reporter.enabled) return null;
  const ambient = currentRequestContext();
  return reporter.captureException(err, {
    ...ctx,
    tags: {
      request_id: ambient?.requestId,
      tenant_id: ambient?.tenantId,
      ...ctx.tags,
    },
  });
}

/** Waits for events in flight (graceful shutdown, a crash). */
export function flushErrorReporting(timeoutMs = 2_000): Promise<void> {
  return reporter.flush(timeoutMs);
}

export const errorReportingEnabled = (): boolean => reporter.enabled;
