// The realistic request mix of many organisations (M6-MON-04): what the web app, the phone app and the public
// website ask for, at a fixed total rate.
//
//   RPS=100 DURATION=5m k6 run loadtest/k6/mix.js        (loadtest/run.sh runs it in Docker next to the stack)
//
// Environment: BASE_URL, LOAD_PASSWORD, TENANTS_FILE, RPS (requests a second, all kinds together; default 100),
// DURATION (default 5m), SESSIONS (organisations signed in at the start, default all of tenants.json), OUT (summary
// JSON path, default /scripts/results/raw/mix.json).
//
// Shares of the requests (a share is per request: a check-out + check-in iteration is two requests): see MIX below.
// Each kind is its own constant-arrival-rate scenario, so a slow kind cannot slow the arrival of the others (an open
// model, like real users: they do not wait for each other).
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';
import {
  BASE,
  authHeaders,
  ipOf,
  login,
  perName,
  pick,
  pickTenant,
  summaryOf,
  tenants,
  uuid4,
} from './lib.js';

const RPS = Number(__ENV.RPS || 100);
const DURATION = __ENV.DURATION || '5m';

// [scenario, share of all requests, requests per iteration]
const MIX = [
  ['scan', 0.24, 1], // the phone's hot path: GET /v1/scan/resolve
  ['detail', 0.16, 1], // GET /v1/assets/{id} (and its history now and then)
  ['list', 0.13, 1], // GET /v1/assets?limit=50 (the web's first page, sorted)
  ['search', 0.11, 1], // GET /v1/assets?q= and the global search
  ['filter', 0.09, 1], // GET /v1/assets with filters
  ['dashboard', 0.09, 1], // dashboard counts, activity, Home summary
  ['custody', 0.1, 2], // POST checkout + POST checkin (writes: history, audit, outbox, webhooks)
  ['reports', 0.01, 1], // a report page or the Reports overview
  ['exportCsv', 0.0005, 1], // POST /v1/exports (the worker writes the CSV)
  ['prices', 0.06, 1], // the public website's price list (no sign-in)
  ['signIn', 0.01, 1], // a person signing in (argon2)
];
const NAMES = [
  'scan',
  'detail',
  'history',
  'list',
  'search',
  'global-search',
  'filter',
  'dash-counts',
  'dash-activity',
  'summary',
  'checkout',
  'checkin',
  'report-inventory',
  'report-overview',
  'export',
  'prices',
  'login',
];

const scenarios = {};
for (const [name, share, perIter] of MIX) {
  const perMinute = Math.max(1, Math.round((RPS * share * 60) / perIter));
  scenarios[name] = {
    executor: 'constant-arrival-rate',
    exec: name,
    rate: perMinute,
    timeUnit: '1m',
    duration: DURATION,
    preAllocatedVUs: Math.max(2, Math.ceil((perMinute / 60) * 0.5)),
    maxVUs: Math.max(10, Math.ceil((perMinute / 60) * 20)),
    gracefulStop: '30s',
  };
}

export const options = {
  scenarios,
  setupTimeout: '15m',
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
  thresholds: perName(NAMES),
  discardResponseBodies: false,
};

const exportQueued = new Counter('export_queued');
const exportRefused = new Counter('export_quota_429');
const custodyConflicts = new Counter('custody_409');
const exportWait = new Trend('export_seconds_to_ready');

/** One Asset manager session per organisation (`admin@<slug>.example`), each from its own address. */
export function setup() {
  const n = Math.min(Number(__ENV.SESSIONS || tenants.length), tenants.length);
  const sessions = [];
  const batch = 8;
  for (let i = 0; i < n; i += batch) {
    const reqs = [];
    for (let k = i; k < Math.min(n, i + batch); k++) {
      reqs.push({
        method: 'POST',
        url: `${BASE}/v1/auth/login`,
        body: JSON.stringify({
          email: `admin@${tenants[k].slug}.example`,
          password: __ENV.LOAD_PASSWORD,
        }),
        params: {
          headers: { 'content-type': 'application/json', 'x-forwarded-for': ipOf(900_000 + k) },
          tags: { name: 'setup-login' },
        },
      });
    }
    const out = http.batch(reqs);
    out.forEach((res, j) => {
      const name = Object.keys(res.cookies).find((c) => c.endsWith('at_session'));
      if (res.status !== 200 || !name) {
        throw new Error(
          `setup login of ${tenants[i + j].slug} failed: HTTP ${res.status} ${res.body}`,
        );
      }
      sessions.push({
        cookie: `${name}=${res.cookies[name][0].value}`,
        csrf: res.json().csrf_token,
      });
    });
  }
  return { sessions };
}

function tenantAndSession(data) {
  let t = pickTenant();
  if (t >= data.sessions.length) t = Math.floor(Math.random() * data.sessions.length);
  return { t: tenants[t], s: data.sessions[t] };
}
const get = (path, s, name) =>
  http.get(`${BASE}${path}`, { headers: authHeaders(s), tags: { name } });

export function scan(data) {
  const { t, s } = tenantAndSession(data);
  const res = get(`/v1/scan/resolve?code=${encodeURIComponent(pick(t.assets)[1])}`, s, 'scan');
  check(res, { 'scan 200': (r) => r.status === 200 });
}

export function detail(data) {
  const { t, s } = tenantAndSession(data);
  const id = pick(t.assets)[0];
  if (Math.random() < 0.25) get(`/v1/assets/${id}/history?limit=20`, s, 'history');
  else get(`/v1/assets/${id}`, s, 'detail');
}

