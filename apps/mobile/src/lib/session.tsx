import { type components, createTypedClient, type TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import { appVersionGate } from './app-update';
import { clearHandoffs } from './asset-card';
import {
  AuthClient,
  AuthError,
  type Organisation,
  type SignOutReason,
  type SwitchResult,
} from './auth-client';
import { forgetSummaries } from './home-summary';
import { forgetLabels } from './label-names';
import { scanTimings } from './scan-timings';
import { createPkcePair } from './pkce';
import {
  deviceId as loadDeviceId,
  type KeyValueStore,
  secureStore,
  ServerStore,
  type StoredServer,
  TokenStore,
} from './storage';

export type Me = components['schemas']['Me'];

/**
 * `switching`: the phone holds a new sign-in in another organisation (M4-TOPS-02, ED-59) and is loading
 * it; the signed-in area shows nothing of the previous one meanwhile, and the retry queue and the
 * stocktake memory close (they reopen bound to the new sign-in).
 */
export type Phase = 'loading' | 'connect' | 'sign-in' | 'signed-in' | 'switching';

/**
 * Everything the app keeps in memory about the people, assets and scans of a sign-in: the asset card
 * hand-off, the label names, the scan timings and Home's counts. Wiped on sign-out and on a switch.
 */
function forgetSignInMemory(): void {
  clearHandoffs();
  forgetLabels();
  scanTimings.clear();
  forgetSummaries();
}

interface SessionValue {
  phase: Phase;
  server: StoredServer | null;
  me: Me | null;
  /** Why the phone was signed out, shown once on the sign-in screen. */
  notice: string | null;
  /**
   * The organisation of this sign-in is suspended (`403 tenant-inactive`, ED-58, B.60): the signed-in area shows
   * "This workspace is not active" with Sign out instead of its screens. The tokens are kept; the next check that
   * gets an answer (the app back to the front) clears it once the organisation is active again.
   */
  workspaceInactive: boolean;
  auth: AuthClient | null;
  api: TypedClient | null;
  /**
   * Changes with every organisation switch (ED-59): what is bound to the sign-in (the retry queue, the
   * stocktake memory) reopens for the new one even when the phase never visibly left `signed-in`.
   */
  generation: number;
  connect(server: StoredServer): Promise<void>;
  forgetServer(): Promise<void>;
  signedIn(): Promise<void>;
  signOut(): Promise<void>;
  reloadMe(): Promise<void>;
  /**
   * Asks the server whether the sign-in still holds (`GET /v1/auth/me`): on a tab switch and when the
   * app comes back to the front. A sign-in ended elsewhere (the Security page) then shows the sign-in
   * screen with the notice at once, and an access token that ran out while the app was in the
   * background is refreshed. Never throws; offline keeps what is shown.
   */
  check(): Promise<void>;
  /** The organisations of the signed-in email (M4-TOPS-02): the current one first. Null offline. */
  organisations(): Promise<Organisation[] | null>;
  /**
   * Switch organisation (M4-TOPS-02, ED-59): a new sign-in in `slug` for this phone, or `mfa` when that
   * sign-in has two-step verification (call again with its code). On success nothing of the previous
   * organisation stays in memory, and the app shows the new one. Throws `AuthError` for a refusal.
   */
  switchOrganisation(
    slug: string,
    mfa?: { method: 'totp' | 'recovery_code'; code: string },
  ): Promise<SwitchResult>;
}

const SessionContext = createContext<SessionValue | null>(null);

const NOTICES: Record<Exclude<SignOutReason, 'user'>, string> = {
  revoked:
    'You were signed out on this phone (the sign-in was ended, for example from the Security page). Sign in again.',
  expired: 'Your sign-in on this phone expired. Sign in again.',
  reused:
    'For your safety this phone was signed out (a sign-in token was used twice). Sign in again.',
};

function platform(): 'ios' | 'android' | 'other' {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
}

/**
 * The app-wide session (M3-MOB-04): which server, whether signed in, who the user is. Holds the only
 * AuthClient. Signing out (by the user or because the server ended the sign-in) wipes the tokens and
 * every in-memory cache (the user, the API client and its ETags, a scan waiting for its card, the scan
 * timings); the server address stays.
 */
export function SessionProvider({
  children,
  store = secureStore,
  fetchFn,
}: {
  children: ReactNode;
  store?: KeyValueStore;
  fetchFn?: typeof fetch;
}) {
  const servers = useMemo(() => new ServerStore(store), [store]);
  const tokens = useMemo(() => new TokenStore(store), [store]);
  const [phase, setPhase] = useState<Phase>('loading');
  const [server, setServer] = useState<StoredServer | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [workspaceInactive, setWorkspaceInactive] = useState(false);
  const [auth, setAuth] = useState<AuthClient | null>(null);
  const [api, setApi] = useState<TypedClient | null>(null);
  const [generation, setGeneration] = useState(0);
  const unsubscribe = useRef<(() => void) | null>(null);

  const build = useCallback(
    async (s: StoredServer) => {
      const id = await loadDeviceId(store, () => Crypto.randomUUID());
      const client = new AuthClient({
        server: { url: s.url, clientId: s.clientId, redirectUri: s.redirectUri },
        tokens,
        device: {
          id,
          name: Device.deviceName ?? Device.modelName ?? undefined,
          platform: platform(),
        },
        createPkce: createPkcePair,
        versionGate: appVersionGate,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      });
      unsubscribe.current?.();
      const offSignedOut = client.onSignedOut((reason) => {
        setMe(null);
        setApi(null);
        forgetSignInMemory();
        setWorkspaceInactive(false);
        setNotice(reason === 'user' ? null : NOTICES[reason]);
        setPhase('sign-in');
      });
      const offInactive = client.onWorkspaceInactive(() => setWorkspaceInactive(true));
      unsubscribe.current = () => {
        offSignedOut();
        offInactive();
      };
      setAuth(client);
      return client;
    },
    [store, tokens, fetchFn],
  );

  const loadMe = useCallback(async (client: AuthClient, s: StoredServer) => {
    const typed = createTypedClient({ baseUrl: s.url, fetch: client.authorizedFetch });
    const { data } = await typed.GET('/v1/auth/me');
    setApi(() => typed);
    setMe(data ?? null);
    if (data) setWorkspaceInactive(false);
    setPhase('signed-in');
  }, []);

  const check = useCallback(async () => {
    if (phase !== 'signed-in' || !auth || !server) return;
    try {
      const typed = api ?? createTypedClient({ baseUrl: server.url, fetch: auth.authorizedFetch });
      const { data } = await typed.GET('/v1/auth/me');
      if (data) {
        setMe(data);
        setWorkspaceInactive(false);
      }
    } catch {
      // Offline: keep what is shown. An ended sign-in has already gone to the sign-in screen
      // (onSignedOut).
    }
  }, [phase, auth, server, api]);

  // Back to the front (the phone unlocked, the app reopened from the background): check the sign-in.
  const latestCheck = useRef(check);
  latestCheck.current = check;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void latestCheck.current();
    });
    return () => subscription.remove();
  }, []);

  // Start: stored server and tokens decide the first screen.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = await servers.load();
      if (cancelled) return;
      if (!s) {
        setPhase('connect');
        return;
      }
      setServer(s);
      const client = await build(s);
      if (!(await client.isSignedIn())) {
        setPhase('sign-in');
        return;
      }
      try {
        await loadMe(client, s);
      } catch (err) {
        // A network failure keeps the tokens (the next start tries again); an ended sign-in has already
        // wiped them through onSignedOut.
        if (cancelled) return;
        const status = err instanceof AuthError ? err.status : (err as { status?: number }).status;
        setPhase(status === 401 ? 'sign-in' : 'signed-in');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [servers, build, loadMe]);

  const value: SessionValue = {
    phase,
    server,
    me,
    notice,
    workspaceInactive,
    auth,
    api,
    generation,
    async connect(s) {
      appVersionGate.reset();
      // SR-10: a sign-in on the previous server is revoked there, not only forgotten here.
      await auth?.signOut();
      await servers.save(s);
      await tokens.clear();
      setServer(s);
      setNotice(null);
      await build(s);
      setPhase('sign-in');
    },
    async forgetServer() {
      await auth?.signOut();
      await servers.clear();
      appVersionGate.reset();
      setServer(null);
      setAuth(null);
      setPhase('connect');
    },
    async signedIn() {
      if (!auth || !server) return;
      setNotice(null);
      await loadMe(auth, server);
    },
    async signOut() {
      await auth?.signOut();
    },
    async reloadMe() {
      if (auth && server) await loadMe(auth, server);
    },
    check,
    async organisations() {
      if (phase !== 'signed-in' || !auth || !server) return null;
      try {
        const typed =
          api ?? createTypedClient({ baseUrl: server.url, fetch: auth.authorizedFetch });
        const { data } = await typed.GET('/v1/auth/organisations');
        return data?.data ?? null;
      } catch {
        return null;
      }
    },
    async switchOrganisation(slug, mfa) {
      if (!auth || !server) throw new AuthError(401, 'signed-out', 'Not signed in.');
      const result = await auth.switchOrganisation(slug, mfa);
      if (result.status !== 'switched') return result;
      // The phone now holds the other organisation's sign-in: drop everything shown or kept of the
      // previous one before anything of the new one loads.
      setPhase('switching');
      setGeneration((g) => g + 1);
      setMe(null);
      setApi(null);
      forgetSignInMemory();
      try {
        await loadMe(auth, server);
      } catch (err) {
        // Offline right after the switch: the new tokens are kept; the next check or start loads it.
        const status = err instanceof AuthError ? err.status : (err as { status?: number }).status;
        if (status !== 401) setPhase('signed-in');
      }
      return result;
    },
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}
