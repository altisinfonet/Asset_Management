import type { JsonBodyType } from 'msw';
import { onMockReset } from './state';

/**
 * State of the stocktake mock endpoints (M3-STK-01): the stocktakes with the asset-list filters
 * their expected set was taken from, their items (one per expected asset, plus the unexpected and
 * unknown scans) and the answers of the `Idempotency-Key` requests (scans, complete). Held in memory
 * and mirrored to `localStorage` like the other mock stores, so a full page load keeps a stocktake.
 */
export type MockStocktakeStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';

export interface MockStocktake {
  id: string;
  name: string;
  status: MockStocktakeStatus;
  location_id: string | null;
  include_sublocations: boolean;
  category_id: string | null;
  saved_view_id: string | null;
  saved_view_name: string | null;
  filters: Record<string, unknown>;
  note: string | null;
  started_at: string;
  started_by: string;
  completed_at: string | null;
  completed_by: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  created_at: string;
  updated_at: string;
  _v: number;
}

export interface MockStocktakeItem {
  id: string;
  stocktake_id: string;
  asset_id: string | null;
  code: string | null;
  expected: boolean;
  /** null: expected and not counted yet (`pending` in the API's answers). */
  result: 'found' | 'missing' | 'unexpected' | 'unknown' | null;
  method: 'scan' | 'manual' | null;
  expected_location_id: string | null;
  scanned_location_id: string | null;
  counted_at: string | null;
  counted_by: string | null;
  resolution: 'mark_lost' | 'move' | 'check_in' | 'ignore' | null;
  resolution_status: 'applied' | 'failed' | null;
  resolution_error: string | null;
  resolved_at: string | null;
  /** Flag for review (ED-54); absent on items stored before it. */
  flagged_at?: string | null;
  flagged_by?: string | null;
}

export interface StocktakeData {
  stocktakes: MockStocktake[];
  items: MockStocktakeItem[];
  /** `<path>:<Idempotency-Key>` -> what the first request answered. */
  idempotency: Record<string, { signature: string; status: number; body: JsonBodyType }>;
}

const KEY = 'at-mock-stocktake-v1';
const KIND_CODE = { stocktake: '00c1', item: '00c2' } as const;

let created = 0;
/** Well-formed UUIDs (version 7 layout) for created records. */
export function newStocktakeId(kind: keyof typeof KIND_CODE): string {
  created += 1;
  const n = 800_000_000_000 + (Date.now() % 100_000_000_000) + created;
  return `0190a6b2-${KIND_CODE[kind]}-7000-8000-${String(n).padStart(12, '0')}`;
}

const empty = (): StocktakeData => ({ stocktakes: [], items: [], idempotency: {} });

let memory: StocktakeData | undefined;

export function stocktakeData(): StocktakeData {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = { ...empty(), ...(JSON.parse(raw) as Partial<StocktakeData>) };
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: start empty
  }
  memory = empty();
  return memory;
}

/** Apply `change` to the data and persist the result. */
export function mutateStocktakes<T>(change: (data: StocktakeData) => T): T {
  const result = change(stocktakeData());
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // storage unavailable or full: memory only
  }
  return result;
}

export function resetStocktakes(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetStocktakes);
