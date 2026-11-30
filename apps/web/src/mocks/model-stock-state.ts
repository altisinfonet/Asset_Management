import type { JsonBodyType } from 'msw';
import { onMockReset } from './state';

/**
 * State of the model stock mock (M2-REG-04, ED-42): the receipts (which assets each delivery
 * created), the per-model low-stock latch (`asset_model_stock_alert`: the alert fires once when the
 * in-stock count falls to or below the minimum, and re-arms when it rises above it) and the
 * `Idempotency-Key` answers of `POST /v1/asset-receipts`. Held in memory and mirrored to
 * `localStorage`, like the registry, so a full page load keeps what a user received.
 */
export interface MockReceipt {
  id: string;
  model_id: string;
  location_id: string | null;
  created_at: string;
  /** The new assets, in the order of the serials. */
  asset_ids: string[];
  user_id: string;
}

export interface ModelStockData {
  receipts: MockReceipt[];
  /** Models whose low-stock alert has fired and not re-armed yet. */
  alerted: string[];
  /** The latch has recorded what the seed starts with (no alert for what was low already). */
  initialised: boolean;
  idempotency: Record<string, { signature: string; status: number; body: JsonBodyType }>;
}

const KEY = 'at-mock-model-stock';
let memory: ModelStockData | undefined;

const empty = (): ModelStockData => ({
  receipts: [],
  alerted: [],
  initialised: false,
  idempotency: {},
});

export function modelStock(): ModelStockData {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = { ...empty(), ...(JSON.parse(raw) as Partial<ModelStockData>) };
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: start empty
  }
  memory = empty();
  return memory;
}

/** Apply `change` to the data and persist the result. */
export function mutateModelStock<T>(change: (data: ModelStockData) => T): T {
  const result = change(modelStock());
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // storage unavailable or full: memory only
  }
  return result;
}

/** The assets a receipt created (the `receipt_id` filter of the asset list and the label batches). */
export function receiptAssetIds(receiptId: string): Set<string> {
  return new Set(modelStock().receipts.find((r) => r.id === receiptId)?.asset_ids ?? []);
}

export function resetModelStock(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetModelStock);
