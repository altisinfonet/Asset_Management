'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError } from '@assettracker/api-client';
import { TENANT_INACTIVE, toUiError, type UiError } from '@/lib/api';
import { routes } from '@/lib/routes';
import { authApi } from './auth-api';
import { setOrganisationTimeZone } from '@/lib/time-zone';
import { setCsrfToken } from './http';
import { hasAnyPermission } from './permissions';
import { onMfaEnrolmentRequired, onTenantInactive, onUnauthorized } from './session-events';
import type { LocationScope, Me } from './types';

/** `401` of a support session that ended (ED-82); also in `lib/support/api.ts`. */
const SUPPORT_SESSION_ENDED = 'support-session-ended';

export type AuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; me: Me }
  /** No valid session. `reason` says why the user is signed out (shown on the login screen). */
  | { status: 'anonymous'; reason?: 'expired' | 'signed_out' }
  /** A session exists but the tenant requires MFA and the user has not enrolled yet. */
  | { status: 'mfa_enrolment_required' }
  /**
   * The session's organisation is suspended or being deleted (`403 tenant-inactive`, ED-58), whichever way
   * the session began: a full-page "This workspace is not active" with Sign out, never "the server did not
   * answer". The session is kept by the server, so a reload after a reactivation lets the person in again.
   */
  | { status: 'tenant_inactive' }
  /**
   * A support session of the Asset Tracker team ended (`401 support-session-ended`, ED-82): its time ran
   * out, it was ended, or the organisation revoked support access. A full page that leads back to the
   * operator console, never the tenant sign-in (the operator has no login in the organisation).
   */
  | { status: 'support_ended' }
  /** The session bootstrap failed for a reason other than 401 (network, server). */
  | { status: 'error'; error: UiError };

/**
 * Problem code of the `403` that every endpoint except `/v1/auth/me`, logout and enrolment
 * returns while a required MFA enrolment is pending. `GET /v1/auth/me` itself answers 200 with
 * `mfa_enrolment_required: true`.
 */
export const MFA_ENROLMENT_REQUIRED = 'mfa-enrolment-required';

export interface AuthContextValue {
  state: AuthState;
  me: Me | undefined;
  /** True when the principal holds one of the permissions (always false while not signed in). */
  can: (permission: string | readonly string[] | undefined) => boolean;
  /**
   * M2-LOC-03 (ED-26): the location subtrees the principal is limited to (`me.location_scope`), or
   * null for an org-wide principal (and while not signed in). A scoped principal only sees records
   * inside these subtrees and must give every new record a location inside them.
   */
  locationScope: LocationScope | null;
  /** Re-run the `/v1/auth/me` bootstrap (after login, MFA or enrolment). */
  refresh: () => Promise<AuthState>;
  /** ED-84: take a `Me` an operation answered (`PATCH /v1/auth/me`) without asking again. */
  setMe: (me: Me) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  state: { status: 'loading' },
  me: undefined,
  can: () => false,
  locationScope: null,
  refresh: async () => ({ status: 'loading' }),
  setMe: () => {},
  signOut: async () => {},
});

/**
 * AT-032: how long the first session check waits before asking once more when the server did not
 * answer (network error or 5xx): a hard reload can meet a connection the API or a proxy just closed.
 */
const BOOTSTRAP_RETRY_MS = 400;

