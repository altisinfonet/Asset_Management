import {
  ApiError,
  type components,
  createTypedClient,
  type TypedClient,
} from '@axemtra/api-client';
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
import { disablePush, pushApi, pushWanted, PUSH_KEY } from './push';
import { clearHandoffs } from './asset-card';
import {
  AuthClient,
  AuthError,
  NetworkError,
  type Organisation,
  type SignOutReason,
  type SwitchResult,
} from './auth-client';
import { type AppServer, appServer, configuredServerUrl } from './config';
import { forgetSummaries } from './home-summary';
import { applyMe, syncLayoutDirection, t } from '@/i18n';
import { effectiveZone, setTimeZones } from './time-zone';
import { forgetLabels } from './label-names';
import { problemOf } from './problem';
import { scanTimings } from './scan-timings';
import { createPkcePair } from './pkce';
import {
  deviceId as loadDeviceId,
  KEYS,
  type KeyValueStore,
  secureStore,
  TokenStore,
} from './storage';

export type Me = components['schemas']['Me'];

/**
 * `switching`: the phone holds a new sign-in in another organisation (M4-TOPS-02, ED-59) and is loading
 * it; the signed-in area shows nothing of the previous one meanwhile, and the retry queue and the
 * stocktake memory close (they reopen bound to the new sign-in).
 */
export type Phase = 'loading' | 'sign-in' | 'signed-in' | 'switching';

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
  /** The server of this build (`configuredServerUrl`): never chosen on the phone. */
  server: AppServer;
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
  /**
   * ED-84: the person's own time zone (`PATCH /v1/auth/me`; null = the organisation's). The new `Me` is shown at
   * once, so every time on the phone follows it. Throws an `Error` with a sentence to show.
   */
  setTimeZone(zone: string | null): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/** The words shown once on the sign-in screen after the server ended the sign-in (read when it happens). */
function signOutNotice(reason: Exclude<SignOutReason, 'user'>): string {
  switch (reason) {
    case 'revoked':
      return t('auth.notices.revoked');
    case 'expired':
      return t('auth.notices.expired');
    case 'reused':
      return t('auth.notices.reused');
  }
}

function platform(): 'ios' | 'android' | 'other' {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
}

/**
 * The app-wide session (M3-MOB-04): whether signed in, who the user is. The server is the one this
 * build is configured for (plan decision 32: one Cloud address for everyone; `EXPO_PUBLIC_API_URL` in
 * development), so the app opens on Sign in. Holds the only AuthClient. Signing out (by the user or
 * because the server ended the sign-in) wipes the tokens and every in-memory cache (the user, the API
 * client and its ETags, a scan waiting for its card, the scan timings).
 */
