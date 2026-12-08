import type { components } from '@assettracker/api-client';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { MOCK_WEBHOOK_IDS } from './fixtures';
import { checkIfMatch, etagOf, problem, requireSession } from './http';
import { currentOrganisationKey } from './onboarding-handlers';
import { onMockReset } from './state';

/**
 * Mock of the outgoing webhooks (M5-HOOK-01..03, ED-74; openapi tag `Webhooks`). One set of endpoints
 * and deliveries per organisation, kept in `localStorage` like the rest of the mock, seeded with:
 *
 *  - an active endpoint (Helpdesk sync) whose log has a dead delivery (8 failed attempts, HTTP 500), a
 *    replay of it that succeeded (`replay_of`), a delivery waiting for its third attempt (`retrying`), a
 *    test and enough older deliveries for a second page;
 *  - an endpoint the system paused after repeated failure (its host has `down` in the name: every
 *    delivery to such a host fails).
 *
 * A test or a replay is `pending` and settles when it is read after `settleMs` (1.2 s; tests set 0):
 * succeeded with HTTP 200, or failed for a `down` host (a test is sent once and is then `dead`; a replay
 * is `retrying`). The signing secret (`whsec_` + 43 characters) is in the create and rotate answers
 * only; both refuse an `Idempotency-Key` (400 `idempotency-key-invalid`). `webhook:manage` only.
 * Mock-only.
 */
type S = components['schemas'];
type Endpoint = S['WebhookEndpoint'];
type Delivery = S['WebhookDelivery'];
type DeliveryDetail = S['WebhookDeliveryDetail'];
type Attempt = S['WebhookAttempt'];
type EventType = S['WebhookEventType'];

const PERMISSION = { permission: 'webhook:manage' } as const;
const MUTATION = { mutation: true, permission: 'webhook:manage' } as const;
const KEY = 'at-mock-webhooks';
const MAX_ENDPOINTS = 20;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The backoff of the 8 attempts of a delivery, from its creation. */
const BACKOFF = [0, MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 5 * HOUR, 10 * HOUR, 24 * HOUR];

export const MOCK_WEBHOOK_EVENT_TYPES: EventType[] = [
  { type: 'asset.created', description: 'An asset was created.', resource: 'asset' },
  { type: 'asset.updated', description: 'An asset was changed.', resource: 'asset' },
  { type: 'asset.checked_out', description: 'An asset was checked out.', resource: 'asset' },
  { type: 'asset.checked_in', description: 'An asset was checked in.', resource: 'asset' },
  {
    type: 'asset.status_changed',
    description: 'An asset moved to another status label.',
    resource: 'asset',
  },
  { type: 'license.expiring', description: 'A licence expires soon.', resource: 'license' },
  {
    type: 'stocktake.completed',
    description: 'A stocktake was completed.',
    resource: 'stocktake',
  },
  { type: 'loan.overdue', description: 'A loan is overdue.', resource: 'assignment' },
  { type: 'ping', description: 'The test event.', resource: null },
];
export { MOCK_WEBHOOK_IDS };

const SUBSCRIBABLE: string[] = MOCK_WEBHOOK_EVENT_TYPES.map((e) => e.type).filter(
  (t) => t !== 'ping',
);

interface MockEndpoint extends Endpoint {
  version: number;
  secret: string;
  previous_secret: string | null;
}

interface MockDelivery extends DeliveryDetail {
  /** A pending delivery settles once it is read after this time (ms). */
  settle_at: number | null;
}

interface Store {
  endpoints: MockEndpoint[];
  deliveries: MockDelivery[];
}

const DEFAULT_SETTLE_MS = 1200;
let settleMs = DEFAULT_SETTLE_MS;

/** How long a test or replay stays `pending` (unit tests: 0). */
export function setMockWebhookTiming(ms: number): void {
  settleMs = ms;
}

let memory: Record<string, Store> | undefined;

function all(): Record<string, Store> {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as Record<string, Store>) : {};
  } catch {
    memory = {};
  }
  return memory;
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(all()));
  } catch {
    // storage unavailable: memory only
  }
}

onMockReset(() => {
  memory = undefined;
  settleMs = DEFAULT_SETTLE_MS;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // ignore
  }
});

const iso = (ms: number) => new Date(ms).toISOString();