async function bootstrap(attempt = 1): Promise<AuthState> {
  try {
    const me = await authApi.getMe();
    // A limited session: /me answers 200 so the client learns its CSRF token, but nothing else
    // works until enrolment is done. Reloading the page must land here, not on the dashboard.
    if (me.mfa_enrolment_required) return { status: 'mfa_enrolment_required' };
    return { status: 'authenticated', me };
  } catch (err) {
    const error = toUiError(err);
    if (error.kind === 'unauthorized') {
      return error.code === SUPPORT_SESSION_ENDED
        ? { status: 'support_ended' }
        : { status: 'anonymous' };
    }
    if (error.kind === 'forbidden' && error.code === MFA_ENROLMENT_REQUIRED) {
      return { status: 'mfa_enrolment_required' };
    }
    if (error.kind === 'forbidden' && error.code === TENANT_INACTIVE) {
      // The API sends this session's CSRF token with it, so Sign out can still end the session.
      const csrf =
        err instanceof ApiError
          ? (err.body as { csrf_token?: unknown } | undefined)?.csrf_token
          : undefined;
      if (typeof csrf === 'string') setCsrfToken(csrf);
      return { status: 'tenant_inactive' };
    }
    // a short miss stays "Checking your session"; only a second one is the failure screen
    if (attempt === 1 && (error.kind === 'network' || error.kind === 'server')) {
      await new Promise((resolve) => setTimeout(resolve, BOOTSTRAP_RETRY_MS));
      return bootstrap(2);
    }
    return { status: 'error', error };
  }
}

/**
 * Client-side auth state. The session itself is an `HttpOnly` cookie set by the API; the app
 * only knows who it is through `GET /v1/auth/me`, called once on load and after sign-in. Any
 * later `401` (idle timeout, revoked session) flips the state to `anonymous` so the route guard
 * sends the user to the login screen with a "session ended" notice.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    const next = await bootstrap();
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void bootstrap().then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () =>
      onUnauthorized(() =>
        setState((current) =>
          // ED-82: the support session ended (or was revoked) while the support view was open
          current.status === 'authenticated' && current.me.auth.method === 'support'
            ? { status: 'support_ended' }
            : current.status === 'authenticated' || current.status === 'mfa_enrolment_required'
              ? { status: 'anonymous', reason: 'expired' }
              : current,
        ),
      ),
    [],
  );

  // Any other endpoint answering  means the session is limited.
  useEffect(
    () =>
      onMfaEnrolmentRequired(() =>
        setState((current) =>
          current.status === 'authenticated' ? { status: 'mfa_enrolment_required' } : current,
        ),
      ),
    [],
  );

  // Any endpoint answering 403 tenant-inactive: the organisation was suspended while the app was open.
  useEffect(
    () =>
      onTenantInactive(() =>
        setState((current) =>
          current.status === 'authenticated' || current.status === 'mfa_enrolment_required'
            ? { status: 'tenant_inactive' }
            : current,
        ),
      ),
    [],
  );

  // ED-82: whether this browser is in a support session (its sign-out goes back to the operator console)
  const supportRef = useRef(false);
  useEffect(() => {
    supportRef.current = state.status === 'authenticated' && state.me.auth.method === 'support';
  }, [state]);

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // The session may already be gone (401) or the network down; either way this browser
      // forgets the principal and the user lands on the login screen.
    }
    setCsrfToken(undefined);
    if (supportRef.current) {
      // Ending a support session leaves the customer's app: back to the operator console (a full load,
      // so nothing of the organisation stays in memory).
      window.location.assign(routes.operator);
      return;
    }
    setState({ status: 'anonymous', reason: 'signed_out' });
  }, []);

  const setMe = useCallback((me: Me) => {
    setState((current) =>
      current.status === 'authenticated' ? { status: 'authenticated', me } : current,
    );
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    const me = state.status === 'authenticated' ? state.me : undefined;
    // ED-84: the organisation's day for the plain date helpers (`today()`, `dateAfter()`, ...), set before the
    // screens below render with this session (idempotent)
    setOrganisationTimeZone(me?.tenant.time_zone ?? null);
    return {
      state,
      me,
      can: (permission) => (me ? hasAnyPermission(me.permissions, permission) : false),
      // `?? null`: an older API without the field is treated as org-wide
      locationScope: me?.location_scope ?? null,
      refresh,
      setMe,
      signOut,
    };
  }, [state, refresh, setMe, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
