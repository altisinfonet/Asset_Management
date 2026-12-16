import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler, type JsonBodyType } from 'msw';
import { MOCK_SNIPE_FLAKY_TOKEN, MOCK_SNIPE_FLOOD_TOKEN, MOCK_SNIPE_TOKEN } from './fixtures';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import { nowIso, readBody, validation, type Body, type FieldError } from './registry-handlers';
import { onMockReset } from './state';
import { fail, isUuid, notFound } from './w2-common';
import { mutateW3, newW3Id, type MockImportJob, type MockImportRow } from './w3-state';

/**
 * Mock handlers of the Integrations tag of docs/engineering/openapi.yaml (M5-SNIPE, ED-71): saved
 * connections whose token is write-only (never in an answer, `has_credential: true`), the connection
 * test (200 whether or not it passed, with `kind`), and the Snipe-IT runs with their state machine
 * fetching -> fetched -> dry_running -> dry_run_done -> committing -> completed | failed | cancelled,
 * the 409 `import-wrong-state` / `import-stale-dry-run` / `integration-connection-missing` /
 * `import-quota-exceeded` problems, cancel and resume. The mock Snipe-IT has a fixed inventory
 * (`MOCK_SNIPE_SOURCE`); it accepts `MOCK_SNIPE_TOKEN` at any https address that is not on a private
 * network. The "worker" is time driven like the import mock: a run moves along when it is read, so
 * polling and reopening the page after a reload behave like the real thing. The dry run builds real
 * mock import jobs (source `snipeit`, `dry_run_done`, with their rows) in the import mock, so the
 * existing import screens show the row-level dry run. Nothing is written to the mock registry.
 */
type S = components['schemas'];
type Connection = S['IntegrationConnection'];
type Run = S['SnipeItRun'];
type RunState = Run['state'];
type SnipeObject = Run['objects'][number];
type Counts = S['SnipeItObjectCounts'];
type Reason = S['SnipeItReason'];
type ReportType = SnipeObject | 'license_seats' | 'files' | 'history';

const SNIPE_OBJECTS: readonly SnipeObject[] = [
  'custom_fields',
  'status_labels',
  'suppliers',
  'companies',
  'categories',
  'manufacturers',
  'models',
  'departments',
  'locations',
  'users',
  'assets',
  'accessories',
  'consumables',
  'licenses',
  'maintenances',
];
const TYPE_ORDER: readonly ReportType[] = [
  ...SNIPE_OBJECTS.flatMap((t): ReportType[] =>
    t === 'licenses' ? ['licenses', 'license_seats'] : [t],
  ),
  'files',
  'history',
];
/** What assets need from Snipe-IT: read too when assets are chosen (the contract's "dependencies"). */
const ASSET_DEPENDENCIES: readonly SnipeObject[] = [
  'status_labels',
  'categories',
  'manufacturers',
  'models',
  'locations',
  'users',
];

/** The inventory of the mock Snipe-IT (what its API reports as `total`). */
export const MOCK_SNIPE_SOURCE: Record<ReportType, number> = {
  custom_fields: 6,
  status_labels: 5,
  suppliers: 4,
  companies: 1,
  categories: 8,
  manufacturers: 6,
  models: 24,
  departments: 5,
  locations: 12,
  users: 40,
  assets: 300,
  accessories: 10,
  consumables: 8,
  licenses: 6,
  license_seats: 45,
  maintenances: 20,
  files: 30,
  history: 900,
};

/**
 * How the simulated worker paces itself; tests make it quick (`setMockSnipeTiming`): a phase starts
 * after `start` ms; reading handles `fetchRows` objects (history `historyRows`) every `stepMs` ms and
 * waits `throttleMs` once when it reaches the assets (a `429` from Snipe-IT); the dry run takes `dryMs`;
 * the import handles `commitRows` objects every `stepMs`.
 */
const DEFAULT_TIMING = {
  start: 300,
  stepMs: 300,
  fetchRows: 40,
  historyRows: 300,
  throttleMs: 2500,
  dryMs: 1500,
  commitRows: 60,
};
let timing = { ...DEFAULT_TIMING };
export function setMockSnipeTiming(next: Partial<typeof DEFAULT_TIMING>): void {
  timing = { ...timing, ...next };
}
export function resetMockSnipeTiming(): void {
  timing = { ...DEFAULT_TIMING };
}

// ---- state -------------------------------------------------------------------------------------------

export interface MockConnection {
  id: string;
  label: string;
  base_url: string;
  /** Stored encrypted by the real API; never part of an answer. */
  token: string;
  saved: boolean;
  rate_per_minute: number;
  page_size: number;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_detail: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  _v: number;
}

export interface MockSnipeRun {
  id: string;
  state: RunState;
  failed_phase: Run['failed_phase'];
  connection_id: string | null;
  base_url: string;
  objects: SnipeObject[];
  include_history: boolean;
  include_files: boolean;
  progress: Run['progress'];
  counts: Record<string, Counts>;
  child_imports: Record<string, string>;
  estimate: Run['estimate'];
  requests_made: number;
  throttled: number;
  next_request_at: string | null;
  dry_run_digest: string | null;
  cancel_requested: boolean;
  error: string | null;
  requested_by: string;
  started_at: string | null;
  fetched_at: string | null;
  dry_run_at: string | null;
  committed_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
  /** Epoch ms the running phase started; null when idle. */
  phase_started_at: number | null;
  /** Steps of the reading done before this phase started (a resumed run carries on from there). */
  phase_offset: number;
  /** Epoch ms a cancel was asked (the step in flight finishes first). */
  cancel_at: number | null;
  /** The flaky token: fail once half way through reading. */
  fail_once: boolean;
  /** The flood token: the source sends more than one import may hold; reading fails half way at the limit. */
  fail_limit?: boolean;
  dry_runs: number;
  _v: number;
}

export interface SnipeData {
  connections: MockConnection[];
  runs: MockSnipeRun[];
  idempotency: Record<string, { signature: string; status: number; body: JsonBodyType }>;
}

const KEY = 'at-mock-snipeit-v1';

let counter = 0;
function newId(kind: 'connection' | 'run'): string {
  counter += 1;
  const code = kind === 'connection' ? '0051' : '0052';
  const n = 800_000_000_000 + (Date.now() % 100_000_000_000) + counter;
  return `0190a6b2-${code}-7000-8000-${String(n).padStart(12, '0')}`;
}