let sequence = 0;
function newId(kind: 'endpoint' | 'delivery' | 'event'): string {
  sequence += 1;
  const tail = (Date.now().toString(16) + sequence.toString(16).padStart(4, '0')).slice(-12);
  const group = kind === 'endpoint' ? '00ee' : kind === 'delivery' ? '00ef' : '00f0';
  return `0190a6b2-${group}-7000-9000-${tail.padStart(12, '0')}`;
}

const SECRET_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** A fake signing secret of the contract's shape: `whsec_` and 43 characters. */
export function mockSecret(): string {
  const bytes = new Uint8Array(43);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `whsec_${[...bytes].map((b) => SECRET_CHARS[b % 64]).join('')}`;
}

/** A stable fake hex "signature" (the mock does not sign anything). */
function fakeSignature(seed: string): string {
  let h = 2166136261;
  let out = '';
  for (let round = 0; round < 8; round += 1) {
    for (const ch of `${seed}:${round}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

/** Every delivery to a host with `down` in its name fails (the seeded CRM endpoint). */
const failingHost = (url: string) => {
  try {
    return new URL(url).hostname.includes('down');
  } catch {
    return false;
  }
};

const ASSET = {
  id: '0190a6b2-0010-7000-8000-000000000124',
  asset_tag: 'AT-00124',
  name: 'MacBook Pro 14"',
  serial: 'C02XK1JHMD6T',
  status_label: { id: '0190a6b2-0020-7000-8000-000000000002', name: 'Deployed' },
  location: { id: '0190a6b2-0030-7000-8000-000000000003', name: 'Head office' },
};

function envelope(eventId: string, type: string, at: number, endpointId: string): string {
  const data =
    type === 'ping'
      ? { message: 'This is a test event from Asset Tracker.', endpoint_id: endpointId }
      : type.startsWith('license.')
        ? { id: '0190a6b2-0040-7000-8000-000000000007', name: 'Adobe Creative Cloud', seats: 25 }
        : type.startsWith('stocktake.')
          ? {
              id: '0190a6b2-0050-7000-8000-000000000002',
              name: 'Head office, Q4',
              state: 'completed',
            }
          : type === 'loan.overdue'
            ? {
                id: '0190a6b2-0060-7000-8000-000000000011',
                asset_id: ASSET.id,
                person: { id: '0190a6b2-0070-7000-8000-000000000031', name: 'Priya Patel' },
                due_at: iso(at - 2 * DAY),
              }
            : ASSET;
  const context =
    type === 'asset.status_changed'
      ? { previous_status_id: '0190a6b2-0020-7000-8000-000000000001' }
      : type === 'asset.checked_out'
        ? { assignment_id: '0190a6b2-0060-7000-8000-000000000012' }
        : type === 'loan.overdue'
          ? { days_overdue: 2 }
          : type === 'license.expiring'
            ? { days_left: 14 }
            : {};
  return JSON.stringify({ id: eventId, type, created_at: iso(at), data, context });
}

function headersFor(
  endpoint: MockEndpoint,
  d: Pick<MockDelivery, 'id' | 'event_id' | 'event_type'>,
  at: number | null,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'AssetTracker-Webhooks/1.0',
    'X-Event-Id': d.event_id,
    'X-Event-Type': d.event_type,
    'X-Delivery-Id': d.id,
  };
  if (at === null) return headers;
  const signatures = [`v1=${fakeSignature(`${endpoint.secret}:${d.id}:${at}`)}`];
  if (endpoint.previous_secret && endpoint.previous_secret_expires_at) {
    if (Date.parse(endpoint.previous_secret_expires_at) > at) {
      signatures.push(`v1=${fakeSignature(`${endpoint.previous_secret}:${d.id}:${at}`)}`);
    }
  }
  headers['X-Timestamp'] = String(Math.floor(at / 1000));
  headers['X-Signature'] = signatures.join(',');
  return headers;
}

function attemptsOf(
  created: number,
  count: number,
  last: 'succeeded' | 'failed',
  failure: { status: number | null; error: string },
): Attempt[] {
  return Array.from({ length: count }, (_, i) => {
    const ok = i === count - 1 && last === 'succeeded';
    return {
      n: i + 1,
      at: iso(created + (BACKOFF[i] ?? i * HOUR)),
      outcome: ok ? 'succeeded' : 'failed',
      response_status: ok ? 200 : failure.status,
      latency_ms: ok
        ? 64 + ((Math.floor(created / 60_000) * 7 + i * 37) % 180)
        : failure.status === null
          ? 10_000
          : 180 + i * 23,
      error: ok ? null : failure.error,
    };
  });
}

function makeDelivery(
  endpoint: MockEndpoint,
  options: {
    id?: string;
    eventId?: string;
    type: string;
    created: number;
    status: Delivery['status'];
    attempts: Attempt[];
    next?: number | null;
    replayOf?: string | null;
    requestedBy?: string | null;
    responseBody?: string | null;
    body?: string;
  },
): MockDelivery {
  const id = options.id ?? newId('delivery');
  const eventId = options.eventId ?? newId('event');
  const last = options.attempts.at(-1);
  const lastAt = last ? Date.parse(last.at) : null;
  const base = { id, event_id: eventId, event_type: options.type };
  return {
    ...base,
    endpoint_id: endpoint.id,
    status: options.status,
    attempt_count: options.attempts.length,
    next_attempt_at: options.next ? iso(options.next) : null,
    last_attempt_at: last?.at ?? null,
    response_status: last?.response_status ?? null,
    latency_ms: last?.latency_ms ?? null,
    error: last?.error ?? null,
    replay_of: options.replayOf ?? null,
    requested_by: options.requestedBy ?? null,
    created_at: iso(options.created),
    updated_at: last?.at ?? iso(options.created),
    request: {
      url: endpoint.url,
      headers: headersFor(endpoint, base, lastAt),
      body: options.body ?? envelope(eventId, options.type, options.created, endpoint.id),
    },
    response: {
      status: last?.response_status ?? null,
      body: last
        ? (options.responseBody ?? (last.outcome === 'succeeded' ? '{"ok":true}' : null))
        : null,
    },
    attempts: options.attempts,
    settle_at: null,
  };
}

function seed(userId: string): Store {
  const now = Date.now();
  const helpdesk: MockEndpoint = {
    id: MOCK_WEBHOOK_IDS.helpdesk,
    url: 'https://helpdesk.example.com/hooks/asset-tracker',
    description: 'Helpdesk sync',
    events: ['asset.checked_out', 'asset.checked_in', 'asset.status_changed', 'loan.overdue'],
    status: 'active',
    paused_reason: null,
    paused_at: null,
    secret_rotated_at: null,
    previous_secret_expires_at: null,
    consecutive_failures: 2,
    failing_since: iso(now - 5 * MINUTE),
    last_delivery_at: iso(now - 4 * MINUTE),
    last_delivery_status: 'failed',
    last_success_at: iso(now - 40 * MINUTE),
    created_by: userId,
    created_at: iso(now - 30 * DAY),
    updated_at: iso(now - 30 * DAY),
    version: 1,
    secret: mockSecret(),
    previous_secret: null,
  };
  const crm: MockEndpoint = {
    id: MOCK_WEBHOOK_IDS.crm,
    url: 'https://crm-down.example.net/webhooks/asset-tracker',
    description: 'Old CRM',
    events: ['asset.created', 'asset.updated', 'license.expiring', 'stocktake.completed'],
    status: 'paused',
    paused_reason: 'failures',
    paused_at: iso(now - 2 * DAY),
    secret_rotated_at: iso(now - 60 * DAY),
    previous_secret_expires_at: null,
    consecutive_failures: 40,
    failing_since: iso(now - 5 * DAY),
    last_delivery_at: iso(now - 2 * DAY),
    last_delivery_status: 'failed',
    last_success_at: iso(now - 6 * DAY),
    created_by: userId,
    created_at: iso(now - 90 * DAY),
    updated_at: iso(now - 2 * DAY),
    version: 3,
    secret: mockSecret(),
    previous_secret: null,
  };

  const deadCreated = now - 26 * HOUR;
  const dead = makeDelivery(helpdesk, {
    id: MOCK_WEBHOOK_IDS.dead,
    type: 'asset.status_changed',
    created: deadCreated,
    status: 'dead',
    attempts: attemptsOf(deadCreated, 8, 'failed', {
      status: 500,
      error: 'The endpoint answered 500 Internal Server Error.',
    }),
    responseBody: '{"error":"database unavailable"}',
  });
  const replayCreated = now - 40 * MINUTE;
  const replay = makeDelivery(helpdesk, {
    id: MOCK_WEBHOOK_IDS.replay,
    eventId: dead.event_id,
    type: dead.event_type,
    created: replayCreated,
    status: 'succeeded',
    attempts: attemptsOf(replayCreated, 1, 'succeeded', { status: null, error: '' }),
    replayOf: dead.id,
    requestedBy: userId,
    body: dead.request.body,
  });
  const retryCreated = now - 5 * MINUTE;
  const retrying = makeDelivery(helpdesk, {
    id: MOCK_WEBHOOK_IDS.retrying,
    type: 'asset.checked_out',
    created: retryCreated,
    status: 'retrying',
    attempts: attemptsOf(retryCreated, 2, 'failed', {
      status: 502,
      error: 'The endpoint answered 502 Bad Gateway.',
    }),
    next: retryCreated + BACKOFF[2]!,
    responseBody: '<html><body><h1>502 Bad Gateway</h1></body></html>',
  });
  const pingCreated = now - 3 * HOUR;
  const ping = makeDelivery(helpdesk, {
    type: 'ping',
    created: pingCreated,
    status: 'succeeded',
    attempts: attemptsOf(pingCreated, 1, 'succeeded', { status: null, error: '' }),
    requestedBy: userId,
  });
  const checkedInCreated = now - 6 * HOUR;
  const checkedIn = makeDelivery(helpdesk, {
    type: 'asset.checked_in',
    created: checkedInCreated,
    status: 'succeeded',
    attempts: attemptsOf(checkedInCreated, 1, 'succeeded', { status: null, error: '' }),
  });
  const older = Array.from({ length: 24 }, (_, i) => {
    const created = now - 2 * DAY - i * 5 * HOUR;
    return makeDelivery(helpdesk, {
      type: helpdesk.events[i % helpdesk.events.length]!,
      created,
      status: 'succeeded',
      attempts: attemptsOf(created, i % 7 === 3 ? 2 : 1, 'succeeded', {
        status: 503,
        error: 'The endpoint answered 503 Service Unavailable.',
      }),
    });
  });

  const crmDeliveries = [
    ...[2, 3, 4].map((days, i) => {
      const created = now - days * DAY - 3 * HOUR;
      return makeDelivery(crm, {
        type: crm.events[i]!,
        created,
        status: 'dead',
        attempts: attemptsOf(
          created,
          8,
          'failed',
          i === 1
            ? { status: null, error: 'The endpoint did not answer within 10 seconds.' }
            : { status: 503, error: 'The endpoint answered 503 Service Unavailable.' },
        ),
        responseBody: i === 1 ? null : 'Service Unavailable',
      });
    }),
    ...[1, 2].map((hours, i) =>
      makeDelivery(crm, {
        type: crm.events[i]!,
        created: now - 2 * DAY + hours * HOUR,
        status: 'cancelled',
        attempts: [],
      }),
    ),
    makeDelivery(crm, {
      type: 'asset.created',
      created: now - 6 * DAY,
      status: 'succeeded',
      attempts: attemptsOf(now - 6 * DAY, 1, 'succeeded', { status: null, error: '' }),
    }),
  ];

  return {
    endpoints: [helpdesk, crm],
    deliveries: [retrying, replay, ping, checkedIn, dead, ...older, ...crmDeliveries],
  };
}

function storeOf(userId: string): Store {
  const key = currentOrganisationKey() ?? 'default';
  const records = all();
  if (!records[key]) {
    records[key] = seed(userId);
    save();
  }
  return records[key]!;
}

/** Settles every pending test or replay whose moment has come, and updates its endpoint's health. */
function settle(store: Store): void {
  const now = Date.now();
  let changed = false;
  for (const d of store.deliveries) {
    if (d.status !== 'pending' || d.settle_at === null || d.settle_at > now) continue;
    const endpoint = store.endpoints.find((e) => e.id === d.endpoint_id);
    if (!endpoint) continue;
    changed = true;
    const at = d.settle_at;
    const fails = failingHost(d.request.url);
    const attempt: Attempt = fails
      ? {
          n: d.attempts.length + 1,
          at: iso(at),
          outcome: 'failed',
          response_status: 503,
          latency_ms: 214,
          error: 'The endpoint answered 503 Service Unavailable.',
        }
      : {
          n: d.attempts.length + 1,
          at: iso(at),
          outcome: 'succeeded',
          response_status: 200,
          latency_ms: 87 + ((d.attempts.length * 11) % 60),
          error: null,
        };
    d.attempts.push(attempt);
    d.attempt_count = d.attempts.length;
    d.last_attempt_at = attempt.at;
    d.response_status = attempt.response_status;
    d.latency_ms = attempt.latency_ms;
    d.error = attempt.error ?? null;
    d.updated_at = attempt.at;
    d.settle_at = null;
    d.request.headers = headersFor(endpoint, d, at);
    d.response = {
      status: attempt.response_status,
      body: fails ? 'Service Unavailable' : '{"ok":true}',
    };
    if (fails) {
      // a test is sent once; anything else waits for the next attempt
      d.status = d.event_type === 'ping' ? 'dead' : 'retrying';
      d.next_attempt_at = d.status === 'retrying' ? iso(at + BACKOFF[1]!) : null;
      endpoint.consecutive_failures += 1;
      endpoint.failing_since ??= attempt.at;
      endpoint.last_delivery_status = 'failed';
    } else {
      d.status = 'succeeded';
      d.next_attempt_at = null;
      endpoint.consecutive_failures = 0;
      endpoint.failing_since = null;
      endpoint.last_success_at = attempt.at;
      endpoint.last_delivery_status = 'succeeded';
    }
    endpoint.last_delivery_at = attempt.at;
  }
  if (changed) save();
}

const viewOf = ({
  version: _v,
  secret: _s,
  previous_secret: _p,
  ...rest
}: MockEndpoint): Endpoint => rest;
const withSecret = (endpoint: MockEndpoint) => ({ ...viewOf(endpoint), secret: endpoint.secret });
const deliveryOf = ({
  request: _req,
  response: _res,
  attempts: _a,
  settle_at: _s,
  ...rest
}: MockDelivery): Delivery => rest;
const detailOf = ({ settle_at: _s, ...rest }: MockDelivery): DeliveryDetail => rest;

const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|metadata\.google\.internal)$/i;

type Problem = { pointer: string; message: string; code: string };

function checkUrl(value: unknown, problems: Problem[]): void {
  if (typeof value !== 'string' || value.length < 8 || value.length > 2000) {
    problems.push({ pointer: '/url', code: 'invalid', message: 'Enter a full https:// address.' });
    return;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    problems.push({ pointer: '/url', code: 'invalid', message: 'This is not a valid address.' });
    return;
  }
  if (url.protocol !== 'https:') {
    problems.push({
      pointer: '/url',
      code: 'https-required',
      message: 'Use an address that starts with https://.',
    });
  } else if (url.username || url.password) {
    problems.push({
      pointer: '/url',
      code: 'credentials-not-allowed',
      message: 'Remove the user name and password from the address.',
    });
  } else if (PRIVATE_HOST.test(url.hostname)) {
    problems.push({
      pointer: '/url',
      code: 'private-address',
      message:
        'This address is on a private or local network. Use an address the internet can reach.',
    });
  }
}

function checkEvents(value: unknown, problems: Problem[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push({ pointer: '/events', code: 'required', message: 'Choose at least one event.' });
    return;
  }
  value.forEach((type, i) => {
    if (typeof type !== 'string' || !SUBSCRIBABLE.includes(type)) {
      problems.push({
        pointer: `/events/${i}`,
        code: 'unknown-event-type',
        message: `${String(type)} is not an event type you can choose.`,
      });
    }
  });
  if (new Set(value).size !== value.length) {
    problems.push({ pointer: '/events', code: 'duplicate', message: 'An event is listed twice.' });
  }
}

function validate(body: Record<string, unknown>, partial: boolean): Response | null {
  const problems: Problem[] = [];
  for (const key of Object.keys(body)) {
    if (!['url', 'description', 'events'].includes(key)) {
      problems.push({ pointer: `/${key}`, code: 'unknown-field', message: 'Unknown field.' });
    }
  }
  if (!partial || 'url' in body) checkUrl(body.url, problems);
  if (!partial || 'events' in body) checkEvents(body.events, problems);
  if (
    'description' in body &&
    body.description !== null &&
    (typeof body.description !== 'string' || body.description.length > 500)
  ) {
    problems.push({
      pointer: '/description',
      code: 'too-long',
      message: 'Use at most 500 characters.',
    });
  }
  return problems.length
    ? problem(422, 'validation-failed', 'The request has invalid fields', { errors: problems })
    : null;
}

function noIdempotencyKey(request: Request): Response | null {
  return request.headers.has('idempotency-key')
    ? problem(400, 'idempotency-key-invalid', 'Idempotency-Key is not accepted here', {
        detail: 'The answer holds the signing secret, so it is never stored for a replay.',
      })
    : null;
}

const json = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const body: unknown = await request.json();
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

function page<T>(rows: T[], params: URLSearchParams) {
  const limit = Math.min(Math.max(Number(params.get('limit') ?? 25) || 25, 1), 100);
  const offset = Number(params.get('cursor') ?? 0) || 0;
  const slice = rows.slice(offset, offset + limit);
  const more = offset + limit < rows.length;
  return {
    data: slice,
    page: { next_cursor: more ? String(offset + limit) : null, has_more: more },
  };
}

const notFound = () => problem(404, 'not-found', 'Webhook endpoint not found');

export const webhookHandlers: HttpHandler[] = [
  http.get('/v1/webhooks/event-types', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    return HttpResponse.json({ data: MOCK_WEBHOOK_EVENT_TYPES });
  }),

  http.get('/v1/webhooks', ({ request }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    settle(store);
    const rows = [...store.endpoints]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(viewOf);
    return HttpResponse.json(page(rows, new URL(request.url).searchParams));
  }),

  http.post('/v1/webhooks', async ({ request }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = noIdempotencyKey(request);
    if (refused) return refused;
    const body = await json(request);
    const invalid = validate(body, false);
    if (invalid) return invalid;
    const store = storeOf(guard.user.id);
    if (store.endpoints.length >= MAX_ENDPOINTS) {
      return problem(409, 'conflict', 'Too many webhook endpoints', {
        detail: `An organisation can have at most ${MAX_ENDPOINTS} endpoints.`,
      });
    }
    const now = iso(Date.now());
    const endpoint: MockEndpoint = {
      id: newId('endpoint'),
      url: body.url as string,
      description: (body.description as string | null | undefined) ?? null,
      events: body.events as Endpoint['events'],
      status: 'active',
      paused_reason: null,
      paused_at: null,
      secret_rotated_at: null,
      previous_secret_expires_at: null,
      consecutive_failures: 0,
      failing_since: null,
      last_delivery_at: null,
      last_delivery_status: null,
      last_success_at: null,
      created_by: guard.user.id,
      created_at: now,
      updated_at: now,
      version: 1,
      secret: mockSecret(),
      previous_secret: null,
    };
    store.endpoints.push(endpoint);
    save();
    return HttpResponse.json(withSecret(endpoint), {
      status: 201,
      headers: { ETag: etagOf(endpoint.version), Location: `/v1/webhooks/${endpoint.id}` },
    });
  }),

  http.get('/v1/webhooks/:id', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    settle(store);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    return HttpResponse.json(viewOf(endpoint), { headers: { ETag: etagOf(endpoint.version) } });
  }),

  http.patch('/v1/webhooks/:id', async ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    const stale = checkIfMatch(request, endpoint.version);
    if (stale) return stale;
    const body = await json(request);
    const invalid = validate(body, true);
    if (invalid) return invalid;
    if ('url' in body) endpoint.url = body.url as string;
    if ('description' in body) endpoint.description = (body.description as string | null) ?? null;
    if ('events' in body) endpoint.events = body.events as Endpoint['events'];
    endpoint.version += 1;
    endpoint.updated_at = iso(Date.now());
    save();
    return HttpResponse.json(viewOf(endpoint), { headers: { ETag: etagOf(endpoint.version) } });
  }),

  http.delete('/v1/webhooks/:id', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    const stale = checkIfMatch(request, endpoint.version);
    if (stale) return stale;
    for (const d of store.deliveries) {
      if (d.endpoint_id === endpoint.id && (d.status === 'pending' || d.status === 'retrying')) {
        d.status = 'cancelled';
        d.next_attempt_at = null;
        d.settle_at = null;
      }
    }
    store.endpoints = store.endpoints.filter((e) => e.id !== endpoint.id);
    save();
    return new HttpResponse(null, { status: 204 });
  }),

  http.post('/v1/webhooks/:id/pause', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    if (endpoint.status !== 'paused') {
      endpoint.status = 'paused';
      endpoint.paused_reason = 'manual';
      endpoint.paused_at = iso(Date.now());
      endpoint.version += 1;
      endpoint.updated_at = endpoint.paused_at;
      save();
    }
    return HttpResponse.json(viewOf(endpoint), { headers: { ETag: etagOf(endpoint.version) } });
  }),

  http.post('/v1/webhooks/:id/resume', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    if (endpoint.status !== 'active') {
      endpoint.status = 'active';
      endpoint.paused_reason = null;
      endpoint.paused_at = null;
      endpoint.consecutive_failures = 0;
      endpoint.failing_since = null;
      endpoint.version += 1;
      endpoint.updated_at = iso(Date.now());
      save();
    }
    return HttpResponse.json(viewOf(endpoint), { headers: { ETag: etagOf(endpoint.version) } });
  }),

  http.post('/v1/webhooks/:id/rotate-secret', async ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const refused = noIdempotencyKey(request);
    if (refused) return refused;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    const body = await json(request);
    const hours = body.overlap_hours ?? 24;
    if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 0 || hours > 168) {
      return problem(422, 'validation-failed', 'The request has invalid fields', {
        errors: [
          { pointer: '/overlap_hours', code: 'out-of-range', message: 'Use 0 to 168 hours.' },
        ],
      });
    }
    const now = Date.now();
    endpoint.previous_secret = hours > 0 ? endpoint.secret : null;
    endpoint.previous_secret_expires_at = hours > 0 ? iso(now + hours * HOUR) : null;
    endpoint.secret = mockSecret();
    endpoint.secret_rotated_at = iso(now);
    endpoint.version += 1;
    endpoint.updated_at = iso(now);
    save();
    return HttpResponse.json(withSecret(endpoint), {
      headers: { ETag: etagOf(endpoint.version) },
    });
  }),

  http.post('/v1/webhooks/:id/test', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    const now = Date.now();
    const delivery = makeDelivery(endpoint, {
      type: 'ping',
      created: now,
      status: 'pending',
      attempts: [],
      requestedBy: guard.user.id,
    });
    delivery.settle_at = now + settleMs;
    store.deliveries.unshift(delivery);
    save();
    return HttpResponse.json(deliveryOf(delivery), {
      status: 202,
      headers: { Location: `/v1/webhooks/${endpoint.id}/deliveries/${delivery.id}` },
    });
  }),

  http.get('/v1/webhooks/:id/deliveries', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    settle(store);
    if (!store.endpoints.some((e) => e.id === params.id)) return notFound();
    const search = new URL(request.url).searchParams;
    const status = search.get('status');
    const type = search.get('event_type');
    const rows = store.deliveries
      .filter((d) => d.endpoint_id === params.id)
      .filter((d) => !status || d.status === status)
      .filter((d) => !type || d.event_type === type)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(deliveryOf);
    return HttpResponse.json(page(rows, search));
  }),

  http.get('/v1/webhooks/:id/deliveries/:deliveryId', ({ request, params }) => {
    const guard = requireSession(request, PERMISSION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    settle(store);
    if (!store.endpoints.some((e) => e.id === params.id)) return notFound();
    const delivery = store.deliveries.find(
      (d) => d.id === params.deliveryId && d.endpoint_id === params.id,
    );
    if (!delivery) return problem(404, 'not-found', 'Delivery not found');
    return HttpResponse.json(detailOf(delivery));
  }),

  http.post('/v1/webhooks/:id/deliveries/:deliveryId/replay', ({ request, params }) => {
    const guard = requireSession(request, MUTATION);
    if (!guard.ok) return guard.response;
    const store = storeOf(guard.user.id);
    const endpoint = store.endpoints.find((e) => e.id === params.id);
    if (!endpoint) return notFound();
    const original = store.deliveries.find(
      (d) => d.id === params.deliveryId && d.endpoint_id === endpoint.id,
    );
    if (!original) return problem(404, 'not-found', 'Delivery not found');
    if (endpoint.status === 'paused') {
      return problem(409, 'conflict', 'The endpoint is paused', {
        detail: 'The endpoint is paused: resume it first.',
      });
    }
    const now = Date.now();
    const delivery = makeDelivery(endpoint, {
      eventId: original.event_id,
      type: original.event_type,
      created: now,
      status: 'pending',
      attempts: [],
      replayOf: original.id,
      requestedBy: guard.user.id,
      body: original.request.body,
    });
    delivery.settle_at = now + settleMs;
    store.deliveries.unshift(delivery);
    save();
    return HttpResponse.json(deliveryOf(delivery), {
      status: 202,
      headers: { Location: `/v1/webhooks/${endpoint.id}/deliveries/${delivery.id}` },
    });
  }),
];