export function list(data) {
  const { s } = tenantAndSession(data);
  get(`/v1/assets?limit=50${Math.random() < 0.3 ? '&include_total=true' : ''}`, s, 'list');
}

const WORDS = [
  'ThinkPad',
  'Latitude',
  'MacBook',
  'device 12',
  'LAP000',
  'PERF-0001',
  'Dell',
  'monitor',
];
export function search(data) {
  const { s } = tenantAndSession(data);
  const q = encodeURIComponent(pick(WORDS));
  if (Math.random() < 0.3) get(`/v1/search?q=${q}`, s, 'global-search');
  else get(`/v1/assets?limit=25&q=${q}`, s, 'search');
}

const FILTERS = [
  'state_type=deployable&assigned=false',
  'state_type=deployed',
  'assigned=true&sort=-updated_at',
  'warranty_end_before=2026-12-31&sort=warranty_end',
  'purchase_date_from=2024-01-01&sort=-purchase_date',
];
export function filter(data) {
  const { s } = tenantAndSession(data);
  get(`/v1/assets?limit=50&${pick(FILTERS)}`, s, 'filter');
}

export function dashboard(data) {
  const { s } = tenantAndSession(data);
  const r = Math.random();
  if (r < 0.4) get('/v1/dashboard/counts', s, 'dash-counts');
  else if (r < 0.7) get('/v1/dashboard/activity', s, 'dash-activity');
  else get('/v1/assets/summary', s, 'summary');
}

/**
 * Check out then check in. Each virtual user owns one asset of one organisation (by its number), so two users never
 * fight over the same asset; a 409 (left checked out by an interrupted run) is checked in first.
 */
export function custody(data) {
  const vu = exec.vu.idInTest;
  const n = Math.min(data.sessions.length, tenants.length);
  const t = tenants[vu % n];
  const s = data.sessions[vu % n];
  if (!t.free || t.free.length === 0 || !t.people) return;
  const id = t.free[Math.floor(vu / n) % t.free.length];
  const post = (path, body, name) =>
    http.post(`${BASE}${path}`, JSON.stringify(body), {
      headers: authHeaders(s, { 'content-type': 'application/json', 'idempotency-key': uuid4() }),
      tags: { name },
      responseCallback: http.expectedStatuses({ min: 200, max: 299 }, 409),
    });
  const out = post(
    `/v1/assets/${id}/checkout`,
    { person_id: pick(t.people), note: 'load test' },
    'checkout',
  );
  if (out.status === 409) custodyConflicts.add(1);
  const back = post(`/v1/assets/${id}/checkin`, { note: 'load test' }, 'checkin');
  if (back.status === 409) custodyConflicts.add(1);
}

export function reports(data) {
  const { s } = tenantAndSession(data);
  if (Math.random() < 0.5) get('/v1/reports/inventory?limit=50', s, 'report-inventory');
  else get('/v1/reports/overview', s, 'report-overview');
}

/** A CSV export of the assets (the whole list), then waits for the worker to finish it (up to 2 minutes). */
export function exportCsv(data) {
  const { s } = tenantAndSession(data);
  const res = http.post(`${BASE}/v1/exports`, JSON.stringify({ resource: 'assets', filters: {} }), {
    headers: authHeaders(s, { 'content-type': 'application/json', 'idempotency-key': uuid4() }),
    tags: { name: 'export' },
    responseCallback: http.expectedStatuses({ min: 200, max: 299 }, 429),
  });
  if (res.status === 429) {
    exportRefused.add(1);
    return;
  }
  if (res.status !== 202) return;
  exportQueued.add(1);
  const id = res.json().id;
  const started = Date.now();
  for (let i = 0; i < 60; i++) {
    sleep(2);
    const st = http.get(`${BASE}/v1/exports/${id}`, {
      headers: authHeaders(s),
      tags: { name: 'export-poll' },
    });
    const status = st.status === 200 ? st.json().status : 'error';
    if (status === 'succeeded' || status === 'failed' || status === 'error') {
      if (status === 'succeeded') exportWait.add((Date.now() - started) / 1000);
      return;
    }
  }
}

export function prices() {
  http.get(`${BASE}/v1/public/prices?country=${pick(['IN', 'US', 'GB', 'DE', 'AE'])}`, {
    headers: { 'x-forwarded-for': ipOf(Math.floor(Math.random() * 1e6)) },
    tags: { name: 'prices' },
  });
}

/** A person signing in: a Viewer or Technician of any organisation, from a fresh address. */
export function signIn() {
  const t = tenants[Math.floor(Math.random() * tenants.length)];
  const who = Math.random() < 0.5 ? 'viewer' : 'technician';
  const { res } = login(`${who}@${t.slug}.example`, ipOf(Math.floor(Math.random() * 1e7)));
  check(res, { 'login 200': (r) => r.status === 200 });
}

export function handleSummary(data) {
  const out = summaryOf(data, NAMES);
  out.rps = RPS;
  out.duration = DURATION;
  out.custody409 = data.metrics.custody_409 ? data.metrics.custody_409.values.count : 0;
  out.exportsQueued = data.metrics.export_queued ? data.metrics.export_queued.values.count : 0;
  out.exports429 = data.metrics.export_quota_429 ? data.metrics.export_quota_429.values.count : 0;
  const w = data.metrics.export_seconds_to_ready;
  out.exportSecondsToReady = w
    ? { p50: w.values.med, p95: w.values['p(95)'], max: w.values.max }
    : null;
  const path = __ENV.OUT || '/scripts/results/raw/mix.json';
  return { [path]: JSON.stringify(out, null, 2), stdout: `${JSON.stringify(out.total)}\n` };
}