export function SessionProvider({
  children,
  store = secureStore,
  fetchFn,
  serverUrl,
}: {
  children: ReactNode;
  store?: KeyValueStore;
  fetchFn?: typeof fetch;
  /** Tests only: the server address; the app uses `configuredServerUrl()`. */
  serverUrl?: string;
}) {
  const tokens = useMemo(() => new TokenStore(store), [store]);
  const server = useMemo(() => appServer(serverUrl ?? configuredServerUrl()), [serverUrl]);
  const [phase, setPhase] = useState<Phase>('loading');
  const [me, setMeState] = useState<Me | null>(null);
  // ED-84: the zones the helpers of ./time-zone read are set at the same moment as `me`; so are the language and
  // the regional format (0.8.0: `effective_language` / `effective_locale` when the server sends them, see @/i18n)
  const setMe = useCallback((next: Me | null) => {
    setTimeZones(next);
    applyMe(next, effectiveZone());
    setMeState(next);
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const [workspaceInactive, setWorkspaceInactive] = useState(false);
  const [auth, setAuth] = useState<AuthClient | null>(null);
  const [api, setApi] = useState<TypedClient | null>(null);
  const [generation, setGeneration] = useState(0);
  const unsubscribe = useRef<(() => void) | null>(null);

  const build = useCallback(
    async (s: AppServer) => {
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
        // ED-95: an ended sign-in took its push token with it on the server; the setting starts off next time
        void store.remove(PUSH_KEY).catch(() => undefined);
        // ED-109: the remembered setting is this organisation's
        void store.remove(KEYS.receiverSetting).catch(() => undefined);
        setWorkspaceInactive(false);
        setNotice(reason === 'user' ? null : signOutNotice(reason));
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

  const loadMe = useCallback(async (client: AuthClient, s: AppServer) => {
    const typed = createTypedClient({ baseUrl: s.url, fetch: client.authorizedFetch });
    const { data } = await typed.GET('/v1/auth/me');
    setApi(() => typed);
    setMe(data ?? null);
    if (data) setWorkspaceInactive(false);
    setPhase('signed-in');
  }, []);

  const check = useCallback(async () => {
    if (phase !== 'signed-in' || !auth) return;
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

  // Signed out the app is in English, left to right: an Arabic layout (step 3) goes back with one reload. Not while
  // loading or switching organisation (the language is not known then); with a `Me`, `applyMe` sets the direction.
  useEffect(() => {
    if (phase === 'sign-in') void syncLayoutDirection('ltr');
  }, [phase]);

  // Start: the stored tokens decide the first screen.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = server;
      // An install from before 0.6.1 kept the address chosen on its connect screen. It is no longer
      // used (the address is built in) and is removed; a sign-in made on another server than this one
      // is forgotten with it (its tokens mean nothing here), one on this same server is kept.
      const legacy = await store.get(KEYS.legacyServer).catch(() => null);
      if (legacy !== null) {
        let legacyUrl: unknown = null;
        try {
          legacyUrl = (JSON.parse(legacy) as { url?: unknown }).url;
        } catch {
          legacyUrl = null;
        }
        if (legacyUrl !== s.url) await tokens.clear();
        await store.remove(KEYS.legacyServer);
      }
      if (cancelled) return;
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
  }, [server, store, tokens, build, loadMe]);

  const value: SessionValue = {
    phase,
    server,
    me,
    notice,
    workspaceInactive,
    auth,
    api,
    generation,
    async signedIn() {
      if (!auth) return;
      setNotice(null);
      await loadMe(auth, server);
    },
    async signOut() {
      // M6-MOBL-03 (ED-95): the push token goes first (the server also deletes it with the sign-in), and the
      // phone forgets the setting, so the next person signing in here starts with it off
      if (api && (await pushWanted(store))) await disablePush(pushApi(api), store);
      await auth?.signOut();
    },
    async reloadMe() {
      if (auth) await loadMe(auth, server);
    },
    check,
    async organisations() {
      if (phase !== 'signed-in' || !auth) return null;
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
      if (!auth) throw new AuthError(401, 'signed-out', t('auth.errors.signedOut'));
      const result = await auth.switchOrganisation(slug, mfa);
      if (result.status !== 'switched') return result;
      // The phone now holds the other organisation's sign-in: drop everything shown or kept of the
      // previous one before anything of the new one loads.
      setPhase('switching');
      setGeneration((g) => g + 1);
      setMe(null);
      setApi(null);
      forgetSignInMemory();
      await store.remove(KEYS.receiverSetting).catch(() => undefined);
      try {
        await loadMe(auth, server);
      } catch (err) {
        // Offline right after the switch: the new tokens are kept; the next check or start loads it.
        const status = err instanceof AuthError ? err.status : (err as { status?: number }).status;
        if (status !== 401) setPhase('signed-in');
      }
      return result;
    },
    async setTimeZone(zone) {
      if (!auth) throw new Error(t('auth.errors.signedOut'));
      const typed = api ?? createTypedClient({ baseUrl: server.url, fetch: auth.authorizedFetch });
      let data: Me | undefined;
      try {
        ({ data } = await typed.PATCH('/v1/auth/me', { body: { timezone: zone } }));
      } catch (err) {
        if (err instanceof NetworkError || !(err instanceof ApiError)) {
          throw new Error(t('me.timeZone.problems.offline'));
        }
        throw new Error(problemOf(err)?.detail ?? t('me.timeZone.problems.failed'));
      }
      if (data) setMe(data);
    },
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}