let memory: SnipeData | undefined;

export function snipeData(): SnipeData {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw) {
      memory = JSON.parse(raw) as SnipeData;
      return memory;
    }
  } catch {
    // storage unavailable or corrupt: start empty
  }
  memory = { connections: [], runs: [], idempotency: {} };
  return memory;
}

function persist() {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    // storage unavailable or full: memory only
  }
}

export function mutateSnipe<T>(change: (data: SnipeData) => T): T {
  const result = change(snipeData());
  persist();
  return result;
}

export function resetSnipe(): void {
  memory = undefined;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
}

onMockReset(resetSnipe);

// ---- addresses and the mock Snipe-IT --------------------------------------------------------------------

type TestKind = NonNullable<S['SnipeItTestResult']['kind']>;

const stripApi = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/i, '')
    .replace(/\/+$/, '');

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.internal') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd')) {
    return host.includes(':');
  }
  if (host.startsWith('fe80:')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** What the outbound guard says about an address (`invalid-url`, `blocked-address`), null when usable. */
function urlProblem(raw: string): { kind: TestKind; message: string } | null {
  let url: URL;
  try {
    url = new URL(stripApi(raw));
  } catch {
    return { kind: 'invalid-url', message: 'That is not a valid address.' };
  }
  if (url.protocol !== 'https:') {
    return { kind: 'invalid-url', message: 'The address must start with https://.' };
  }
  if (!url.hostname) return { kind: 'invalid-url', message: 'The address has no host.' };
  if (isPrivateHost(url.hostname)) {
    return {
      kind: 'blocked-address',
      message: 'The address is on a private network and is not allow-listed.',
    };
  }
  return null;
}

const tokenOk = (token: string) =>
  token === MOCK_SNIPE_TOKEN ||
  token === MOCK_SNIPE_FLAKY_TOKEN ||
  token === MOCK_SNIPE_FLOOD_TOKEN;

/** The types a run reads, in import order (dependencies of assets, seats with licences, the extras). */
function typesOf(run: Pick<MockSnipeRun, 'objects' | 'include_history' | 'include_files'>) {
  const chosen = new Set<SnipeObject>(run.objects);
  if (chosen.has('assets')) for (const dep of ASSET_DEPENDENCIES) chosen.add(dep);
  return TYPE_ORDER.filter((type) => {
    if (type === 'license_seats') return chosen.has('licenses');
    if (type === 'files') return run.include_files && chosen.has('assets');
    if (type === 'history') return run.include_history && chosen.has('assets');
    return chosen.has(type);
  });
}

function estimateOf(
  types: readonly ReportType[],
  rate: number,
  pageSize: number,
  exact: boolean,
): NonNullable<Run['estimate']> {
  const pages = (n: number) => Math.max(1, Math.ceil(n / pageSize));
  let requests = 0;
  for (const type of types) {
    if (type === 'files' || type === 'history') continue;
    // licence seats: one listing per licence
    requests +=
      type === 'license_seats' ? MOCK_SNIPE_SOURCE.licenses : pages(MOCK_SNIPE_SOURCE[type]);
  }
  const minutes = (n: number) => Math.ceil(n / rate);
  const historyRequests = pages(MOCK_SNIPE_SOURCE.history);
  const filesRequests = MOCK_SNIPE_SOURCE.assets + MOCK_SNIPE_SOURCE.files;
  return {
    requests,
    minutes: minutes(requests),
    history_requests: historyRequests,
    history_minutes: minutes(historyRequests),
    files_requests: filesRequests,
    files_minutes: minutes(filesRequests),
    per_asset_history_minutes: minutes(MOCK_SNIPE_SOURCE.assets),
    exact,
  };
}

/** The connection test against the mock Snipe-IT. */
function testOutcome(
  baseUrl: string,
  token: string,
  rate: number,
  pageSize: number,
): S['SnipeItTestResult'] {
  const bad = urlProblem(baseUrl);
  if (bad) return { ok: false, ...bad, assets_total: null, estimate: null };
  if (!tokenOk(token)) {
    return {
      ok: false,
      kind: 'unauthorized',
      message: 'Snipe-IT refused the API token (401).',
      assets_total: null,
      estimate: null,
    };
  }
  return {
    ok: true,
    kind: null,
    message: `Connected to Snipe-IT; the token can read ${MOCK_SNIPE_SOURCE.assets} assets.`,
    assets_total: MOCK_SNIPE_SOURCE.assets,
    estimate: estimateOf(TYPE_ORDER, rate, pageSize, false),
  };
}

// ---- views -------------------------------------------------------------------------------------------

function connectionView(c: MockConnection): Connection {
  const { token: _secret, _v: _version, ...rest } = c;
  return { ...rest, provider: 'snipeit', has_credential: true };
}

const oneConnection = (c: MockConnection, status = 200, headers: Record<string, string> = {}) =>
  HttpResponse.json(connectionView(c), {
    status,
    headers: { ETag: etagOf(c._v), ...headers },
  });

function runView(run: MockSnipeRun): Run {
  return {
    id: run.id,
    state: run.state,
    failed_phase: run.failed_phase,
    connection_id: run.connection_id,
    base_url: run.base_url,
    objects: run.objects,
    include_history: run.include_history,
    include_files: run.include_files,
    stage: run.progress.stage,
    progress: run.progress,
    counts: run.counts,
    child_imports: run.child_imports,
    estimate: run.estimate,
    requests_made: run.requests_made,
    throttled: run.throttled,
    next_request_at: run.next_request_at,
    dry_run_digest: run.dry_run_digest,
    cancel_requested: run.cancel_requested,
    error: run.error,
    requested_by: run.requested_by,
    started_at: run.started_at,
    fetched_at: run.fetched_at,
    dry_run_at: run.dry_run_at,
    committed_at: run.committed_at,
    finished_at: run.finished_at,
    created_at: run.created_at,
    updated_at: run.updated_at,
  };
}

const RUNNING: readonly RunState[] = ['fetching', 'dry_running', 'committing'];

const queued = (run: MockSnipeRun, status = 202) =>
  HttpResponse.json(runView(run), {
    status,
    headers: {
      ETag: etagOf(run._v),
      Location: `/v1/integrations/snipeit/runs/${run.id}`,
      'Retry-After': '2',
    },
  });

const touch = (run: MockSnipeRun) => {
  run.updated_at = nowIso();
  run._v += 1;
};

function wrongState(run: MockSnipeRun, doing: string, allowed: readonly RunState[]) {
  return problem(409, 'import-wrong-state', 'The run is in the wrong state', {
    detail: `The run is "${run.state}"; ${doing} is only possible when it is ${allowed.map((s) => `"${s}"`).join(', ')}.`,
    extensions: { state: run.state, allowed },
  });
}

const connectionMissing = () =>
  problem(409, 'integration-connection-missing', 'The connection is gone', {
    detail: 'The connection of this run was deleted. Start a new run.',
  });

const badRequest = (detail: string) => problem(400, 'bad-request', 'Bad request', { detail });

// ---- the worker ------------------------------------------------------------------------------------------

const emptyCounts = (): Counts => ({
  source: null,
  staged: 0,
  plan: { create: 0, update: 0, skip: 0, error: 0 },
  result: { created: 0, updated: 0, skipped: 0, error: 0 },
  reasons: [],
});

interface Leg {
  type: ReportType;
  count: number;
  rows: number;
  steps: number;
}

function legsOf(run: MockSnipeRun): Leg[] {
  return typesOf(run).map((type) => {
    const count = MOCK_SNIPE_SOURCE[type];
    const rows = type === 'history' ? timing.historyRows : timing.fetchRows;
    return { type, count, rows, steps: Math.max(1, Math.ceil(count / Math.max(1, rows))) };
  });
}

const totalOf = (legs: readonly Leg[]) => legs.reduce((sum, leg) => sum + leg.count, 0);
const stepsOf = (legs: readonly Leg[]) => legs.reduce((sum, leg) => sum + leg.steps, 0);

/** The step at which reading reaches the assets (where the mock Snipe-IT asks us to slow down). */
function throttleStep(legs: readonly Leg[]): number | null {
  let steps = 0;
  for (const leg of legs) {
    if (leg.type === 'assets') return steps;
    steps += leg.steps;
  }
  return null;
}

/** Objects read after `steps` steps, per type, and the stage being read. */
function readAfter(legs: readonly Leg[], steps: number) {
  const perType: Partial<Record<ReportType, number>> = {};
  let left = steps;
  let stage: ReportType | null = null;
  for (const leg of legs) {
    if (left >= leg.steps) {
      perType[leg.type] = leg.count;
      left -= leg.steps;
      continue;
    }
    perType[leg.type] = Math.min(leg.count, left * leg.rows);
    stage = leg.type;
    break;
  }
  const done = legs.reduce((sum, leg) => sum + (perType[leg.type] ?? 0), 0);
  return { perType, stage, done };
}

function progressOf(
  phase: Run['progress']['phase'],
  stage: string | null,
  done: number,
  total: number,
): Run['progress'] {
  return {
    phase,
    stage,
    done,
    total,
    percent: total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0,
  };
}

const elapsed = (run: MockSnipeRun, now: number) =>
  run.phase_started_at === null ? -1 : now - run.phase_started_at - timing.start;

function failRun(run: MockSnipeRun, phase: NonNullable<Run['failed_phase']>, message: string) {
  run.state = 'failed';
  run.failed_phase = phase;
  run.error = message;
  run.phase_started_at = null;
  run.next_request_at = null;
  run.cancel_requested = false;
  run.cancel_at = null;
  run.progress = { ...run.progress, phase: null };
  run.finished_at = nowIso();
  touch(run);
}

const connectionOf = (run: MockSnipeRun) =>
  run.connection_id
    ? (snipeData().connections.find((c) => c.id === run.connection_id) ?? null)
    : null;

/** The end of a run (completed or cancelled): a one-off connection is deleted with its token. */
function dropOneOff(run: MockSnipeRun) {
  const connection = connectionOf(run);
  if (connection && !connection.saved) {
    const data = snipeData();
    data.connections = data.connections.filter((c) => c.id !== connection.id);
    run.connection_id = null;
  }
}

function setChildState(run: MockSnipeRun, change: (job: MockImportJob) => void) {
  const ids = new Set(Object.values(run.child_imports));
  if (ids.size === 0) return;
  mutateW3((data) => {
    for (const job of data.importJobs) if (ids.has(job.id)) change(job);
  });
}

function cancelNow(run: MockSnipeRun) {
  run.state = 'cancelled';
  run.cancel_requested = false;
  run.cancel_at = null;
  run.phase_started_at = null;
  run.next_request_at = null;
  run.progress = { ...run.progress, phase: null };
  run.finished_at = nowIso();
  setChildState(run, (job) => {
    if (job.state !== 'completed') {
      job.state = 'cancelled';
      job.finished_at = nowIso();
      job.updated_at = nowIso();
      job._v += 1;
    }
  });
  dropOneOff(run);
  touch(run);
}

const cancelDue = (run: MockSnipeRun, now: number) =>
  run.cancel_requested && run.cancel_at !== null && now - run.cancel_at >= timing.stepMs;

function fetchStep(run: MockSnipeRun, now: number): void {
  const legs = legsOf(run);
  const total = totalOf(legs);
  const allSteps = stepsOf(legs);
  const e = elapsed(run, now);
  if (e < 0) return;
  const connection = connectionOf(run);
  if (!connection) {
    failRun(run, 'fetching', 'The connection of this run was deleted, so it cannot read Snipe-IT.');
    return;
  }
  if (!tokenOk(connection.token)) {
    run.requests_made += 1;
    failRun(run, 'fetching', 'Snipe-IT refused the API token (401). Renew it, then resume.');
    return;
  }
  // the clock in steps, with one wait for a 429 when the assets are reached
  const tA = throttleStep(legs);
  const offset = run.phase_offset;
  const rel = tA === null || timing.throttleMs <= 0 || offset > tA ? null : tA - offset;
  let k = Math.floor(e / timing.stepMs);
  let waitingUntil: number | null = null;
  if (rel !== null && k >= rel) {
    const end = rel * timing.stepMs + timing.throttleMs;
    if (run.throttled === 0) run.throttled = 1;
    if (e < end) {
      k = rel;
      waitingUntil = (run.phase_started_at ?? now) + timing.start + end;
    } else {
      k = rel + Math.floor((e - end) / timing.stepMs);
    }
  }
  let steps = Math.min(allSteps, offset + k);
  const failAt = Math.floor(allSteps / 2);
  const failing = (run.fail_once || run.fail_limit === true) && steps >= failAt;
  if (failing) steps = failAt;
  const read = readAfter(legs, steps);
  for (const leg of legs) {
    const counts = run.counts[leg.type] ?? emptyCounts();
    const n = read.perType[leg.type];
    if (n !== undefined) {
      counts.source = leg.count;
      counts.staged = n;
    }
    run.counts[leg.type] = counts;
  }
  run.requests_made = Math.max(run.requests_made, steps + 1);
  run.next_request_at = waitingUntil ? new Date(waitingUntil).toISOString() : null;
  run.progress = progressOf('fetch', read.stage, read.done, total);
  if (failing) {
    if (run.fail_limit) {
      const counts = run.counts[read.stage ?? legs[0]!.type] ?? emptyCounts();
      counts.reasons.push({
        phase: 'fetch',
        code: 'staging-limit',
        message: 'Snipe-IT has more objects than one import takes.',
        n: 1,
      });
      run.counts[read.stage ?? legs[0]!.type] = counts;
      run.phase_offset = steps;
      failRun(run, 'fetching', 'Snipe-IT has more objects than one import takes.');
      return;
    }
    run.fail_once = false;
    run.phase_offset = steps;
    failRun(
      run,
      'fetching',
      `Snipe-IT did not answer in time while we read ${read.stage ?? 'it'}. Resume to carry on from there.`,
    );
    return;
  }
  if (cancelDue(run, now)) {
    cancelNow(run);
    return;
  }
  if (steps >= allSteps) {
    // a file over the upload limit is not read (a reason of the fetch phase)
    const files = run.counts.files;
    if (files && files.staged > 0 && !files.reasons.some((r) => r.code === 'file-too-large')) {
      files.staged -= 1;
      files.reasons.push({
        phase: 'fetch',
        code: 'file-too-large',
        message: 'The file is larger than the upload limit and was not read.',
        n: 1,
      });
    }
    run.state = 'fetched';
    run.fetched_at = nowIso();
    run.phase_started_at = null;
    run.phase_offset = 0;
    run.next_request_at = null;
    run.progress = progressOf(null, null, total, total);
    run.estimate = estimateOf(typesOf(run), connection.rate_per_minute, connection.page_size, true);
    touch(run);
    return;
  }
  run.updated_at = nowIso();
}

/** The planned problems of the mock Snipe-IT data (what the dry run finds), by type. */
const PLANNED: Partial<
  Record<ReportType, Array<{ plan: 'skip' | 'error'; code: string; message: string; n: number }>>
> = {
  assets: [
    {
      plan: 'error',
      code: 'missing-model',
      message: 'The model of the asset was deleted in Snipe-IT.',
      n: 3,
    },
    {
      plan: 'skip',
      code: 'duplicate-tag',
      message: 'Another asset in Snipe-IT has the same asset tag; the first one is imported.',
      n: 2,
    },
  ],
  users: [
    {
      plan: 'skip',
      code: 'no-name',
      message: 'The Snipe-IT user has neither a name nor a username.',
      n: 1,
    },
  ],
  license_seats: [
    {
      plan: 'error',
      code: 'seat-holder-missing',
      message: 'The seat is checked out to a user who is not imported.',
      n: 1,
    },
  ],
  maintenances: [
    {
      plan: 'skip',
      code: 'asset-not-imported',
      message: 'The maintenance belongs to an asset that is not imported.',
      n: 2,
    },
  ],
  history: [
    {
      plan: 'skip',
      code: 'unknown-action',
      message: 'A history entry of a kind we do not keep (for example an audit note).',
      n: 12,
    },
  ],
};

/** The record types that go through a child import, with the columns its rows show. */
const CHILD: Partial<
  Record<
    ReportType,
    {
      entity: MockImportJob['entity_type'];
      headers: string[];
      row: (n: number) => { raw: string[]; f: Record<string, unknown> };
    }
  >
> = {
  locations: {
    entity: 'location',
    headers: ['Snipe-IT id', 'Name'],
    row: (n) => ({ raw: [String(n), `Snipe location ${n}`], f: { name: `Snipe location ${n}` } }),
  },
  users: {
    entity: 'person',
    headers: ['Snipe-IT id', 'Name', 'Username'],
    row: (n) => ({
      raw: [String(n), `Snipe user ${n}`, `user${n}`],
      f: { display_name: `Snipe user ${n}` },
    }),
  },
  assets: {
    entity: 'asset',
    headers: ['Snipe-IT id', 'Asset tag', 'Name'],
    row: (n) => {
      const tag = `SNIPE-${String(n).padStart(5, '0')}`;
      return { raw: [String(n), tag, `Laptop ${n}`], f: { asset_tag: tag, name: `Laptop ${n}` } };
    },
  },
  licenses: {
    entity: 'license',
    headers: ['Snipe-IT id', 'Name', 'Seats'],
    row: (n) => ({
      raw: [String(n), `Snipe licence ${n}`, '8'],
      f: { name: `Snipe licence ${n}` },
    }),
  },
  license_seats: {
    entity: 'license_seat',
    headers: ['Snipe-IT id', 'Licence', 'Checked out to'],
    row: (n) => ({ raw: [String(n), `Snipe licence ${(n % 6) + 1}`, `user${n}`], f: {} }),
  },
};

const hex64 = (text: string): string => {
  let out = '';
  for (let round = 0; round < 8; round += 1) {
    let h = (0x811c9dc5 ^ (round * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i += 1)
      h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
};

/** A child import (source `snipeit`) in `dry_run_done` with one row per staged object. */
function buildChild(
  run: MockSnipeRun,
  type: ReportType,
  counts: Counts,
  problems: NonNullable<(typeof PLANNED)[ReportType]>,
): MockImportJob | null {
  const spec = CHILD[type];
  if (!spec) return null;
  const id = newW3Id('import');
  const at = nowIso();
  const rows: MockImportRow[] = [];
  const update = counts.plan.update > 0;
  let rowNo = 0;
  const add = (
    plan: 'create' | 'update' | 'skip' | 'error',
    issue?: { code: string; message: string },
  ) => {
    rowNo += 1;
    const { raw, f } = spec.row(rowNo);
    const note = issue ? [{ field: null, message: issue.message, code: issue.code }] : [];
    rows.push({
      job_id: id,
      row_no: rowNo,
      line_no: rowNo + 1,
      raw,
      mapped: { f },
      plan,
      errors: plan === 'error' ? note : [],
      warnings: plan === 'skip' ? note : [],
      entity_id: null,
      entity_version: null,
      dup_of: null,
      result: null,
      result_errors: null,
      created_id: null,
      before_image: null,
    });
  };
  for (const p of problems)
    for (let i = 0; i < p.n && rowNo < counts.staged; i += 1) add(p.plan, p);
  while (rowNo < counts.staged) add(update ? 'update' : 'create');
  const errorsByCode = problems
    .filter((p) => p.plan === 'error')
    .map((p) => ({ code: p.code, field: null, n: p.n }));
  const skippedByCode = problems
    .filter((p) => p.plan === 'skip')
    .map((p) => ({ code: p.code, n: p.n }));
  const job: MockImportJob = {
    id,
    entity_type: spec.entity,
    source: 'snipeit',
    preset_key: null,
    state: 'dry_run_done',
    filename: `Snipe-IT ${type.replace('_', ' ')} (${new URL(run.base_url).host})`,
    file_attachment_id: null,
    parse: { format: null },
    headers: spec.headers,
    mapping: { columns: [] },
    options: { external_source: 'snipeit' },
    value_map: {},
    rows_total: rows.length,
    plan: { ...counts.plan },
    done: { created: 0, updated: 0, skipped: 0, error: 0 },
    dry_run_digest: hex64(`${run.id}:${type}:${run.dry_runs}`),
    dry_run_at: at,
    committed_at: null,
    started_at: at,
    finished_at: null,
    data_purged_at: null,
    cancel_requested: false,
    error: null,
    summary: {
      counts: { ...counts.plan },
      errors_by_code: errorsByCode,
      skipped_by_code: skippedByCode,
      will_create: [],
      validated_at_commit: 0,
      currencies: [],
      base_currency: 'USD',
    },
    requested_by: run.requested_by,
    created_at: at,
    updated_at: at,
    profile: null,
    samples: null,
    confidence: null,
    file_text: null,
    phase_started_at: null,
    cursor: rows.length,
    cancel_batches: 0,
    _v: 1,
  };
  mutateW3((data) => {
    data.importJobs.push(job);
    data.importRows.push(...rows);
  });
  return job;
}

function finishDryRun(run: MockSnipeRun): void {
  // a dry run again replaces the child imports of the one before
  const old = new Set(Object.values(run.child_imports));
  if (old.size > 0) {
    mutateW3((data) => {
      data.importJobs = data.importJobs.filter((j) => !old.has(j.id));
      data.importRows = data.importRows.filter((r) => !old.has(r.job_id));
    });
  }
  run.child_imports = {};
  // what an earlier completed run of the same instance imported is updated, never created twice
  const before = snipeData().runs.some(
    (r) => r.id !== run.id && r.state === 'completed' && r.base_url === run.base_url,
  );
  for (const type of typesOf(run)) {
    const counts = run.counts[type] ?? emptyCounts();
    const n = counts.staged;
    const problems = (PLANNED[type] ?? []).map((p) => ({ ...p, n: Math.min(p.n, n) }));
    let left = n;
    const plan = { create: 0, update: 0, skip: 0, error: 0 };
    const reasons: Reason[] = counts.reasons.filter((r) => r.phase === 'fetch');
    for (const p of problems) {
      const take = Math.min(p.n, left);
      if (take <= 0) continue;
      plan[p.plan] += take;
      left -= take;
      reasons.push({ phase: 'dry_run', code: p.code, message: p.message, n: take });
    }
    if (before) plan.update += left;
    else plan.create += left;
    counts.plan = plan;
    counts.reasons = reasons;
    run.counts[type] = counts;
    const child = buildChild(
      run,
      type,
      counts,
      problems.filter((p) => p.n > 0),
    );
    if (child) run.child_imports[child.entity_type] = child.id;
  }
  run.dry_run_digest = hex64(
    JSON.stringify({
      id: run.id,
      n: run.dry_runs,
      counts: run.counts,
      children: run.child_imports,
    }),
  );
  run.state = 'dry_run_done';
  run.dry_run_at = nowIso();
  run.phase_started_at = null;
  const total = run.progress.total;
  run.progress = progressOf(null, null, total, total);
  touch(run);
}

function dryStep(run: MockSnipeRun, now: number): void {
  const e = elapsed(run, now);
  if (e < 0) return;
  const total = Object.values(run.counts).reduce((sum, c) => sum + c.staged, 0);
  const share = timing.dryMs <= 0 ? 1 : Math.min(1, e / timing.dryMs);
  if (cancelDue(run, now)) {
    cancelNow(run);
    return;
  }
  if (share >= 1) {
    run.progress = progressOf('dry_run', null, total, total);
    finishDryRun(run);
    return;
  }
  const done = Math.floor(total * share);
  let walked = 0;
  let stage: string | null = null;
  for (const type of typesOf(run)) {
    walked += run.counts[type]?.staged ?? 0;
    if (walked > done) {
      stage = type;
      break;
    }
  }
  run.progress = progressOf('dry_run', stage, done, total);
  run.updated_at = nowIso();
}

function commitStep(run: MockSnipeRun, now: number): void {
  const e = elapsed(run, now);
  if (e < 0) return;
  const types = typesOf(run);
  const total = types.reduce((sum, type) => sum + (run.counts[type]?.staged ?? 0), 0);
  const steps = Math.floor(e / timing.stepMs) + 1;
  const done = Math.min(total, steps * timing.commitRows);
  let left = done;
  let stage: string | null = null;
  for (const type of types) {
    const counts = run.counts[type];
    if (!counts) continue;
    const n = counts.staged;
    const handled = Math.min(n, left);
    left -= handled;
    const share = n > 0 ? handled / n : 1;
    counts.result =
      handled >= n
        ? {
            created: counts.plan.create,
            updated: counts.plan.update,
            skipped: counts.plan.skip,
            error: counts.plan.error,
          }
        : {
            created: Math.floor(counts.plan.create * share),
            updated: Math.floor(counts.plan.update * share),
            skipped: Math.floor(counts.plan.skip * share),
            error: Math.floor(counts.plan.error * share),
          };
    if (handled < n && stage === null) stage = type;
  }
  run.progress = progressOf('commit', stage, done, total);
  if (done >= total) {
    run.state = 'completed';
    run.committed_at = nowIso();
    run.finished_at = nowIso();
    run.phase_started_at = null;
    run.progress = progressOf(null, null, total, total);
    setChildState(run, (job) => {
      job.state = 'completed';
      job.done = {
        created: job.plan.create,
        updated: job.plan.update,
        skipped: job.plan.skip,
        error: job.plan.error,
      };
      job.committed_at = nowIso();
      job.finished_at = nowIso();
      job.updated_at = nowIso();
      job._v += 1;
    });
    mutateW3((data) => {
      const ids = new Set(Object.values(run.child_imports));
      const toResult = { create: 'created', update: 'updated', skip: 'skipped', error: 'error' };
      for (const row of data.importRows) {
        if (!ids.has(row.job_id) || !row.plan) continue;
        row.result = toResult[row.plan] as MockImportRow['result'];
        if (row.plan === 'error') row.result_errors = row.errors;
      }
    });
    dropOneOff(run);
    touch(run);
    return;
  }
  if (cancelDue(run, now)) {
    cancelNow(run);
    return;
  }
  run.updated_at = nowIso();
}

function advance(run: MockSnipeRun): void {
  const now = Date.now();
  if (run.state === 'fetching') mutateSnipe(() => fetchStep(run, now));
  else if (run.state === 'dry_running') mutateSnipe(() => dryStep(run, now));
  else if (run.state === 'committing') mutateSnipe(() => commitStep(run, now));
}

const runOr404 = (id: string | readonly string[] | undefined) => {
  const run = snipeData().runs.find((r) => r.id === id);
  if (run) advance(run);
  return run;
};

const connectionOr404 = (id: string | readonly string[] | undefined) =>
  snipeData().connections.find((c) => c.id === id);

// ---- validation ------------------------------------------------------------------------------------------

const unknownKeys = (body: Body, allowed: readonly string[], at = ''): FieldError[] =>
  Object.keys(body)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({
      pointer: at || '/',
      message: `Unrecognized key: "${key}"`,
      code: 'unrecognized_keys',
    }));

function checkString(
  body: Body,
  key: string,
  pointer: string,
  { min, max, required }: { min: number; max: number; required: boolean },
): FieldError[] {
  const value = body[key];
  if (value === undefined) {
    return required ? [{ pointer, message: 'Required', code: 'required' }] : [];
  }
  if (typeof value !== 'string')
    return [{ pointer, message: 'Expected text', code: 'invalid_type' }];
  if (value.trim().length < min) return [{ pointer, message: 'Too short', code: 'too_small' }];
  if (value.length > max) return [{ pointer, message: 'Too long', code: 'too_big' }];
  return [];
}

function checkInteger(body: Body, key: string, pointer: string, max: number): FieldError[] {
  const value = body[key];
  if (value === undefined) return [];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max
    ? []
    : [{ pointer, message: `A whole number from 1 to ${max}`, code: 'invalid' }];
}

function checkBoolean(body: Body, key: string, pointer: string): FieldError[] {
  const value = body[key];
  return value === undefined || typeof value === 'boolean'
    ? []
    : [{ pointer, message: 'Expected true or false', code: 'invalid_type' }];
}

function checkBaseUrl(body: Body, pointer: string): FieldError[] {
  const value = body.base_url;
  if (typeof value !== 'string') return [];
  const bad = urlProblem(value);
  return bad ? [{ pointer, message: bad.message, code: bad.kind }] : [];
}

function connectionErrors(body: Body, at: string, creating: boolean): FieldError[] {
  return [
    ...checkString(body, 'base_url', `${at}/base_url`, { min: 8, max: 2000, required: creating }),
    ...checkString(body, 'token', `${at}/token`, { min: 1, max: 4096, required: creating }),
    ...checkBaseUrl(body, `${at}/base_url`),
    ...checkInteger(body, 'rate_per_minute', `${at}/rate_per_minute`, 6000),
    ...checkInteger(body, 'page_size', `${at}/page_size`, 5000),
  ];
}

function newConnection(body: Body, saved: boolean, userId: string): MockConnection {
  const at = nowIso();
  const baseUrl = stripApi(String(body.base_url));
  return {
    id: newId('connection'),
    label:
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim()
        : new URL(baseUrl).host,
    base_url: baseUrl,
    token: String(body.token),
    saved,
    rate_per_minute: typeof body.rate_per_minute === 'number' ? body.rate_per_minute : 120,
    page_size: typeof body.page_size === 'number' ? body.page_size : 500,
    last_tested_at: null,
    last_test_ok: null,
    last_test_detail: null,
    created_by: userId,
    created_at: at,
    updated_at: at,
    _v: 1,
  };
}

const PERMISSION = { permission: 'integration:manage' } as const;
const MUTATION = { mutation: true, permission: 'integration:manage' } as const;

function onePage<T>(items: T[]) {
  return HttpResponse.json({
    data: items,
    page: { next_cursor: null, has_more: false, total: items.length },
  });
}

// ---- handlers ---------------------------------------------------------------------------------------------

export const snipeitHandlers: HttpHandler[] = [
  // ---- saved connections ----
  http.get('/v1/integrations/connections', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const saved = snipeData()
      .connections.filter((c) => c.saved)
      .sort((a, b) => a.label.localeCompare(b.label));
    return onePage(saved.map(connectionView));
  }),

  http.post('/v1/integrations/connections', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return badRequest('Malformed JSON body');
    const errors = [
      ...unknownKeys(body, [
        'provider',
        'label',
        'base_url',
        'token',
        'rate_per_minute',
        'page_size',
      ]),
      ...(body.provider === 'snipeit'
        ? []
        : [{ pointer: '/provider', message: 'Expected "snipeit"', code: 'invalid_enum_value' }]),
      ...checkString(body, 'label', '/label', { min: 1, max: 100, required: true }),
      ...connectionErrors(body, '', true),
    ];
    if (errors.length > 0) return validation(errors);
    const connection = newConnection(body, true, guard.user.id);
    mutateSnipe((data) => data.connections.push(connection));
    return oneConnection(connection, 201, {
      Location: `/v1/integrations/connections/${connection.id}`,
    });
  }),

  http.get('/v1/integrations/connections/:id', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const connection = connectionOr404(params.id);
    return connection ? oneConnection(connection) : notFound('Connection');
  }),

  http.patch('/v1/integrations/connections/:id', async ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const connection = connectionOr404(params.id);
    if (!connection) return notFound('Connection');
    const stale = checkIfMatch(request, connection._v);
    if (stale) return stale;
    const body = await readBody(request);
    if (!body) return badRequest('Malformed JSON body');
    const errors = [
      ...unknownKeys(body, ['label', 'base_url', 'token', 'rate_per_minute', 'page_size']),
      ...checkString(body, 'label', '/label', { min: 1, max: 100, required: false }),
      ...connectionErrors(body, '', false),
    ];
    if (
      typeof body.base_url === 'string' &&
      stripApi(body.base_url) !== connection.base_url &&
      body.token === undefined
    ) {
      errors.push({
        pointer: '/token',
        message: 'A new address needs a new token (the stored one is never sent elsewhere).',
        code: 'required',
      });
    }
    if (errors.length > 0) return validation(errors);
    mutateSnipe(() => {
      if (typeof body.label === 'string') connection.label = body.label.trim();
      if (typeof body.base_url === 'string') connection.base_url = stripApi(body.base_url);
      if (typeof body.token === 'string') connection.token = body.token;
      if (typeof body.rate_per_minute === 'number')
        connection.rate_per_minute = body.rate_per_minute;
      if (typeof body.page_size === 'number') connection.page_size = body.page_size;
      connection.updated_at = nowIso();
      connection._v += 1;
    });
    return oneConnection(connection);
  }),

  http.delete('/v1/integrations/connections/:id', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const connection = connectionOr404(params.id);
    if (!connection) return notFound('Connection');
    const stale = checkIfMatch(request, connection._v);
    if (stale) return stale;
    mutateSnipe((data) => {
      data.connections = data.connections.filter((c) => c.id !== connection.id);
      for (const run of data.runs) {
        if (run.connection_id === connection.id) run.connection_id = null;
      }
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/integrations/connections/:id/test', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const connection = connectionOr404(params.id);
    if (!connection) return notFound('Connection');
    const result = testOutcome(
      connection.base_url,
      connection.token,
      connection.rate_per_minute,
      connection.page_size,
    );
    mutateSnipe(() => {
      connection.last_tested_at = nowIso();
      connection.last_test_ok = result.ok;
      connection.last_test_detail = result.message;
      connection.updated_at = nowIso();
      connection._v += 1;
    });
    return HttpResponse.json(result);
  }),

  http.post('/v1/integrations/snipeit/test', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return badRequest('Malformed JSON body');
    const errors = [
      ...unknownKeys(body, ['base_url', 'token', 'rate_per_minute', 'page_size']),
      ...checkString(body, 'base_url', '/base_url', { min: 8, max: 2000, required: true }),
      ...checkString(body, 'token', '/token', { min: 1, max: 4096, required: true }),
      ...checkInteger(body, 'rate_per_minute', '/rate_per_minute', 6000),
      ...checkInteger(body, 'page_size', '/page_size', 5000),
    ];
    if (errors.length > 0) return validation(errors);
    return HttpResponse.json(
      testOutcome(
        String(body.base_url),
        String(body.token),
        typeof body.rate_per_minute === 'number' ? body.rate_per_minute : 120,
        typeof body.page_size === 'number' ? body.page_size : 500,
      ),
    );
  }),

  // ---- runs ----
  http.get('/v1/integrations/snipeit/runs', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const limit = Number(new URL(request.url).searchParams.get('limit') ?? 50);
    snipeData().runs.forEach(advance);
    const runs = [...snipeData().runs]
      .sort((a, b) =>
        a.created_at === b.created_at
          ? b.id.localeCompare(a.id)
          : b.created_at.localeCompare(a.created_at),
      )
      .slice(0, Math.max(1, Math.min(200, limit || 50)));
    return onePage(runs.map(runView));
  }),

  http.post('/v1/integrations/snipeit/runs', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const body = await readBody(request);
    if (!body) return badRequest('Malformed JSON body');
    const errors: FieldError[] = unknownKeys(body, [
      'connection_id',
      'connection',
      'objects',
      'include_history',
      'include_files',
    ]);
    const hasId = body.connection_id !== undefined;
    const hasConnection = body.connection !== undefined;
    if (hasId === hasConnection) {
      errors.push({
        pointer: '/',
        message: 'Give either "connection_id" or "connection".',
        code: 'invalid_union',
      });
    }
    let saved: MockConnection | undefined;
    if (hasId) {
      saved = isUuid(body.connection_id)
        ? snipeData().connections.find((c) => c.id === body.connection_id && c.saved)
        : undefined;
      if (!saved) {
        errors.push({
          pointer: '/connection_id',
          message: 'No such connection.',
          code: 'not-found',
        });
      }
    }
    const inline =
      hasConnection && typeof body.connection === 'object' && body.connection !== null
        ? (body.connection as Body)
        : null;
    if (hasConnection && !inline) {
      errors.push({ pointer: '/connection', message: 'Expected an object', code: 'invalid_type' });
    }
    if (inline) {
      errors.push(
        ...unknownKeys(
          inline,
          ['base_url', 'token', 'label', 'save', 'rate_per_minute', 'page_size'],
          '/connection',
        ),
        ...connectionErrors(inline, '/connection', true),
        ...checkString(inline, 'label', '/connection/label', { min: 1, max: 100, required: false }),
        ...checkBoolean(inline, 'save', '/connection/save'),
      );
    }
    let objects: SnipeObject[] = [...SNIPE_OBJECTS];
    if (body.objects !== undefined) {
      const list = body.objects;
      if (
        !Array.isArray(list) ||
        list.length === 0 ||
        list.some((o) => !(SNIPE_OBJECTS as readonly unknown[]).includes(o)) ||
        new Set(list).size !== list.length
      ) {
        errors.push({
          pointer: '/objects',
          message: 'Choose at least one known object type, each once.',
          code: 'invalid',
        });
      } else {
        objects = SNIPE_OBJECTS.filter((o) => list.includes(o));
      }
    }
    errors.push(
      ...checkBoolean(body, 'include_history', '/include_history'),
      ...checkBoolean(body, 'include_files', '/include_files'),
    );
    if (errors.length > 0) return validation(errors);
    snipeData().runs.forEach(advance);
    if (snipeData().runs.some((r) => RUNNING.includes(r.state))) {
      return problem(409, 'import-quota-exceeded', 'Another Snipe-IT run is running', {
        detail: 'Another Snipe-IT run of the organisation is still running.',
        headers: { 'Retry-After': '30' },
      });
    }
    const connection = saved ?? newConnection(inline!, inline!.save === true, guard.user.id);
    const at = nowIso();
    const run: MockSnipeRun = {
      id: newId('run'),
      state: 'fetching',
      failed_phase: null,
      connection_id: connection.id,
      base_url: connection.base_url,
      objects,
      include_history: body.include_history === true,
      include_files: body.include_files === true,
      progress: progressOf('fetch', null, 0, 0),
      counts: {},
      child_imports: {},
      estimate: null,
      requests_made: 0,
      throttled: 0,
      next_request_at: null,
      dry_run_digest: null,
      cancel_requested: false,
      error: null,
      requested_by: guard.user.id,
      started_at: at,
      fetched_at: null,
      dry_run_at: null,
      committed_at: null,
      finished_at: null,
      created_at: at,
      updated_at: at,
      phase_started_at: Date.now(),
      phase_offset: 0,
      cancel_at: null,
      fail_once: connection.token === MOCK_SNIPE_FLAKY_TOKEN,
      fail_limit: connection.token === MOCK_SNIPE_FLOOD_TOKEN,
      dry_runs: 0,
      _v: 1,
    };
    const legs = legsOf(run);
    run.progress = progressOf('fetch', legs[0]?.type ?? null, 0, totalOf(legs));
    for (const leg of legs) run.counts[leg.type] = emptyCounts();
    run.estimate = estimateOf(
      typesOf(run),
      connection.rate_per_minute,
      connection.page_size,
      false,
    );
    mutateSnipe((data) => {
      if (!saved) data.connections.push(connection);
      data.runs.push(run);
    });
    return queued(run);
  }),

  http.get('/v1/integrations/snipeit/runs/:id', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const run = runOr404(params.id);
    if (!run) return notFound('Snipe-IT run');
    return HttpResponse.json(runView(run), { headers: { ETag: etagOf(run._v) } });
  }),

  http.post('/v1/integrations/snipeit/runs/:id/dry-run', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const run = runOr404(params.id);
    if (!run) return notFound('Snipe-IT run');
    if (run.state !== 'fetched' && run.state !== 'dry_run_done') {
      return wrongState(run, 'a dry run', ['fetched', 'dry_run_done']);
    }
    mutateSnipe(() => {
      run.state = 'dry_running';
      run.dry_runs += 1;
      run.dry_run_digest = null;
      run.phase_started_at = Date.now();
      run.progress = progressOf('dry_run', null, 0, run.progress.total);
      touch(run);
    });
    return queued(run);
  }),

  http.post('/v1/integrations/snipeit/runs/:id/commit', async ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const run = runOr404(params.id);
    if (!run) return notFound('Snipe-IT run');
    const key = request.headers.get('idempotency-key');
    if (!key) return fail('idempotency-key-required');
    const body = await readBody(request);
    if (!body) return badRequest('Malformed JSON body');
    const signature = JSON.stringify(body);
    const scoped = `${run.id}:${key}`;
    const known = snipeData().idempotency[scoped];
    if (known) {
      if (known.signature !== signature) return fail('idempotency-key-reuse');
      return HttpResponse.json(known.body, {
        status: known.status,
        headers: { 'Idempotent-Replayed': 'true' },
      });
    }
    const errors = [
      ...unknownKeys(body, ['dry_run_digest']),
      ...(typeof body.dry_run_digest === 'string' && /^[0-9a-f]{64}$/.test(body.dry_run_digest)
        ? []
        : [
            {
              pointer: '/dry_run_digest',
              message: 'Expected a 64-character digest',
              code: 'invalid',
            },
          ]),
    ];
    if (errors.length > 0) return validation(errors);
    if (run.state !== 'dry_run_done') return wrongState(run, 'importing', ['dry_run_done']);
    if (body.dry_run_digest !== run.dry_run_digest) {
      return problem(409, 'import-stale-dry-run', 'The dry run changed', {
        detail: 'The digest is not the latest dry run of this run. Review the dry run again.',
        extensions: { current_digest: run.dry_run_digest },
      });
    }
    mutateSnipe((data) => {
      run.state = 'committing';
      run.phase_started_at = Date.now();
      run.progress = progressOf('commit', null, 0, run.progress.total);
      touch(run);
      data.idempotency[scoped] = { signature, status: 202, body: runView(run) as JsonBodyType };
    });
    return queued(run);
  }),

  http.post('/v1/integrations/snipeit/runs/:id/cancel', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const run = runOr404(params.id);
    if (!run) return notFound('Snipe-IT run');
    if (run.state === 'completed' || run.state === 'cancelled') {
      return wrongState(run, 'cancelling', [
        'fetching',
        'fetched',
        'dry_running',
        'dry_run_done',
        'committing',
        'failed',
      ]);
    }
    mutateSnipe(() => {
      if (RUNNING.includes(run.state)) {
        if (!run.cancel_requested) {
          run.cancel_requested = true;
          run.cancel_at = Date.now();
          touch(run);
        }
      } else {
        cancelNow(run);
      }
    });
    return HttpResponse.json(runView(run), { headers: { ETag: etagOf(run._v) } });
  }),

  http.post('/v1/integrations/snipeit/runs/:id/resume', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const run = runOr404(params.id);
    if (!run) return notFound('Snipe-IT run');
    if (run.state !== 'failed') return wrongState(run, 'resuming', ['failed']);
    if (!connectionOf(run)) return connectionMissing();
    mutateSnipe(() => {
      run.state = run.failed_phase ?? 'fetching';
      run.failed_phase = null;
      run.error = null;
      run.finished_at = null;
      run.phase_started_at = Date.now();
      run.progress = {
        ...run.progress,
        phase:
          run.state === 'dry_running' ? 'dry_run' : run.state === 'committing' ? 'commit' : 'fetch',
      };
      touch(run);
    });
    return queued(run);
  }),
];
