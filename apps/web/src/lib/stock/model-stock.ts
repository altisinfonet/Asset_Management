import type { components, operations } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Page } from '@/lib/registry/types';
import { routes } from '@/lib/routes';

/**
 * Model stock and receiving (M2-REG-04, ED-42) over the generated client: the units of each model by
 * state, one model's breakdown, and the receipt of N serialised units of one model in one
 * all-or-nothing request. The receipt carries an `Idempotency-Key` (the contract requires it), kept
 * for the retries of one submission, so a dropped connection never creates the units twice.
 */
type S = components['schemas'];
export type ModelStock = S['ModelStock'];
export type ModelStockCounts = S['ModelStockCounts'];
export type AssetReceipt = S['AssetReceipt'];
export type AssetReceiptCreate = S['AssetReceiptCreate'];
export type ReceiptSerialProblem = S['ReceiptSerialProblem'];
export type ModelStockQuery = NonNullable<operations['listModelStock']['parameters']['query']>;

const http = () => getApi().http;

export const modelStockApi = {
  async list(query: ModelStockQuery = {}): Promise<Page<ModelStock>> {
    const { data } = await http().GET('/v1/model-stock', { params: { query } });
    return data as Page<ModelStock>;
  },
  async get(id: string): Promise<ModelStock> {
    const { data } = await http().GET('/v1/models/{id}/stock', { params: { path: { id } } });
    return data as ModelStock;
  },
};

export const receiptsApi = {
  /** `POST /v1/asset-receipts`: every unit or none (`422` with `/serials/<n>` pointers). */
  async create(body: AssetReceiptCreate, idempotencyKey: string): Promise<AssetReceipt> {
    const { data } = await http().POST('/v1/asset-receipts', {
      params: { header: { 'Idempotency-Key': idempotencyKey } },
      body,
    });
    return data as AssetReceipt;
  },
  /** `POST /v1/asset-receipts/check`: which serials the receipt would refuse (writes nothing). */
  async check(serials: string[]): Promise<ReceiptSerialProblem[]> {
    const { data } = await http().POST('/v1/asset-receipts/check', { body: { serials } });
    return (data as { data: ReceiptSerialProblem[] }).data;
  },
};

/** At most this many serial numbers per receipt (the contract's `maxItems`). */
export const MAX_RECEIPT_SERIALS = 500;
/** Longest serial number the contract accepts. */
export const MAX_SERIAL_LENGTH = 200;

/** One non-blank line of the serials text: the serial and the line it is on (0-based). */
export interface SerialLine {
  serial: string;
  line: number;
}

/** The serials of the textarea: one per line, trimmed; blank lines are ignored. */
export function serialLines(text: string): SerialLine[] {
  return text
    .split(/\r?\n/)
    .map((raw, line) => ({ serial: raw.trim(), line }))
    .filter((entry) => entry.serial !== '');
}

export type LineProblemCode = 'duplicate' | 'serial-taken' | 'too-long' | 'server';

export interface LineProblem {
  /** 0-based line of the textarea. */
  line: number;
  serial: string;
  code: LineProblemCode;
  /** The server's words (`serial-taken`, a 422), or empty for a problem this screen words itself. */
  message: string;
  /** The live asset that has the serial (`serial-taken`, when the caller can see it). */
  assetId?: string | null;
}

/**
 * Problems found without the server: a serial repeated in the list (every entry after the first,
 * ignoring case, the way the API compares) and a serial that is too long.
 */
export function localProblems(lines: readonly SerialLine[]): LineProblem[] {
  const seen = new Set<string>();
  const problems: LineProblem[] = [];
  for (const { serial, line } of lines) {
    const key = serial.toLowerCase();
    if (serial.length > MAX_SERIAL_LENGTH) {
      problems.push({ line, serial, code: 'too-long', message: '' });
    } else if (seen.has(key)) {
      problems.push({ line, serial, code: 'duplicate', message: '' });
    }
    seen.add(key);
  }
  return problems;
}

/** The server's problems (indexes into the sent serials) back on the lines they came from. */
export function problemsOnLines(
  lines: readonly SerialLine[],
  problems: ReadonlyArray<
    Pick<ReceiptSerialProblem, 'index' | 'code' | 'message'> & {
      asset_id?: string | null;
    }
  >,
): LineProblem[] {
  return problems.flatMap((problem) => {
    const entry = lines[problem.index];
    if (!entry) return [];
    return [
      {
        line: entry.line,
        serial: entry.serial,
        code: problem.code,
        message: problem.message,
        assetId: problem.asset_id ?? null,
      },
    ];
  });
}

/** `/serials/3` -> 3, anything else -> null. */
export function serialIndexOf(pointer: string): number | null {
  const match = /^\/serials\/(\d+)$/.exec(pointer);
  return match ? Number(match[1]) : null;
}

/** One problem per line: the first one found wins (a duplicate is reported before a taken serial). */
export function mergeProblems(...lists: ReadonlyArray<readonly LineProblem[]>): LineProblem[] {
  const byLine = new Map<number, LineProblem>();
  for (const list of lists) {
    for (const problem of list) if (!byLine.has(problem.line)) byLine.set(problem.line, problem);
  }
  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

/** The asset list links of each count of a model (the same filters the counts use, ED-42). */
export function countLinks(modelId: string): Record<keyof ModelStockCounts, string> {
  return {
    total: routes.assetsFiltered({ model: modelId }),
    in_stock: routes.assetsFiltered({ model: modelId, stateType: 'deployable' }),
    assigned: routes.assetsFiltered({ model: modelId, stateType: 'deployed' }),
    not_deployable: routes.assetsFiltered({
      model: modelId,
      stateType: 'undeployable,pending,archived',
    }),
    lost: routes.assetsFiltered({ model: modelId, stateType: 'lost' }),
    archived: routes.assetsFiltered({ model: modelId, archived: 'only' }),
  };
}

export const COUNT_KEYS = [
  'total',
  'in_stock',
  'assigned',
  'not_deployable',
  'lost',
  'archived',
] as const satisfies ReadonlyArray<keyof ModelStockCounts>;
