'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { UiError } from '@/lib/api';
import {
  operatorApi,
  setOperatorCsrfToken,
  toOperatorError,
  type Operator,
  type OperatorSession,
} from './api';

/**
 * The operator session (M4-TOPS-01): `GET /v1/operator/auth/me` on load. Independent of the tenant
 * `AuthProvider`: neither reads nor changes the other's state.
 *
 *  - `loading`        the first `me` is in flight;
 *  - `anonymous`      no operator session (401); `reason` when it just ended (signed out, expired);
 *  - `disabled`       the console is not enabled on this server (404);
 *  - `authenticated`  signed in;
 *  - `error`          the server could not be reached or failed.
 */
export type OperatorSessionState =
  | { status: 'loading' }
  | { status: 'anonymous'; reason?: 'signed_out' | 'expired' }
  | { status: 'disabled' }
  | { status: 'authenticated'; operator: Operator }
  | { status: 'error'; error: UiError };

export interface OperatorSessionValue {
  state: OperatorSessionState;
  /** Re-read `me` (after a sign-in, or to retry). */
  refresh: () => Promise<OperatorSessionState>;
  /** Accept the session a sign-in answered with. */
  signedIn: (session: OperatorSession) => void;
  /** End the session (also used after a 401 from any operator call). */
  signOut: () => Promise<void>;
  /** The session ended on the server (a 401 from a console call): back to anonymous. */
  ended: () => void;
}

const OperatorSessionContext = createContext<OperatorSessionValue | null>(null);

function fromError(err: unknown): OperatorSessionState {
  const ui = toOperatorError(err);
  if (ui.status === 401) return { status: 'anonymous' };
  if (ui.status === 404) return { status: 'disabled' };
  return { status: 'error', error: ui };
}

export function OperatorSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<OperatorSessionState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    let next: OperatorSessionState;
    try {
      const session = await operatorApi.me();
      next = { status: 'authenticated', operator: session.operator };
    } catch (err) {
      next = fromError(err);
    }
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    operatorApi
      .me()
      .then((session) => {
        if (!cancelled) setState({ status: 'authenticated', operator: session.operator });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState(fromError(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const signedIn = useCallback((session: OperatorSession) => {
    setState({ status: 'authenticated', operator: session.operator });
  }, []);

  const signOut = useCallback(async () => {
    try {
      await operatorApi.logout();
    } catch {
      // the session is gone either way on this side
    }
    setState({ status: 'anonymous', reason: 'signed_out' });
  }, []);

  const ended = useCallback(() => {
    setOperatorCsrfToken(undefined);
    setState({ status: 'anonymous', reason: 'expired' });
  }, []);

  const value = useMemo(
    () => ({ state, refresh, signedIn, signOut, ended }),
    [state, refresh, signedIn, signOut, ended],
  );
  return (
    <OperatorSessionContext.Provider value={value}>{children}</OperatorSessionContext.Provider>
  );
}

export function useOperatorSession(): OperatorSessionValue {
  const value = useContext(OperatorSessionContext);
  if (!value) throw new Error('useOperatorSession must be used inside <OperatorSessionProvider>');
  return value;
}
