// Shared helpers of the k6 scripts (M6-MON-04). k6 runs them in its own runtime (not Node): no npm packages.
import http from 'k6/http';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';

/**
 * BASE_URL may list several api processes, comma separated (the `two-api` profile): each virtual user keeps one of
 * them, as a load balancer with sticky connections would spread people.
 */
const URLS = (__ENV.BASE_URL || 'http://api:3000')
  .split(',')
  .map((u) => u.trim().replace(/\/+$/, ''));
export const BASE = URLS[(__VU || 0) % URLS.length];
export const PASSWORD = __ENV.LOAD_PASSWORD;

/** Per organisation: slug, tier (XL, L, M, S), 40 [asset id, tag], up to 24 assets free to check out, people. */
export const tenants = new SharedArray('tenants', () =>
  JSON.parse(open(__ENV.TENANTS_FILE || '/scripts/.state/tenants.json')),
);

/**
 * A client address per virtual user (and a fresh one per login when asked): the stack trusts one proxy hop
 * (TRUST_PROXY=1), so X-Forwarded-For is what the per-address throttles see, as with real visitors behind
 * Coolify's proxy. 10.x.y.z from a number.
 */
export function ipOf(n) {
  const x = (n >>> 0) % 16_000_000;
  return `10.${(x >> 16) & 255}.${(x >> 8) & 255}.${x & 255 || 1}`;
}
export function vuIp() {
  return ipOf(exec.vu.idInTest * 7919);
}

/** Signs in with the load password; returns { cookie, csrf } or null. */
export function login(email, ip, tags = { name: 'login' }) {
  const res = http.post(`${BASE}/v1/auth/login`, JSON.stringify({ email, password: PASSWORD }), {
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    tags,
  });
  if (res.status !== 200) return { res, session: null };
  const body = res.json();
  const jar = res.cookies;
  const name = Object.keys(jar).find((k) => k.endsWith('at_session'));
  if (!name || body.status !== 'authenticated') return { res, session: null };
  return { res, session: { cookie: `${name}=${jar[name][0].value}`, csrf: body.csrf_token } };
}

/** Weighted choice of an organisation: bigger organisations have more people and so more requests. */
const TIER_WEIGHT = { XL: 0.15, L: 0.2, M: 0.25, S: 0.4 };
const byTier = {};
export function pickTenant() {
  if (Object.keys(byTier).length === 0) {
    for (let i = 0; i < tenants.length; i++) (byTier[tenants[i].tier] ||= []).push(i);
  }
  let r = Math.random();
  for (const tier of ['XL', 'L', 'M', 'S']) {
    const list = byTier[tier];
    if (!list || list.length === 0) continue;
    if (r < TIER_WEIGHT[tier] || tier === 'S') return list[Math.floor(Math.random() * list.length)];
    r -= TIER_WEIGHT[tier];
  }
  return Math.floor(Math.random() * tenants.length);
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function uuid4() {
  const h = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 32; i++) {
    let v = Math.floor(Math.random() * 16);
    if (i === 12) v = 4;
    if (i === 16) v = (v & 3) | 8;
    s += h[v];
    if (i === 7 || i === 11 || i === 15 || i === 19) s += '-';
  }
  return s;
}

export function authHeaders(session, extra = {}) {
  return {
    cookie: session.cookie,
    'x-csrf-token': session.csrf,
    'x-forwarded-for': vuIp(),
    accept: 'application/json',
    ...extra,
  };
}

/**
 * The end-of-test summary: one line per request name (p50, p95, p99, max, requests, errors), written as JSON for
 * loadtest/summarize.mjs. k6 keeps per-name percentiles only for metrics named in thresholds, so every script
 * declares a threshold per name (see `perName`).
 */
export function perName(names, budgets = {}) {
  const t = {};
  for (const n of names) {
    t[`http_req_duration{name:${n}}`] = [`p(95)<${budgets[n] || 60000}`];
    t[`http_req_failed{name:${n}}`] = ['rate<1'];
  }
  return t;
}

export function summaryOf(data, names) {
  const m = data.metrics;
  const rows = {};
  for (const n of names) {
    const d = m[`http_req_duration{name:${n}}`];
    const f = m[`http_req_failed{name:${n}}`];
    if (!d || !d.values || !d.values.count) continue;
    rows[n] = {
      requests: d.values.count,
      p50: round(d.values.med),
      p95: round(d.values['p(95)']),
      p99: round(d.values['p(99)']),
      max: round(d.values.max),
      errorRate: f ? round(f.values.rate * 100, 3) : null,
    };
  }
  const total = m.http_reqs ? m.http_reqs.values : {};
  return {
    rows,
    total: {
      requests: total.count,
      rps: round(total.rate),
      p95: round(m.http_req_duration?.values['p(95)']),
      errorRate: round((m.http_req_failed?.values.rate || 0) * 100, 3),
      droppedIterations: m.dropped_iterations ? m.dropped_iterations.values.count : 0,
    },
  };
}

function round(v, digits = 1) {
  if (v === undefined || v === null || Number.isNaN(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
