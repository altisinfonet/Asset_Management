// Sign-in bursts (M6-MON-04, threat model T-AUTH-10): what argon2id costs the server and whether the other
// organisations stay served while many people sign in at once.
//
//   LOGIN_RATE=20 DURATION=2m READ_RPS=20 k6 run loadtest/k6/logins.js
//
// Scenarios:
//   logins   LOGIN_RATE correct sign-ins a second (Viewers and Technicians of every organisation, one address each)
//   reads    READ_RPS scans and asset lists a second of 50 signed-in organisations: their latency during the burst
//            is the "stays responsive for the others" measure
//   attack   ATTACK_RATE wrong passwords a second (default 0): ATTACK_IPS addresses (default 1) against random
//            accounts. One address must be cut off after LOGIN_MAX_FAILURES_PER_IP (30) failures with 429 and no
//            argon2 work; many addresses each get their 30.
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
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
} from './lib.js';

const LOGIN_RATE = Number(__ENV.LOGIN_RATE || 10);
const READ_RPS = Number(__ENV.READ_RPS || 20);
const ATTACK_RATE = Number(__ENV.ATTACK_RATE || 0);
const ATTACK_IPS = Number(__ENV.ATTACK_IPS || 1);
const DURATION = __ENV.DURATION || '2m';
const NAMES = ['login', 'scan', 'list', 'attack'];

const scenarios = {
  logins: {
    executor: 'constant-arrival-rate',
    exec: 'signIn',
    rate: LOGIN_RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: Math.max(5, LOGIN_RATE),
    maxVUs: Math.max(50, LOGIN_RATE * 30),
  },
  reads: {
    executor: 'constant-arrival-rate',
    exec: 'read',
    rate: READ_RPS,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: 10,
    maxVUs: 400,
  },
};
if (ATTACK_RATE > 0) {
  scenarios.attack = {
    executor: 'constant-arrival-rate',
    exec: 'attack',
    rate: ATTACK_RATE,
    timeUnit: '1s',
    duration: DURATION,
    preAllocatedVUs: 10,
    maxVUs: 400,
  };
}

export const options = {
  scenarios,
  setupTimeout: '5m',
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
  thresholds: perName(NAMES),
};

const status = {};
for (const s of ['200', '401', '429', 'other']) status[s] = new Counter(`attack_${s}`);
const loginStatus = {
  200: new Counter('login_200'),
  429: new Counter('login_429'),
  other: new Counter('login_other'),
};

export function setup() {
  const sessions = [];
  for (let k = 0; k < Math.min(50, tenants.length); k++) {
    const { session, res } = login(`admin@${tenants[k].slug}.example`, ipOf(800_000 + k), {
      name: 'setup-login',
    });
    if (!session) throw new Error(`setup login failed: HTTP ${res.status}`);
    sessions.push(session);
  }
  return { sessions };
}

let n = 0;
export function signIn() {
  const t = tenants[Math.floor(Math.random() * tenants.length)];
  const who = Math.random() < 0.5 ? 'viewer' : 'technician';
  n++;
  const { res } = login(`${who}@${t.slug}.example`, ipOf(Math.floor(Math.random() * 1e7) + n));
  (loginStatus[res.status] || loginStatus.other).add(1);
  check(res, { 'login 200': (r) => r.status === 200 });
}

export function read(data) {
  const k = Math.floor(Math.random() * data.sessions.length);
  const s = data.sessions[k];
  const t = tenants[k];
  if (Math.random() < 0.6) {
    http.get(`${BASE}/v1/scan/resolve?code=${encodeURIComponent(pick(t.assets)[1])}`, {
      headers: authHeaders(s),
      tags: { name: 'scan' },
    });
  } else {
    http.get(`${BASE}/v1/assets?limit=50`, { headers: authHeaders(s), tags: { name: 'list' } });
  }
}

export function attack() {
  const t = tenants[pickTenant()];
  const ip = ipOf(5_000_000 + Math.floor(Math.random() * ATTACK_IPS));
  const res = http.post(
    `${BASE}/v1/auth/login`,
    JSON.stringify({
      email: `viewer@${t.slug}.example`,
      password: 'not-the-password-' + Math.random(),
    }),
    {
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      tags: { name: 'attack' },
      responseCallback: http.expectedStatuses(401, 429),
    },
  );
  (status[String(res.status)] || status.other).add(1);
}

export function handleSummary(data) {
  const out = summaryOf(data, NAMES);
  out.loginRate = LOGIN_RATE;
  out.readRps = READ_RPS;
  out.attackRate = ATTACK_RATE;
  out.attackIps = ATTACK_IPS;
  out.duration = DURATION;
  const c = (k) => (data.metrics[k] ? data.metrics[k].values.count : 0);
  out.loginStatuses = { 200: c('login_200'), 429: c('login_429'), other: c('login_other') };
  out.attackStatuses = {
    200: c('attack_200'),
    401: c('attack_401'),
    429: c('attack_429'),
    other: c('attack_other'),
  };
  const path = __ENV.OUT || '/scripts/results/raw/logins.json';
  return { [path]: JSON.stringify(out, null, 2), stdout: `${JSON.stringify(out.total)}\n` };
}
