import {
  createErrorReporter,
  scrubUrl,
  type ErrorReporter,
  type ErrorReporterOptions,
} from '@assettracker/schemas';

/**
 * Error tracking of the web app (M6-MON-01): GlitchTip through the Sentry event protocol (`@assettracker/schemas`).
 * OFF unless `NEXT_PUBLIC_SENTRY_DSN` was set when the static export was BUILT (Next.js inlines it).
 *
 * Sent: the error's type, scrubbed message and stack, the release, and the page's PATH (never its query, fragment
 * or anything typed into a form). No user, email or address of the browser.
 */
export function createWebReporter(
  dsn: string | undefined,
  options: Partial<ErrorReporterOptions> = {},
): ErrorReporter {
  return createErrorReporter({
    dsn,
    platform: 'javascript',
    release: process.env.NEXT_PUBLIC_WEB_VERSION
      ? `web@${process.env.NEXT_PUBLIC_WEB_VERSION}`
      : undefined,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    tags: { app: 'web' },
    ...options,
  });
}

// Named in full so Next.js inlines it at build time.
let reporter: ErrorReporter = createWebReporter(process.env.NEXT_PUBLIC_SENTRY_DSN);

/** Tests only: replaces the process's reporter. */
export function setWebReporterForTests(next: ErrorReporter): void {
  reporter = next;
}

/** The page's path without query or fragment. */
function currentRoute(): string | undefined {
  return typeof window === 'undefined' ? undefined : scrubUrl(window.location.pathname);
}

/** Reports an unexpected error of the app (never throws; a no-op when error tracking is off). */
export function reportError(err: unknown, source: string): void {
  if (!reporter.enabled) return;
  reporter.captureException(err, { tags: { source, route: currentRoute() } });
}

let installed = false;

/** Window `error` and `unhandledrejection` to error tracking, once. Returns an uninstall (tests). */
export function installGlobalErrorHandlers(): () => void {
  if (installed || typeof window === 'undefined' || !reporter.enabled) return () => undefined;
  installed = true;
  const onError = (event: ErrorEvent) => {
    // a resource that failed to load has no `error`; only script errors are reported
    if (event.error !== undefined && event.error !== null) reportError(event.error, 'window.error');
  };
  const onRejection = (event: PromiseRejectionEvent) =>
    reportError(event.reason, 'unhandledrejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    installed = false;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
