import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { OutboxStorage } from './outbox';
import { fileStocktakeStorage } from './outbox-files';
import { useSession } from './session';
import type { Decided, Decision, UnexpectedReason } from './stocktake';
import { type MemorySnapshot, StocktakeMemory } from './stocktake-memory';

/**
 * The phone's stocktake memory (`stocktake-memory.ts`) for the signed-in phone: opened with the retry
 * queue, bound to the same server and sign-in, wiped with it whenever nobody is signed in.
 */
export interface StocktakeMemoryValue {
  ready: boolean;
  /** The session the person is in (Home's **Continue**). */
  current: string | null;
  /**
   * The session that was open when the app was killed: given once per start (the app reopens it), so a
   * session entered later in the same run is never pushed again.
   */
  takeResume(): string | null;
  decisionsOf(stocktakeId: string): Record<string, Decided>;
  setCurrent(id: string | null): Promise<void>;
  decide(
    stocktakeId: string,
    itemId: string,
    action: Decision,
    tag: string | null,
    reason?: UnexpectedReason | null,
  ): Promise<void>;
  forget(stocktakeId: string): Promise<void>;
}

const EMPTY: MemorySnapshot = { current: null, decisions: {} };

const Context = createContext<StocktakeMemoryValue | null>(null);

/** A memory for tests and the screens' stand-alone use (no file). */
export function memoryValue(memory: StocktakeMemory | null, snap: MemorySnapshot = EMPTY) {
  const value: StocktakeMemoryValue = {
    ready: !!memory,
    current: snap.current,
    takeResume: () => memory?.takeResume() ?? null,
    decisionsOf: (id) => snap.decisions[id] ?? {},
    setCurrent: async (id) => {
      await memory?.setCurrent(id);
    },
    decide: async (id, itemId, action, tag, reason) => {
      await memory?.decide(id, itemId, action, tag, reason);
    },
    forget: async (id) => {
      await memory?.forget(id);
    },
  };
  return value;
}

export function StocktakeMemoryProvider({
  children,
  storage = fileStocktakeStorage,
}: {
  children: ReactNode;
  storage?: OutboxStorage;
}) {
  const { phase, auth, server, generation } = useSession();
  const [memory, setMemory] = useState<StocktakeMemory | null>(null);
  const [snap, setSnap] = useState<MemorySnapshot>(EMPTY);
  const ref = useRef<StocktakeMemory | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    if (phase === 'sign-in' || phase === 'connect') {
      const previous = ref.current;
      ref.current = null;
      setMemory(null);
      setSnap(EMPTY);
      void (previous ? previous.wipe() : storage.clear());
      return;
    }
    if (phase === 'switching') {
      // Switch organisation (ED-59): closed; it reopens bound to the new sign-in, which wipes the file of
      // the previous one (another owner).
      ref.current = null;
      setMemory(null);
      setSnap(EMPTY);
      return;
    }
    if (phase !== 'signed-in' || !auth || !server) return;
    void (async () => {
      const sessionId = await auth.sessionId();
      if (cancelled || !sessionId) return;
      const opened = await StocktakeMemory.open(storage, `${server.url} ${sessionId}`);
      if (cancelled) return;
      unsubscribe = opened.subscribe(setSnap);
      ref.current = opened;
      setMemory(opened);
      setSnap(opened.snapshot());
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [phase, auth, server, generation, storage]);

  const value = useMemo(() => memoryValue(memory, snap), [memory, snap]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useStocktakeMemory(): StocktakeMemoryValue {
  const value = useContext(Context);
  if (!value) throw new Error('useStocktakeMemory outside StocktakeMemoryProvider');
  return value;
}
