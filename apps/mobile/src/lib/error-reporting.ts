import {
  createErrorReporter,
  type ErrorReporter,
  type ErrorReporterOptions,
} from '@assettracker/schemas';
import { Platform } from 'react-native';
import { APP_VERSION } from './config';

/**
 * Error tracking of the phone app (M6-MON-01): GlitchTip through the Sentry event protocol (`@assettracker/schemas`),
 * no native module (the app runs in Expo Go). OFF unless `EXPO_PUBLIC_SENTRY_DSN` is set for the build (EAS
 * environment or `apps/mobile/.env`).
 *
 * Sent: the error's type, scrubbed message and stack, the app version and the platform. Never the person, the
 * server address, a token or anything typed or scanned.
 */
export function createMobileReporter(
  dsn: string | undefined,
  options: Partial<ErrorReporterOptions> = {},
): ErrorReporter {
  return createErrorReporter({
    dsn,
    platform: 'javascript',
    release: `mobile@${APP_VERSION}`,
    environment:
      process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT || (__DEV__ ? 'development' : 'production'),
    tags: { app: 'mobile', os: Platform.OS },
    ...options,
  });
}

/** The part of React Native's `ErrorUtils` used here. */
export interface GlobalErrorUtils {
  getGlobalHandler(): (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
}

/** A fatal error is held back this long at most, so its event can leave before the app closes. */
const FATAL_FLUSH_MS = 1_500;

/**
 * Reports every uncaught JavaScript error (render errors included: the app has no error boundary of its own), then
 * hands it to the handler that was there before (the red screen in development, the crash in a release build).
 * Returns whether it was installed (not when error tracking is off).
 */
export function installGlobalErrorHandler(
  reporter: ErrorReporter,
  errorUtils: GlobalErrorUtils | undefined = (globalThis as { ErrorUtils?: GlobalErrorUtils })
    .ErrorUtils,
): boolean {
  if (!reporter.enabled || !errorUtils) return false;
  const previous = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, isFatal) => {
    reporter.captureException(error, {
      level: isFatal ? 'fatal' : 'error',
      tags: { source: 'global', fatal: String(!!isFatal) },
    });
    if (isFatal) {
      void reporter.flush(FATAL_FLUSH_MS).finally(() => previous(error, isFatal));
    } else {
      previous(error, isFatal);
    }
  });
  return true;
}

// Named in full so Expo inlines it at build time.
export const errorReporter: ErrorReporter = createMobileReporter(
  process.env.EXPO_PUBLIC_SENTRY_DSN,
);
