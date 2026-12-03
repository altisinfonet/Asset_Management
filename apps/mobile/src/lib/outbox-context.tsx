import { createTypedClient, type TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Network from 'expo-network';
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
import { AppState } from 'react-native';
import { sendAction } from './actions';
import { type FileUploader, uploadPhoto } from './custody-api';
import {
  type DraftAction,
  Outbox,
  type OutboxSnapshot,
  type OutboxStorage,
  type RecentPerson,
  type SettledListener,
  type SubmitOutcome,
} from './outbox';
import { fileOutboxStorage, nativeUploader, removeAllPhotoFiles, removeFile } from './outbox-files';
import { useSession } from './session';

/**
 * The app's one retry queue (M3-FLOW-03; ED-47), opened for the signed-in phone and bound to its
 * server and sign-in. It drains: when it opens (app start or sign-in), when the phone's connection
 * comes back (expo-network), when the app comes back to the front, on **Retry now**, and on a timer
 * while something waits (20 s, then 40 s, then every 60 s). Sign-out, a sign-in ended elsewhere and
 * "Use another server" wipe it with the tokens.
 */
export interface OutboxValue {
  snapshot: OutboxSnapshot;
  ready: boolean;
  submit(draft: DraftAction): Promise<SubmitOutcome>;
  drain(): Promise<void>;
  discard(id: string): Promise<void>;
  rememberPerson(person: RecentPerson): Promise<void>;
  recentPeople(): RecentPerson[];
  /** A photo file a queued action holds: the sheet leaves it alone. */
  ownsFile(uri: string): boolean;
  /** Hears the answers of queued actions as a drain sends them (the stocktake's counts). */
  onSettled?(listener: SettledListener): () => void;
}

const EMPTY: OutboxSnapshot = { entries: [], draining: false, progress: {}, lastSent: [] };

const OutboxContext = createContext<OutboxValue | null>(null);

export interface NetworkWatcher {
  subscribe(onOnline: () => void): () => void;
}

export const expoNetwork: NetworkWatcher = {
  subscribe(onOnline) {
    const sub = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) onOnline();
    });
    return () => sub.remove();
  },
};

const RETRY_DELAYS_MS = [20_000, 40_000, 60_000];

export function OutboxProvider({
  children,
  storage = fileOutboxStorage,
  uploader = nativeUploader,
  network = expoNetwork,
  removeAll = removeAllPhotoFiles,
}: {
  children: ReactNode;
  storage?: OutboxStorage;
  uploader?: FileUploader;
  network?: NetworkWatcher;
  removeAll?: () => Promise<void>;
}) {
  const { phase, auth, server, generation } = useSession();
  const [box, setBox] = useState<Outbox | null>(null);
  const [snapshot, setSnapshot] = useState<OutboxSnapshot>(EMPTY);
  const boxRef = useRef<Outbox | null>(null);

  // Open for the signed-in phone; wipe whenever nobody is signed in.
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    if (phase === 'sign-in' || phase === 'connect') {
      const previous = boxRef.current;
      boxRef.current = null;
      setBox(null);
      setSnapshot(EMPTY);
      void (async () => {
        if (previous) await previous.wipe();
        else {
          await storage.clear();
          await removeAll();
        }
      })();
      return;
    }
    if (phase === 'switching') {
      // Switch organisation (ED-59; refused while anything waits): close this queue without wiping it.
      // It reopens for the new sign-in, and a queue file of the previous one is then wiped (owner).
      boxRef.current = null;
      setBox(null);
      setSnapshot(EMPTY);
      return;
    }
    if (phase !== 'signed-in' || !auth || !server) return;
    void (async () => {
      const sessionId = await auth.sessionId();
      if (cancelled || !sessionId) return;
      // Bound to THIS sign-in: after a switch of organisation nothing of this queue is sent with the
      // other organisation's token (SessionChangedError: kept as "no answer").
      const api: TypedClient = createTypedClient({
        baseUrl: server.url,
        fetch: auth.fetchFor(sessionId),
      });
      const opened = await Outbox.open({
        storage,
        owner: `${server.url} ${sessionId}`,
        send: (e) => sendAction(api, e),
        upload: async (e, photo, onProgress) => ({
          id: (await uploadPhoto(api, uploader, e.assetId, photo, onProgress)).id,
        }),
        removeFile,
        removeAllFiles: removeAll,
        newKey: () => Crypto.randomUUID(),
      });
      if (cancelled) return;
      unsubscribe = opened.subscribe(setSnapshot);
      boxRef.current = opened;
      setBox(opened);
      setSnapshot(opened.snapshot());
      void opened.drain();
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [phase, auth, server, generation, storage, uploader, removeAll]);

  const drain = useCallback(async () => {
    await boxRef.current?.drain();
  }, []);

  // Connection back, app to the front: send what waits.
  useEffect(() => network.subscribe(() => void drain()), [network, drain]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void drain();
    });
    return () => sub.remove();
  }, [drain]);

  // A timer while something waits (a LAN server down while the phone's own network is fine sends no
  // network event).
  const waiting = snapshot.entries.filter((e) => e.state === 'waiting').length;
  const tries = useRef(0);
  useEffect(() => {
    if (!box || waiting === 0 || snapshot.draining) {
      if (waiting === 0) tries.current = 0;
      return;
    }
    const delay = RETRY_DELAYS_MS[Math.min(tries.current, RETRY_DELAYS_MS.length - 1)]!;
    const timer = setTimeout(() => {
      tries.current += 1;
      void drain();
    }, delay);
    return () => clearTimeout(timer);
  }, [box, waiting, snapshot.draining, drain]);

  const value = useMemo<OutboxValue>(
    () => ({
      snapshot,
      ready: !!box,
      async submit(draft) {
        if (!box) throw new Error('The queue is not open yet.');
        return box.submit(draft);
      },
      drain,
      async discard(id) {
        await box?.discard(id);
      },
      async rememberPerson(person) {
        await box?.rememberPerson(person);
      },
      recentPeople: () => box?.recentPeople() ?? [],
      ownsFile: (uri) => box?.ownsFile(uri) ?? false,
      onSettled: (listener) => box?.onSettled(listener) ?? (() => undefined),
    }),
    [snapshot, box, drain],
  );

  return <OutboxContext.Provider value={value}>{children}</OutboxContext.Provider>;
}

export function useOutbox(): OutboxValue {
  const value = useContext(OutboxContext);
  if (!value) throw new Error('useOutbox outside OutboxProvider');
  return value;
}
